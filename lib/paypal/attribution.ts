import "server-only";
import { cacheTag } from "next/cache";
import { addDays } from "@/lib/date-range";
import { adminGraphql } from "@/lib/shopify/client";
import { settle, toDataError, type DataResult } from "@/lib/shopify/result";
import { getStore, isPaypalShared, type StoreConfig } from "@/lib/stores/repository";
import { getPaypalTransactions, type CachedPaypalActivity, type PaypalTxn } from "./reporting";

/**
 * One PayPal account used by several stores (lib/stores/repository.ts linkPaypalAccounts): which of the account's
 * transactions belong to which store. Shopify sends the order's payment ID as the PayPal invoice ID, so a
 * transaction belongs to the store that has an order paid with that payment ID — payments, refunds, reserve holds
 * and releases alike. Transactions of no store (withdrawals to bank, currency conversions, account fees, payments
 * from elsewhere) show only in the "whole account" view.
 */

export type PaypalView = "store" | "account";

/** Orders placed this long before a PayPal date range still own transactions in it (holds released, refunds). */
const ORDER_LOOKBACK_DAYS = 60;
const ORDERS_PAGE = 100;
/**
 * Shopify gateways that pay into the PayPal account: PayPal itself and PayPal's card processing ("Credit & Debit
 * Card by PayPal" — not matched by gateway:paypal; ~40% of the PayPal payments on some stores, checked 2026-11-16).
 */
const PAYPAL_GATEWAYS = "gateway:paypal OR gateway:'Credit & Debit Card by PayPal' OR gateway:'PayPal Express Checkout'";
const MAX_ORDER_PAGES = 60;

/** The id the store's PayPal account is read as: its PAYPAL_ACCOUNT_<KEY>_* id, the shared group's lead, else the store. */
export function paypalSourceId(store: Pick<StoreConfig, "id" | "paypalAccount">): string {
  return store.paypalAccount?.lead ?? store.id;
}

const PAYMENTS_QUERY = /* GraphQL */ `
  query StorePaypalPayments($first: Int!, $after: String, $query: String!) {
    orders(first: $first, after: $after, query: $query, sortKey: CREATED_AT) {
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        legacyResourceId
        name
        transactions(first: 10) {
          paymentId
        }
      }
    }
  }
`;

type PaymentsData = {
  orders: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { legacyResourceId: string; name: string; transactions: { paymentId: string | null }[] }[];
  };
};

export type OrderRef = { id: string; name: string };

/**
 * Payment IDs of the store's PayPal orders created since `sinceDay` → the order. Without read_all_orders
 * Shopify only returns orders of the last 60 days, so older PayPal activity can't be matched.
 */
export async function listStorePaypalPayments(
  storeId: string,
  sinceDay: string,
): Promise<DataResult<{ payments: Record<string, OrderRef>; truncated: boolean }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<{ payments: Record<string, OrderRef>; truncated: boolean }>;
  try {
    const payments: Record<string, OrderRef> = {};
    let after: string | null = null;
    let pages = 0;
    let truncated = false;
    for (;;) {
      const { data }: { data: PaymentsData } = await adminGraphql<PaymentsData>(storeId, PAYMENTS_QUERY, {
        first: ORDERS_PAGE,
        after,
        query: `created_at:>='${sinceDay}' AND (${PAYPAL_GATEWAYS})`,
      });
      for (const o of data.orders.nodes) {
        for (const t of o.transactions) if (t.paymentId) payments[t.paymentId] = { id: String(o.legacyResourceId), name: o.name };
      }
      pages++;
      if (!data.orders.pageInfo.hasNextPage) break;
      if (pages >= MAX_ORDER_PAGES) {
        truncated = true;
        break;
      }
      after = data.orders.pageInfo.endCursor;
    }
    result = { ok: true, data: { payments, truncated } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyReport");
}

/** The day from which a PayPal range's orders are looked up. */
export function ordersSince(from: string): string {
  return addDays(from, -ORDER_LOOKBACK_DAYS);
}

/** The store's own transactions among the account's (those whose invoice ID is one of its PayPal orders). */
export function ownTransactions(rows: PaypalTxn[], payments: Record<string, OrderRef>): PaypalTxn[] {
  return rows.filter((r) => r.invoiceId != null && Object.hasOwn(payments, r.invoiceId));
}

export type StorePaypalActivity = CachedPaypalActivity & {
  /** The view actually shown ("store" only when the account is shared). */
  view: PaypalView;
  /** Stores sharing the account (this one included), null when it isn't shared. */
  sharedWith: string[] | null;
  /** Invoice ID → this store's order, when known from the attribution (store view). */
  orders: Record<string, OrderRef> | null;
};

/**
 * The PayPal activity a store's page shows: the whole account when it isn't shared (or view=account), else only
 * the transactions of this store's orders. Cached underneath (PayPal read per account, orders per store).
 */
export async function getStorePaypalActivity(
  storeOrId: string | StoreConfig,
  from: string,
  to: string,
  tz: string,
  view: PaypalView,
): Promise<DataResult<StorePaypalActivity>> {
  const store = typeof storeOrId === "string" ? await getStore(storeOrId) : storeOrId;
  if (!store) return { ok: false, error: { code: "not_configured", message: "Store not found" } };
  const res = await getPaypalTransactions(paypalSourceId(store), from, to, tz);
  if (!res.ok) return res;
  const sharedWith = isPaypalShared(store) ? store.paypalAccount!.stores : null;
  if (!sharedWith || view === "account") return { ok: true, data: { ...res.data, view: sharedWith ? "account" : "store", sharedWith, orders: null } };
  const own = await listStorePaypalPayments(store.id, ordersSince(from));
  // explained by the page's err_orders_lookup (it's Shopify that failed here, not PayPal)
  if (!own.ok) return { ok: false, error: { code: "orders_lookup", message: `${own.error.code}: ${own.error.message}` } };
  return {
    ok: true,
    data: { ...res.data, rows: ownTransactions(res.data.rows, own.data.payments), view: "store", sharedWith, orders: own.data.payments },
  };
}

export function parsePaypalView(v: unknown): PaypalView {
  return v === "account" ? "account" : "store";
}
