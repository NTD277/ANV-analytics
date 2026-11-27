import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { cache } from "react";
import {
  addDays,
  COMPARE_PRESETS,
  eachDay,
  isValidYmd,
  todayInZone,
  zonedDayStartISO,
  type ComparePreset,
  type Granularity,
  type ResolvedRange,
} from "@/lib/date-range";
import { settle, toDataError, type DataResult } from "./result";
import { num, ql, runShopifyQL, type QlTable } from "./shopifyql";

/**
 * Analytics overview (Shopify admin → Analytics) powered by ShopifyQL.
 *
 * Every card = one cached function (`'use cache'`, cacheLife shopifyReport — 5 min for a range that includes today,
 * see SHOPIFY_TODAY — tags store:<id> + analytics:<id>)
 * whose ShopifyQL string is built from a normalized, primitive-only `QlRangeArgs`. The query strings match
 * the ones validated live against API 2026-10 (see the final report). Results are parsed by COLUMN NAME into
 * plain JSON. Failures are RETURNED as { ok: false, error: { code, message } } (cached briefly with
 * "shopifyError") — an Error thrown out of a cache scope would lose its code and, in production, its message.
 *
 * `get*` exports are React.cache-wrapped so cards that share a query (KPI tiles, charts, banner) dedupe
 * within one request — pass the SAME `qr` object to all of them.
 */

export const GRANULARITIES: readonly Granularity[] = ["hour", "day", "week", "month"];

export type QlRangeArgs = {
  from: string;
  to: string;
  compareFrom: string | null;
  compareTo: string | null;
  /** "SINCE <from> UNTIL <to>" or "SINCE today UNTIL now". */
  qlRange: string;
  compare: ComparePreset;
  granularity: Granularity;
  timeZone: string;
  /** The range ends today (shop timezone): its numbers still move, so it is cached for 5 min, not 15 (SHOPIFY_TODAY). */
  includesToday: boolean;
};

/** Granularities that keep the bucket count reasonable for a range of `days` days. */
export function allowedGranularities(days: number, auto: Granularity): Granularity[] {
  const ok = new Set<Granularity>([auto]);
  if (days <= 7) ok.add("hour");
  if (days <= 400) ok.add("day");
  if (days >= 14) ok.add("week");
  if (days >= 60) ok.add("month");
  return GRANULARITIES.filter((g) => ok.has(g));
}

/** Normalize the resolved range + optional ?granularity= into cache-key-safe primitives. */
export function analyticsRange(range: ResolvedRange, timeZone: string, granularityParam?: string): QlRangeArgs {
  const allowed = allowedGranularities(range.days, range.granularity);
  const granularity = allowed.find((g) => g === granularityParam) ?? range.granularity;
  return {
    from: range.from,
    to: range.to,
    compareFrom: range.compareFrom,
    compareTo: range.compareTo,
    qlRange: range.qlRange,
    compare: range.compare,
    granularity,
    timeZone,
    includesToday: range.includesToday,
  };
}

const QL_RANGE = /^SINCE (today UNTIL now|\d{4}-\d{2}-\d{2} UNTIL \d{4}-\d{2}-\d{2})$/;

function validArgs(qr: QlRangeArgs): boolean {
  return (
    QL_RANGE.test(qr.qlRange) &&
    isValidYmd(qr.from) &&
    isValidYmd(qr.to) &&
    (COMPARE_PRESETS as readonly string[]).includes(qr.compare) &&
    GRANULARITIES.includes(qr.granularity) &&
    typeof qr.includesToday === "boolean"
  );
}

const refOf = (qr: QlRangeArgs) => (qr.compare === "none" ? null : qr.compare);
const compareClause = (qr: QlRangeArgs) => (qr.compare === "none" ? "" : ` COMPARE TO ${qr.compare}`);
function withClause(qr: QlRangeArgs, totals: boolean): string {
  const mods = [totals ? "TOTALS" : null, qr.compare === "none" ? null : "PERCENT_CHANGE"].filter(Boolean);
  return mods.length ? ` WITH ${mods.join(", ")}` : "";
}
/** Bot sessions are excluded like in the Shopify admin. */
const HUMAN = "WHERE human_or_bot_session = 'human'";

/* ------------------------------------------------------------------ query strings */

export const SALES_SERIES_METRICS = [
  "total_sales",
  "gross_sales",
  "orders",
  "average_order_value",
  "customers",
  "new_customers",
  "returning_customers",
  "returning_customer_rate",
] as const;
export const FULFILLMENT_SERIES_METRICS = ["orders_fulfilled"] as const;
export const SESSIONS_SERIES_METRICS = [
  "sessions",
  "sessions_with_cart_additions",
  "sessions_that_reached_checkout",
  "sessions_that_completed_checkout",
  "conversion_rate",
] as const;
export const BREAKDOWN_METRICS = [
  "gross_sales",
  "discounts",
  "sales_reversals",
  "net_sales",
  "shipping_charges",
  "duties",
  "additional_fees",
  "taxes",
  "total_sales",
] as const;

const series = (from: string, metrics: readonly string[], qr: QlRangeArgs, where = "") =>
  `FROM ${from} SHOW ${metrics.join(", ")}${where ? ` ${where}` : ""} TIMESERIES ${qr.granularity}${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY ${qr.granularity} ASC`;

export const analyticsQueries = {
  salesSeries: (qr: QlRangeArgs) => series("sales", SALES_SERIES_METRICS, qr),
  fulfillmentSeries: (qr: QlRangeArgs) => series("fulfillments", FULFILLMENT_SERIES_METRICS, qr),
  sessionsSeries: (qr: QlRangeArgs) => series("sessions", SESSIONS_SERIES_METRICS, qr, HUMAN),
  salesBreakdown: (qr: QlRangeArgs) => `FROM sales SHOW ${BREAKDOWN_METRICS.join(", ")}${withClause(qr, false)} ${qr.qlRange}${compareClause(qr)}`,
  salesByChannel: (qr: QlRangeArgs) =>
    `FROM sales SHOW total_sales, orders GROUP BY sales_channel${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY total_sales DESC LIMIT 10`,
  // TOP 8 (+ "Other"): the card sits next to "Sales attributed to marketing" (10 table rows); with 10 bars it ran
  // ~150 px longer and left a hole under its neighbour.
  salesByProduct: (qr: QlRangeArgs) =>
    `FROM sales SHOW total_sales GROUP BY TOP 8 product_title${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY total_sales DESC`,
  sessionsByDevice: (qr: QlRangeArgs) =>
    `FROM sessions SHOW sessions ${HUMAN} GROUP BY session_device_type${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY sessions DESC LIMIT 10`,
  sessionsByCountry: (qr: QlRangeArgs) =>
    `FROM sessions SHOW sessions ${HUMAN} GROUP BY session_country${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY sessions DESC LIMIT 10`,
  sessionsByLandingPage: (qr: QlRangeArgs) =>
    `FROM sessions SHOW sessions, conversion_rate ${HUMAN} GROUP BY TOP 10 landing_page_path ${qr.qlRange} ORDER BY sessions DESC`,
  sessionsByReferrer: (qr: QlRangeArgs) =>
    `FROM sessions SHOW sessions ${HUMAN} GROUP BY referrer_source, referrer_name${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY sessions DESC LIMIT 10`,
  salesBySocialReferrer: (qr: QlRangeArgs) =>
    `FROM sales SHOW total_sales, orders WHERE order_referrer_source = 'social' GROUP BY order_referrer_name${withClause(qr, true)} ${qr.qlRange}${compareClause(qr)} ORDER BY total_sales DESC LIMIT 10`,
  attributedSales: (qr: QlRangeArgs) =>
    `FROM sales SHOW net_sales, total_sales, orders GROUP BY referring_channel WITH LAST_NON_DIRECT_CLICK_ATTRIBUTION ${qr.qlRange} ORDER BY total_sales__last_non_direct_click DESC LIMIT 10`,
};

/* ------------------------------------------------------------------ result shapes (plain JSON) */

export type MetricSeries = {
  values: (number | null)[];
  comparison: (number | null)[] | null;
  total: number | null;
  comparisonTotal: number | null;
  /** Relative change as a fraction (ShopifyQL percent_change / 100). */
  change: number | null;
};

export type SeriesData = {
  granularity: Granularity;
  /** Bucket keys: shop-local dates (day/week/month) or UTC instants (hour). */
  buckets: string[];
  /** Matched comparison bucket per index (comparison_<g>__<ref>), null without comparison. */
  comparisonBuckets: (string | null)[] | null;
  metrics: Record<string, MetricSeries>;
  warnings: string[];
  fetchedAt: string;
};

export type BreakdownRow = {
  dims: Record<string, string | null>;
  /** TOP-N "Other" remainder row. */
  other: boolean;
  values: Record<string, number | null>;
  comparison: Record<string, number | null> | null;
  change: Record<string, number | null> | null;
};

export type BreakdownData = {
  rows: BreakdownRow[];
  totals: Record<string, number | null> | null;
  comparisonTotals: Record<string, number | null> | null;
  totalChange: Record<string, number | null> | null;
  warnings: string[];
  fetchedAt: string;
};

/* ------------------------------------------------------------------ parsing */

const pct = (v: number | null) => (v == null ? null : v / 100);

function relChange(cur: number | null, prev: number | null): number | null {
  if (cur == null || prev == null || prev === 0) return null;
  return (cur - prev) / Math.abs(prev);
}

/** Bucket keys for an empty result (the API zero-fills TIMESERIES, so this is only a fallback). */
function expectedBuckets(from: string, to: string, g: Granularity, timeZone: string): string[] {
  const days = eachDay(from, to);
  if (g === "day") return days;
  if (g === "hour") {
    return days.flatMap((d) => {
      const start = Date.parse(zonedDayStartISO(d, timeZone));
      return Array.from({ length: 24 }, (_, h) => new Date(start + h * 3_600_000).toISOString().replace(/\.\d{3}Z$/, "Z"));
    });
  }
  const keys = days.map((d) => {
    if (g === "month") return `${d.slice(0, 7)}-01`;
    const dow = (new Date(`${d}T00:00:00Z`).getUTCDay() + 6) % 7;
    return addDays(d, -dow);
  });
  return [...new Set(keys)];
}

function parseSeries(table: QlTable, qr: QlRangeArgs, metrics: readonly string[]): SeriesData {
  const g = qr.granularity;
  const ref = refOf(qr);
  const rows = table.rows;
  const first = rows[0];
  const buckets = rows.length ? rows.map((r) => r[g] ?? "") : expectedBuckets(qr.from, qr.to, g, qr.timeZone);
  let comparisonBuckets: (string | null)[] | null = null;
  if (ref) {
    comparisonBuckets = rows.length
      ? rows.map((r) => r[ql.comparisonTime(g, ref)] ?? null)
      : qr.compareFrom && qr.compareTo
        ? expectedBuckets(qr.compareFrom, qr.compareTo, g, qr.timeZone)
        : buckets.map(() => null);
  }
  // A multi-day range ending today is sent as "SINCE <from> UNTIL <today>" (whole days), so an hourly
  // series comes back zero-filled up to midnight. Hours that haven't started have no data, not 0: null
  // them so the current line stops at now while the comparison keeps its full period (Shopify admin style).
  // Not "UNTIL now": verified live (2026-11-13) that `SINCE <date> UNTIL now … COMPARE TO previous_period`
  // compares against the exact duration right before the range (Mon 00:00 ↔ Wed 18:00), not whole days.
  const now = Date.now();
  const notStarted = buckets.map((b) => g === "hour" && Date.parse(b) > now);
  // Same whole-day range: the comparison totals cover the FULL previous days while percent_change is
  // ShopifyQL's period-to-date comparison (verified live) → derive the shown previous total from the
  // change so the two agree. Positive bases only (percent sign convention for negatives is unverified).
  const toDate = qr.from < qr.to && qr.to === todayInZone(qr.timeZone, new Date(now));
  const out: Record<string, MetricSeries> = {};
  for (const m of metrics) {
    const values = (rows.length ? rows.map((r) => num(r, m)) : buckets.map(() => 0)).map((v, i) => (notStarted[i] ? null : v));
    const comparison = ref ? (rows.length ? rows.map((r) => num(r, ql.comparison(m, ref))) : buckets.map(() => 0)) : null;
    const total = num(first, ql.totals(m));
    let comparisonTotal = ref ? num(first, ql.comparisonTotals(m, ref)) : null;
    const pc = ref ? pct(num(first, ql.percentChangeTotals(m, ref))) : null;
    if (toDate && pc != null && pc > -1 && total != null && total !== 0 && comparisonTotal != null && comparisonTotal > 0) {
      comparisonTotal = total / (1 + pc);
    }
    out[m] = { values, comparison, total, comparisonTotal, change: pc ?? (ref ? relChange(total, comparisonTotal) : null) };
  }
  return { granularity: g, buckets, comparisonBuckets, metrics: out, warnings: table.warnings, fetchedAt: new Date().toISOString() };
}

function parseBreakdown(table: QlTable, ref: string | null, dims: readonly string[], metrics: readonly string[]): BreakdownData {
  const has = new Set(table.columns.map((c) => c.name));
  const first = table.rows[0];
  const pick = (row: (typeof table.rows)[number] | undefined, name: (m: string) => string) =>
    Object.fromEntries(metrics.map((m) => [m, num(row, name(m))]));
  const rows: BreakdownRow[] = table.rows.map((row, i) => ({
    dims: Object.fromEntries(dims.map((d) => [d, row[d] ?? null])),
    other: table.remainderRows.includes(i),
    values: pick(row, (m) => m),
    comparison: ref ? pick(row, (m) => ql.comparison(m, ref)) : null,
    change: ref ? Object.fromEntries(metrics.map((m) => [m, pct(num(row, ql.percentChange(m, ref)))])) : null,
  }));
  const hasTotals = metrics.some((m) => has.has(ql.totals(m)));
  return {
    rows,
    totals: hasTotals ? pick(first, ql.totals) : null,
    comparisonTotals: hasTotals && ref ? pick(first, (m) => ql.comparisonTotals(m, ref)) : null,
    totalChange: hasTotals && ref ? Object.fromEntries(metrics.map((m) => [m, pct(num(first, ql.percentChangeTotals(m, ref)))])) : null,
    warnings: table.warnings,
    fetchedAt: new Date().toISOString(),
  };
}

/** Single-row query without GROUP BY / TIMESERIES (breakdown): values, comparison and change per metric. */
export type TotalsData = {
  values: Record<string, number | null>;
  comparison: Record<string, number | null> | null;
  change: Record<string, number | null> | null;
  warnings: string[];
  fetchedAt: string;
};

function parseTotals(table: QlTable, ref: string | null, metrics: readonly string[]): TotalsData {
  const row = table.rows[0];
  return {
    values: Object.fromEntries(metrics.map((m) => [m, num(row, m)])),
    comparison: ref ? Object.fromEntries(metrics.map((m) => [m, num(row, ql.comparison(m, ref))])) : null,
    change: ref ? Object.fromEntries(metrics.map((m) => [m, pct(num(row, ql.percentChange(m, ref)))])) : null,
    warnings: table.warnings,
    fetchedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ fetching */

/**
 * Lifetime of a range that includes today. Home and the Orders strip refresh "today" every 60 s (shopifyLive), but
 * one Analytics view is about 12 ShopifyQL queries, and at 60 s every open "today" tab would send that each minute
 * to a store that already gets throttled. 5 min keeps Analytics at most 5 min behind them (the page shows its age).
 */
const SHOPIFY_TODAY = { stale: 60, revalidate: 300, expire: 900 } as const;

/**
 * Run one ShopifyQL query and parse it. Never throws: query errors (parse errors, refused scope, PCD …)
 * and transport errors become DataError. Must be called from inside a 'use cache' scope (sets cacheLife).
 * `priority`: the series behind the KPI tiles (above the fold) jump the store's ShopifyQL queue (see runShopifyQL).
 */
async function load<T>(storeId: string, qr: QlRangeArgs, query: string, parse: (table: QlTable) => T, priority = false): Promise<DataResult<T>> {
  let result: DataResult<T>;
  try {
    if (!validArgs(qr)) {
      result = { ok: false, error: { code: "invalid_range", message: "Invalid analytics range" } };
    } else {
      const { q } = await runShopifyQL(storeId, { q: query }, { priority });
      result = q.ok ? { ok: true, data: parse(q.table) } : { ok: false, error: { code: q.code ?? "graphql_error", message: q.error } };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  if (result.ok && qr.includesToday) {
    cacheLife(SHOPIFY_TODAY);
    return result;
  }
  return settle(result, "shopifyReport");
}

const tags = (storeId: string) => cacheTag(`store:${storeId}`, `analytics:${storeId}`);

export async function fetchSalesSeries(storeId: string, qr: QlRangeArgs): Promise<DataResult<SeriesData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.salesSeries(qr), (t) => parseSeries(t, qr, SALES_SERIES_METRICS), true);
}

export async function fetchFulfillmentSeries(storeId: string, qr: QlRangeArgs): Promise<DataResult<SeriesData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.fulfillmentSeries(qr), (t) => parseSeries(t, qr, FULFILLMENT_SERIES_METRICS), true);
}

export async function fetchSessionsSeries(storeId: string, qr: QlRangeArgs): Promise<DataResult<SeriesData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.sessionsSeries(qr), (t) => parseSeries(t, qr, SESSIONS_SERIES_METRICS), true);
}

export async function fetchSalesBreakdown(storeId: string, qr: QlRangeArgs): Promise<DataResult<TotalsData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.salesBreakdown(qr), (t) => parseTotals(t, refOf(qr), BREAKDOWN_METRICS));
}

export async function fetchSalesByChannel(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.salesByChannel(qr), (t) => parseBreakdown(t, refOf(qr), ["sales_channel"], ["total_sales", "orders"]));
}

export async function fetchSalesByProduct(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.salesByProduct(qr), (t) => parseBreakdown(t, refOf(qr), ["product_title"], ["total_sales"]));
}

export async function fetchSessionsByDevice(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.sessionsByDevice(qr), (t) => parseBreakdown(t, refOf(qr), ["session_device_type"], ["sessions"]));
}

export async function fetchSessionsByCountry(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.sessionsByCountry(qr), (t) => parseBreakdown(t, refOf(qr), ["session_country"], ["sessions"]));
}

export async function fetchSessionsByLandingPage(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.sessionsByLandingPage(qr), (t) =>
    parseBreakdown(t, null, ["landing_page_path"], ["sessions", "conversion_rate"]),
  );
}

export async function fetchSessionsByReferrer(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.sessionsByReferrer(qr), (t) =>
    parseBreakdown(t, refOf(qr), ["referrer_source", "referrer_name"], ["sessions"]),
  );
}

export async function fetchSalesBySocialReferrer(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.salesBySocialReferrer(qr), (t) =>
    parseBreakdown(t, refOf(qr), ["order_referrer_name"], ["total_sales", "orders"]),
  );
}

export const ATTRIBUTED_METRICS = ["net_sales__last_non_direct_click", "total_sales__last_non_direct_click", "orders__last_non_direct_click"] as const;

export async function fetchAttributedSales(storeId: string, qr: QlRangeArgs): Promise<DataResult<BreakdownData>> {
  "use cache";
  tags(storeId);
  return load(storeId, qr, analyticsQueries.attributedSales(qr), (t) => parseBreakdown(t, null, ["referring_channel"], ATTRIBUTED_METRICS));
}

/* Request-level dedupe (same storeId + same qr object → one promise per request). */
export const getSalesSeries = cache(fetchSalesSeries);
export const getFulfillmentSeries = cache(fetchFulfillmentSeries);
export const getSessionsSeries = cache(fetchSessionsSeries);
export const getSalesBreakdown = cache(fetchSalesBreakdown);
export const getSalesByChannel = cache(fetchSalesByChannel);
export const getSalesByProduct = cache(fetchSalesByProduct);
export const getSessionsByDevice = cache(fetchSessionsByDevice);
export const getSessionsByCountry = cache(fetchSessionsByCountry);
export const getSessionsByLandingPage = cache(fetchSessionsByLandingPage);
export const getSessionsByReferrer = cache(fetchSessionsByReferrer);
export const getSalesBySocialReferrer = cache(fetchSalesBySocialReferrer);
export const getAttributedSales = cache(fetchAttributedSales);
