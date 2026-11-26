import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { todayInZone } from "@/lib/date-range";
import { paypalAccountSheetSetup, sheetSetupFor, spreadsheetUrl } from "@/lib/google/sheets";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { isDemoStore } from "@/lib/shopify/demo";
import { getStoreStatus } from "@/lib/shopify/status";
import { mapPool } from "@/lib/pool";
import { listPaypalAccounts, type PaypalAccountContext } from "@/lib/paypal/account";
import { listStores, type StoreConfig } from "@/lib/stores/repository";
import { DATASETS, paypalAccountMonthly, STORE_CONCURRENCY, WRITE_DEADLINE_MS, type SheetDataset } from "./sheet-datasets";
import type { Gql, RestGet } from "./transactions";
import { monthKey, monthsToSync, parseMonth, type Month, type MonthSyncArgs } from "./transactions-monthly";

/**
 * The daily automatic export to Google Sheets, shared by /api/cron/sheets (Order transactions),
 * /api/cron/orders-sheets (Orders), /api/cron/paypal-sheets (each store's PayPal activity) and
 * /api/cron/paypal-account-sheets (each whole PayPal account, 01:00). Vercel Cron calls them at 00:00 UTC (vercel.json) with
 * `Authorization: Bearer $CRON_SECRET`. For every store with a spreadsheet (and not opted out with
 * SHOPIFY_STORE_<KEY>_SHEET_MONTHLY=0 / _ORDERS_SHEET_MONTHLY=0) the current month — then the previous month
 * during the first days of a month (for orders only what changed lately, see syncOrdersMonth) — is upserted
 * into "<label> MM/YY" tabs.
 *
 * Manual runs (same header): ?store=<store id> limits to one store, ?month=YYYY-MM syncs that month only
 * (e.g. to fill past months once). Not behind the login (proxy.ts skips /api/): the bearer secret is the only way in.
 * PayPal accounts are run per account (configured on their own or from the stores), not per store: ?store= takes the
 * account's id ("pp.<key>" / its lead store) or the id of any store using it; the opt-out is
 * PAYPAL_ACCOUNT_<KEY>_SHEET_MONTHLY=0 or SHOPIFY_STORE_<KEY>_PAYPAL_ACCOUNT_SHEET_MONTHLY=0.
 */

function authorize(req: NextRequest): "ok" | "no_secret" | "denied" {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || secret.length < 16) return "no_secret";
  const digest = (s: string) => createHash("sha256").update(s).digest();
  return timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`)) ? "ok" : "denied";
}

type MonthOutcome =
  | { month: string; tab: string; appended: number; updated: number; unchanged: number; createdTab: boolean; ms: number; url: string }
  | { month: string; error: string };
type StoreOutcome = { store: string; skipped?: string; months?: MonthOutcome[] };

async function runStore(
  dataset: Exclude<SheetDataset, "paypalAccount">,
  store: StoreConfig,
  only: ReturnType<typeof parseMonth>,
  now: Date,
  deadline: number,
  writeDeadline: number,
): Promise<StoreOutcome> {
  const d = DATASETS[dataset];
  if (d.optedOut(store)) return { store: store.id, skipped: `monthly export turned off (${d.optOutVar}=0)` };
  const status = await getStoreStatus(store.id);
  if (!status.ok) return { store: store.id, skipped: `store not ready (${status.code})` };
  const blocked = d.blocked(status, store);
  if (blocked) return { store: store.id, skipped: blocked.message };
  const setup = sheetSetupFor(store, status.shop.name, dataset);
  if (!setup.ok) return { store: store.id, skipped: `Google Sheets not configured (${setup.problems.join(", ")})` };

  const timeZone = status.shop.ianaTimezone || "UTC";
  const today = todayInZone(timeZone, now);
  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store.id, query, variables);
  const rest: RestGet = <T>(path: string) => adminRest<T>(store.id, path);
  const months = await syncMonths(d, { gql, rest, deadline }, store.id, setup, timeZone, today, only, writeDeadline);
  return { store: store.id, months };
}

/** One PayPal account's tab: its months (UTC) oldest first. Its PayPal is read with its own keys — no Shopify call. */
async function runAccount(
  account: PaypalAccountContext,
  only: ReturnType<typeof parseMonth>,
  now: Date,
  deadline: number,
  writeDeadline: number,
): Promise<StoreOutcome> {
  if (!paypalAccountMonthly(account)) return { store: account.id, skipped: "monthly export turned off (PAYPAL_ACCOUNT_SHEET_MONTHLY=0)" };
  const setup = paypalAccountSheetSetup(account);
  if (!setup.ok) return { store: account.id, skipped: `Google Sheets not configured (${setup.problems.join(", ")})` };
  const unused = () => Promise.reject(new Error("PayPal account exports do not read Shopify"));
  const io = { gql: unused as Gql, rest: unused as RestGet, deadline };
  const today = todayInZone(account.timeZone, now);
  return { store: account.id, months: await syncMonths(DATASETS.paypalAccount, io, account.id, setup, account.timeZone, today, only, writeDeadline) };
}

/**
 * The months of one target: the current month first (a slow previous-month refresh during the grace days must not
 * starve it) — except into one tab for every month (fixedTab), where months go oldest first so rows stay in date order.
 */
async function syncMonths(
  d: (typeof DATASETS)[SheetDataset],
  io: MonthSyncArgs["io"],
  id: string,
  setup: Extract<ReturnType<typeof sheetSetupFor>, { ok: true }>,
  timeZone: string,
  today: string,
  only: Month | null,
  writeDeadline: number,
): Promise<MonthOutcome[]> {
  const months: MonthOutcome[] = [];
  const current = monthKey(monthsToSync(today).at(-1)!);
  const toSync = only ? [only] : d.fixedTab ? monthsToSync(today) : monthsToSync(today).reverse();
  for (const month of toSync) {
    const t0 = Date.now();
    try {
      const r = await d.syncMonth({
        io,
        storeId: id,
        account: setup.account,
        spreadsheetId: setup.spreadsheetId,
        base: setup.tab,
        month,
        timeZone,
        today,
        writeDeadline,
        incremental: !only && monthKey(month) < current,
      });
      months.push({
        month: r.month,
        tab: r.tab,
        appended: r.appended,
        updated: r.updated,
        unchanged: r.unchanged,
        createdTab: r.createdTab,
        ms: Date.now() - t0,
        url: spreadsheetUrl(setup.spreadsheetId, r.sheetId),
      });
    } catch (e) {
      const err = e as { code?: string; message?: string };
      months.push({ month: monthKey(month), error: `${err?.code ?? "error"}: ${err?.message ?? String(e)}` });
    }
  }
  return months;
}

/** The whole cron request: auth, params, every store in parallel (months of one store one after another). */
export async function runSheetsCron(req: NextRequest, dataset: SheetDataset, started: number): Promise<Response> {
  const auth = authorize(req);
  if (auth === "no_secret") return Response.json({ error: "CRON_SECRET is not set (16+ characters)." }, { status: 503 });
  if (auth === "denied") return Response.json({ error: "Unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const onlyStore = sp.get("store");
  const onlyMonth = sp.get("month") ? parseMonth(sp.get("month")) : null;
  if (sp.get("month") && !onlyMonth) return Response.json({ error: "month must be YYYY-MM" }, { status: 400 });

  // Each store has its own Shopify rate limit, but they all share one Google service account (per-minute quota):
  // a few stores at a time, 429s retried for up to a minute.
  const deadline = started + DATASETS[dataset].readMs;
  let results: StoreOutcome[];
  if (dataset === "paypalAccount") {
    const accounts = (await listPaypalAccounts()).filter((a) => !onlyStore || a.id === onlyStore || a.stores.some((s) => s.id === onlyStore));
    if (onlyStore && !accounts.length) return Response.json({ error: "Unknown PayPal account or store" }, { status: 404 });
    results = await mapPool(accounts, STORE_CONCURRENCY, (a) => runAccount(a, onlyMonth, new Date(started), deadline, started + WRITE_DEADLINE_MS));
  } else {
    const stores = (await listStores()).filter((s) => !isDemoStore(s) && (!onlyStore || s.id === onlyStore));
    if (onlyStore && !stores.length) return Response.json({ error: "Unknown store" }, { status: 404 });
    results = await mapPool(stores, STORE_CONCURRENCY, (s) => runStore(dataset, s, onlyMonth, new Date(started), deadline, started + WRITE_DEADLINE_MS));
  }
  const failed = results.some((r) => r.months?.some((m) => "error" in m));
  console.log(`[cron/${dataset}] ${failed ? "FAILED" : "ok"} in ${Date.now() - started}ms ${JSON.stringify(results)}`);
  return Response.json({ ok: !failed, dataset, ms: Date.now() - started, results }, { status: failed ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
