import { io } from "next/cache";
import { MAX_EXPORT_PARAMS } from "@/lib/export-limits";
import type { NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/auth/same-origin";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { sheetSetupFor, sheetsClient, spreadsheetUrl } from "@/lib/google/sheets";
import { isLocale } from "@/lib/i18n/config";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { TXN_PAGE_SIZE } from "@/lib/shopify/payouts";
import { getStoreStatus } from "@/lib/shopify/status";
import type { Gql, RestGet } from "@/lib/shopify/transactions";
import { exportTransactionRows, parseExportParams } from "@/lib/shopify/transactions-export";
import { monthKey, monthlyAutoEnabled, monthOf, monthOfTabName, parseMonth, resolveMonthTab } from "@/lib/shopify/transactions-monthly";
import { WRITE_DEADLINE_MS } from "@/lib/shopify/sheet-datasets";
import { lockSheetTab, syncRowsToSheet, toSheetRow, type SheetRow } from "@/lib/shopify/transactions-sheet";
import { todayInZone } from "@/lib/date-range";
import { getStore } from "@/lib/stores/repository";

/**
 * GET  /[lang]/s/[store]/payouts/transactions/sheet — tabs of the store's spreadsheet (tab picker).
 * POST /[lang]/s/[store]/payouts/transactions/sheet — "Export to Sheets".
 * Body (JSON): { params: "<the CSV export's query string>", tab?: "<tab name>" } — same scopes and filters
 * as the CSV export; tab defaults to the store's tab (label).
 * Reads the transactions from Shopify, then upserts them into the store's Google Sheet tab
 * (lib/shopify/transactions-sheet.ts). Responds with NDJSON events:
 *   {"type":"progress","rows":250} … {"type":"writing","rows":N} → {"type":"done",…} | {"type":"error","code","message"}
 */

export const maxDuration = 300;

function fail(code: string, message: string, status: number): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}


/** Session + store + Google setup shared by GET and POST; a Response when something is missing. */
async function load(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/payouts/transactions/sheet">, now: number) {
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, now))) return fail("unauthorized", "Session expired.", 401);
  const { lang, store } = await ctx.params;
  const config = isLocale(lang) ? await getStore(store) : null;
  if (!config) return fail("not_found", "Store not found.", 404);
  const status = await getStoreStatus(store);
  if (!status.ok) return fail("store_not_ready", `Store is not ready (${status.code}).`, 409);
  if (!status.features.paymentsScopes) return fail("payments_scopes", "Shopify Payments scopes are not granted.", 403);
  if (!status.features.payments) return fail("payments_inactive", "Shopify Payments isn't active on this store.", 409);
  const setup = sheetSetupFor(config, status.shop.name);
  if (!setup.ok) return fail("not_configured", `Google Sheets is not configured (${setup.problems.join(", ")}).`, 409);
  return { store, config, status, setup };
}

/**
 * GET → the spreadsheet's tabs (for the tab picker) and the store's default tab.
 * ?month=YYYY-MM (the page's Month filter) → monthTab / newMonthTab are that month's tab, else this month's.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/payouts/transactions/sheet">) {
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
        // the month's tab when it exists (preferred default in the picker) …
        monthTab: monthTab.exists ? monthTab.title : null,
        // … or the name it gets when the export creates it
        newMonthTab: monthTab.exists ? null : monthTab.title,
        // the tab the daily automatic export writes this month (existing spelling wins)
        autoTab: monthlyAutoEnabled(config) ? current.title : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error(`[sheet] ${loaded.store} tab list failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
    return fail(err?.code ?? "google_error", err?.message ?? String(e), 502);
  }
}

export async function POST(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/payouts/transactions/sheet">) {
  await io(); // the clock reads below are per request
  const started = Date.now();
  if (!isSameOriginJson(req)) return fail("forbidden", "Cross-site request refused.", 403);
  const loaded = await load(req, ctx, started);
  if (loaded instanceof Response) return loaded;
  const { store, status, setup } = loaded;

  const body = (await req.json().catch(() => null)) as { params?: unknown; tab?: unknown } | null;
  const params = new URLSearchParams(typeof body?.params === "string" ? body.params.slice(0, MAX_EXPORT_PARAMS) : "");
  const timeZone = status.shop.ianaTimezone || "UTC";
  const parsed = parseExportParams(params, { timeZone, now: new Date(started), pageSize: TXN_PAGE_SIZE });
  if (!parsed.ok) return fail("bad_request", parsed.message, 400);
  // Any existing tab may be picked; only the store's own tabs are created when missing:
  // its default tab ("SOL Footwear") and its month tabs ("SOL Footwear 10/26").
  const picked = typeof body?.tab === "string" ? body.tab.trim().slice(0, 100) : "";
  let tab = picked || setup.tab;
  let allowCreate = tab.toLowerCase() === setup.tab.toLowerCase();
  const tabMonth = monthOfTabName(setup.tab, tab);
  if (tabMonth) {
    // A month tab: never a future month, and always the canonical tab — the existing one in either
    // spelling ("10/26" / "10/2026"), else the spreadsheet's spelling — so look-alikes can't create duplicates.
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

  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store, query, variables);
  const rest: RestGet = <T>(path: string) => adminRest<T>(store, path);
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
          // Leave ~1 minute of the 300 s budget for writing to Google.
          const rows: SheetRow[] = [];
          for await (const page of exportTransactionRows({ gql, rest, deadline: started + 230_000 }, parsed.request)) {
            if (cancelled) break; // closes the generator: no more Shopify pages
            for (const r of page) rows.push(toSheetRow(r));
            send({ type: "progress", rows: rows.length });
          }
          if (cancelled) return;
          const api = sheetsClient(setup.account, setup.spreadsheetId);
          // Once writing starts it finishes even if the dialog is closed (a later export repairs any gap anyway).
          const result = await syncRowsToSheet(api, tab, rows, {
            allowCreate,
            deadline: started + WRITE_DEADLINE_MS,
            onPhase: (_, n) => send({ type: "writing", rows: n }),
          });
          send({ type: "done", ...result, total: rows.length, url: spreadsheetUrl(setup.spreadsheetId, result.sheetId) });
        } catch (e) {
          const err = e as { code?: string; message?: string };
          console.error(`[sheet] ${store} scope=${parsed.request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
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
