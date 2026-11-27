import "server-only";
import { cacheTag } from "next/cache";
import { mapPool } from "@/lib/pool";
import { findOrdersByPaymentIds, isPaymentIdLike } from "@/lib/shopify/paypal-orders";
import { settle, type DataResult } from "@/lib/shopify/result";
import { getStore, isPaypalShared, type PayPalCredentials, type StoreConfig } from "@/lib/stores/repository";
import { paypalSourceId, type OrderRef } from "./attribution";
import { paypalGet, PaypalError } from "./client";
import { demoPaypalDisputes } from "./demo";
import { normalizePaypalDate, PAYPAL_ACCOUNTS_TAG, paypalCredentials, paypalFailure } from "./reporting";

/**
 * Open PayPal disputes (Disputes API, GET /v1/customer/disputes — read only): the ones the seller must answer, those
 * waiting for the buyer and those PayPal is reviewing, with the seller's response deadline. PayPal decides a dispute
 * for the buyer when the seller doesn't answer in time, and Transaction Search (reporting.ts) only shows the money
 * held, not the deadline.
 *
 * Needs the "Customer disputes" feature on the account's PayPal REST app (a separate permission from Transaction
 * search): without it PayPal answers 403 NOT_AUTHORIZED (sometimes 401), shown as a hint, never as a page error.
 * A dispute's store and order come from its invoice number (= the Shopify payment ID, like a transaction's invoice
 * ID), looked up in the stores using the account.
 */

/** The states of an open dispute, most urgent first; RESOLVED and the (resolved) APPEALABLE ones are never read. */
export const OPEN_DISPUTE_STATES = ["REQUIRED_ACTION", "UNDER_PAYPAL_REVIEW", "REQUIRED_OTHER_PARTY_ACTION"] as const;
export type DisputeState = (typeof OPEN_DISPUTE_STATES)[number];

export type PaypalDispute = {
  /** PayPal's dispute ID ("PP-D-12345"), as the Resolution Center shows it. */
  id: string;
  createdAt: string; // ISO
  /** REQUIRED_ACTION = the seller must answer by `sellerDue`; REQUIRED_OTHER_PARTY_ACTION = waiting for the buyer. */
  state: DisputeState;
  /** WAITING_FOR_SELLER_RESPONSE, UNDER_REVIEW … (PayPal's `status`). */
  status: string;
  /** MERCHANDISE_OR_SERVICE_NOT_RECEIVED, UNAUTHORISED … */
  reason: string;
  /** INQUIRY, CHARGEBACK, PRE_ARBITRATION, ARBITRATION; "" when PayPal sends none. */
  stage: string;
  amount: number;
  currency: string;
  /** ISO; null when the seller has nothing to answer (or PayPal sends no date). */
  sellerDue: string | null;
  buyerDue: string | null;
  /** The disputed payment's invoice ID (Shopify sends the order's payment ID as it), when known. */
  invoiceId: string | null;
};

/* ------------------------------------------------------------------ raw API shapes */

type RawMoney = { currency_code?: string; value?: string };

export type RawDispute = {
  dispute_id?: string;
  create_time?: string;
  update_time?: string;
  reason?: string;
  status?: string;
  dispute_state?: string;
  dispute_amount?: RawMoney;
  dispute_life_cycle_stage?: string;
  seller_response_due_date?: string;
  buyer_response_due_date?: string;
  /** Detail only (GET /v1/customer/disputes/{id}); buyer details are never kept. */
  disputed_transactions?: { seller_transaction_id?: string; invoice_number?: string; custom?: string; gross_amount?: RawMoney }[];
};

type RawDisputeList = { items?: RawDispute[]; links?: { href?: string; rel?: string }[] };

/** PayPal's maximum page size for the list. */
const LIST_PAGE_SIZE = 50;
/** Pages read per state (500 open disputes per state is far beyond what these accounts see). */
const MAX_LIST_PAGES = 10;
/** Open disputes whose detail (invoice number, deadline) is read; any further ones show without an order. */
const MAX_DETAILS = 100;
/** Detail reads in flight per account. */
const DETAIL_POOL = 4;
/** PayPal dispute IDs: "PP-D-12345", "PP-000-003-648-191" — anything else never goes into a URL path. */
const DISPUTE_ID = /^[A-Za-z0-9-]{3,64}$/;

const amountOf = (m: RawMoney | undefined) => {
  const n = Number(m?.value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

const isOpenState = (v: string | undefined): v is DisputeState => (OPEN_DISPUTE_STATES as readonly string[]).includes(v ?? "");

/** One state's disputes, page by page (PayPal pages with a next_page_token in the "next" link). */
async function listState(sourceId: string, creds: PayPalCredentials, state: DisputeState): Promise<RawDispute[]> {
  const out: RawDispute[] = [];
  let token: string | undefined;
  for (let page = 0; page < MAX_LIST_PAGES; page++) {
    const res = await paypalGet<RawDisputeList>(sourceId, creds, "/v1/customer/disputes", {
      dispute_state: state,
      page_size: LIST_PAGE_SIZE,
      next_page_token: token,
    });
    // the state asked for, should the summary leave it out
    for (const d of res.items ?? []) out.push({ ...d, dispute_state: d.dispute_state ?? state });
    const next = res.links?.find((l) => l.rel === "next")?.href;
    const nextToken = next ? (new URL(next, "https://api-m.paypal.com").searchParams.get("next_page_token") ?? undefined) : undefined;
    if (!nextToken || nextToken === token) break;
    token = nextToken;
  }
  return out;
}

function toDispute(d: RawDispute, fallbackState: DisputeState): PaypalDispute | null {
  if (!d.dispute_id) return null;
  const txn = d.disputed_transactions?.[0];
  const money = d.dispute_amount?.value != null ? d.dispute_amount : txn?.gross_amount;
  const date = (s: string | undefined) => (s ? normalizePaypalDate(s) || null : null);
  return {
    id: d.dispute_id,
    createdAt: normalizePaypalDate(d.create_time),
    state: isOpenState(d.dispute_state) ? d.dispute_state : fallbackState,
    status: d.status ?? "",
    reason: d.reason ?? "",
    stage: d.dispute_life_cycle_stage ?? "",
    amount: amountOf(money),
    currency: money?.currency_code ?? "",
    sellerDue: date(d.seller_response_due_date),
    buyerDue: date(d.buyer_response_due_date),
    invoiceId: txn?.invoice_number?.trim() || txn?.custom?.trim() || null,
  };
}

/** Soonest seller deadline first; disputes without one after them, newest first. */
export function byDeadline(a: PaypalDispute, b: PaypalDispute): number {
  if (a.sellerDue && b.sellerDue) return a.sellerDue.localeCompare(b.sellerDue);
  if (a.sellerDue || b.sellerDue) return a.sellerDue ? -1 : 1;
  return b.createdAt.localeCompare(a.createdAt);
}

/**
 * The account's open disputes, soonest seller deadline first. `sourceId` is the id the account is read as (a store
 * id, or "pp.<key>"). Cached 15 min like the balances; tagged with the account (a store page's Refresh) and
 * PAYPAL_ACCOUNTS_TAG (the PayPal account page lists every account's). Demo store → fixtures.
 */
export async function getPaypalDisputes(sourceId: string): Promise<DataResult<{ disputes: PaypalDispute[]; fetchedAt: number }>> {
  "use cache";
  cacheTag(`store:${sourceId}`, `paypal:${sourceId}`, PAYPAL_ACCOUNTS_TAG);
  let result: DataResult<{ disputes: PaypalDispute[]; fetchedAt: number }>;
  try {
    const fetchedAt = Date.now();
    const { demo, creds } = await paypalCredentials(sourceId);
    let raw: RawDispute[];
    if (demo) {
      raw = demoPaypalDisputes().filter((d) => isOpenState(d.dispute_state));
    } else {
      // one list per state: no reliance on a multi-value filter, and every summary keeps the state it was listed in
      const lists = await Promise.all(OPEN_DISPUTE_STATES.map((state) => listState(sourceId, creds, state)));
      const seen = new Set<string>();
      const summaries = lists.flat().filter((d) => d.dispute_id && !seen.has(d.dispute_id) && Boolean(seen.add(d.dispute_id)));
      // the list leaves out the invoice number (and, on older API versions, the deadline): read each open dispute
      raw = await mapPool(summaries, DETAIL_POOL, async (s, i) => {
        if (i >= MAX_DETAILS || !DISPUTE_ID.test(s.dispute_id ?? "")) return s;
        try {
          const detail = await paypalGet<RawDispute>(sourceId, creds, `/v1/customer/disputes/${s.dispute_id}`, {});
          return { ...s, ...detail, dispute_state: detail.dispute_state ?? s.dispute_state };
        } catch (e) {
          // the list worked, so this is one dispute's hiccup: keep its summary (no order link) — but not a rate limit
          if (e instanceof PaypalError && e.code === "rate_limited") throw e;
          return s;
        }
      });
    }
    const disputes = raw
      .map((d) => toDispute(d, isOpenState(d.dispute_state) ? d.dispute_state : "REQUIRED_ACTION"))
      .filter((d): d is PaypalDispute => d !== null)
      .sort(byDeadline);
    result = { ok: true, data: { disputes, fetchedAt } };
  } catch (e) {
    result = paypalFailure(e);
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ store and order of a dispute */

/** findOrdersByPaymentIds takes ≤ 50 ids per call. */
const LOOKUP_CHUNK = 50;

/** The store (and its order) a dispute is for. */
export type DisputeOwner = { storeId: string; store: string; order: OrderRef };

/**
 * Which store's order each dispute's invoice ID belongs to, keyed by invoice ID: every store using the account is
 * asked for orders with those payment IDs (open disputes are few, so this is one small query per store). Stores in
 * the given order: should two claim the same ID, the first keeps it. `failed` = stores whose orders couldn't be read.
 */
export async function disputeOwners(
  stores: { id: string; name: string }[],
  disputes: PaypalDispute[],
): Promise<{ owners: Map<string, DisputeOwner>; failed: string[] }> {
  const owners = new Map<string, DisputeOwner>();
  const failed: string[] = [];
  const ids = [...new Set(disputes.map((d) => d.invoiceId).filter(isPaymentIdLike))].sort();
  if (!ids.length) return { owners, failed };
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += LOOKUP_CHUNK) chunks.push(ids.slice(i, i + LOOKUP_CHUNK));
  const found = await mapPool(stores, 3, async (s) => {
    const results = await Promise.all(chunks.map((chunk) => findOrdersByPaymentIds(s.id, chunk).catch(() => null)));
    return { s, ok: results.every((r) => r?.ok), map: Object.assign({}, ...results.map((r) => (r?.ok ? r.data : {}))) as Record<string, OrderRef> };
  });
  for (const { s, ok, map } of found) {
    if (!ok) failed.push(s.name);
    for (const [id, order] of Object.entries(map)) if (!owners.has(id)) owners.set(id, { storeId: s.id, store: s.name, order });
  }
  return { owners, failed };
}

export type StoreDispute = PaypalDispute & { order: OrderRef | null };

/**
 * The open disputes a store's own PayPal page shows: on its own account every one (with the order when it is one of
 * the store's), on a shared account only those of the store's orders. `shopify: false` (the store's Shopify can't
 * be read): no order lookup — its own account's disputes without orders, none on a shared account. `unknown` = a
 * shared account whose disputes couldn't be told apart (set whatever their number, so it says nothing about other stores).
 */
export async function getStorePaypalDisputes(
  storeOrId: string | StoreConfig,
  opts: { shopify: boolean },
): Promise<DataResult<{ disputes: StoreDispute[]; fetchedAt: number; unknown: boolean }>> {
  const store = typeof storeOrId === "string" ? await getStore(storeOrId) : storeOrId;
  if (!store?.paypal) return { ok: false, error: { code: "not_configured", message: "No PayPal credentials for this store" } };
  const res = await getPaypalDisputes(paypalSourceId(store));
  if (!res.ok) return res;
  const shared = isPaypalShared(store);
  const { disputes, fetchedAt } = res.data;
  if (!opts.shopify) {
    return { ok: true, data: { disputes: shared ? [] : disputes.map((d) => ({ ...d, order: null })), fetchedAt, unknown: shared } };
  }
  const { owners, failed } = await disputeOwners([{ id: store.id, name: store.label ?? store.id }], disputes);
  const withOrder = disputes.map((d) => ({ ...d, order: (d.invoiceId && owners.get(d.invoiceId)?.order) || null }));
  if (!shared) return { ok: true, data: { disputes: withOrder, fetchedAt, unknown: false } };
  // a shared account: only this store's — and when its orders couldn't be read, none can be told apart
  return { ok: true, data: { disputes: withOrder.filter((d) => d.order), fetchedAt, unknown: failed.length > 0 } };
}
