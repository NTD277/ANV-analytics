import { createHash, timingSafeEqual } from "node:crypto";
import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { todayInZone } from "@/lib/date-range";
import { sheetSetupFor, spreadsheetUrl } from "@/lib/google/sheets";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { getStoreStatus } from "@/lib/shopify/status";
import type { Gql, RestGet } from "@/lib/shopify/transactions";
import { monthKey, monthsToSync, parseMonth, syncMonth } from "@/lib/shopify/transactions-monthly";
import { listStores, type StoreConfig } from "@/lib/stores/repository";

/**
 * GET /api/cron/sheets — automatic monthly export of Order transactions to Google Sheets.
 * Vercel Cron calls it daily at 00:00 UTC (vercel.json) with `Authorization: Bearer $CRON_SECRET`.
 * For every store with a sheet (and SHOPIFY_STORE_<KEY>_SHEET_MONTHLY not "0"), upserts the current month
 * — plus the previous month during the first days of a month — into "<label> MM/YYYY" tabs.
 *
 * Manual runs (same header): ?store=<store id> limits to one store, ?month=YYYY-MM syncs that month only
 * (e.g. to fill past months once).
 * Not behind the login (proxy.ts skips /api/): the bearer secret is the only way in.
 */

export const maxDuration = 300;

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

async function runStore(store: StoreConfig, only: ReturnType<typeof parseMonth>, now: Date, deadline: number): Promise<StoreOutcome> {
  if (store.sheet?.monthly === false) return { store: store.id, skipped: "monthly export turned off (SHEET_MONTHLY=0)" };
  const status = await getStoreStatus(store.id);
  if (!status.ok) return { store: store.id, skipped: `store not ready (${status.code})` };
  if (!status.features.paymentsScopes) return { store: store.id, skipped: "Shopify Payments scopes missing" };
  if (!status.features.payments) return { store: store.id, skipped: "Shopify Payments not active on this store" };
  const setup = sheetSetupFor(store, status.shop.name);
  if (!setup.ok) return { store: store.id, skipped: `Google Sheets not configured (${setup.problems.join(", ")})` };

  const timeZone = status.shop.ianaTimezone || "UTC";
  const today = todayInZone(timeZone, now);
  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store.id, query, variables);
  const rest: RestGet = <T>(path: string) => adminRest<T>(store.id, path);

  const months: MonthOutcome[] = [];
  for (const month of only ? [only] : monthsToSync(today)) {
    const t0 = Date.now();
    try {
      const r = await syncMonth({
        io: { gql, rest, deadline },
        account: setup.account,
        spreadsheetId: setup.spreadsheetId,
        base: setup.tab,
        month,
        timeZone,
        today,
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

export async function GET(req: NextRequest) {
  await io(); // per-request clock below
  const started = Date.now();
  const auth = authorize(req);
  if (auth === "no_secret") return Response.json({ error: "CRON_SECRET is not set (16+ characters)." }, { status: 503 });
  if (auth === "denied") return Response.json({ error: "Unauthorized" }, { status: 401 });

  const sp = req.nextUrl.searchParams;
  const onlyStore = sp.get("store");
  const onlyMonth = sp.get("month") ? parseMonth(sp.get("month")) : null;
  if (sp.get("month") && !onlyMonth) return Response.json({ error: "month must be YYYY-MM" }, { status: 400 });

  const stores = (await listStores()).filter((s) => !onlyStore || s.id === onlyStore);
  if (onlyStore && !stores.length) return Response.json({ error: "Unknown store" }, { status: 404 });

  // Stores in parallel (each has its own Shopify rate limit); months of one store one after another.
  const deadline = started + 240_000;
  const results = await Promise.all(stores.map((s) => runStore(s, onlyMonth, new Date(started), deadline)));
  const failed = results.some((r) => r.months?.some((m) => "error" in m));
  console.log(`[cron/sheets] ${failed ? "FAILED" : "ok"} in ${Date.now() - started}ms ${JSON.stringify(results)}`);
  return Response.json({ ok: !failed, ms: Date.now() - started, results }, { status: failed ? 500 : 200, headers: { "Cache-Control": "no-store" } });
}
