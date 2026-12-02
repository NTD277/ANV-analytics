import "server-only";
import { addDays, eachDay, todayInZone } from "@/lib/date-range";
import type { GraphqlError } from "./client";
import type { PageInfo } from "./payouts";

/**
 * Shopify Payments "Order transactions" core: balance transactions + enrichment, shared by the
 * cached page reads (lib/shopify/payouts.ts) and the CSV export (lib/shopify/transactions-export.ts).
 *
 * Every Shopify call goes through an injected `Gql` / `RestGet` function, so this module has no
 * dependency on the store registry or on Next (the export is validated against a real store from a
 * plain node script). Verified on a real store (Admin API 2026-10):
 *  - balanceTransactions has no card / payout-date / available-on fields → enrich with
 *    nodes(OrderTransaction) (≈6 points per 100 ids), nodes(ShopifyPaymentsPayout) (issuedAt = payout date),
 *    and per-day `payout_date:<d>` / `available_on:<d>` searches (they return Shopify's own dates, including
 *    the ESTIMATED payout date of pending rows).
 *  - associatedPayout.status can be IN_TRANSIT (deprecated, undocumented for transactions) → statuses are strings.
 *  - `payout_status:scheduled` also matches IN_TRANSIT rows; `payments_transfer_id:<payout id>` lists a payout's rows.
 */

export type Gql = <T>(query: string, variables?: Record<string, unknown>) => Promise<{ data: T; errors: GraphqlError[] }>;
export type RestGet = <T>(pathAndQuery: string) => Promise<T>;

/* ------------------------------------------------------------------ filters */

/** Filter groups → ShopifyPaymentsTransactionType values (lowercased in the search query). */
export const TXN_GROUPS = {
  charge: ["CHARGE", "CHARGE_ADJUSTMENT"],
  refund: ["REFUND", "REFUND_ADJUSTMENT", "REFUND_FAILURE"],
  dispute: [
    "DISPUTE_WITHDRAWAL",
    "DISPUTE_REVERSAL",
    "CHARGEBACK_FEE",
    "CHARGEBACK_FEE_REFUND",
    "CHARGEBACK_HOLD",
    "CHARGEBACK_HOLD_RELEASE",
  ],
  adjustment: ["ADJUSTMENT", "APPLICATION_FEE_REFUND"],
  reserve: ["RESERVED_FUNDS", "RESERVED_FUNDS_REVERSAL", "RESERVED_FUNDS_WITHDRAWAL"],
  payout: ["TRANSFER", "TRANSFER_FAILURE", "TRANSFER_CANCEL", "TRANSFER_REFUND"],
} as const;
export type TxnGroup = keyof typeof TXN_GROUPS;
export const TXN_GROUP_KEYS = Object.keys(TXN_GROUPS) as TxnGroup[];

/** Payout statuses a transaction can have (IN_TRANSIT is deprecated but still returned). */
export const TXN_PAYOUT_STATUSES = ["PENDING", "SCHEDULED", "IN_TRANSIT", "PAID", "FAILED", "CANCELED", "ACTION_REQUIRED"] as const;
export type TxnPayoutStatus = (typeof TXN_PAYOUT_STATUSES)[number];

export type TxnSearch = {
  groups: TxnGroup[];
  payoutStatuses: TxnPayoutStatus[];
  /** processed_at bounds with offset (lib/date-range searchFrom / searchToExclusive), or null. */
  from: string | null;
  toExclusive: string | null;
  /** Only the transactions of one payout (numeric id). */
  payoutId: string | null;
};

export const EMPTY_SEARCH: TxnSearch = { groups: [], payoutStatuses: [], from: null, toExclusive: null, payoutId: null };

export function hasActiveSearch(s: TxnSearch): boolean {
  return s.groups.length > 0 || s.payoutStatuses.length > 0 || s.from != null || s.toExclusive != null;
}

function orTerms(field: string, values: readonly string[]): string {
  if (!values.length) return "";
  const terms = values.map((v) => `${field}:${v}`);
  return terms.length === 1 ? terms[0] : `(${terms.join(" OR ")})`;
}

/** Admin search string + hideTransfers flag (payout rows are shown only when the "Payouts" type is selected). */
export function txnSearchQuery(s: TxnSearch): { query: string | null; hideTransfers: boolean } {
  const types = s.groups.flatMap((g) => TXN_GROUPS[g]).map((t) => t.toLowerCase());
  const parts = [
    orTerms("transaction_type", types),
    orTerms(
      "payout_status",
      [...new Set(s.payoutStatuses.flatMap((x) => (x === "SCHEDULED" ? ["SCHEDULED", "IN_TRANSIT"] : [x])))].map((x) => x.toLowerCase()),
    ),
    s.from ? `processed_at:>='${s.from}'` : "",
    s.toExclusive ? `processed_at:<'${s.toExclusive}'` : "",
    s.payoutId && /^\d{1,20}$/.test(s.payoutId) ? `payments_transfer_id:${s.payoutId}` : "",
  ].filter(Boolean);
  return { query: parts.length ? parts.join(" ") : null, hideTransfers: !s.groups.includes("payout") };
}

/* ------------------------------------------------------------------ row types */

export type FeeLine = {
  /** Shopify fee type, e.g. "processing_fee", "foreign_exchange_fee". */
  type: string;
  amount: number;
  currency: string;
  /** Fraction, e.g. 0.039. */
  rate: number | null;
  rateName: string | null;
  flatFee: number;
  flatFeeCurrency: string | null;
  tax: number;
};

/** What the order transaction behind a balance transaction adds (card, presentment money, fees). */
export type OrderTxnInfo = {
  id: string;
  kind: string | null;
  icon: { url: string; alt: string } | null;
  isCard: boolean;
  /** Shopify card brand handle: visa, master, american_express, discover, jcb … */
  cardBrand: string | null;
  cardCompany: string | null;
  wallet: string | null;
  /** In-person (POS device) payment. */
  cardPresent: boolean;
  /** snake_case payment method name ("card", "paypal" …). */
  paymentMethodName: string | null;
  presentment: { amount: number; currency: string } | null;
  settlementCurrency: string | null;
  /** Kept as Shopify's decimal string (e.g. "7.8444"). */
  settlementRate: string | null;
  fees: FeeLine[];
};

/** A balance transaction as listed by Shopify. */
export type BaseTxn = {
  id: string;
  type: string;
  test: boolean;
  /** ISO timestamp (processed at). */
  date: string;
  sourceType: string | null;
  adjustmentReason: string | null;
  amount: number;
  fee: number;
  net: number;
  currency: string;
  /** Numeric order id + name (e.g. "#SOL 2911"). */
  order: { id: string; name: string } | null;
  /** Numeric OrderTransaction id the balance transaction comes from. */
  orderTxnId: string | null;
  /** Numeric payout id (null while pending) + payout status (PENDING, IN_TRANSIT, PAID …). */
  payout: { id: string | null; status: string };
};

export type TxnRow = BaseTxn & {
  /** Payout date "YYYY-MM-DD" (shop time): the payout's date, or Shopify's estimate while pending. */
  payoutDate: string | null;
  payoutDateEstimated: boolean;
  info: OrderTxnInfo | null;
  /**
   * Card icon of the order's payment, for rows Shopify ties to an order but not to one order
   * transaction (e.g. ADJUSTMENT "Dispute prevention fee debit"). Display only — never exported.
   */
  orderIcon: { url: string; alt: string } | null;
};

export type TxnPage = { rows: BaseTxn[]; pageInfo: PageInfo };
export type TxnError = { code: string; message: string };

/* ------------------------------------------------------------------ helpers */

export function numericId(gid: string): string {
  return gid.slice(gid.lastIndexOf("/") + 1);
}

const num = (v: string | number | null | undefined) => {
  const n = typeof v === "number" ? v : Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export function snakeCase(s: string): string {
  return s
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Run `fn` over items with at most `limit` in flight; results keep input order. */
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Error for a null shopifyPaymentsAccount. Only a real ACCESS_DENIED means "scopes missing" — other partial errors
 * (e.g. "Field inside method payout_schedule is not available for this account") must not show the scopes banner.
 */
export function accountError(errors: GraphqlError[]): TxnError {
  const e = errors.find((x) => x.path?.[0] === "shopifyPaymentsAccount") ?? errors[0];
  if (e && (e.extensions?.code === "ACCESS_DENIED" || /access denied/i.test(e.message))) return { code: "access_denied", message: e.message };
  if (e) return { code: "graphql_error", message: e.message };
  return { code: "no_payments_account", message: "Shopify Payments isn't set up on this store." };
}

/* ------------------------------------------------------------------ balance transactions page */

/** A balance transaction's fields (RawTxn), for the page query and the by-id lookup. */
const TXN_NODE_FIELDS = /* GraphQL */ `
          id
          type
          test
          transactionDate
          sourceType
          adjustmentReason
          sourceOrderTransactionId
          amount { amount currencyCode }
          fee { amount }
          net { amount }
          associatedOrder { id name }
          associatedPayout { id status }
`;

export const TXN_PAGE_QUERY = /* GraphQL */ `
  query BalanceTransactions(
    $first: Int
    $last: Int
    $after: String
    $before: String
    $query: String
    $hideTransfers: Boolean
    $reverse: Boolean
  ) {
    shopifyPaymentsAccount {
      balanceTransactions(
        first: $first
        last: $last
        after: $after
        before: $before
        query: $query
        hideTransfers: $hideTransfers
        sortKey: PROCESSED_AT
        reverse: $reverse
      ) {
        pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
        nodes { ${TXN_NODE_FIELDS} }
      }
    }
  }
`;

/** The balance transactions ticked on the Order transactions page (export scope "selected"), by id. */
const TXN_NODES_QUERY = /* GraphQL */ `
  query BalanceTransactionNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ShopifyPaymentsBalanceTransaction { ${TXN_NODE_FIELDS} }
    }
  }
`;

type RawTxn = {
  id: string;
  type: string;
  test: boolean;
  transactionDate: string;
  sourceType: string | null;
  adjustmentReason: string | null;
  sourceOrderTransactionId: string | number | null;
  amount: { amount: string; currencyCode: string };
  fee: { amount: string };
  net: { amount: string };
  associatedOrder: { id: string; name: string } | null;
  associatedPayout: { id: string | null; status: string | null } | null;
};

type TxnPageData = {
  shopifyPaymentsAccount: { balanceTransactions: { pageInfo: PageInfo; nodes: RawTxn[] } } | null;
};

export function toBaseTxn(t: RawTxn): BaseTxn {
  return {
    id: numericId(t.id),
    type: t.type,
    test: Boolean(t.test),
    date: t.transactionDate,
    sourceType: t.sourceType ?? null,
    adjustmentReason: t.adjustmentReason ?? null,
    amount: num(t.amount.amount),
    fee: num(t.fee.amount),
    net: num(t.net.amount),
    currency: t.amount.currencyCode,
    order: t.associatedOrder ? { id: numericId(t.associatedOrder.id), name: t.associatedOrder.name } : null,
    orderTxnId: t.sourceOrderTransactionId != null && String(t.sourceOrderTransactionId) !== "0" ? String(t.sourceOrderTransactionId) : null,
    payout: {
      id: t.associatedPayout?.id ? numericId(t.associatedPayout.id) : null,
      status: (t.associatedPayout?.status ?? "PENDING").toUpperCase(),
    },
  };
}

export type PageRequest = {
  search: TxnSearch;
  /** true = newest first (Shopify admin default). */
  reverse: boolean;
  size: number;
  after: string | null;
  before: string | null;
};

/** One page of balance transactions (no enrichment). */
export async function fetchTxnPage(gql: Gql, req: PageRequest): Promise<{ ok: true; data: TxnPage } | { ok: false; error: TxnError }> {
  const { query, hideTransfers } = txnSearchQuery(req.search);
  const paging = req.before && !req.after ? { last: req.size, before: req.before } : { first: req.size, after: req.after };
  const { data, errors } = await gql<TxnPageData>(TXN_PAGE_QUERY, { ...paging, query, hideTransfers, reverse: req.reverse });
  const acc = data.shopifyPaymentsAccount;
  if (!acc) return { ok: false, error: accountError(errors) };
  return { ok: true, data: { rows: acc.balanceTransactions.nodes.map(toBaseTxn), pageInfo: acc.balanceTransactions.pageInfo } };
}

/** Ids per nodes(ids:) call (Shopify's maximum; checked on a real store: 250 balance transactions cost 3). */
const NODES_PER_CALL = 250;

/**
 * Balance transactions by numeric id, in the order of `ids` (the export then sorts them like the list). An id Shopify
 * doesn't return (another store's, a typo) is left out, not an error. Read NODES_PER_CALL at a time.
 */
export async function fetchTxnsByIds(gql: Gql, ids: readonly string[]): Promise<{ ok: true; data: BaseTxn[] } | { ok: false; error: TxnError }> {
  const found = new Map<string, BaseTxn>();
  for (let i = 0; i < ids.length; i += NODES_PER_CALL) {
    const { data, errors } = await gql<{ nodes: (RawTxn | Record<string, never> | null)[] | null }>(TXN_NODES_QUERY, {
      ids: ids.slice(i, i + NODES_PER_CALL).map((id) => `gid://shopify/ShopifyPaymentsBalanceTransaction/${id}`),
    });
    if (!data?.nodes) {
      const e = errors[0];
      if (e && (e.extensions?.code === "ACCESS_DENIED" || /access denied/i.test(e.message))) return { ok: false, error: { code: "access_denied", message: e.message } };
      return { ok: false, error: { code: "graphql_error", message: e?.message ?? "Shopify returned no transactions." } };
    }
    for (const n of data.nodes) {
      if (n && "id" in n && typeof n.id === "string") {
        const row = toBaseTxn(n as RawTxn);
        found.set(row.id, row);
      }
    }
  }
  return { ok: true, data: ids.flatMap((id) => found.get(id) ?? []) };
}

/* ------------------------------------------------------------------ order transactions (card, presentment, fees) */

const ORDER_TXN_FIELDS = /* GraphQL */ `
        id
        kind
        gateway
        device { id }
        paymentIcon { url altText }
        paymentDetails {
          __typename
          ... on CardPaymentDetails { company wallet paymentMethodName }
          ... on PaypalWalletPaymentDetails { paymentMethodName }
          ... on LocalPaymentMethodsPaymentDetails { paymentMethodName }
          ... on ShopPayInstallmentsPaymentDetails { paymentMethodName }
        }
        amountSet { presentmentMoney { amount currencyCode } }
        settlementCurrency
        settlementCurrencyRate
`;

/** With the fee breakdown (page popovers). */
export const ORDER_TXN_QUERY = /* GraphQL */ `
  query OrderTransactionNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on OrderTransaction {
        ${ORDER_TXN_FIELDS}
        fees {
          type
          amount { amount currencyCode }
          rate
          rateName
          flatFee { amount currencyCode }
          taxAmount { amount }
        }
      }
    }
  }
`;

/** Without fees: measured ~2× faster per id, used by the export (the CSV has no fee breakdown). */
export const ORDER_TXN_LITE_QUERY = /* GraphQL */ `
  query OrderTransactionNodesLite($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on OrderTransaction {
        ${ORDER_TXN_FIELDS}
      }
    }
  }
`;

type RawOrderTxn = {
  id?: string;
  kind?: string | null;
  gateway?: string | null;
  device?: { id: string } | null;
  paymentIcon?: { url: string; altText: string | null } | null;
  paymentDetails?: {
    __typename: string;
    company?: string | null;
    wallet?: string | null;
    paymentMethodName?: string | null;
  } | null;
  amountSet?: { presentmentMoney: { amount: string; currencyCode: string } } | null;
  settlementCurrency?: string | null;
  settlementCurrencyRate?: string | number | null;
  fees?: {
    type: string;
    amount: { amount: string; currencyCode: string };
    rate: string | number | null;
    rateName: string | null;
    flatFee: { amount: string; currencyCode: string } | null;
    taxAmount: { amount: string } | null;
  }[];
};

/** Card brand handle like Shopify's export: from the payment icon file name (…/payment_icons/master-<hash>.svg.png). */
export function cardBrandOf(iconUrl: string | null | undefined, company: string | null | undefined): string | null {
  const fromIcon = iconUrl?.match(/\/payment_icons\/([a-z0-9_]+?)-[0-9a-f]{8,}\./)?.[1];
  if (fromIcon) return fromIcon;
  if (!company) return null;
  const s = snakeCase(company);
  return s === "mastercard" ? "master" : s === "amex" ? "american_express" : s;
}

export function toOrderTxnInfo(n: RawOrderTxn & { id: string }): OrderTxnInfo {
  const pd = n.paymentDetails ?? null;
  const isCard = pd?.__typename === "CardPaymentDetails";
  const pm = pd?.paymentMethodName ? snakeCase(pd.paymentMethodName) : isCard ? "card" : n.gateway ? snakeCase(n.gateway) : null;
  const p = n.amountSet?.presentmentMoney;
  return {
    id: numericId(n.id),
    kind: n.kind ?? null,
    icon: n.paymentIcon?.url ? { url: n.paymentIcon.url, alt: n.paymentIcon.altText ?? pd?.company ?? "" } : null,
    isCard,
    cardBrand: isCard ? cardBrandOf(n.paymentIcon?.url, pd?.company) : null,
    cardCompany: isCard ? pd?.company ?? null : null,
    wallet: isCard ? pd?.wallet ?? null : null,
    cardPresent: Boolean(n.device?.id),
    paymentMethodName: pm,
    presentment: p ? { amount: num(p.amount), currency: p.currencyCode } : null,
    settlementCurrency: n.settlementCurrency ?? null,
    settlementRate: n.settlementCurrencyRate != null ? String(n.settlementCurrencyRate) : null,
    fees: (n.fees ?? []).map((f) => ({
      type: f.type,
      amount: num(f.amount.amount),
      currency: f.amount.currencyCode,
      rate: f.rate != null && Number.isFinite(Number(f.rate)) ? Number(f.rate) : null,
      rateName: f.rateName ?? null,
      flatFee: num(f.flatFee?.amount),
      flatFeeCurrency: f.flatFee?.currencyCode ?? null,
      tax: num(f.taxAmount?.amount),
    })),
  };
}

export type OrderTxnFetchOptions = {
  /** Include the fee breakdown (slower). Default true. */
  fees?: boolean;
  /** Ids per nodes() call (≤100) and parallel calls. */
  chunkSize?: number;
  concurrency?: number;
};

/**
 * OrderTransaction details by numeric id. Ids Shopify can't return (e.g. orders older than 60 days without
 * read_all_orders) map to null.
 */
export async function fetchOrderTxnInfo(
  gql: Gql,
  ids: string[],
  cache?: Map<string, OrderTxnInfo | null>,
  opts: OrderTxnFetchOptions = {},
): Promise<Map<string, OrderTxnInfo | null>> {
  const out = cache ?? new Map<string, OrderTxnInfo | null>();
  const todo = [...new Set(ids)].filter((id) => /^\d{1,20}$/.test(id) && !out.has(id));
  const query = opts.fees === false ? ORDER_TXN_LITE_QUERY : ORDER_TXN_QUERY;
  await mapLimit(chunk(todo, Math.min(100, opts.chunkSize ?? 100)), opts.concurrency ?? 2, async (part) => {
    const { data } = await gql<{ nodes: (RawOrderTxn | null)[] }>(query, {
      ids: part.map((id) => `gid://shopify/OrderTransaction/${id}`),
    });
    part.forEach((id) => out.set(id, null));
    for (const n of data.nodes ?? []) if (n?.id) out.set(numericId(n.id), toOrderTxnInfo(n as RawOrderTxn & { id: string }));
  });
  return out;
}

/* ------------------------------------------------------------------ payouts (issuedAt = payout date) */

export const PAYOUT_NODES_QUERY = /* GraphQL */ `
  query PayoutNodes($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on ShopifyPaymentsPayout { id legacyResourceId issuedAt status }
    }
  }
`;

export type PayoutInfo = { issuedAt: string; status: string };

export async function fetchPayoutInfo(gql: Gql, ids: string[], cache?: Map<string, PayoutInfo | null>): Promise<Map<string, PayoutInfo | null>> {
  const out = cache ?? new Map<string, PayoutInfo | null>();
  const todo = [...new Set(ids)].filter((id) => /^\d{1,20}$/.test(id) && !out.has(id));
  await mapLimit(chunk(todo, 100), 2, async (part) => {
    const { data } = await gql<{ nodes: ({ id?: string; legacyResourceId?: string; issuedAt?: string; status?: string } | null)[] }>(
      PAYOUT_NODES_QUERY,
      { ids: part.map((id) => `gid://shopify/ShopifyPaymentsPayout/${id}`) },
    );
    part.forEach((id) => out.set(id, null));
    for (const n of data.nodes ?? []) {
      if (n?.id && n.issuedAt) out.set(String(n.legacyResourceId ?? numericId(n.id)), { issuedAt: n.issuedAt, status: n.status ?? "" });
    }
  });
  return out;
}

/* ------------------------------------------------------------------ id-only searches (payout date / available on) */

export const TXN_IDS_QUERY = /* GraphQL */ `
  query BalanceTransactionIds($query: String, $after: String) {
    shopifyPaymentsAccount {
      balanceTransactions(first: 250, after: $after, query: $query) {
        pageInfo { hasNextPage endCursor }
        nodes { id }
      }
    }
  }
`;

type IdsData = {
  shopifyPaymentsAccount: { balanceTransactions: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { id: string }[] } } | null;
};

/** Every balance transaction id matching `query` (transfers included). */
export async function fetchTxnIds(gql: Gql, query: string, maxPages = 40): Promise<string[]> {
  const ids: string[] = [];
  let after: string | null = null;
  for (let i = 0; i < maxPages; i++) {
    const res: { data: IdsData; errors: GraphqlError[] } = await gql<IdsData>(TXN_IDS_QUERY, { query, after });
    const bt = res.data.shopifyPaymentsAccount?.balanceTransactions;
    if (!bt) {
      const err = accountError(res.errors);
      throw Object.assign(new Error(err.message), { code: err.code });
    }
    for (const n of bt.nodes) ids.push(numericId(n.id));
    if (!bt.pageInfo.hasNextPage || !bt.pageInfo.endCursor) break;
    after = bt.pageInfo.endCursor;
  }
  return ids;
}

/**
 * Assign a calendar day to ids by running `${prefix}${day}` searches day by day (4 at a time) from `firstDay`,
 * stopping once every id in `want` has a day or after `lastDay`.
 */
async function assignDays(
  gql: Gql,
  days: string[],
  queryFor: (day: string) => string,
  want: Set<string>,
  out: Map<string, string>,
): Promise<void> {
  const missing = () => [...want].some((id) => !out.has(id));
  for (let i = 0; i < days.length && missing(); i += 4) {
    const batch = days.slice(i, i + 4);
    const found = await Promise.all(batch.map((d) => fetchTxnIds(gql, queryFor(d))));
    batch.forEach((d, j) => found[j].forEach((id) => !out.has(id) && out.set(id, d)));
  }
}

/**
 * {balance transaction id → ESTIMATED payout date} for every pending transaction, from Shopify's own
 * `payout_date:<day>` search (scans yesterday … today + `horizonDays`).
 */
export async function fetchPendingPayoutDates(gql: Gql, today: string, horizonDays = 21): Promise<Record<string, string>> {
  const pending = new Set(await fetchTxnIds(gql, "payout_status:pending"));
  const out = new Map<string, string>();
  if (pending.size) {
    await assignDays(gql, eachDay(addDays(today, -1), addDays(today, horizonDays)), (d) => `payout_status:pending payout_date:${d}`, pending, out);
  }
  return Object.fromEntries(out);
}

/**
 * {balance transaction id → "available on" date} for the given rows, from `available_on:<day>` searches restricted
 * to the rows' processed_at window (so each search only returns rows of this window).
 */
export async function fetchAvailableOnDates(
  gql: Gql,
  rows: Pick<BaseTxn, "id" | "date">[],
  timeZone: string,
  cache?: Map<string, string>,
  horizonDays = 21,
): Promise<Map<string, string>> {
  const out = cache ?? new Map<string, string>();
  const want = new Set(rows.map((r) => r.id).filter((id) => !out.has(id)));
  if (!want.size) return out;
  const times = rows.filter((r) => want.has(r.id)).map((r) => Date.parse(r.date)).filter(Number.isFinite);
  if (!times.length) return out;
  const min = Math.min(...times);
  const max = Math.max(...times);
  const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
  const window = `processed_at:>='${iso(min - 1000)}' processed_at:<='${iso(max + 1000)}'`;
  const firstDay = addDays(todayInZone(timeZone, new Date(min)), -1);
  const lastDay = addDays(todayInZone(timeZone, new Date(max)), horizonDays);
  await assignDays(gql, eachDay(firstDay, lastDay), (d) => `available_on:${d} ${window}`, want, out);
  return out;
}

/**
 * "Available on" lookups shared by every page of a long export: each `available_on:<day>` search (optionally
 * narrowed by `extraQuery`, e.g. the export's processed_at bounds) runs once and fills one map. Pages go back in
 * time and a row becomes available a few days after it is processed, so each new page usually needs just one
 * new day (instead of ~8 window-restricted searches per page).
 */
export function createAvailableOnIndex(gql: Gql, timeZone: string, extraQuery: string | null, horizonDays = 21) {
  const map = new Map<string, string>();
  const scans = new Map<string, Promise<void>>();
  const scanDay = (day: string): Promise<void> => {
    let p = scans.get(day);
    if (!p) {
      p = fetchTxnIds(gql, `available_on:${day}${extraQuery ? ` ${extraQuery}` : ""}`).then((ids) => {
        for (const id of ids) if (!map.has(id)) map.set(id, day);
      });
      p.catch(() => scans.delete(day)); // a failed day can be retried by a later page
      scans.set(day, p);
    }
    return p;
  };
  return {
    map,
    async resolve(rows: Pick<BaseTxn, "id" | "date">[]): Promise<Map<string, string>> {
      const want = rows.filter((r) => !map.has(r.id));
      if (!want.length) return map;
      const times = want.map((r) => Date.parse(r.date)).filter(Number.isFinite);
      if (!times.length) return map;
      const days = eachDay(
        addDays(todayInZone(timeZone, new Date(Math.min(...times))), -1),
        addDays(todayInZone(timeZone, new Date(Math.max(...times))), horizonDays),
      );
      const missing = () => want.some((r) => !map.has(r.id));
      for (let i = 0; i < days.length && missing(); i += 4) await Promise.all(days.slice(i, i + 4).map(scanDay));
      return map;
    },
  };
}

/* ------------------------------------------------------------------ order card icons */

/** Validated on the real store (cost ≈4 per order). */
export const ORDER_CARD_QUERY = /* GraphQL */ `
  query OrderCardIcons($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Order {
        id
        transactions(first: 5) {
          kind
          status
          paymentIcon { url altText }
          paymentDetails { __typename ... on CardPaymentDetails { company } }
        }
      }
    }
  }
`;

type RawOrderCard = {
  id?: string;
  transactions?: {
    kind: string;
    status: string;
    paymentIcon: { url: string; altText: string | null } | null;
    paymentDetails: { __typename: string; company?: string | null } | null;
  }[];
} | null;

/** {numeric order id → card icon of its successful card payment} (orders without a card payment are left out). */
export async function fetchOrderCardIcons(gql: Gql, orderIds: string[]): Promise<Map<string, { url: string; alt: string }>> {
  const ids = [...new Set(orderIds)].filter((id) => /^\d{1,20}$/.test(id));
  const out = new Map<string, { url: string; alt: string }>();
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50).map((id) => `gid://shopify/Order/${id}`);
    const { data } = await gql<{ nodes: RawOrderCard[] }>(ORDER_CARD_QUERY, { ids: chunk });
    for (const n of data.nodes ?? []) {
      if (!n?.id) continue;
      const tx =
        n.transactions?.find((t) => t.status === "SUCCESS" && (t.kind === "SALE" || t.kind === "CAPTURE") && t.paymentIcon?.url) ??
        n.transactions?.find((t) => t.status === "SUCCESS" && t.paymentIcon?.url);
      if (tx?.paymentIcon?.url && tx.paymentDetails?.__typename === "CardPaymentDetails") {
        out.set(numericId(n.id), { url: tx.paymentIcon.url, alt: tx.paymentIcon.altText ?? tx.paymentDetails.company ?? "" });
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ enrichment */

export type EnrichOptions = {
  timeZone: string;
  /** Lazily loaded {txn id → estimated payout date} (only called when the rows contain pending transactions). */
  pendingDates: () => Promise<Record<string, string>>;
  orderTxnCache?: Map<string, OrderTxnInfo | null>;
  /** How order transactions are fetched (the export skips fees and uses smaller parallel batches). */
  orderTxnFetch?: OrderTxnFetchOptions;
  payoutCache?: Map<string, PayoutInfo | null>;
  /** Look up card icons for order-linked rows without an order transaction (page only; default true). */
  orderIcons?: boolean;
  /** Throw on enrichment failures (export) instead of degrading to un-enriched rows (page). */
  strict?: boolean;
};

/** Adds card/presentment/fee details and payout dates to balance transactions. */
export async function enrichTxnRows(gql: Gql, rows: BaseTxn[], o: EnrichOptions): Promise<{ rows: TxnRow[]; degraded: boolean }> {
  let degraded = false;
  const soft = async <T>(p: Promise<T>, fallback: T): Promise<T> => {
    try {
      return await p;
    } catch (e) {
      if (o.strict) throw e;
      degraded = true;
      return fallback;
    }
  };
  const otxIds = rows.map((r) => r.orderTxnId).filter((x): x is string => Boolean(x));
  const payoutIds = rows.map((r) => r.payout.id).filter((x): x is string => Boolean(x));
  const hasPending = rows.some((r) => !r.payout.id && r.payout.status === "PENDING");
  const iconOrderIds = o.orderIcons === false ? [] : rows.filter((r) => !r.orderTxnId && r.order).map((r) => r.order!.id);
  const [infos, payouts, pending, orderIcons] = await Promise.all([
    otxIds.length
      ? soft(fetchOrderTxnInfo(gql, otxIds, o.orderTxnCache, o.orderTxnFetch), new Map<string, OrderTxnInfo | null>())
      : new Map<string, OrderTxnInfo | null>(),
    payoutIds.length ? soft(fetchPayoutInfo(gql, payoutIds, o.payoutCache), new Map<string, PayoutInfo | null>()) : new Map<string, PayoutInfo | null>(),
    hasPending ? soft(o.pendingDates(), {} as Record<string, string>) : ({} as Record<string, string>),
    iconOrderIds.length
      ? soft(fetchOrderCardIcons(gql, iconOrderIds), new Map<string, { url: string; alt: string }>())
      : new Map<string, { url: string; alt: string }>(),
  ]);
  return {
    degraded,
    rows: rows.map((r) => {
      const p = r.payout.id ? payouts.get(r.payout.id) : null;
      const estimated = !r.payout.id ? pending[r.id] ?? null : null;
      return {
        ...r,
        info: r.orderTxnId ? infos.get(r.orderTxnId) ?? null : null,
        orderIcon: !r.orderTxnId && r.order ? orderIcons.get(r.order.id) ?? null : null,
        payoutDate: p ? todayInZone(o.timeZone, new Date(p.issuedAt)) : estimated,
        payoutDateEstimated: !p && estimated != null,
      };
    }),
  };
}

/** Types whose amount is the order transaction's own amount (so presentment money / fee breakdown apply). */
export function showsOrderMoney(type: string): boolean {
  return type === "CHARGE" || type === "REFUND";
}

/**
 * Presentment amount for a row (signed like the row amount), or null when it doesn't describe this row.
 * Charges/refunds always match their order transaction; disputes only when the amounts correspond (full chargebacks).
 */
export function presentmentFor(r: Pick<TxnRow, "type" | "amount" | "currency" | "info">): { amount: number; currency: string } | null {
  const p = r.info?.presentment;
  if (!p) return null;
  const sign = r.amount < 0 ? -1 : 1;
  const signed = { amount: sign * Math.abs(p.amount), currency: p.currency };
  if (showsOrderMoney(r.type)) return signed;
  if (!r.type.startsWith("DISPUTE_")) return null;
  const abs = Math.abs(r.amount);
  if (p.currency === r.currency) return Math.abs(Math.abs(p.amount) - abs) < 0.011 ? signed : null;
  const rate = Number(r.info?.settlementRate);
  if (!Number.isFinite(rate) || rate <= 0) return null;
  return Math.abs(Math.abs(p.amount) * rate - abs) <= Math.max(0.02, abs * 0.005) ? signed : null;
}
