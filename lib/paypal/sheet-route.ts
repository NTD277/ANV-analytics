import "server-only";
import { MAX_EXPORT_PARAMS } from "@/lib/export-limits";
import type { NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/auth/same-origin";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { todayInZone } from "@/lib/date-range";
import { lockSheetTab, syncRowsToSheet, type SheetRow, type SheetSchema } from "@/lib/google/sheet-sync";
import { paypalAccountSheetSetup, sheetSetupFor, sheetsClient, spreadsheetUrl } from "@/lib/google/sheets";
import { isLocale } from "@/lib/i18n/config";
import { DATASETS, paypalAccountMonthly, WRITE_DEADLINE_MS } from "@/lib/shopify/sheet-datasets";
import { getStoreStatus } from "@/lib/shopify/status";
import { monthKey, monthOf, monthOfTabName, parseMonth, resolveFixedTab, resolveMonthTab } from "@/lib/shopify/transactions-monthly";
import { getStore } from "@/lib/stores/repository";
import { loadPaypalAccount } from "./account";
import { readPaypalAccountExport } from "./account-export";
import { parsePaypalExportParams, readPaypalExport, type PaypalExportRequest } from "./export";
import { PAYPAL_ACCOUNT_SHEET, PAYPAL_SHEET, toPaypalAccountSheetRows, toPaypalSheetRow } from "./sheet";

/**
 * "Export to Sheets" of the PayPal page (kind "store": the store's own transactions → "<store> PayPal" and its month
 * tabs) and of the PayPal account page (kind "account": the whole account → its one tab "<account email>", no month
 * tabs), both in GOOGLE_PAYPAL_SHEET_ID.
 *
 * GET  → the spreadsheet's tabs and the default tab (store: ?month=YYYY-MM → monthTab / newMonthTab are that month's
 *        tab; account: no month tabs, the cron writes the default tab).
 * POST → body (JSON): { params: "<the CSV export's query string>", tab?: "<tab name>" } — same scopes and filters as
 *   the CSV export. Reads PayPal, then upserts the rows into the tab. Responds with NDJSON events:
 *   {"type":"progress","rows":N} → {"type":"writing","rows":N} → {"type":"done",…} | {"type":"error","code","message"}
 * Any existing tab may be picked; only the default tab and its month tabs are created when missing.
 */

export type PaypalSheetKind = "store" | "account";

type RouteParams = Promise<{ lang: string; store: string }>;

function fail(code: string, message: string, status: number): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

type Loaded = {
  store: string;
  setup: Extract<ReturnType<typeof sheetSetupFor>, { ok: true }>;
  /** Dates of the export and of its rows: the shop's (store) or the accounts' UTC (account). */
  timeZone: string;
  /** The daily cron fills this kind's tabs. */
  monthly: boolean;
  /** Month tabs "<default tab> MM/YY" (store); a PayPal account has only its one tab. */
  monthTabs: boolean;
  schema: SheetSchema;
  readMs: number;
  read: (request: PaypalExportRequest, opts: { nowMs: number; deadline: number }) => Promise<SheetRow[]>;
};

/** Session + store + PayPal + Google setup shared by GET and POST; a Response when something is missing. */
async function load(req: NextRequest, params: RouteParams, kind: PaypalSheetKind, now: number): Promise<Loaded | Response> {
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, now))) return fail("unauthorized", "Session expired.", 401);
  // the PayPal account section: super admin only, and hidden from everyone else (lib/auth/session.ts)
  if (kind === "account" && !(await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, now))) {
    return fail("not_found", "Not found.", 404);
  }
  const { lang, store } = await params;
  const config = isLocale(lang) ? await getStore(store) : null;
  if (!config) return fail("not_found", "Store not found.", 404);
  if (!config.paypal) return fail("paypal_not_configured", "PayPal API credentials are not set for this store.", 409);
  const status = await getStoreStatus(store);
  if (!status.ok) return fail("store_not_ready", `Store is not ready (${status.code}).`, 409);
  const shopZone = status.shop.ianaTimezone || "UTC";
  const notConfigured = (problems: string[]) =>
    fail("not_configured", `Google Sheets is not configured for PayPal (${problems.join(", ")}).`, 409);

  if (kind === "store") {
    const setup = sheetSetupFor(config, status.shop.name, "paypal");
    if (!setup.ok) return notConfigured(setup.problems);
    return {
      store,
      setup,
      timeZone: shopZone,
      monthly: DATASETS.paypal.monthly(config),
      monthTabs: true,
      schema: PAYPAL_SHEET,
      readMs: DATASETS.paypal.readMs,
      // a store's tabs hold only its own transactions (a shared PayPal account's other stores never land there)
      read: async (request, opts) =>
        (await readPaypalExport(store, { ...request, view: "store" }, opts)).map((r) => toPaypalSheetRow(r, shopZone)),
    };
  }

  const account = await loadPaypalAccount(config);
  if (!account) return fail("paypal_not_configured", "PayPal API credentials are not set for this store.", 409);
  // the account's tab, whichever store using it exports
  const setup = paypalAccountSheetSetup(account);
  if (!setup.ok) return notConfigured(setup.problems);
  return {
    store,
    setup,
    timeZone: account.timeZone,
    monthly: paypalAccountMonthly(account),
    monthTabs: false,
    schema: PAYPAL_ACCOUNT_SHEET,
    readMs: DATASETS.paypalAccount.readMs,
    read: async (request, opts) =>
      toPaypalAccountSheetRows(await readPaypalAccountExport(account, request, opts), account.timeZone),
  };
}

export async function paypalSheetGet(req: NextRequest, params: RouteParams, kind: PaypalSheetKind): Promise<Response> {
  const loaded = await load(req, params, kind, Date.now());
  if (loaded instanceof Response) return loaded;
  const { setup, timeZone } = loaded;
  try {
    const book = await sheetsClient(setup.account, setup.spreadsheetId).getSpreadsheet();
    const today = todayInZone(timeZone, new Date());
    const fixed = resolveFixedTab(book.tabs, setup.tab);
    // a PayPal account writes only to its own tab: the picker offers nothing else (a store's PayPal tab, another account's)
    const offered = loaded.monthTabs ? book.tabs : book.tabs.filter((t) => t.title === fixed.title);
    const current = loaded.monthTabs ? resolveMonthTab(book.tabs, setup.tab, monthOf(today)) : fixed;
    const wanted = parseMonth(req.nextUrl.searchParams.get("month"));
    const monthTab = loaded.monthTabs && wanted ? resolveMonthTab(book.tabs, setup.tab, wanted) : loaded.monthTabs ? current : null;
    return Response.json(
      {
        title: book.title,
        defaultTab: loaded.monthTabs ? setup.tab : fixed.title,
        tabs: offered.map((t) => ({ title: t.title, url: spreadsheetUrl(setup.spreadsheetId, t.sheetId) })),
        monthTab: monthTab?.exists ? monthTab.title : null,
        newMonthTab: monthTab && !monthTab.exists ? monthTab.title : null,
        autoTab: loaded.monthly ? current.title : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error(`[paypal-sheet] ${kind} ${loaded.store} tab list failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
    return fail(err?.code ?? "google_error", err?.message ?? String(e), 502);
  }
}

export async function paypalSheetPost(req: NextRequest, params: RouteParams, kind: PaypalSheetKind, started: number): Promise<Response> {
  if (!isSameOriginJson(req)) return fail("forbidden", "Cross-site request refused.", 403);
  const loaded = await load(req, params, kind, started);
  if (loaded instanceof Response) return loaded;
  const { store, setup, timeZone } = loaded;

  const body = (await req.json().catch(() => null)) as { params?: unknown; tab?: unknown } | null;
  const query = new URLSearchParams(typeof body?.params === "string" ? body.params.slice(0, MAX_EXPORT_PARAMS) : "");
  const parsed = parsePaypalExportParams(query, { timeZone, now: new Date(started) });
  if (!parsed.ok) return fail("bad_request", parsed.message, 400);
  // "SOL Footwear PayPal" and its month tabs ("… 11/26") may be created; for an account only "name@example.com"
  const picked = typeof body?.tab === "string" ? body.tab.trim().slice(0, 100) : "";
  if (!loaded.monthTabs && picked && picked.toLowerCase() !== setup.tab.toLowerCase()) {
    return fail("sheet_wrong_dataset", `Tab "${picked}" isn't this PayPal account's tab ("${setup.tab}").`, 409);
  }
  let tab = picked || setup.tab;
  let allowCreate = tab.toLowerCase() === setup.tab.toLowerCase();
  const tabMonth = loaded.monthTabs ? monthOfTabName(setup.tab, tab) : null;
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
          const rows = await loaded.read(parsed.request, { nowMs: started, deadline: started + loaded.readMs });
          if (cancelled) return;
          send({ type: "progress", rows: rows.length });
          const api = sheetsClient(setup.account, setup.spreadsheetId);
          // Once writing starts it finishes even if the dialog is closed (a later export repairs any gap anyway).
          const result = await syncRowsToSheet(api, tab, rows, loaded.schema, {
            allowCreate,
            // a PayPal account's one tab: rows of an older period are sorted into place
            keepDateOrder: !loaded.monthTabs,
            deadline: started + WRITE_DEADLINE_MS,
            onPhase: (_, n) => send({ type: "writing", rows: n }),
          });
          send({ type: "done", ...result, total: rows.length, url: spreadsheetUrl(setup.spreadsheetId, result.sheetId) });
        } catch (e) {
          const err = e as { code?: string; message?: string };
          console.error(`[paypal-sheet] ${kind} ${store} scope=${parsed.request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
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
