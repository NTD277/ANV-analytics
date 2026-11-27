import "server-only";
import { cacheLife, cacheTag, io } from "next/cache";
import { cache } from "react";
import {
  addDays,
  isValidYmd,
  resolveRange,
  todayInZone,
  zonedDayStartISO,
  type ComparePreset,
  type RangePreset,
  type ResolvedRange,
} from "@/lib/date-range";
import { percentChange } from "@/lib/format";
import { adminGraphql, ShopifyError } from "./client";
import { DISPUTE_SEARCH, STALE_UNFULFILLED_DAYS, staleUnfulfilledSearch, VIEW_QUERIES } from "./orders";
import { cacheFailure, settle, toDataError, type DataResult } from "./result";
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
  /**
   * When this cache entry was filled (ISO; home's "Cập nhật 3 phút trước"). Optional: entries cached before the field
   * existed lack it.
   */
  fetchedAt?: string;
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
    cacheFailure("invalid_range");
    return { ok: false, error: { code: "invalid_range", message: "Invalid KPI period" } };
  }
  let kpis: StoreKpis;
  try {
    const toDate = includesToday && from < to; // whole days up to today (a single "today" uses UNTIL now)
    kpis = await storeKpis(storeId, qlRange, qlCompare, cmp[1] ?? null, toDate);
  } catch (e) {
    const error = toDataError(e);
    cacheFailure(error.code);
    return { ok: false, error };
  }
  // A failed dataset is cached by its kind (cacheFailure): a throttle for 5 s, a refused scope for 5 min. The other
  // dataset's figures keep their own lifetime too: Next keeps the shortest, so "today" never outlives shopifyLive
  // just because the other half was refused.
  if (kpis.salesError) cacheFailure(kpis.salesError.code ?? "");
  if (kpis.sessionsError) cacheFailure(kpis.sessionsError.code ?? "");
  if (includesToday) cacheLife("shopifyLive");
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
    fetchedAt: new Date().toISOString(),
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
    cacheFailure("invalid_range");
    return { ok: false, error: { code: "invalid_range", message: "Invalid KPI period" } };
  }
  let kpis: StoreKpis;
  try {
    kpis = await countKpis(storeId, timeZone, from, to, compareFrom, compareTo, includesToday);
  } catch (e) {
    const error = toDataError(e);
    cacheFailure(error.code);
    return { ok: false, error };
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
    fetchedAt: new Date().toISOString(),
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

/* ------------------------------------------------------------------ needs attention ("Cần xử lý") */

/**
 * Paid orders still (partly) unshipped this many calendar days after they were placed are "late": the Orders page's
 * own definition (STALE_UNFULFILLED_DAYS, staleUnfulfilledSearch), so the chip and the Unfulfilled tab's banner count
 * the same orders.
 */
export const STALE_FULFILLMENT_DAYS = STALE_UNFULFILLED_DAYS;
/** Window of the dispute rate. Without read_all_orders Shopify only shows the last 60 days, so that window is used. */
export const DISPUTE_RATE_DAYS = 90;
const DISPUTE_RATE_DAYS_NO_HISTORY = 60;

/** The dispute rate's window for a store with (or without) read_all_orders. */
export function disputeRateDays(allOrders: boolean): number {
  return allOrders ? DISPUTE_RATE_DAYS : DISPUTE_RATE_DAYS_NO_HISTORY;
}

/**
 * Dispute rate thresholds (disputed orders / orders placed in the window). Card networks start monitoring a merchant
 * around 0.65–1 %, so amber from 0.5 % leaves room to react and red from 1 %. Home and the Analytics tile both colour
 * the rate with these (disputeRateTone). Team-adjustable.
 */
export const DISPUTE_RATE_AMBER = 0.005;
export const DISPUTE_RATE_RED = 0.01;

/**
 * Order searches behind the chips. The home page links each chip to the orders list with the same filter, so the
 * count and the list agree: open disputes = the Orders "Tranh chấp" tab's search; late orders = the Unfulfilled view
 * (`status:open fulfillment_status:unshipped,partial`, Shopify's own saved search) + payment Paid + created before the
 * cut-off day (staleUnfulfilledSearch, the Unfulfilled tab's banner).
 */
export const OPEN_DISPUTES_SEARCH = VIEW_QUERIES.disputes;
export const STALE_PAYMENT_FILTERS = ["paid"] as const;
/**
 * The rate's numerator: an order with a chargeback in ANY status — open (needs_response, under_review) or closed
 * (won, lost, accepted, charge_refunded). An accepted dispute is a lost one and counts toward the card networks'
 * ratio just the same. Built from the order page's status list (orders.ts DISPUTE_SEARCH), so they never diverge.
 * Only the rate widens: the open-disputes chip keeps OPEN_DISPUTES_SEARCH.
 */
const ANY_DISPUTE_SEARCH = `chargeback_status:${Object.values(DISPUTE_SEARCH).join(",")}`;

export type StoreAttention = {
  /** Orders with a chargeback waiting for the merchant's response or under review. */
  openDisputes: number;
  /** Paid orders not (fully) shipped, placed before `staleBefore`. */
  stale: number;
  /** First day NOT counted as late (shop-local "YYYY-MM-DD"): orders placed before it are late. */
  staleBefore: string;
  /** Shop-local day of the oldest late order (null when there is none). */
  staleOldest: string | null;
  /** Orders placed in the last `rateDays` days that were disputed (any chargeback status), and all orders placed then. */
  disputed: number;
  recentOrders: number;
  rateDays: number;
  /** disputed / recentOrders, null without orders in the window. */
  disputeRate: number | null;
  /** True when a count hit Shopify's count cap (shown as "N+"). */
  atLeast: boolean;
};

const ATTENTION_QUERY = /* GraphQL */ `
  query StoreAttention($disputes: String!, $stale: String!, $disputed: String!, $recent: String!) {
    disputes: ordersCount(query: $disputes, limit: null) { count precision }
    stale: ordersCount(query: $stale, limit: null) { count precision }
    disputed: ordersCount(query: $disputed, limit: null) { count precision }
    recent: ordersCount(query: $recent, limit: null) { count precision }
    oldestStale: orders(first: 1, query: $stale, sortKey: CREATED_AT) { nodes { createdAt } }
  }
`;

type Count = { count: number; precision: "EXACT" | "AT_LEAST" } | null;
type AttentionData = {
  disputes: Count;
  stale: Count;
  disputed: Count;
  recent: Count;
  oldestStale: { nodes: { createdAt: string }[] } | null;
};

/**
 * Open disputes, late orders and the dispute rate of one store: one Admin GraphQL request (four `ordersCount`
 * aliases + the oldest late order), read_orders only. Its own query, so a failure here never touches the KPIs.
 * `today` is the shop-local date (part of the cache key: the late cut-off and the rate window move at midnight).
 * Home's chips and the Analytics dispute-rate tile both read it through loadStoreAttention: one cache entry, so the
 * two pages always show the same rate for a store. The rate is a lower bound: disputes on the newest orders are
 * still arriving.
 */
export async function getStoreAttention(
  storeId: string,
  timeZone: string,
  today: string,
  allOrders: boolean,
): Promise<DataResult<StoreAttention>> {
  "use cache";
  cacheTag(`store:${storeId}`, `attention:${storeId}`);
  if (!isValidYmd(today)) {
    cacheFailure("invalid_range");
    return { ok: false, error: { code: "invalid_range", message: "Invalid day" } };
  }
  // staleUnfulfilledSearch counts orders placed before the start of this day (placed `today − days` or earlier)
  const staleBefore = addDays(today, -(STALE_FULFILLMENT_DAYS - 1));
  const rateDays = disputeRateDays(allOrders);
  // test orders never get a chargeback: left out of both counts
  const since = `created_at:>='${zonedDayStartISO(addDays(today, -rateDays), timeZone)}' test:false`;
  let result: DataResult<StoreAttention>;
  try {
    const { data, errors } = await adminGraphql<AttentionData>(storeId, ATTENTION_QUERY, {
      disputes: OPEN_DISPUTES_SEARCH,
      stale: staleUnfulfilledSearch(today, timeZone, STALE_FULFILLMENT_DAYS),
      disputed: `${ANY_DISPUTE_SEARCH} ${since}`,
      recent: since,
    });
    // A count Shopify refused must not read as 0 (only the oldest late order is optional: it just sets the link's start)
    if (!data.disputes || !data.stale || !data.disputed || !data.recent) {
      const code = errors[0]?.extensions?.code === "ACCESS_DENIED" ? "access_denied" : "graphql_error";
      throw new ShopifyError(code, errors[0]?.message ?? "ordersCount returned no count");
    }
    const disputed = data.disputed.count;
    const recentOrders = data.recent.count;
    const oldest = data.oldestStale?.nodes[0]?.createdAt;
    result = {
      ok: true,
      data: {
        openDisputes: data.disputes.count,
        stale: data.stale.count,
        staleBefore,
        staleOldest: oldest ? todayInZone(timeZone, new Date(oldest)) : null,
        disputed,
        recentOrders,
        rateDays,
        disputeRate: recentOrders > 0 ? disputed / recentOrders : null,
        atLeast: [data.disputes, data.stale, data.disputed, data.recent].some((c) => c?.precision === "AT_LEAST"),
      },
    };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/**
 * A store's attention counts, de-duplicated per request (its row and the totals share them; the Analytics
 * dispute-rate tile reads the same entry). Null for a store that isn't ready (its row already says so). Never waits
 * for the KPIs, and the KPIs never wait for it.
 */
export const loadStoreAttention = cache(async (storeId: string): Promise<DataResult<StoreAttention> | null> => {
  const status = await loadStatus(storeId);
  if (!status.ok) return null;
  await io();
  const today = todayInZone(status.shop.ianaTimezone, new Date());
  return getStoreAttention(storeId, status.shop.ianaTimezone, today, status.features.allOrders);
});

/**
 * Each promise's value, or undefined for one still pending after `waitMs` (or rejected). Resolves as soon as all
 * have answered. The late ones keep running: their rows share them through React.cache and stream in on their own.
 * For cross-store totals that must not wait for one stalled store (a throttled ShopifyQL request can take 12 s):
 * they render with the stores that answered and mark themselves partial.
 */
export function settledWithin<T>(promises: Promise<T>[], waitMs: number): Promise<(T | undefined)[]> {
  if (!promises.length) return Promise.resolve([]);
  return new Promise((resolve) => {
    const out: (T | undefined)[] = promises.map(() => undefined);
    let left = promises.length;
    const timer = setTimeout(() => resolve([...out]), waitMs);
    const settle = () => {
      if (--left === 0) {
        clearTimeout(timer);
        resolve([...out]);
      }
    };
    promises.forEach((p, i) =>
      p.then(
        (v) => {
          out[i] = v;
          settle();
        },
        () => settle(),
      ),
    );
  });
}

/** Disputed share of a window, as a tone: "critical" from DISPUTE_RATE_RED, "warning" from DISPUTE_RATE_AMBER. */
export function disputeRateTone(rate: number | null): "critical" | "warning" | null {
  if (rate == null) return null;
  if (rate >= DISPUTE_RATE_RED) return "critical";
  return rate >= DISPUTE_RATE_AMBER ? "warning" : null;
}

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
 * By default only groups with 2+ ready stores get a row (in the table, a single store's total is its own row);
 * `minStores = 1` keeps every currency (the KPI strip above the table).
 */
export function totalsByCurrency(overviews: StoreOverview[], minStores = 2): CurrencyTotals[] {
  const groups = new Map<string, ReadyOverview[]>();
  for (const o of overviews) {
    if (!o.ok) continue;
    const c = o.status.shop.currencyCode;
    groups.set(c, [...(groups.get(c) ?? []), o]);
  }
  const out: CurrencyTotals[] = [];
  for (const [currency, items] of groups) {
    if (items.length < minStores) continue;
    out.push(groupTotals(currency, items));
  }
  return out.sort((a, b) => b.stores - a.stores || a.currency.localeCompare(b.currency));
}

type ReadyOverview = Extract<StoreOverview, { ok: true }>;

function groupTotals(currency: string, items: ReadyOverview[]): CurrencyTotals {
  const k = items.map((o) => o.kpis);
  const qlOrders = k.map((x) => (x && x.source === "shopifyql" && !x.ordersFromApi ? x.orders : null));
  return {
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
  };
}

/**
 * Orders, sessions and conversion over EVERY ready store, whatever its currency: counts need no conversion, so the
 * KPI strip shows one figure for them (sales and AOV stay per currency, see totalsByCurrency).
 */
export function countTotals(overviews: StoreOverview[]): Pick<CurrencyTotals, "stores" | "orders" | "sessions" | "conversion"> {
  const { stores, orders, sessions, conversion } = groupTotals("", overviews.filter((o): o is ReadyOverview => o.ok));
  return { stores, orders, sessions, conversion };
}
