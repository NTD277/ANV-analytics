import "server-only";
import { cacheTag } from "next/cache";
import { todayInZone } from "@/lib/date-range";
import { adminGraphql, ShopifyError, type GraphqlError } from "./client";
import { settle, toDataError, type DataError, type DataResult } from "./result";
import {
  accountError,
  EMPTY_SEARCH,
  enrichTxnRows,
  fetchPendingPayoutDates,
  fetchTxnPage,
  txnSearchQuery,
  type Gql,
  type TxnRow,
  type TxnSearch,
} from "./transactions";

/**
 * Shopify Payments: account balance, payouts and balance transactions (Admin API 2026-10).
 *
 * Needs read_shopify_payments_accounts + read_shopify_payments_payouts (every path goes through
 * `shopifyPaymentsAccount`). Never request read_shopify_payments (approval-gated).
 *
 * Every read is a function-level `'use cache'` keyed by storeId + normalized primitive filters.
 * Failures are RETURNED (not thrown) as `{ ok: false, error: { code, message } }` and cached only
 * briefly ("shopifyError"), because an Error thrown out of a cache scope loses its `.code` when it
 * is serialized — the UI needs the code to explain what's wrong.
 */

/* ------------------------------------------------------------------ shared result helpers */

export { settle, toDataError, type DataError, type DataResult } from "./result";

export type PageInfo = {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
  endCursor: string | null;
};

/** Opaque cursor whitelist — bounds cache keys and rejects junk from the URL. */
export function cleanCursor(v: string | null | undefined): string | null {
  return typeof v === "string" && /^[A-Za-z0-9+/=_-]{1,512}$/.test(v) ? v : null;
}

/** first/after or last/before variables for a page of `size`. */
export function pageVars(size: number, after: string | null, before: string | null): Record<string, unknown> {
  if (before) return { last: size, before };
  return { first: size, after };
}

/** Rows per page on the payouts list (the pagination footer's "51–100" needs it). */
export const PAYOUTS_PAGE_SIZE = 50;
/** Rows per page on the order transactions pages (also the "Current page" export). */
export const TXN_PAGE_SIZE = 50;

export const emptyPageInfo: PageInfo = { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null };

const num = (v: string | number | null | undefined) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const round2 = (n: number) => Math.round(n * 100) / 100;

type RawMoney = { amount: string; currencyCode: string };

/** adminGraphql bound to one store, in the injectable shape used by lib/shopify/transactions.ts. */
function storeGql(storeId: string): Gql {
  return (query, variables) => adminGraphql(storeId, query, variables);
}

/* ------------------------------------------------------------------ account */

export type PayoutInterval = "DAILY" | "WEEKLY" | "MONTHLY" | "MANUAL";

export type PaymentsAccount = {
  activated: boolean;
  defaultCurrency: string;
  balance: { amount: number; currency: string }[];
  schedule: { interval: PayoutInterval; weeklyAnchor: string | null; monthlyAnchor: number | null } | null;
};

const ACCOUNT_QUERY = /* GraphQL */ `
  query PaymentsAccount {
    shopifyPaymentsAccount {
      activated
      defaultCurrency
      balance { amount currencyCode }
    }
  }
`;

/**
 * Separate query: on some accounts (e.g. Hong Kong) `payoutSchedule` fails with BAD_REQUEST "Field inside method
 * payout_schedule is not available for this account", which nulls the whole shopifyPaymentsAccount. Asked on its
 * own, its failure only hides the schedule line.
 */
const SCHEDULE_QUERY = /* GraphQL */ `
  query PayoutSchedule {
    shopifyPaymentsAccount {
      payoutSchedule { interval weeklyAnchor monthlyAnchor }
    }
  }
`;

type AccountData = {
  shopifyPaymentsAccount: { activated: boolean; defaultCurrency: string; balance: RawMoney[] } | null;
};

type ScheduleData = {
  shopifyPaymentsAccount: {
    payoutSchedule: { interval: PayoutInterval; weeklyAnchor: string | null; monthlyAnchor: number | null } | null;
  } | null;
};

export async function getPaymentsAccount(storeId: string): Promise<DataResult<PaymentsAccount>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  let result: DataResult<PaymentsAccount>;
  try {
    const [{ data, errors }, schedule] = await Promise.all([
      adminGraphql<AccountData>(storeId, ACCOUNT_QUERY),
      adminGraphql<ScheduleData>(storeId, SCHEDULE_QUERY)
        .then((r) => r.data.shopifyPaymentsAccount?.payoutSchedule ?? null)
        .catch(() => null),
    ]);
    const a = data.shopifyPaymentsAccount;
    result = a
      ? {
          ok: true,
          data: {
            activated: a.activated,
            defaultCurrency: a.defaultCurrency,
            balance: a.balance.map((m) => ({ amount: num(m.amount), currency: m.currencyCode })),
            schedule: schedule
              ? { interval: schedule.interval, weeklyAnchor: schedule.weeklyAnchor ?? null, monthlyAnchor: schedule.monthlyAnchor ?? null }
              : null,
          },
        }
      : { ok: false, error: accountError(errors) };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/* ------------------------------------------------------------------ payouts */

export const PAYOUT_STATUSES = ["SCHEDULED", "PAID", "FAILED", "CANCELED"] as const;
export type PayoutStatus = (typeof PAYOUT_STATUSES)[number];

export type PayoutRow = {
  id: string; // numeric legacyResourceId
  issuedAt: string;
  status: PayoutStatus;
  transactionType: "DEPOSIT" | "WITHDRAWAL";
  net: number;
  currency: string;
};

export type PayoutFilters = {
  statuses: PayoutStatus[];
  /** Admin search bounds with offset (from lib/date-range), or null for "all time". */
  from: string | null;
  toExclusive: string | null;
  after: string | null;
  before: string | null;
};

const PAYOUTS_QUERY = /* GraphQL */ `
  query PayoutsList($first: Int, $last: Int, $after: String, $before: String, $query: String) {
    shopifyPaymentsAccount {
      payouts(first: $first, last: $last, after: $after, before: $before, query: $query, sortKey: ISSUED_AT, reverse: true) {
        pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
        nodes {
          id
          legacyResourceId
          issuedAt
          status
          transactionType
          net { amount currencyCode }
        }
      }
    }
  }
`;

type RawPayout = {
  id: string;
  legacyResourceId: string;
  issuedAt: string;
  status: PayoutStatus;
  transactionType: "DEPOSIT" | "WITHDRAWAL";
  net: RawMoney;
};

type PayoutsData = {
  shopifyPaymentsAccount: { payouts: { pageInfo: PageInfo; nodes: RawPayout[] } } | null;
};

function orTerms(field: string, values: readonly string[]): string {
  if (!values.length) return "";
  const terms = values.map((v) => `${field}:${v}`);
  return terms.length === 1 ? terms[0] : `(${terms.join(" OR ")})`;
}

function dateTerms(field: string, from: string | null, toExclusive: string | null): string {
  const out: string[] = [];
  if (from) out.push(`${field}:>='${from}'`);
  if (toExclusive) out.push(`${field}:<'${toExclusive}'`);
  return out.join(" ");
}

const toPayoutRow = (p: RawPayout): PayoutRow => ({
  id: String(p.legacyResourceId),
  issuedAt: p.issuedAt,
  status: p.status,
  transactionType: p.transactionType,
  net: num(p.net.amount),
  currency: p.net.currencyCode,
});

/** A filter's [from, toExclusive) as epoch ms (an open end is ±Infinity): the exact date rule of the list and the ledger. */
function issuedBounds(f: Pick<PayoutFilters, "from" | "toExclusive">): { lo: number; hi: number } {
  return { lo: f.from ? Date.parse(f.from) : -Infinity, hi: f.toExclusive ? Date.parse(f.toExclusive) : Infinity };
}

/** One request of PAYOUTS_QUERY. */
async function fetchPayoutsPage(
  storeId: string,
  query: string,
  vars: Record<string, unknown>,
): Promise<DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo }>> {
  const { data, errors } = await adminGraphql<PayoutsData>(storeId, PAYOUTS_QUERY, { ...vars, query: query || null });
  const conn = data.shopifyPaymentsAccount?.payouts;
  return conn ? { ok: true, data: { rows: conn.nodes.map(toPayoutRow), pageInfo: conn.pageInfo } } : { ok: false, error: accountError(errors) };
}

/**
 * One page of the payouts list, newest first. `fetchedAt` = when this cache entry was filled (the page header's
 * "Cập nhật 3 phút trước").
 *
 * Shopify's payout search over-reaches at the upper bound: `issued_at:<'2026-11-26T00:00:00+00:00'` still returns
 * the payouts issued on Nov 26 (seen live, 2026-11; the lower bound is exact). So the rows are kept to the exact
 * [from, toExclusive) the tiles and totals use (ledgerRows). Those extra payouts are the newest, at the head of the
 * list: paging forward, the rows dropped there are made up from the next ones, so the page still holds
 * PAYOUTS_PAGE_SIZE payouts and its end cursor — hence page 2 and its "51–100" — stays exact.
 */
export async function listPayouts(
  storeId: string,
  f: PayoutFilters,
): Promise<DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo; fetchedAt: string }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  const query = [orTerms("status", f.statuses.map((s) => s.toLowerCase())), dateTerms("issued_at", f.from, f.toExclusive)]
    .filter(Boolean)
    .join(" ");
  let result: DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo; fetchedAt: string }>;
  try {
    let page = await fetchPayoutsPage(storeId, query, pageVars(PAYOUTS_PAGE_SIZE, f.after, f.before));
    if (page.ok && (f.from || f.toExclusive)) {
      const { lo, hi } = issuedBounds(f);
      const inRange = (r: PayoutRow) => {
        const at = Date.parse(r.issuedAt);
        return at >= lo && at < hi;
      };
      const rows = page.data.rows.filter(inRange);
      let pageInfo = page.data.pageInfo;
      // a row older than `from` (should the lower bound over-reach too): every later row is older still
      if (page.data.rows.some((r) => Date.parse(r.issuedAt) < lo)) pageInfo = { ...pageInfo, hasNextPage: false };
      // and the mirror image: a row at/after `toExclusive` means every newer row is out of range too
      if (page.data.rows.some((r) => Date.parse(r.issuedAt) >= hi)) pageInfo = { ...pageInfo, hasPreviousPage: false };
      // A `before` page can be all in range yet sit right under the over-reaching head (a p-less cursor link from an
      // old bookmark walks back that way): probe the one row before it, so Previous never leads to an empty page.
      else if (f.before && f.toExclusive && pageInfo.hasPreviousPage && pageInfo.startCursor) {
        const prev = await fetchPayoutsPage(storeId, query, { last: 1, before: pageInfo.startCursor });
        if (prev.ok && !prev.data.rows.some(inRange)) pageInfo = { ...pageInfo, hasPreviousPage: false };
      }
      const topUp = !f.before && rows.length < page.data.rows.length;
      for (let i = 0; topUp && i < 3 && rows.length < PAYOUTS_PAGE_SIZE && pageInfo.hasNextPage && pageInfo.endCursor; i++) {
        const more = await fetchPayoutsPage(storeId, query, { first: PAYOUTS_PAGE_SIZE - rows.length, after: pageInfo.endCursor });
        if (!more.ok) {
          page = more;
          break;
        }
        rows.push(...more.data.rows.filter(inRange));
        pageInfo = { ...pageInfo, hasNextPage: more.data.pageInfo.hasNextPage, endCursor: more.data.pageInfo.endCursor ?? pageInfo.endCursor };
        if (more.data.rows.some((r) => Date.parse(r.issuedAt) < lo)) pageInfo = { ...pageInfo, hasNextPage: false };
      }
      if (page.ok) page = { ok: true, data: { rows, pageInfo } };
    }
    result = page.ok ? { ok: true, data: { ...page.data, fetchedAt: new Date().toISOString() } } : page;
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ payout ledger (totals, next payout, reserve) */

/**
 * Every payout of the store in one cached list, for what one page of 50 can't answer: the footer total of a
 * filter that spans several pages, the next scheduled payout, the deposited total of a date range and the
 * rolling reserve Shopify is holding. Its own query (not PAYOUTS_QUERY), so a failure here only hides those
 * figures. 4 cost points per payout → ~800 requested per page of 200 (under the 1,000 limit).
 */
const LEDGER_PAGE_SIZE = 200;
/** 10,000 payouts — decades of daily payouts. Beyond that the ledger is marked truncated. */
const LEDGER_MAX_PAGES = 50;

const PAYOUT_LEDGER_QUERY = /* GraphQL */ `
  query PayoutLedger($first: Int!, $after: String) {
    shopifyPaymentsAccount {
      payouts(first: $first, after: $after, sortKey: ISSUED_AT, reverse: true) {
        pageInfo { hasNextPage endCursor }
        nodes {
          legacyResourceId
          issuedAt
          status
          transactionType
          net { amount currencyCode }
          summary { reservedFundsGross { amount currencyCode } }
        }
      }
    }
  }
`;

/** Reserve rows that aren't in a payout yet (amount only; 2 points per row). */
const PENDING_RESERVE_QUERY = /* GraphQL */ `
  query PendingReserveTxns($query: String, $after: String) {
    shopifyPaymentsAccount {
      balanceTransactions(first: 250, after: $after, query: $query) {
        pageInfo { hasNextPage endCursor }
        nodes { amount { amount currencyCode } }
      }
    }
  }
`;

type LedgerData = {
  shopifyPaymentsAccount: {
    payouts: {
      pageInfo: { hasNextPage: boolean; endCursor: string | null };
      nodes: (Omit<RawPayout, "id"> & { summary: { reservedFundsGross: RawMoney } | null })[];
    };
  } | null;
};

type PendingReserveData = {
  shopifyPaymentsAccount: {
    balanceTransactions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { amount: RawMoney }[] };
  } | null;
};

export type LedgerPayout = PayoutRow & {
  /** summary.reservedFundsGross: reserve held back in this payout (< 0) or released by it (> 0). */
  reserved: number;
  reservedCurrency: string;
};

export type PayoutLedger = {
  /** Every payout, newest first. */
  payouts: LedgerPayout[];
  /** RESERVED_FUNDS* rows not in a payout yet, per currency (held < 0, like the rows). */
  pendingReserve: { currency: string; amount: number }[];
  /** Paging stopped at LEDGER_MAX_PAGES: the oldest payouts are missing. */
  truncated: boolean;
  fetchedAt: string;
};

async function fetchPendingReserve(storeId: string): Promise<{ currency: string; amount: number }[]> {
  const { query } = txnSearchQuery({ ...EMPTY_SEARCH, groups: ["reserve"], payoutStatuses: ["PENDING"] });
  const sums = new Map<string, number>();
  let after: string | null = null;
  for (let i = 0; i < 4; i++) {
    const res: { data: PendingReserveData; errors: GraphqlError[] } = await adminGraphql<PendingReserveData>(
      storeId,
      PENDING_RESERVE_QUERY,
      { query, after },
    );
    const bt = res.data.shopifyPaymentsAccount?.balanceTransactions;
    if (!bt) throw new ShopifyError("graphql_error", res.errors[0]?.message ?? "No Shopify Payments account");
    for (const n of bt.nodes) sums.set(n.amount.currencyCode, (sums.get(n.amount.currencyCode) ?? 0) + num(n.amount.amount));
    if (!bt.pageInfo.hasNextPage || !bt.pageInfo.endCursor) break;
    after = bt.pageInfo.endCursor;
  }
  return [...sums].map(([currency, amount]) => ({ currency, amount: round2(amount) }));
}

/**
 * The whole payout history (see PAYOUT_LEDGER_QUERY), cached like the list ("shopifyReport", Refresh clears it).
 * The pending-reserve lookup is optional: when it fails the ledger is still returned, marked degraded (cached briefly).
 */
export async function getPayoutLedger(storeId: string): Promise<DataResult<PayoutLedger>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  let result: DataResult<PayoutLedger>;
  let degraded = false;
  try {
    const pending = fetchPendingReserve(storeId).catch(() => {
      degraded = true;
      return [];
    });
    const payouts: LedgerPayout[] = [];
    let after: string | null = null;
    let truncated = false;
    let error: DataError | null = null;
    for (let page = 0; ; page++) {
      if (page === LEDGER_MAX_PAGES) {
        truncated = true;
        break;
      }
      const res: { data: LedgerData; errors: GraphqlError[] } = await adminGraphql<LedgerData>(storeId, PAYOUT_LEDGER_QUERY, {
        first: LEDGER_PAGE_SIZE,
        after,
      });
      const conn = res.data.shopifyPaymentsAccount?.payouts;
      if (!conn) {
        error = accountError(res.errors);
        break;
      }
      for (const p of conn.nodes) {
        payouts.push({
          ...toPayoutRow({ ...p, id: "" }),
          reserved: num(p.summary?.reservedFundsGross.amount),
          reservedCurrency: p.summary?.reservedFundsGross.currencyCode ?? p.net.currencyCode,
        });
      }
      if (!conn.pageInfo.hasNextPage || !conn.pageInfo.endCursor) break;
      after = conn.pageInfo.endCursor;
    }
    result = error
      ? { ok: false, error }
      : { ok: true, data: { payouts, pendingReserve: await pending, truncated, fetchedAt: new Date().toISOString() } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport", degraded);
}

/**
 * Signed net of a payout: a withdrawal (money taken from the bank) counts against the deposits, whatever sign Shopify
 * gives its net. The one sign rule for every total of payouts (list footer, tiles, payout detail, home page).
 */
export const signedNet = (p: Pick<PayoutRow, "transactionType" | "net">) => (p.transactionType === "WITHDRAWAL" ? -Math.abs(p.net) : p.net);

/** Scheduled and in-transit payouts are both "on the way" (the API still reports IN_TRANSIT on older payouts). */
const isScheduled = (status: string) => status === "SCHEDULED" || status === "IN_TRANSIT";

export type PayoutTotal = { currency: string; net: number; count: number };

/**
 * Net total per currency of payouts that move money (scheduled, in transit, deposited). Failed and canceled payouts
 * are counted apart (`excluded`): their money comes back in a later payout as "retried payouts", so adding them
 * would count it twice.
 */
export function payoutTotals(rows: Pick<PayoutRow, "status" | "transactionType" | "net" | "currency">[]): {
  totals: PayoutTotal[];
  excluded: number;
} {
  const map = new Map<string, PayoutTotal>();
  let excluded = 0;
  for (const r of rows) {
    if (r.status === "FAILED" || r.status === "CANCELED") {
      excluded++;
      continue;
    }
    const t = map.get(r.currency) ?? { currency: r.currency, net: 0, count: 0 };
    t.net += signedNet(r);
    t.count++;
    map.set(r.currency, t);
  }
  return { totals: [...map.values()].map((t) => ({ ...t, net: round2(t.net) })), excluded };
}

/**
 * The ledger's payouts matching the list's status and date filters (same semantics as the list's Admin search:
 * issued_at ≥ from and < toExclusive, both with offset). Null when the ledger is truncated and the filter reaches
 * back past its oldest payout, because the result would then be incomplete.
 */
export function ledgerRows(
  ledger: PayoutLedger,
  f: Pick<PayoutFilters, "statuses" | "from" | "toExclusive">,
): LedgerPayout[] | null {
  const { lo, hi } = issuedBounds(f);
  const oldest = ledger.payouts.at(-1);
  if (ledger.truncated && (!oldest || Date.parse(oldest.issuedAt) > lo)) return null;
  const statuses = new Set<string>(f.statuses);
  return ledger.payouts.filter((p) => {
    const at = Date.parse(p.issuedAt);
    const status = isScheduled(p.status) ? "SCHEDULED" : p.status;
    return at >= lo && at < hi && (!statuses.size || statuses.has(status));
  });
}

/**
 * Every scheduled (or in-transit) payout of the earliest such date in the shop's `timeZone` — several can reach the
 * bank the same day (e.g. one per currency) — newest first like the ledger; [] when nothing is scheduled.
 */
export function nextPayouts(ledger: PayoutLedger, timeZone: string): LedgerPayout[] {
  const scheduled = ledger.payouts.filter((p) => isScheduled(p.status));
  if (!scheduled.length) return [];
  const day = (p: LedgerPayout) => todayInZone(timeZone, new Date(p.issuedAt));
  const first = scheduled.reduce((a, b) => (Date.parse(b.issuedAt) < Date.parse(a.issuedAt) ? b : a));
  const firstDay = day(first);
  return scheduled.filter((p) => day(p) === firstDay);
}

/**
 * ESTIMATE of the rolling reserve Shopify holds right now, per currency (positive = held): −(Σ reservedFundsGross
 * over every payout, any status, + reserve rows not in a payout yet). Holds are negative and releases positive, so
 * whatever was held and not yet released remains. Only currencies with something held are returned.
 */
export function reserveHeld(ledger: PayoutLedger): { currency: string; amount: number }[] {
  const sums = new Map<string, number>();
  for (const p of ledger.payouts) if (p.reserved) sums.set(p.reservedCurrency, (sums.get(p.reservedCurrency) ?? 0) + p.reserved);
  for (const r of ledger.pendingReserve) sums.set(r.currency, (sums.get(r.currency) ?? 0) + r.amount);
  return [...sums]
    .map(([currency, sum]) => ({ currency, amount: round2(-sum) }))
    .filter((r) => r.amount >= 0.005);
}

/* ------------------------------------------------------------------ payout detail */

export type PayoutSummary = {
  chargesGross: number;
  chargesFee: number;
  refundsGross: number;
  refundsFee: number;
  adjustmentsGross: number;
  adjustmentsFee: number;
  reservedGross: number;
  reservedFee: number;
  retriedGross: number;
  retriedFee: number;
  advanceGross: number;
  advanceFee: number;
  usdcRebate: number;
};

export type PayoutDetail = PayoutRow & {
  externalTraceId: string | null;
  summary: PayoutSummary;
  /** When this cache entry was filled (the page header's "Cập nhật …"). */
  fetchedAt: string;
};

const PAYOUT_DETAIL_QUERY = /* GraphQL */ `
  query PayoutDetail($query: String!) {
    shopifyPaymentsAccount {
      payouts(first: 1, query: $query) {
        nodes {
          id
          legacyResourceId
          issuedAt
          status
          transactionType
          externalTraceId
          net { amount currencyCode }
          summary {
            chargesGross { amount currencyCode }
            chargesFee { amount currencyCode }
            refundsFeeGross { amount currencyCode }
            refundsFee { amount currencyCode }
            adjustmentsGross { amount currencyCode }
            adjustmentsFee { amount currencyCode }
            reservedFundsGross { amount currencyCode }
            reservedFundsFee { amount currencyCode }
            retriedPayoutsGross { amount currencyCode }
            retriedPayoutsFee { amount currencyCode }
            advanceGross { amount currencyCode }
            advanceFees { amount currencyCode }
            usdcRebateCreditAmount { amount currencyCode }
          }
        }
      }
    }
  }
`;

type RawSummary = Record<
  | "chargesGross"
  | "chargesFee"
  | "refundsFeeGross"
  | "refundsFee"
  | "adjustmentsGross"
  | "adjustmentsFee"
  | "reservedFundsGross"
  | "reservedFundsFee"
  | "retriedPayoutsGross"
  | "retriedPayoutsFee"
  | "advanceGross"
  | "advanceFees"
  | "usdcRebateCreditAmount",
  RawMoney
>;

type PayoutDetailData = {
  shopifyPaymentsAccount: {
    payouts: { nodes: (RawPayout & { externalTraceId: string | null; summary: RawSummary })[] };
  } | null;
};

/** One payout by numeric id (null when it doesn't exist). */
export async function getPayout(storeId: string, payoutId: string): Promise<DataResult<PayoutDetail | null>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  let result: DataResult<PayoutDetail | null>;
  try {
    if (!/^\d{1,20}$/.test(payoutId)) throw new ShopifyError("graphql_error", "Invalid payout id");
    const { data, errors } = await adminGraphql<PayoutDetailData>(storeId, PAYOUT_DETAIL_QUERY, { query: `id:${payoutId}` });
    const acc = data.shopifyPaymentsAccount;
    if (!acc) result = { ok: false, error: accountError(errors) };
    else {
      const p = acc.payouts.nodes.find((n) => String(n.legacyResourceId) === payoutId) ?? null;
      const s = p?.summary;
      result = {
        ok: true,
        data:
          p && s
            ? {
                ...toPayoutRow(p),
                externalTraceId: p.externalTraceId ?? null,
                summary: {
                  chargesGross: num(s.chargesGross.amount),
                  chargesFee: num(s.chargesFee.amount),
                  refundsGross: num(s.refundsFeeGross.amount),
                  refundsFee: num(s.refundsFee.amount),
                  adjustmentsGross: num(s.adjustmentsGross.amount),
                  adjustmentsFee: num(s.adjustmentsFee.amount),
                  reservedGross: num(s.reservedFundsGross.amount),
                  reservedFee: num(s.reservedFundsFee.amount),
                  retriedGross: num(s.retriedPayoutsGross.amount),
                  retriedFee: num(s.retriedPayoutsFee.amount),
                  advanceGross: num(s.advanceGross.amount),
                  advanceFee: num(s.advanceFees.amount),
                  usdcRebate: num(s.usdcRebateCreditAmount.amount),
                },
                fetchedAt: new Date().toISOString(),
              }
            : null,
      };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ order transactions (balance transactions) */

export type OrderTxnQuery = {
  search: TxnSearch;
  /** true = newest first (default). */
  reverse: boolean;
  after: string | null;
  before: string | null;
};

/**
 * {balance transaction id → estimated payout date} for pending transactions (Shopify's own estimate via
 * `payout_date:<day>` searches). A failure is RETURNED (and cached briefly) rather than swallowed, so the
 * caller can mark its own entry as degraded — an explicit outer cacheLife would otherwise win over this
 * entry's short one and keep the date-less rows for the full report lifetime.
 */
export async function getPendingPayoutDates(storeId: string, today: string): Promise<DataResult<Record<string, string>>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  let result: DataResult<Record<string, string>>;
  try {
    result = { ok: true, data: await fetchPendingPayoutDates(storeGql(storeId), today) };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
}

/**
 * One page (50 rows) of the "Order transactions" list: balance transactions enriched with card icon/brand,
 * presentment money, fee breakdown and payout dates. Also used for the transactions inside a payout
 * (`search.payoutId`). `today` (shop timezone) starts the pending payout-date scan. `fetchedAt` = when this
 * cache entry was filled.
 */
export async function listOrderTransactions(
  storeId: string,
  q: OrderTxnQuery,
  timeZone: string,
  today: string,
): Promise<DataResult<{ rows: TxnRow[]; pageInfo: PageInfo; fetchedAt: string }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  const gql = storeGql(storeId);
  let result: DataResult<{ rows: TxnRow[]; pageInfo: PageInfo; fetchedAt: string }>;
  let degraded = false;
  // The pending payout-date scan depends only on (store, today), not on the rows: start it together with the page
  // instead of after it. Skipped inside a payout (no pending rows there) and when the payout-status filter leaves
  // pending rows out. It returns failures instead of throwing; the catch only keeps an unawaited rejection quiet.
  const mayHavePending = !q.search.payoutId && (!q.search.payoutStatuses.length || q.search.payoutStatuses.includes("PENDING"));
  const pending = mayHavePending ? getPendingPayoutDates(storeId, today) : null;
  pending?.catch(() => undefined);
  try {
    const page = await fetchTxnPage(gql, { search: q.search, reverse: q.reverse, size: TXN_PAGE_SIZE, after: q.after, before: q.before });
    if (!page.ok) result = page;
    else {
      const enriched = await enrichTxnRows(gql, page.data.rows, {
        timeZone,
        // Reject on failure so enrichTxnRows' soft() flags the page as degraded (→ cached briefly).
        pendingDates: async () => {
          const r = await (pending ?? getPendingPayoutDates(storeId, today));
          if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
          return r.data;
        },
      });
      degraded = enriched.degraded;
      result = { ok: true, data: { rows: enriched.rows, pageInfo: page.data.pageInfo, fetchedAt: new Date().toISOString() } };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport", degraded);
}
