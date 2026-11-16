import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/auth/same-origin";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { todayInZone } from "@/lib/date-range";
import { lockSheetTab, syncRowsToSheet } from "@/lib/google/sheet-sync";
import { sheetSetupFor, sheetsClient, spreadsheetUrl } from "@/lib/google/sheets";
import { isLocale } from "@/lib/i18n/config";
import { parsePaypalExportParams, readPaypalExport } from "@/lib/paypal/export";
import { PAYPAL_SHEET, toPaypalSheetRow } from "@/lib/paypal/sheet";
import { DATASETS, WRITE_DEADLINE_MS } from "@/lib/shopify/sheet-datasets";
import { getStoreStatus } from "@/lib/shopify/status";
import { monthKey, monthOf, monthOfTabName, parseMonth, resolveMonthTab } from "@/lib/shopify/transactions-monthly";
import { getStore } from "@/lib/stores/repository";

/**
 * GET  /[lang]/s/[store]/paypal/sheet — tabs of the PayPal spreadsheet (tab picker).
 * POST /[lang]/s/[store]/paypal/sheet — PayPal "Export to Sheets".
 * Body (JSON): { params: "<the CSV export's query string>", tab?: "<tab name>" } — same scopes and filters as the
 * PayPal CSV export; tab defaults to "<label> PayPal". Reads PayPal, then upserts the rows into the tab
 * (lib/paypal/sheet.ts). Responds with NDJSON events:
 *   {"type":"progress","rows":N} → {"type":"writing","rows":N} → {"type":"done",…} | {"type":"error","code","message"}
 */

export const maxDuration = 300;

function fail(code: string, message: string, status: number): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

/** Session + store + PayPal + Google setup shared by GET and POST; a Response when something is missing. */
async function load(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/sheet">, now: number) {
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, now))) return fail("unauthorized", "Session expired.", 401);
  const { lang, store } = await ctx.params;
  const config = isLocale(lang) ? await getStore(store) : null;
  if (!config) return fail("not_found", "Store not found.", 404);
  if (!config.paypal) return fail("paypal_not_configured", "PayPal API credentials are not set for this store.", 409);
  const status = await getStoreStatus(store);
  if (!status.ok) return fail("store_not_ready", `Store is not ready (${status.code}).`, 409);
  const setup = sheetSetupFor(config, status.shop.name, "paypal");
  if (!setup.ok) return fail("not_configured", `Google Sheets is not configured for PayPal (${setup.problems.join(", ")}).`, 409);
  return { store, config, status, setup };
}

/**
 * GET → the spreadsheet's tabs and the store's default tab.
 * ?month=YYYY-MM → monthTab / newMonthTab are that month's tab, else this month's.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/sheet">) {
  await io();
  const loaded = await load(req, ctx, Date.now());
  if (loaded instanceof Response) return loaded;
  const { setup, config, status } = loaded;
  try {
    const book = await sheetsClient(setup.account, setup.spreadsheetId).getSpreadsheet();
    const today = todayInZone(status.shop.ianaTimezone || "UTC", new Date());
    const current = resolveMonthTab(book.tabs, setup.tab, monthOf(today));
    const wanted = parseMonth(req.nextUrl.searchParams.get("month"));
    const monthTab = wanted ? resolveMonthTab(book.tabs, setup.tab, wanted) : current;
    return Response.json(
      {
        title: book.title,
        defaultTab: setup.tab,
        tabs: book.tabs.map((t) => ({ title: t.title, url: spreadsheetUrl(setup.spreadsheetId, t.sheetId) })),
        monthTab: monthTab.exists ? monthTab.title : null,
        newMonthTab: monthTab.exists ? null : monthTab.title,
        autoTab: DATASETS.paypal.monthly(config) ? current.title : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error(`[paypal-sheet] ${loaded.store} tab list failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
    return fail(err?.code ?? "google_error", err?.message ?? String(e), 502);
  }
}

export async function POST(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/sheet">) {
  await io(); // the clock reads below are per request
  const started = Date.now();
  if (!isSameOriginJson(req)) return fail("forbidden", "Cross-site request refused.", 403);
  const loaded = await load(req, ctx, started);
  if (loaded instanceof Response) return loaded;
  const { store, status, setup } = loaded;

  const body = (await req.json().catch(() => null)) as { params?: unknown; tab?: unknown } | null;
  const params = new URLSearchParams(typeof body?.params === "string" ? body.params.slice(0, 4096) : "");
  const timeZone = status.shop.ianaTimezone || "UTC";
  const parsed = parsePaypalExportParams(params, { timeZone, now: new Date(started) });
  if (!parsed.ok) return fail("bad_request", parsed.message, 400);
  // Any existing tab may be picked; only the store's own PayPal tabs are created when missing:
  // "SOL Footwear PayPal" and its month tabs ("SOL Footwear PayPal 11/26").
  const picked = typeof body?.tab === "string" ? body.tab.trim().slice(0, 100) : "";
  let tab = picked || setup.tab;
  let allowCreate = tab.toLowerCase() === setup.tab.toLowerCase();
  const tabMonth = monthOfTabName(setup.tab, tab);
  if (tabMonth) {
    if (monthKey(tabMonth) > parsed.request.today.slice(0, 7)) return fail("bad_request", `${monthKey(tabMonth)} is in the future.`, 400);
    try {
      const book = await sheetsClient(setup.account, setup.spreadsheetId).getSpreadsheet();
      tab = resolveMonthTab(book.tabs, setup.tab, tabMonth).title;
    } catch (e) {
      const err = e as { code?: string; message?: string };
      return fail(err?.code ?? "google_error", err?.message ?? String(e), 502);
    }
    allowCreate = true;
  }

  const release = lockSheetTab(setup.spreadsheetId, tab);
  if (!release) return fail("busy", "Another export to this tab is still running.", 409);

  const encoder = new TextEncoder();
  let cancelled = false;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: Record<string, unknown>) => {
        if (cancelled) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          /* the client went away */
        }
      };
      void (async () => {
        try {
          // a store's tabs hold only its own transactions (a shared PayPal account's other stores never land there)
          const read = await readPaypalExport(store, { ...parsed.request, view: "store" }, { nowMs: started, deadline: started + DATASETS.paypal.readMs });
          if (cancelled) return;
          const rows = read.map((r) => toPaypalSheetRow(r, timeZone));
          send({ type: "progress", rows: rows.length });
          const api = sheetsClient(setup.account, setup.spreadsheetId);
          // Once writing starts it finishes even if the dialog is closed (a later export repairs any gap anyway).
          const result = await syncRowsToSheet(api, tab, rows, PAYPAL_SHEET, {
            allowCreate,
            deadline: started + WRITE_DEADLINE_MS,
            onPhase: (_, n) => send({ type: "writing", rows: n }),
          });
          send({ type: "done", ...result, total: rows.length, url: spreadsheetUrl(setup.spreadsheetId, result.sheetId) });
        } catch (e) {
          const err = e as { code?: string; message?: string };
          console.error(`[paypal-sheet] ${store} scope=${parsed.request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
          send({ type: "error", code: err?.code ?? "error", message: err?.message ?? String(e) });
        } finally {
          release();
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        }
      })();
    },
    cancel() {
      cancelled = true;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
