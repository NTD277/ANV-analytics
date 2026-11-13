import "server-only";
import { cacheTag } from "next/cache";
import { adminGraphql, ShopifyError } from "./client";
import { settle, toDataError, type DataResult } from "./result";
import {
  accountError,
  enrichTxnRows,
  fetchPendingPayoutDates,
  fetchTxnPage,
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

const PAGE_SIZE = 50;
/** Rows per page on the order transactions pages (also the "Current page" export). */
export const TXN_PAGE_SIZE = 50;

export const emptyPageInfo: PageInfo = { hasNextPage: false, hasPreviousPage: false, startCursor: null, endCursor: null };

const num = (v: string | number | null | undefined) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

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

export async function listPayouts(storeId: string, f: PayoutFilters): Promise<DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  const query = [orTerms("status", f.statuses.map((s) => s.toLowerCase())), dateTerms("issued_at", f.from, f.toExclusive)]
    .filter(Boolean)
    .join(" ");
  let result: DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo }>;
  try {
    const { data, errors } = await adminGraphql<PayoutsData>(storeId, PAYOUTS_QUERY, {
      ...pageVars(PAGE_SIZE, f.after, f.before),
      query: query || null,
    });
    const acc = data.shopifyPaymentsAccount;
    result = acc
      ? { ok: true, data: { rows: acc.payouts.nodes.map(toPayoutRow), pageInfo: acc.payouts.pageInfo } }
      : { ok: false, error: accountError(errors) };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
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

export type PayoutDetail = PayoutRow & { externalTraceId: string | null; summary: PayoutSummary };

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
 * (`search.payoutId`). `today` (shop timezone) starts the pending payout-date scan.
 */
export async function listOrderTransactions(
  storeId: string,
  q: OrderTxnQuery,
  timeZone: string,
  today: string,
): Promise<DataResult<{ rows: TxnRow[]; pageInfo: PageInfo }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `payouts:${storeId}`);
  const gql = storeGql(storeId);
  let result: DataResult<{ rows: TxnRow[]; pageInfo: PageInfo }>;
  let degraded = false;
  try {
    const page = await fetchTxnPage(gql, { search: q.search, reverse: q.reverse, size: TXN_PAGE_SIZE, after: q.after, before: q.before });
    if (!page.ok) result = page;
    else {
      const enriched = await enrichTxnRows(gql, page.data.rows, {
        timeZone,
        // Reject on failure so enrichTxnRows' soft() flags the page as degraded (→ cached briefly).
        pendingDates: async () => {
          const r = await getPendingPayoutDates(storeId, today);
          if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code });
          return r.data;
        },
      });
      degraded = enriched.degraded;
      result = { ok: true, data: { rows: enriched.rows, pageInfo: page.data.pageInfo } };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport", degraded);
}
