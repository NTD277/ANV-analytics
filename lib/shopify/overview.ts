import "server-only";
import { cacheLife, cacheTag, io } from "next/cache";
import { cache } from "react";
import {
  addDays,
  isValidYmd,
  resolveRange,
  zonedDayStartISO,
  type ComparePreset,
  type RangePreset,
  type ResolvedRange,
} from "@/lib/date-range";
import { percentChange } from "@/lib/format";
import { adminGraphql } from "./client";
import { toDataError, type DataResult } from "./result";
import { num, ql, runShopifyQL, type QlResult, type QlRow } from "./shopifyql";
import { getStoreStatus, type StoreStatus } from "./status";

/**
 * Home page ("Stores"): one KPI row per store for the selected period.
 *
 * - With read_reports: ONE ShopifyQL request per store (two aliases: sales + human sessions).
 * - Without read_reports (or when ShopifyQL is refused, e.g. PCD Level 2 on Basic): Admin `ordersCount`.
 * Cached per store (tag `store:<id>`), so the Refresh button and the store pages share invalidation.
 * Loaders RETURN failures (DataResult) — an Error thrown out of a 'use cache' scope loses its code.
 */

export const HOME_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "month_to_date",
  "last_month",
] as const satisfies readonly RangePreset[];

export const HOME_DEFAULTS: { range: RangePreset; compare: ComparePreset } = { range: "today", compare: "previous_period" };

/* ------------------------------------------------------------------ types */

export type Metric = { value: number | null; previous: number | null; change: number | null };
export type KpiFailure = { code: string | null; message: string };

export type StoreKpis = {
  /** Where the order figures came from. */
  source: "shopifyql" | "orders_api";
  totalSales: Metric | null;
  orders: Metric | null;
  aov: Metric | null;
  sessions: Metric | null;
  /** sessions_that_completed_checkout — numerator of conversion_rate (used for cross-store totals). */
  checkouts: Metric | null;
  conversion: Metric | null;
  salesError: KpiFailure | null;
  sessionsError: KpiFailure | null;
  /** Set when `orders` came from ordersCount (AT_LEAST = over the count cap). */
  ordersPrecision: "EXACT" | "AT_LEAST" | null;
  /** True when ShopifyQL failed for sales and orders were counted with the Admin API instead. */
  ordersFromApi: boolean;
};

/* ------------------------------------------------------------------ ShopifyQL KPIs */

const QL_RANGE = /^SINCE (?:today UNTIL now|\d{4}-\d{2}-\d{2} UNTIL \d{4}-\d{2}-\d{2})$/;
const QL_COMPARE = /^(?:COMPARE TO (previous_period|previous_year|previous_year_match_day_of_week))?$/;

/**
 * `toDate`: a multi-day period ending today, sent as whole days ("SINCE <from> UNTIL <today>"). Verified live
 * (2026-11-13): there the comparison column holds the FULL previous days while percent_change is ShopifyQL's
 * period-to-date comparison — so `previous` is derived from the percent change to match the delta (and the
 * cross-store totals, which recompute the change from summed `previous` values, aren't skewed).
 */
function metric(row: QlRow | undefined, column: string, ref: string | null, toDate = false): Metric {
  const value = num(row, column);
  if (!ref) return { value, previous: null, change: null };
  let previous = num(row, ql.comparison(column, ref));
  const pct = num(row, ql.percentChange(column, ref)); // percent units, relative change
  const change = pct != null ? pct / 100 : value != null && previous != null ? percentChange(value, previous) : null;
  // Only for a positive base (the percent-change sign convention for negative values is unverified).
  if (toDate && pct != null && pct > -100 && value != null && value !== 0 && previous != null && previous > 0) {
    previous = value / (1 + pct / 100);
  }
  return { value, previous, change };
}

function failure(r: QlResult): KpiFailure | null {
  return r.ok ? null : { code: r.code ?? null, message: r.error };
}

/**
 * Sales + human sessions for one store and one period (args come from `resolveRange`).
 * `from`/`to` are part of the cache key so "SINCE today UNTIL now" never crosses midnight.
 * ShopifyQL refusals are reported per dataset (salesError / sessionsError) inside an ok result;
 * `ok: false` only for invalid arguments or an unexpected failure.
 */
export async function getStoreKpis(
  storeId: string,
  from: string,
  to: string,
  qlRange: string,
  qlCompare: string,
  includesToday: boolean,
): Promise<DataResult<StoreKpis>> {
  "use cache";
  cacheTag(`store:${storeId}`, `kpis:${storeId}`);
  const cmp = QL_COMPARE.exec(qlCompare);
  if (!isValidYmd(from) || !isValidYmd(to) || !QL_RANGE.test(qlRange) || !cmp) {
    cacheLife("shopifyError");
    return { ok: false, error: { code: "invalid_range", message: "Invalid KPI period" } };
  }
  let kpis: StoreKpis;
  try {
    const toDate = includesToday && from < to; // whole days up to today (a single "today" uses UNTIL now)
    kpis = await storeKpis(storeId, qlRange, qlCompare, cmp[1] ?? null, toDate);
  } catch (e) {
    cacheLife("shopifyError");
    return { ok: false, error: toDataError(e) };
  }
  // Failures are cached briefly (a refused scope must not hammer Shopify, a throttle must recover fast).
  if (kpis.salesError || kpis.sessionsError) cacheLife("shopifyError");
  else if (includesToday) cacheLife("shopifyLive");
  else cacheLife("shopifyReport");
  return { ok: true, data: kpis };
}

async function storeKpis(storeId: string, qlRange: string, qlCompare: string, ref: string | null, toDate: boolean): Promise<StoreKpis> {
  // PERCENT_CHANGE without COMPARE TO is silently ignored by ShopifyQL — only add it with a comparison.
  const tail = ref ? ` WITH PERCENT_CHANGE ${qlRange} ${qlCompare}` : ` ${qlRange}`;
  const res = await runShopifyQL(storeId, {
    sales: `FROM sales SHOW total_sales, orders, average_order_value${tail}`,
    sessions: `FROM sessions SHOW sessions, conversion_rate, sessions_that_completed_checkout WHERE human_or_bot_session = 'human'${tail}`,
  });

  const salesRow = res.sales.ok ? res.sales.table.rows[0] : undefined;
  const sessionsRow = res.sessions.ok ? res.sessions.table.rows[0] : undefined;

  return {
    source: "shopifyql",
    totalSales: res.sales.ok ? metric(salesRow, "total_sales", ref, toDate) : null,
    orders: res.sales.ok ? metric(salesRow, "orders", ref, toDate) : null,
    aov: res.sales.ok ? metric(salesRow, "average_order_value", ref, toDate) : null,
    sessions: res.sessions.ok ? metric(sessionsRow, "sessions", ref, toDate) : null,
    checkouts: res.sessions.ok ? metric(sessionsRow, "sessions_that_completed_checkout", ref, toDate) : null,
    conversion: res.sessions.ok ? metric(sessionsRow, "conversion_rate", ref, toDate) : null,
    salesError: failure(res.sales),
    sessionsError: failure(res.sessions),
    ordersPrecision: null,
    ordersFromApi: false,
  };
}

/* ------------------------------------------------------------------ Admin API fallback */

const ORDERS_COUNT_QUERY = /* GraphQL */ `
  query StoreOrdersCount($current: String!, $previous: String!, $withPrevious: Boolean!) {
    current: ordersCount(query: $current, limit: null) { count precision }
    previous: ordersCount(query: $previous, limit: null) @include(if: $withPrevious) { count precision }
  }
`;

type CountData = {
  current: { count: number; precision: "EXACT" | "AT_LEAST" } | null;
  previous?: { count: number; precision: "EXACT" | "AT_LEAST" } | null;
};

function isoNoMillis(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * Order counts for the period (and the comparison period) with the Admin API — used when the store
 * has no read_reports or ShopifyQL is refused. When the period runs to today, the comparison period
 * is cut at the same elapsed time ("period to date"), like ShopifyQL's PERCENT_CHANGE.
 */
export async function getOrdersCountKpis(
  storeId: string,
  timeZone: string,
  from: string,
  to: string,
  compareFrom: string | null,
  compareTo: string | null,
  includesToday: boolean,
): Promise<DataResult<StoreKpis>> {
  "use cache";
  cacheTag(`store:${storeId}`, `kpis:${storeId}`);
  if (!isValidYmd(from) || !isValidYmd(to)) {
    cacheLife("shopifyError");
    return { ok: false, error: { code: "invalid_range", message: "Invalid KPI period" } };
  }
  let kpis: StoreKpis;
  try {
    kpis = await countKpis(storeId, timeZone, from, to, compareFrom, compareTo, includesToday);
  } catch (e) {
    cacheLife("shopifyError");
    return { ok: false, error: toDataError(e) };
  }
  if (includesToday) cacheLife("shopifyLive");
  else cacheLife("shopifyReport");
  return { ok: true, data: kpis };
}

async function countKpis(
  storeId: string,
  timeZone: string,
  from: string,
  to: string,
  compareFrom: string | null,
  compareTo: string | null,
  includesToday: boolean,
): Promise<StoreKpis> {
  const withPrevious = isValidYmd(compareFrom) && isValidYmd(compareTo);

  const range = (start: string, endExclusive: string) => `created_at:>='${start}' created_at:<'${endExclusive}' test:false`;
  const current = range(zonedDayStartISO(from, timeZone), zonedDayStartISO(addDays(to, 1), timeZone));
  let previous = "";
  if (withPrevious) {
    let end = zonedDayStartISO(addDays(compareTo, 1), timeZone);
    if (includesToday) {
      const elapsed = Math.max(0, Date.now() - Date.parse(zonedDayStartISO(to, timeZone)));
      end = isoNoMillis(Date.parse(zonedDayStartISO(compareTo, timeZone)) + elapsed);
    }
    previous = range(zonedDayStartISO(compareFrom, timeZone), end);
  }

  const { data } = await adminGraphql<CountData>(storeId, ORDERS_COUNT_QUERY, { current, previous, withPrevious });
  const value = data.current?.count ?? null;
  const prev = withPrevious ? (data.previous?.count ?? null) : null;
  return {
    source: "orders_api",
    totalSales: null,
    orders: { value, previous: prev, change: value != null && prev != null ? percentChange(value, prev) : null },
    aov: null,
    sessions: null,
    checkouts: null,
    conversion: null,
    salesError: null,
    sessionsError: null,
    ordersPrecision: data.current?.precision ?? null,
    ordersFromApi: true,
  };
}

/* ------------------------------------------------------------------ per-request loaders */

/** Store status, de-duplicated per request (rows, totals and the date control all need it). */
export const loadStatus = cache((storeId: string): Promise<StoreStatus> => getStoreStatus(storeId));

export type StoreOverview =
  | { ok: false; status: Extract<StoreStatus, { ok: false }> }
  | {
      ok: true;
      status: Extract<StoreStatus, { ok: true }>;
      range: ResolvedRange;
      kpis: StoreKpis | null;
      error: KpiFailure | null;
    };


/**
 * Everything one row needs. Wrapped in React.cache with primitive args so the row and the
 * totals footer share one evaluation per request. The range is resolved in the STORE's time zone.
 */
export const loadStoreOverview = cache(
  async (storeId: string, range: string, from: string, to: string, compare: string): Promise<StoreOverview> => {
    const status = await loadStatus(storeId);
    if (!status.ok) return { ok: false, status };
    await io();
    const r = resolveRange(
      { range: range || undefined, from: from || undefined, to: to || undefined, compare: compare || undefined },
      status.shop.ianaTimezone,
      new Date(),
      HOME_DEFAULTS,
    );
    const countArgs = [storeId, status.shop.ianaTimezone, r.from, r.to, r.compareFrom, r.compareTo, r.includesToday] as const;
    if (!status.features.reports) {
      const counted = await getOrdersCountKpis(...countArgs);
      return counted.ok
        ? { ok: true, status, range: r, kpis: counted.data, error: null }
        : { ok: true, status, range: r, kpis: null, error: counted.error };
    }
    const res = await getStoreKpis(storeId, r.from, r.to, r.qlRange, r.qlCompare, r.includesToday);
    if (!res.ok) return { ok: true, status, range: r, kpis: null, error: res.error };
    let kpis = res.data;
    if (kpis.salesError) {
      // ShopifyQL refused (e.g. protected customer data Level 2 on Basic) → still show the order count.
      const counted = await getOrdersCountKpis(...countArgs);
      if (counted.ok) kpis = { ...kpis, orders: counted.data.orders, ordersPrecision: counted.data.ordersPrecision, ordersFromApi: true };
    }
    return { ok: true, status, range: r, kpis, error: null };
  },
);

/* ------------------------------------------------------------------ totals */

export type TotalCell = { metric: Metric | null; partial: boolean };

export type CurrencyTotals = {
  currency: string;
  stores: number;
  totalSales: TotalCell;
  orders: TotalCell;
  aov: TotalCell;
  sessions: TotalCell;
  conversion: TotalCell;
};

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0);
}

function sumCell(items: (Metric | null | undefined)[]): TotalCell {
  const present = items.filter((m): m is Metric => m != null && m.value != null);
  if (!present.length) return { metric: null, partial: items.length > 0 };
  const value = sum(present.map((m) => m.value as number));
  const previous = present.every((m) => m.previous != null) ? sum(present.map((m) => m.previous as number)) : null;
  return {
    metric: { value, previous, change: previous != null ? percentChange(value, previous) : null },
    partial: present.length < items.length,
  };
}

/** Σnumerator / Σdenominator for the current and the comparison period. */
function ratioCell(pairs: { num: Metric | null; den: Metric | null }[], total: number): TotalCell {
  const ok = pairs.filter((p) => p.num?.value != null && p.den?.value != null);
  if (!ok.length) return { metric: null, partial: total > 0 };
  const n = sum(ok.map((p) => p.num!.value!));
  const d = sum(ok.map((p) => p.den!.value!));
  const prevOk = ok.every((p) => p.num!.previous != null && p.den!.previous != null);
  const pn = prevOk ? sum(ok.map((p) => p.num!.previous!)) : 0;
  const pd = prevOk ? sum(ok.map((p) => p.den!.previous!)) : 0;
  const value = d > 0 ? n / d : null;
  const previous = prevOk && pd > 0 ? pn / pd : null;
  return {
    metric: { value, previous, change: value != null && previous != null ? percentChange(value, previous) : null },
    partial: ok.length < total,
  };
}

/** Multiply a ratio metric by its weight metric (AOV × orders = net order value) for weighted averages. */
function weighted(rate: Metric | null, weight: Metric | null): Metric | null {
  if (!rate || !weight) return null;
  return {
    value: rate.value != null && weight.value != null ? rate.value * weight.value : weight.value === 0 ? 0 : null,
    previous: rate.previous != null && weight.previous != null ? rate.previous * weight.previous : weight.previous === 0 ? 0 : null,
    change: null,
  };
}

/**
 * Cross-store totals, one group per currency (amounts in different currencies are never added).
 * Ratios are recomputed from their parts (analytics.md §6):
 *   AOV = Σ(AOV_i × orders_i) / Σorders_i  (= Σ(gross − discounts) / Σorders)
 *   conversion = Σsessions_that_completed_checkout / Σsessions
 * Only groups with 2+ ready stores get a row (a single store's total is its own row).
 */
export function totalsByCurrency(overviews: StoreOverview[]): CurrencyTotals[] {
  const groups = new Map<string, Extract<StoreOverview, { ok: true }>[]>();
  for (const o of overviews) {
    if (!o.ok) continue;
    const c = o.status.shop.currencyCode;
    groups.set(c, [...(groups.get(c) ?? []), o]);
  }
  const out: CurrencyTotals[] = [];
  for (const [currency, items] of groups) {
    if (items.length < 2) continue;
    const k = items.map((o) => o.kpis);
    const qlOrders = k.map((x) => (x && x.source === "shopifyql" && !x.ordersFromApi ? x.orders : null));
    out.push({
      currency,
      stores: items.length,
      totalSales: sumCell(k.map((x) => x?.totalSales)),
      orders: sumCell(k.map((x) => x?.orders)),
      aov: ratioCell(
        k.map((x, i) => ({ num: weighted(x?.aov ?? null, qlOrders[i]), den: qlOrders[i] })),
        items.length,
      ),
      sessions: sumCell(k.map((x) => x?.sessions)),
      conversion: ratioCell(
        k.map((x) => ({ num: x?.checkouts ?? null, den: x?.sessions ?? null })),
        items.length,
      ),
    });
  }
  return out.sort((a, b) => b.stores - a.stores || a.currency.localeCompare(b.currency));
}
