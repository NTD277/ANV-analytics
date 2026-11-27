import "server-only";
import { cacheTag } from "next/cache";
import { isValidYmd } from "@/lib/date-range";
import { adminGraphql, gidToId } from "./client";
import { pageVars, type PageInfo } from "./payouts";
import { settle, toDataError, type DataResult } from "./result";
import { qlErrorCode } from "./shopifyql";

/**
 * PayPal as seen from Shopify (read_orders): order transactions processed through the PayPal
 * gateway. Shopify exposes no PayPal fees/balances/payouts — those come from the PayPal REST API
 * (lib/paypal). US "PayPal Wallet via Shopify Payments" payments are Shopify Payments transactions
 * and are NOT matched by `gateway:paypal`.
 *
 * Verified on the real store (2026-11-13, last 30 days): transactions have gateway "paypal" /
 * formattedGateway "Paypal"; an order carries AUTHORIZATION + CAPTURE (both SUCCESS) for the same
 * amount, a few carry SALE, refunds are REFUND. The search `gateway:paypal` matches 681 orders
 * (`gateway:"PayPal Express Checkout"` matches 0). Money that moved = CAPTURE + SALE − REFUND;
 * this equals ShopifyQL `FROM payments … WHERE payment_method = 'PayPal'` (capture + sale gross,
 * refunds as refunded_payments) — AUTHORIZATION is never counted.
 */

export type PaypalOrderTxn = {
  id: string;
  orderId: string; // numeric
  orderName: string;
  kind: string;
  status: string;
  test: boolean;
  date: string;
  gateway: string;
  /** Signed: refunds are negative. */
  amount: number;
  currency: string;
  paymentId: string | null;
};

/** Orders per page — each carries up to 10 transactions, keeping the requested cost ≈ 25 × 31 < 1000. */
export const ORDERS_PAGE = 25;

const QUERY = /* GraphQL */ `
  query PaypalOrderTransactions($first: Int, $last: Int, $after: String, $before: String, $query: String!) {
    orders(first: $first, last: $last, after: $after, before: $before, query: $query, sortKey: PROCESSED_AT, reverse: true) {
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      nodes {
        id
        legacyResourceId
        name
        processedAt
        test
        transactions(first: 10) {
          id
          kind
          status
          test
          processedAt
          gateway
          formattedGateway
          paymentId
          amountSet { shopMoney { amount currencyCode } }
        }
      }
    }
  }
`;

type RawOrder = {
  id: string;
  legacyResourceId: string;
  name: string;
  processedAt: string;
  test: boolean;
  transactions: {
    id: string;
    kind: string;
    status: string;
    test: boolean;
    processedAt: string | null;
    gateway: string | null;
    formattedGateway: string | null;
    paymentId: string | null;
    amountSet: { shopMoney: { amount: string; currencyCode: string } } | null;
  }[];
};

type Data = { orders: { pageInfo: PageInfo; nodes: RawOrder[] } };

/**
 * PayPal transactions processed in [from, toExclusive) (ISO with offset, from lib/date-range).
 * Orders are selected with `updated_at >= from` (a new transaction updates the order) and
 * `processed_at < toExclusive`, then each transaction is kept only when its own date is in range —
 * so late refunds on older orders are included. A page can therefore hold fewer rows than orders.
 */
export async function listPaypalOrderTransactions(
  storeId: string,
  from: string,
  toExclusive: string,
  after: string | null,
  before: string | null,
): Promise<DataResult<{ rows: PaypalOrderTxn[]; pageInfo: PageInfo; orders: number }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<{ rows: PaypalOrderTxn[]; pageInfo: PageInfo; orders: number }>;
  try {
    const { data } = await adminGraphql<Data>(storeId, QUERY, {
      ...pageVars(ORDERS_PAGE, after, before),
      query: `gateway:paypal updated_at:>='${from}' processed_at:<'${toExclusive}'`,
    });
    const lo = Date.parse(from);
    const hi = Date.parse(toExclusive);
    const rows: PaypalOrderTxn[] = [];
    for (const o of data.orders.nodes) {
      for (const t of o.transactions) {
        if (!/paypal/i.test(t.gateway ?? "") && !/paypal/i.test(t.formattedGateway ?? "")) continue;
        const date = t.processedAt ?? o.processedAt;
        const ms = Date.parse(date);
        if (!(ms >= lo && ms < hi)) continue;
        const amount = Number(t.amountSet?.shopMoney.amount ?? 0) || 0;
        rows.push({
          id: gidToId(t.id),
          orderId: String(o.legacyResourceId),
          orderName: o.name,
          kind: t.kind,
          status: t.status,
          test: t.test || o.test,
          date,
          gateway: t.gateway || t.formattedGateway || "paypal",
          amount: t.kind === "REFUND" || t.kind === "CHANGE" ? -amount : amount,
          currency: t.amountSet?.shopMoney.currencyCode ?? "",
          paymentId: t.paymentId ?? null,
        });
      }
    }
    rows.sort((a, b) => b.date.localeCompare(a.date));
    result = { ok: true, data: { rows, pageInfo: data.orders.pageInfo, orders: data.orders.nodes.length } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/**
 * Money that actually moved: successful, non-test SALE/CAPTURE (gross) and REFUND (negative).
 * AUTHORIZATION (a hold, captured later by its CAPTURE), VOID and failed attempts are excluded,
 * so an authorize-then-capture payment is counted once.
 */
export function summarizeOrderTxns(rows: PaypalOrderTxn[]): { gross: number; refunds: number; net: number; count: number } {
  let gross = 0;
  let refunds = 0;
  let count = 0;
  for (const r of rows) {
    if (r.status !== "SUCCESS" || r.test) continue;
    if (r.kind === "SALE" || r.kind === "CAPTURE") {
      gross += r.amount;
      count++;
    } else if (r.kind === "REFUND") {
      refunds += r.amount;
      count++;
    }
  }
  return { gross, refunds, net: gross + refunds, count };
}

/* ------------------------------------------------------------------ period totals (ShopifyQL, read_reports) */

export type PaypalGatewayTotals = { gateway: string; gross: number; refunds: number; net: number; transactions: number };

const TOTALS_QUERY = /* GraphQL */ `
  query PaypalPaymentTotals($q: String!) {
    shopifyqlQuery(query: $q) {
      parseErrors
      tableData { columns { name dataType } rows }
    }
  }
`;

type TotalsData = {
  shopifyqlQuery: {
    parseErrors: string[];
    tableData: { columns: { name: string; dataType: string }[]; rows: Record<string, string | null>[] } | null;
  } | null;
};

/**
 * Totals of every payment made with PayPal in the period, split by gateway — PayPal Express Checkout vs.
 * Shopify Payments (US PayPal Wallet). Args come from `resolveRange`: `from`/`to` (shop-local dates) are
 * part of the cache key so a "SINCE today UNTIL now" entry never crosses midnight, and `qlRange` must be
 * the clause resolveRange builds for them. A range that includes today is cached like live data.
 */
export async function getPaypalPaymentTotals(
  storeId: string,
  from: string,
  to: string,
  qlRange: string,
  includesToday: boolean,
): Promise<DataResult<PaypalGatewayTotals[]>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<PaypalGatewayTotals[]>;
  try {
    const validRange =
      isValidYmd(from) &&
      isValidYmd(to) &&
      (qlRange === `SINCE ${from} UNTIL ${to}` || (qlRange === "SINCE today UNTIL now" && from === to && includesToday));
    if (!validRange) throw Object.assign(new Error("Invalid range"), { code: "invalid_range" });
    const q = `FROM payments SHOW gross_payments, refunded_payments, net_payments, transactions WHERE payment_method = 'PayPal' GROUP BY payment_gateway ${qlRange}`;
    const { data, errors } = await adminGraphql<TotalsData>(storeId, TOTALS_QUERY, { q });
    const r = data.shopifyqlQuery;
    if (!r) {
      const err = errors.find((e) => e.path?.[0] === "shopifyqlQuery");
      result = { ok: false, error: { code: "shopifyql_denied", message: err?.message ?? "ShopifyQL unavailable" } };
    } else if (r.parseErrors?.length || !r.tableData) {
      result = { ok: false, error: { code: "graphql_error", message: r.parseErrors.join("; ") || "No data" } };
    } else {
      const n = (v: string | null | undefined) => Number(v ?? 0) || 0;
      result = {
        ok: true,
        data: r.tableData.rows
          .map((row) => ({
            gateway: row.payment_gateway ?? "—",
            gross: n(row.gross_payments),
            refunds: n(row.refunded_payments),
            net: n(row.net_payments),
            transactions: n(row.transactions),
          }))
          .filter((row) => row.gross || row.refunds || row.net || row.transactions),
      };
    }
  } catch (e) {
    const error = toDataError(e);
    result = { ok: false, error: { ...error, code: qlErrorCode(error.code) ?? error.code } };
  }
  return settle(result, includesToday ? "shopifyLive" : "shopifyReport");
}

/* ------------------------------------------------------------------ PayPal invoice id → Shopify order */

const MATCH_QUERY = /* GraphQL */ `
  query OrdersByPaymentIds($query: String!) {
    orders(first: 50, query: $query) {
      nodes {
        id
        legacyResourceId
        name
        transactions(first: 5) { paymentId }
      }
    }
  }
`;

type MatchData = {
  orders: { nodes: { id: string; legacyResourceId: string; name: string; transactions: { paymentId: string | null }[] }[] };
};

/** Shopify payment ids look like "c148977776.1" or "#1001.1"; anything else is never sent to Shopify. */
export function isPaymentIdLike(v: string | null | undefined): v is string {
  return typeof v === "string" && /^[A-Za-z0-9#][A-Za-z0-9#._-]{2,63}$/.test(v);
}

/**
 * Look up Shopify orders by payment ID (= the PayPal invoice ID Shopify sends with Express Checkout payments).
 * `paymentIds` must be sorted + de-duplicated by the caller (stable cache key); max 50.
 */
export async function findOrdersByPaymentIds(
  storeId: string,
  paymentIds: string[],
): Promise<DataResult<Record<string, { id: string; name: string }>>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<Record<string, { id: string; name: string }>>;
  try {
    const ids = paymentIds.filter(isPaymentIdLike).slice(0, 50);
    if (!ids.length) result = { ok: true, data: {} };
    else {
      const query = ids.map((id) => `payment_id:'${id}'`).join(" OR ");
      const { data } = await adminGraphql<MatchData>(storeId, MATCH_QUERY, { query });
      const wanted = new Set(ids);
      const map: Record<string, { id: string; name: string }> = {};
      for (const o of data.orders.nodes) {
        for (const t of o.transactions) {
          if (t.paymentId && wanted.has(t.paymentId)) map[t.paymentId] = { id: String(o.legacyResourceId), name: o.name };
        }
      }
      result = { ok: true, data: map };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
}
