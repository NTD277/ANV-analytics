import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { todayInZone } from "@/lib/date-range";
import { sheetSetupFor, spreadsheetUrl } from "@/lib/google/sheets";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { isDemoStore } from "@/lib/shopify/demo";
import { getStoreStatus } from "@/lib/shopify/status";
import { mapPool } from "@/lib/pool";
import { listStores, type StoreConfig } from "@/lib/stores/repository";
import { DATASETS, STORE_CONCURRENCY, WRITE_DEADLINE_MS, type SheetDataset } from "./sheet-datasets";
import type { Gql, RestGet } from "./transactions";
import { monthKey, monthsToSync, parseMonth } from "./transactions-monthly";

/**
 * The daily automatic export to Google Sheets, shared by /api/cron/sheets (Order transactions) and
 * /api/cron/orders-sheets (Orders). Vercel Cron calls them at 00:00 UTC (vercel.json) with
 * `Authorization: Bearer $CRON_SECRET`. For every store with a spreadsheet (and not opted out with
 * SHOPIFY_STORE_<KEY>_SHEET_MONTHLY=0 / _ORDERS_SHEET_MONTHLY=0) the current month — then the previous month
 * during the first days of a month (for orders only what changed lately, see syncOrdersMonth) — is upserted
 * into "<label> MM/YY" tabs.
 *
 * Manual runs (same header): ?store=<store id> limits to one store, ?month=YYYY-MM syncs that month only
 * (e.g. to fill past months once). Not behind the login (proxy.ts skips /api/): the bearer secret is the only way in.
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

const OPT_OUT: Record<SheetDataset, string> = { transactions: "SHEET_MONTHLY=0", orders: "ORDERS_SHEET_MONTHLY=0" };

async function runStore(
  dataset: SheetDataset,
  store: StoreConfig,
  only: ReturnType<typeof parseMonth>,
  now: Date,
  deadline: number,
  writeDeadline: number,
): Promise<StoreOutcome> {
  const d = DATASETS[dataset];
  const optedOut = dataset === "orders" ? store.ordersSheet?.monthly === false : store.sheet?.monthly === false;
  if (optedOut) return { store: store.id, skipped: `monthly export turned off (${OPT_OUT[dataset]})` };
  const status = await getStoreStatus(store.id);
  if (!status.ok) return { store: store.id, skipped: `store not ready (${status.code})` };
  const blocked = d.blocked(status);
  if (blocked) return { store: store.id, skipped: blocked.message };
  const setup = sheetSetupFor(store, status.shop.name, dataset);
  if (!setup.ok) return { store: store.id, skipped: `Google Sheets not configured (${setup.problems.join(", ")})` };

  const timeZone = status.shop.ianaTimezone || "UTC";
  const today = todayInZone(timeZone, now);
  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store.id, query, variables);
  const rest: RestGet = <T>(path: string) => adminRest<T>(store.id, path);

  // The current month first: a slow previous-month refresh (grace days) must not starve it.
  const months: MonthOutcome[] = [];
  const current = monthKey(monthsToSync(today).at(-1)!);
  for (const month of only ? [only] : monthsToSync(today).reverse()) {
    const t0 = Date.now();
    try {
      const r = await d.syncMonth({
        io: { gql, rest, deadline },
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
  return { store: store.id, months };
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

  const stores = (await listStores()).filter((s) => !isDemoStore(s) && (!onlyStore || s.id === onlyStore));
  if (onlyStore && !stores.length) return Response.json({ error: "Unknown store" }, { status: 404 });

  // Each store has its own Shopify rate limit, but they all share one Google service account (per-minute quota):
  // a few stores at a time, 429s retried for up to a minute.
  const deadline = started + DATASETS[dataset].readMs;
  const results = await mapPool(stores, STORE_CONCURRENCY, (s) =>
    runStore(dataset, s, onlyMonth, new Date(started), deadline, started + WRITE_DEADLINE_MS),
  );
  const failed = results.some((r) => r.months?.some((m) => "error" in m));
  console.log(`[cron/${dataset}] ${failed ? "FAILED" : "ok"} in ${Date.now() - started}ms ${JSON.stringify(results)}`);
  return Response.json({ ok: !failed, dataset, ms: Date.now() - started, results }, { status: failed ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
