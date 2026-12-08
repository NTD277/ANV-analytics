import "server-only";
import { cacheTag } from "next/cache";
import { addDays, autoGranularity, diffDays, isValidYmd, RANGE_PRESETS, todayInZone, zonedDayStartISO, type RangeParams } from "@/lib/date-range";
import { percentChange } from "@/lib/format";
import { adminGraphql, gidToId, orderGid, type GraphqlError } from "./client";
import { settle, toDataError, type DataResult } from "./result";
import { num, runShopifyQL } from "./shopifyql";

/**
 * Orders list + order detail (Admin GraphQL 2026-10).
 *
 * URL → normalized filters (parseOrderFilters, whitelisted) → Shopify search string
 * (buildOrdersSearchQuery, pure) → cached reads (listOrders / countOrders / getOrder / getOrderMetrics), plus the
 * tolerant side reads that never hold the list or the order back (getOpenDisputes / getOrderDisputes / getStaleUnfulfilled).
 *
 * Every cached read RETURNS a DataResult ({ ok: false, error: { code, message } } on failure, cached
 * briefly with "shopifyError") instead of throwing: an Error thrown out of a 'use cache' scope loses
 * its `.code`, and its message is hidden in production.
 *
 * Search facts (verified, see research/orders.md):
 *  - Default views are Shopify's own saved searches (Unfulfilled = `status:open fulfillment_status:unshipped,partial` …)
 *  - comma = OR inside one field; space = AND; `NOT`/`-` negate; quote any value with spaces or a time
 *  - date bounds are sent as quoted ISO timestamps with the shop's UTC offset (`created_at:>='…+07:00'`)
 *  - an unknown field drops only that term, an invalid value returns 0 rows → everything is whitelisted here
 */

/* ------------------------------------------------------------------ filter vocabulary */

export const ORDER_VIEWS = ["all", "unfulfilled", "unpaid", "disputes", "open", "archived"] as const;
export type OrderView = (typeof ORDER_VIEWS)[number];

/**
 * Shopify's default order views (live `orderSavedSearches` definitions), plus "disputes": orders with an open
 * chargeback or inquiry, which the admin only shows as a banner on each order. `chargeback_status` needs no
 * scope beyond read_orders; comma = OR (verified live 2026-11-26: SOL 8 needs_response + 3 under_review = 11).
 */
export const VIEW_QUERIES: Record<OrderView, string> = {
  all: "",
  unfulfilled: "status:open fulfillment_status:unshipped,partial",
  unpaid: "status:open financial_status:unpaid",
  disputes: "chargeback_status:needs_response,under_review",
  open: "status:open",
  archived: "status:closed",
};

/** URL value → `financial_status:` value (identical; `unpaid` is what Shopify's own Unpaid view uses). */
export const PAYMENT_FILTERS = [
  "paid",
  "pending",
  "authorized",
  "partially_paid",
  "partially_refunded",
  "refunded",
  "voided",
  "expired",
  "unpaid",
] as const;

/** URL value → `fulfillment_status:` value (Unfulfilled/Fulfilled use the admin's unshipped/shipped). */
export const FULFILLMENT_FILTERS = {
  unfulfilled: "unshipped",
  partial: "partial",
  fulfilled: "shipped",
  scheduled: "scheduled",
  on_hold: "on_hold",
  request_declined: "request_declined",
} as const;

/** URL value → `status:` value (Archived = closed). */
export const STATUS_FILTERS = { open: "open", archived: "closed", canceled: "cancelled" } as const;

/** URL value → `delivery_method:` value (DeliveryMethod.methodType). */
export const DELIVERY_FILTERS = {
  shipping: "shipping",
  local: "local",
  pickup: "pick-up",
  pickup_point: "pickup-point",
  retail: "retail",
  none: "none",
} as const;

export const RETURN_FILTERS = [
  "return_requested",
  "in_progress",
  "inspection_complete",
  "returned",
  "return_failed",
  "no_return",
] as const;

/** `source_name:` values documented by Shopify (web, pos, shopify_draft_order). */
export const CHANNEL_FILTERS = ["web", "pos", "shopify_draft_order"] as const;

export const RISK_FILTERS = ["high", "medium", "low", "none", "pending"] as const;

export const SORT_FIELDS = {
  created_at: "CREATED_AT",
  number: "ORDER_NUMBER",
  updated_at: "UPDATED_AT",
  customer: "CUSTOMER_NAME",
  total: "CURRENT_TOTAL_PRICE",
  items: "TOTAL_ITEMS_QUANTITY",
  payment: "FINANCIAL_STATUS",
  fulfillment: "FULFILLMENT_STATUS",
  destination: "DESTINATION",
} as const;
export type SortField = keyof typeof SORT_FIELDS;
export type SortDir = "asc" | "desc";
export type OrderSortKey = (typeof SORT_FIELDS)[SortField];

/**
 * The list's own sort, not a Shopify sort key (the orders API can't sort by a dispute's due date): disputes by
 * response due date (dueSortIds), soonest first by default. Offered — and the default — on the Disputes tab and
 * whenever the response-due filter is on, when the store's due dates can be read (parseOrderFilters `dueSort`).
 * Pages by number (`?p=`), not by cursor: see listOrdersByDue.
 */
export const DUE_SORT = "due";
export type ListSort = SortField | typeof DUE_SORT;

/** Natural first direction when a sort field is picked (dates/amounts newest/highest first). */
export const SORT_DEFAULT_DIR: Record<SortField, SortDir> = {
  created_at: "desc",
  number: "desc",
  updated_at: "desc",
  customer: "asc",
  total: "desc",
  items: "desc",
  payment: "asc",
  fulfillment: "asc",
  destination: "asc",
};

/**
 * The response-due filter (`due`): disputes that still need a response, by the shop-local day their evidence is due
 * (ShopifyPaymentsDispute.evidenceDueBy: the "challenged automatically on …" date of the admin's banner). Presets are
 * days from today, inclusive: [first, last] offsets.
 */
export const DUE_PRESETS = {
  today: [0, 0],
  tomorrow: [1, 1],
  next_3_days: [0, 2],
  next_7_days: [0, 6],
  next_14_days: [0, 13],
} as const satisfies Record<string, readonly [number, number]>;
export type DuePreset = keyof typeof DUE_PRESETS;
/** `?due=<preset>` or `?due=custom&due_from=YYYY-MM-DD&due_to=YYYY-MM-DD` (shop-local days, inclusive). */
export type DueParams = { due: DuePreset } | { due: "custom"; from: string; to: string };

/** Every URL key the orders list understands (used by "Clear all" and the detail page's back link). */
export const ORDER_FILTER_PARAMS = [
  "q",
  "payment",
  "fulfillment",
  "status",
  "delivery",
  "return",
  "channel",
  "risk",
  "tag",
  "range",
  "from",
  "to",
  "due",
  "due_from",
  "due_to",
] as const;
/** `p` = the page number that travels with the cursor (components/ui/nav.tsx PAGE_INDEX_PARAM). */
export const ORDER_LIST_PARAMS = [...ORDER_FILTER_PARAMS, "view", "sort", "dir", "after", "before", "p"] as const;

export type OrderFilters = {
  view: OrderView;
  q: string;
  payment: string[];
  fulfillment: string[];
  status: string[];
  delivery: string[];
  returns: string[];
  channel: string[];
  risk: string[];
  tags: string[];
  /** Raw (validated) date params, or null for "All time". Resolve with resolveRange in the shop timezone. */
  range: RangeParams | null;
  /** Response-due filter, or null. Resolve with resolveDue, then dueOrderIds → buildOrdersSearchQuery's `dueIds`. */
  due: DueParams | null;
  /** A Shopify sort, or DUE_SORT (only where parseOrderFilters allowed it). */
  sort: ListSort;
  dir: SortDir;
  after: string | null;
  before: string | null;
};

type SearchParams = Record<string, string | string[] | undefined>;

const MAX_Q = 200;
const MAX_TAGS = 10;
const MAX_TAG_LEN = 80;
const CURSOR_RE = /^[A-Za-z0-9+/=_-]{1,1024}$/;

function all(v: string | string[] | undefined): string[] {
  return v == null ? [] : Array.isArray(v) ? v : [v];
}
function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}
/** Keep only whitelisted values, de-duplicated, in whitelist order (stable cache keys). */
function pick(v: string | string[] | undefined, allowed: readonly string[]): string[] {
  const set = new Set(all(v));
  return allowed.filter((a) => set.has(a));
}

/**
 * Whitelist + normalize the orders list URL (bounded cache keys, no raw input reaches Shopify unescaped).
 * `dueSort`: the store's dispute due dates can be read (DISPUTES_SCOPE). Then on the Disputes tab, or with the
 * response-due filter on, DUE_SORT is allowed and is the sort when the URL names none (soonest first); anywhere else
 * `sort=due` falls back to the default.
 */
export function parseOrderFilters(sp: SearchParams, { dueSort = false }: { dueSort?: boolean } = {}): OrderFilters {
  const viewRaw = first(sp.view);
  const view: OrderView = viewRaw && (ORDER_VIEWS as readonly string[]).includes(viewRaw) ? (viewRaw as OrderView) : "all";

  const range = first(sp.range);
  const from = first(sp.from);
  const to = first(sp.to);
  let rangeParams: RangeParams | null = null;
  if (range === "custom" && isValidYmd(from) && isValidYmd(to)) rangeParams = { range, from, to };
  else if (range && (RANGE_PRESETS as readonly string[]).includes(range)) rangeParams = { range };

  const tags = [
    ...new Set(
      all(sp.tag)
        .map((t) => t.trim().slice(0, MAX_TAG_LEN))
        .filter(Boolean),
    ),
  ].slice(0, MAX_TAGS);

  const after = first(sp.after);
  const before = first(sp.before);

  const dueRaw = first(sp.due);
  const dueFrom = first(sp.due_from);
  const dueTo = first(sp.due_to) ?? dueFrom; // one day: due_to may be left out
  let due: DueParams | null = null;
  if (dueRaw === "custom" && isValidYmd(dueFrom) && isValidYmd(dueTo))
    due = dueFrom <= dueTo ? { due: "custom", from: dueFrom, to: dueTo } : { due: "custom", from: dueTo, to: dueFrom };
  else if (dueRaw && Object.hasOwn(DUE_PRESETS, dueRaw)) due = { due: dueRaw as DuePreset };

  const byDue = dueSort && (view === "disputes" || due != null);
  const sort = first(sp.sort);
  const sortField: ListSort =
    sort && Object.hasOwn(SORT_FIELDS, sort) ? (sort as SortField) : byDue && (!sort || sort === DUE_SORT) ? DUE_SORT : "created_at";
  const dirRaw = first(sp.dir);
  // a `dir` that came with a due sort not allowed here (the Disputes tab's ?sort=due&dir=asc carried to All) belongs to
  // that sort: the fallback takes its own default, not "oldest first"
  const ownDir = (dirRaw === "asc" || dirRaw === "desc") && !(sort === DUE_SORT && sortField !== DUE_SORT) ? dirRaw : null;
  const dir: SortDir = ownDir ?? (sortField === DUE_SORT ? "asc" : SORT_DEFAULT_DIR[sortField]);

  return {
    view,
    q: (first(sp.q) ?? "").trim().replace(/\s+/g, " ").slice(0, MAX_Q),
    payment: pick(sp.payment, PAYMENT_FILTERS),
    fulfillment: pick(sp.fulfillment, Object.keys(FULFILLMENT_FILTERS)),
    status: pick(sp.status, Object.keys(STATUS_FILTERS)),
    delivery: pick(sp.delivery, Object.keys(DELIVERY_FILTERS)),
    returns: pick(sp.return, RETURN_FILTERS),
    channel: pick(sp.channel, CHANNEL_FILTERS),
    risk: pick(sp.risk, RISK_FILTERS),
    tags,
    range: rangeParams,
    due,
    sort: sortField,
    dir,
    // `after` wins when both are present; cursors are opaque base64-ish strings.
    after: after && CURSOR_RE.test(after) ? after : null,
    before: !(after && CURSOR_RE.test(after)) && before && CURSOR_RE.test(before) ? before : null,
  };
}

/** True when any filter narrows the list (used for the empty state + "Clear all"). */
export function hasActiveFilters(f: OrderFilters): boolean {
  return Boolean(
    f.q ||
      f.payment.length ||
      f.fulfillment.length ||
      f.status.length ||
      f.delivery.length ||
      f.returns.length ||
      f.channel.length ||
      f.risk.length ||
      f.tags.length ||
      f.range ||
      f.due,
  );
}

/** The shop-local days ("YYYY-MM-DD", inclusive) a due filter covers when the shop's date is `today`. */
export function resolveDue(due: DueParams, today: string): { from: string; to: string } {
  if (due.due === "custom") return { from: due.from, to: due.to };
  const [a, b] = DUE_PRESETS[due.due];
  return { from: addDays(today, a), to: addDays(today, b) };
}

/**
 * The orders whose evidence is due on one of `days` (the shop-local day of `dueBy`, like the admin's banner shows it),
 * sorted (stable search strings, so stable cache keys). `dueBy` = OpenDisputes.dueBy.
 */
export function dueOrderIds(dueBy: Record<string, string>, days: { from: string; to: string }, timeZone: string): string[] {
  return Object.entries(dueBy)
    .filter(([, iso]) => {
      const day = todayInZone(timeZone, new Date(iso));
      return day >= days.from && day <= days.to;
    })
    .map(([id]) => id)
    .sort();
}

/* ------------------------------------------------------------------ search string (pure) */

/** Quote a value for Shopify search syntax: wraps in double quotes and escapes `\` and `"`. */
export function quoteSearchValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

const CONNECTIVES = new Set(["AND", "OR", "NOT"]);
/** Characters that never need quoting in a bare search token. */
const SAFE_TOKEN = /^[\p{L}\p{N}@._+#-]+$/u;

/** A search value that is safe bare (`vip`, `#1001`, `a@b.com`) stays bare; anything else is quoted. */
export function searchValue(value: string): string {
  if (SAFE_TOKEN.test(value) && !value.startsWith("-") && !CONNECTIVES.has(value)) return value;
  return quoteSearchValue(value);
}

/**
 * Order search fields a power user may type in the search box (`email:a@b.com`, `sku:ABC`, `-tag:x`),
 * like the admin search bar. Anything else is treated as plain free text.
 */
const PASSTHROUGH_FIELDS = new Set([
  "name",
  "email",
  "sku",
  "tag",
  "tag_not",
  "gateway",
  "discount_code",
  "customer_id",
  "payment_id",
  "po_number",
  "confirmation_number",
  "credit_card_last4",
  "source_name",
  "channel",
  "financial_status",
  "fulfillment_status",
  "status",
  "return_status",
  "risk_level",
  "delivery_method",
  "chargeback_status",
  "test",
  "id",
  "created_at",
  "processed_at",
  "updated_at",
  "current_total_price",
  "subtotal_line_items_quantity",
]);
const RANGE_FIELDS = new Set(["id", "created_at", "processed_at", "updated_at", "current_total_price", "subtotal_line_items_quantity"]);

type Token = { prefix: string | null; value: string; quoted: boolean };

/** Split on whitespace, keeping `"double quoted phrases"` (optionally after `field:`) together. */
function tokenize(q: string): Token[] {
  const out: Token[] = [];
  const re = /(-?[a-z_]+:(?:<=|>=|<|>)?)?"([^"]*)"|(\S+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q)) && out.length < 20) {
    if (m[2] != null) {
      if (m[2].trim()) out.push({ prefix: m[1] ?? null, value: m[2].trim(), quoted: true });
    } else out.push({ prefix: null, value: m[3], quoted: false });
  }
  return out;
}

/** Free text from the search box → escaped Shopify terms (AND-ed, like the admin search bar). */
export function freeTextTerms(q: string): string[] {
  const terms: string[] = [];
  for (const token of tokenize(q)) {
    const raw = token.prefix ? `${token.prefix}${token.value}` : token.value;
    const field = /^(-?)([a-z_]+):(<=|>=|<|>)?(.+)$/.exec(token.prefix ? raw : token.quoted ? "" : raw);
    if (field && PASSTHROUGH_FIELDS.has(field[2])) {
      const [, neg, name, cmp, value] = field;
      const comparator = cmp && RANGE_FIELDS.has(name) ? cmp : "";
      // multi-word values and values with a time must be quoted (unquoted timestamps give wrong results)
      const v = token.quoted || value.includes(":") ? quoteSearchValue(value) : searchValue(value);
      terms.push(`${neg ? "-" : ""}${name}:${comparator}${v}`);
      continue;
    }
    if (token.quoted) {
      terms.push(quoteSearchValue(raw));
      continue;
    }
    // drop punctuation-only tokens ("-", "&") — they can't match anything useful
    if (!/[\p{L}\p{N}]/u.test(raw)) continue;
    terms.push(searchValue(raw));
  }
  return terms;
}

export type SearchDateBounds = { searchFrom: string; searchToExclusive: string };

/**
 * Most orders one `(id:A OR id:B …)` group may name. Verified exact on SOL with 500 ids alone (2026-12-01) and with
 * 300 ids AND-ed with the Disputes view (2026-12-07). The due filter matches disputes waiting for a response — a few
 * dozen per store — so it never gets near this.
 */
export const MAX_ID_GROUP = 500;
/** A valid search no order matches (Shopify ids are far above 1): what a due filter with nothing due sends. */
const NO_ORDER = "id:1";

/**
 * Order ids → one search term matching exactly those orders, AND-able with the others (the parentheses matter:
 * verified 2026-12-07, `chargeback_status:… (id:A OR id:B)` returns only A/B that are disputed). No ids → NO_ORDER.
 */
export function orderIdGroup(ids: readonly string[]): string {
  const valid = ids.filter((id) => /^\d{1,20}$/.test(id)).slice(0, MAX_ID_GROUP);
  return valid.length ? `(${valid.map((id) => `id:${id}`).join(" OR ")})` : NO_ORDER;
}

/**
 * Normalized filters → Shopify `query` string. Pure and deterministic (same filters → same string).
 * `dates` are the shop-timezone day bounds from resolveRange (ISO with offset), or null for all time.
 * `dueIds` are the orders the due filter matches (dueOrderIds); with `f.due` set and no ids given, nothing matches —
 * a filter the caller didn't resolve must not widen the list to every order.
 */
export function buildOrdersSearchQuery(
  f: Omit<OrderFilters, "sort" | "dir" | "after" | "before" | "range">,
  dates: SearchDateBounds | null,
  dueIds: readonly string[] | null = null,
): string {
  const terms: string[] = [];
  if (VIEW_QUERIES[f.view]) terms.push(VIEW_QUERIES[f.view]);
  if (f.due) terms.push(orderIdGroup(dueIds ?? []));
  if (f.status.length) terms.push(`status:${f.status.map((s) => STATUS_FILTERS[s as keyof typeof STATUS_FILTERS]).join(",")}`);
  if (f.payment.length) terms.push(`financial_status:${f.payment.join(",")}`);
  if (f.fulfillment.length)
    terms.push(`fulfillment_status:${f.fulfillment.map((s) => FULFILLMENT_FILTERS[s as keyof typeof FULFILLMENT_FILTERS]).join(",")}`);
  if (f.returns.length) terms.push(`return_status:${f.returns.join(",")}`);
  if (f.delivery.length)
    terms.push(`delivery_method:${f.delivery.map((s) => DELIVERY_FILTERS[s as keyof typeof DELIVERY_FILTERS]).join(",")}`);
  if (f.channel.length) terms.push(`source_name:${f.channel.join(",")}`);
  if (f.risk.length) terms.push(`risk_level:${f.risk.join(",")}`);
  for (const tag of f.tags) terms.push(`tag:${quoteSearchValue(tag)}`);
  if (dates) terms.push(`created_at:>='${dates.searchFrom}' created_at:<'${dates.searchToExclusive}'`);
  if (f.q) terms.push(...freeTextTerms(f.q));
  return terms.join(" ");
}

/* ------------------------------------------------------------------ types returned to components */

export type Money = { amount: string; currencyCode: string };

export type OrderRow = {
  /** Numeric order id (legacyResourceId) used in detail URLs. */
  id: string;
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  /** Archived (or canceled): no longer waits for anything. */
  closed: boolean;
  test: boolean;
  financialStatus: string | null;
  fulfillmentStatus: string;
  returnStatus: string;
  total: Money;
  itemCount: number;
  tags: string[];
  channel: string | null;
  sourceName: string | null;
  customer: string | null;
  deliveryMethod: string | null;
  deliveryStatus: string | null;
};

export type PageInfo = { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null };

export type OrdersPage = {
  orders: OrderRow[];
  pageInfo: PageInfo;
  /** Customer fields were redacted (protected customer data) or denied (missing read_customers). */
  customerRedacted: boolean;
  /** When this cache entry was filled (ISO): the header's "Cập nhật 3 phút trước" next to Refresh. */
  fetchedAt: string;
  /** Set when the list pages by number (`?p=`, the due sort) instead of by cursor: this page's number. */
  offsetPage?: number;
  /** The due sort couldn't read the due dates this time: the rows are newest first instead (the page says so). */
  dueUnknown?: boolean;
};

export type OrderCount = { count: number; precision: "EXACT" | "AT_LEAST" };

/* ------------------------------------------------------------------ list */

/** Orders per list page (the footer's "51–100" range is computed from it). */
export const ORDERS_PAGE_SIZE = 50;
const PAGE_SIZE = ORDERS_PAGE_SIZE;

const ORDERS_LIST_QUERY = /* GraphQL */ `
  query OrdersList(
    $first: Int
    $after: String
    $last: Int
    $before: String
    $query: String
    $sortKey: OrderSortKeys!
    $reverse: Boolean!
    $withCustomer: Boolean!
  ) {
    orders(first: $first, after: $after, last: $last, before: $before, query: $query, sortKey: $sortKey, reverse: $reverse) {
      pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
      nodes {
        legacyResourceId
        name
        createdAt
        cancelledAt
        closed
        test
        displayFinancialStatus
        displayFulfillmentStatus
        returnStatus
        currentTotalPriceSet { shopMoney { amount currencyCode } }
        currentSubtotalLineItemsQuantity
        tags
        sourceName
        attribution { displayName }
        customer @include(if: $withCustomer) { displayName }
        shippingLine { title }
        fulfillments(first: 3) { displayStatus }
      }
    }
  }
`;

type RawListNode = {
  legacyResourceId: string | number;
  name: string;
  createdAt: string;
  cancelledAt: string | null;
  closed: boolean;
  test: boolean;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string;
  returnStatus: string;
  currentTotalPriceSet: { shopMoney: Money };
  currentSubtotalLineItemsQuantity: number;
  tags: string[];
  sourceName: string | null;
  attribution: { displayName: string } | null;
  customer?: { displayName: string } | null;
  shippingLine: { title: string } | null;
  fulfillments: { displayStatus: string | null }[];
};
type RawList = { orders: { pageInfo: PageInfo; nodes: RawListNode[] } };

function isCustomerError(errors: GraphqlError[]): boolean {
  return errors.some((e) => e.path?.includes("customer") || /not approved|customer/i.test(e.message));
}

/** Latest meaningful delivery status of an order's fulfillments (ignores canceled ones). */
function latestDeliveryStatus(fulfillments: { displayStatus: string | null }[]): string | null {
  for (let i = fulfillments.length - 1; i >= 0; i--) {
    const s = fulfillments[i].displayStatus;
    if (s && s !== "CANCELED") return s;
  }
  return fulfillments.find((f) => f.displayStatus)?.displayStatus ?? null;
}

export type ListOrdersArgs = {
  query: string;
  sort: SortField;
  dir: SortDir;
  after: string | null;
  before: string | null;
  withCustomer: boolean;
};

/**
 * One page (50) of orders for the index table. Cached briefly; Refresh button expires `store:<id>`.
 * Only fields the table renders are requested (real store: requested cost 37, ≈0.5 s per page).
 */
export async function listOrders(storeId: string, args: ListOrdersArgs): Promise<DataResult<OrdersPage>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<OrdersPage>;
  try {
    const paging = args.before ? { last: PAGE_SIZE, before: args.before } : { first: PAGE_SIZE, after: args.after };
    const { data, errors } = await adminGraphql<RawList>(storeId, ORDERS_LIST_QUERY, {
      ...paging,
      query: args.query || null,
      sortKey: SORT_FIELDS[args.sort],
      reverse: args.dir === "desc",
      withCustomer: args.withCustomer,
    });
    result = {
      ok: true,
      data: {
        orders: data.orders.nodes.map((n) => ({
          id: String(n.legacyResourceId),
          name: n.name,
          createdAt: n.createdAt,
          cancelledAt: n.cancelledAt,
          closed: Boolean(n.closed),
          test: n.test,
          financialStatus: n.displayFinancialStatus,
          fulfillmentStatus: n.displayFulfillmentStatus,
          returnStatus: n.returnStatus,
          total: { amount: n.currentTotalPriceSet.shopMoney.amount, currencyCode: n.currentTotalPriceSet.shopMoney.currencyCode },
          itemCount: n.currentSubtotalLineItemsQuantity,
          tags: n.tags,
          channel: n.attribution?.displayName ?? null,
          sourceName: n.sourceName,
          customer: n.customer?.displayName ?? null,
          deliveryMethod: n.shippingLine?.title ?? null,
          deliveryStatus: latestDeliveryStatus(n.fulfillments ?? []),
        })),
        pageInfo: data.orders.pageInfo,
        customerRedacted: args.withCustomer && isCustomerError(errors),
        fetchedAt: new Date().toISOString(),
      },
    };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/* ------------------------------------------------------------------ due sort (the list orders itself) */

/** Numeric id strings, newest (largest) first: Shopify order ids grow with creation, so ≈ newest order first. */
const byIdDesc = (a: string, b: string) => b.length - a.length || (b < a ? -1 : b > a ? 1 : 0);

/**
 * Order ids in DUE_SORT order: the orders with a due date (OpenDisputes.dueBy: disputes that need a response) by that
 * date — soonest first for "asc", latest first for "desc" — then the ones without (under review: already answered, or
 * due date unknown), in both directions. Ties and the rest: newest order first. Duplicates dropped. Pure, so the
 * list, its page links and the exports agree.
 */
export function dueSortIds(ids: readonly string[], dueBy: Record<string, string> | null, dir: SortDir): string[] {
  const at = new Map<string, number>();
  for (const id of ids) {
    const t = dueBy?.[id] ? Date.parse(dueBy[id]) : NaN;
    if (Number.isFinite(t)) at.set(id, t);
  }
  return [...new Set(ids)].sort((a, b) => {
    const x = at.get(a);
    const y = at.get(b);
    if (x == null || y == null) return x == null && y == null ? byIdDesc(a, b) : x == null ? 1 : -1;
    return (dir === "asc" ? x - y : y - x) || byIdDesc(a, b);
  });
}

/** The due sort's ceiling: matching orders read per list (4 × 250). Disputed orders are a few dozen per store. */
const ORDER_IDS_PAGE = 250;
const ORDER_IDS_PAGES = 4;

const ORDER_IDS_QUERY = /* GraphQL */ `
  query OrderIds($first: Int!, $after: String, $query: String) {
    orders(first: $first, after: $after, query: $query, sortKey: ID, reverse: true) {
      pageInfo { hasNextPage endCursor }
      nodes { legacyResourceId }
    }
  }
`;

type OrderIdsPage = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: { legacyResourceId: string | number }[] } };

/**
 * The ids of every order the search matches (newest first), for a list the app sorts itself (the due sort): at most
 * ORDER_IDS_PAGES × ORDER_IDS_PAGE, `more` when there were more. Cached briefly like the list; Refresh expires it.
 */
export async function listOrderIds(storeId: string, query: string): Promise<DataResult<{ ids: string[]; more: boolean }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<{ ids: string[]; more: boolean }>;
  try {
    const ids: string[] = [];
    let after: string | null = null;
    let more = false;
    for (let page = 0; page < ORDER_IDS_PAGES; page++) {
      const variables: Record<string, unknown> = { first: ORDER_IDS_PAGE, after, query: query || null };
      const res: { data: OrderIdsPage } = await adminGraphql<OrderIdsPage>(storeId, ORDER_IDS_QUERY, variables);
      ids.push(...res.data.orders.nodes.map((n) => String(n.legacyResourceId)));
      const next: string | null = res.data.orders.pageInfo.hasNextPage ? res.data.orders.pageInfo.endCursor : null;
      if (!next) break;
      if (page === ORDER_IDS_PAGES - 1) more = true;
      after = next;
    }
    result = { ok: true, data: { ids, more } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/** The page number of a list paged by number (`?p=`, the due sort): a whole number 1–100,000, else 1. List and export. */
export function listPageNumber(raw: string | string[] | null | undefined): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  return Number.isInteger(n) && n >= 1 && n <= 100_000 ? n : 1;
}

/** The orders a list paged by number has, from its ids (listOrderIds): exact, or a lower bound past the ceiling. */
export function idsCount(all: DataResult<{ ids: string[]; more: boolean }>): DataResult<OrderCount> {
  return all.ok ? { ok: true, data: { count: new Set(all.data.ids).size, precision: all.data.more ? "AT_LEAST" : "EXACT" } } : all;
}

/**
 * One page of the list in DUE_SORT order: every matching order's id (`all`, from listOrderIds — read alongside the due
 * dates, not after them), sorted by its due date (dueSortIds), then that page's 50 rows read by id (listOrders) and put
 * in that order. Pages by number: `page` is clamped to the last page, `offsetPage` says which one was served.
 * `dueBy` null (the due dates couldn't be read this time) → newest first, flagged `dueUnknown` so the page says so.
 */
export async function listOrdersByDue(
  storeId: string,
  args: { dir: SortDir; page: number; withCustomer: boolean },
  all: DataResult<{ ids: string[]; more: boolean }>,
  dueBy: Record<string, string> | null,
): Promise<DataResult<OrdersPage>> {
  if (!all.ok) return all;
  const ordered = dueSortIds(all.data.ids, dueBy, args.dir);
  const pages = Math.max(1, Math.ceil(ordered.length / PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(args.page) || 1), pages);
  const slice = ordered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const pageInfo = { hasNextPage: page < pages, hasPreviousPage: page > 1, startCursor: null, endCursor: null };
  const flags = { offsetPage: page, ...(dueBy ? {} : { dueUnknown: true }) };
  if (!slice.length) {
    return { ok: true, data: { orders: [], pageInfo, customerRedacted: false, fetchedAt: new Date().toISOString(), ...flags } };
  }
  const rows = await listOrders(storeId, {
    query: orderIdGroup(slice),
    sort: "created_at",
    dir: "desc",
    after: null,
    before: null,
    withCustomer: args.withCustomer,
  });
  if (!rows.ok) return rows;
  const pos = new Map(slice.map((id, i) => [id, i]));
  const orders = [...rows.data.orders].sort((a, b) => (pos.get(a.id) ?? slice.length) - (pos.get(b.id) ?? slice.length));
  return { ok: true, data: { ...rows.data, orders, pageInfo, ...flags } };
}

/* ------------------------------------------------------------------ count */

const ORDERS_COUNT_QUERY = /* GraphQL */ `
  query OrdersCount($query: String) {
    ordersCount(query: $query, limit: 10000) { count precision }
  }
`;

/**
 * Number of orders matching the search (capped at 10,000 → precision AT_LEAST).
 * Real store: `ordersCount(query: null, limit: 10000)` → 4,087 EXACT in ≈0.4 s (cost 10).
 */
export async function countOrders(storeId: string, query: string): Promise<DataResult<OrderCount>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<OrderCount>;
  try {
    const { data, errors } = await adminGraphql<{ ordersCount: OrderCount | null }>(storeId, ORDERS_COUNT_QUERY, { query: query || null });
    const c = data.ordersCount;
    result = c
      ? { ok: true, data: { count: c.count, precision: c.precision } }
      : { ok: false, error: { code: "graphql_error", message: errors[0]?.message ?? "ordersCount returned no data" } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/* ------------------------------------------------------------------ disputes (chargebacks / inquiries) */

/**
 * Shopify's DisputeStatus → the orders search's `chargeback_status:` value. The search needs only read_orders;
 * `Order.disputes` (type + status of each dispute) needs read_shopify_payments_disputes, which the stores don't
 * have yet — so lists and the order page work from the search, and use `Order.disputes` only when granted.
 * Every status, open or closed: also the dispute rate's "disputed" search (overview.ts getStoreAttention).
 */
export const DISPUTE_SEARCH = {
  NEEDS_RESPONSE: "needs_response",
  UNDER_REVIEW: "under_review",
  WON: "won",
  LOST: "lost",
  ACCEPTED: "accepted",
  CHARGE_REFUNDED: "charge_refunded",
} as const;
export type DisputeStatus = keyof typeof DISPUTE_SEARCH;
export type OpenDisputeStatus = "NEEDS_RESPONSE" | "UNDER_REVIEW";

/** Scope that unlocks `Order.disputes` (pass `hasScope(ctx.status.scopes, DISPUTES_SCOPE)` to getOrderDisputes). */
export const DISPUTES_SCOPE = "read_shopify_payments_disputes";

/**
 * Open disputes read per status by the search fallback (orders(first:) max). A store has a few dozen at most
 * (2026-12-07: SOL 48 needing a response + 6 under review, Halo 11); requested cost ≈ 2 × 252, well under 1,000.
 */
const OPEN_DISPUTES_MAX = 250;
/** The disputes API, per status: pages of 250 (requested cost 48 on SOL), at most 4 → 1,000 open disputes. */
const DISPUTE_PAGE = 250;
const DISPUTE_PAGES = 4;

export type OpenDisputes = {
  /** Numeric order id → status of its open dispute (red badge while the store must answer, amber while the bank reviews). */
  byOrder: Record<string, OpenDisputeStatus>;
  /**
   * Numeric order id → when the evidence of its dispute that needs a response is due (ISO; the earliest when it has
   * several): Shopify submits what it has then ("will be challenged automatically on …"). Orders under review only are
   * not in it. Null when unknown — no read_shopify_payments_disputes, or that read failed and the search filled `byOrder`.
   */
  dueBy: Record<string, string> | null;
  count: number;
  /** More open disputes than were read: `count` is a lower bound. */
  more: boolean;
};

const OPEN_DISPUTES_QUERY = /* GraphQL */ `
  query OpenOrderDisputes($first: Int!, $needsResponse: String!, $underReview: String!) {
    needsResponse: orders(first: $first, query: $needsResponse) { pageInfo { hasNextPage } nodes { legacyResourceId } }
    underReview: orders(first: $first, query: $underReview) { pageInfo { hasNextPage } nodes { legacyResourceId } }
  }
`;

type IdPage = { pageInfo: { hasNextPage: boolean }; nodes: { legacyResourceId: string | number }[] };

/**
 * One status of the Shopify Payments disputes (needs read_shopify_payments_disputes; write_ implies it). The disputes
 * search takes ONE lowercase status: `status:needs_response,under_review` and `status:NEEDS_RESPONSE` match nothing,
 * and `evidence_due_by` is not a search field (all verified 2026-12-07), so the due dates are filtered here.
 */
const DISPUTE_DEADLINES_QUERY = /* GraphQL */ `
  query OpenDisputeDeadlines($first: Int!, $after: String, $query: String!) {
    disputes(first: $first, after: $after, query: $query) {
      pageInfo { hasNextPage endCursor }
      nodes { evidenceDueBy order { legacyResourceId } }
    }
  }
`;

type DeadlinePage = {
  disputes: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: { evidenceDueBy: string | null; order: { legacyResourceId: string | number } | null }[];
  } | null;
};

/**
 * Every order of the store with an open dispute (needs response / under review), independent of the list's
 * filters — one small cached read shared by every list page: the "Tranh chấp" tab's count, the row badges, the
 * rows' due dates and the response-due filter. A separate read on purpose, so it can never break the list; callers
 * treat a failure as "no badges".
 * `withDeadlines` (the store granted DISPUTES_SCOPE): the disputes API, which also gives each due date; if that read
 * is refused or fails, the orders search (`chargeback_status:`, read_orders only) gives the statuses alone.
 */
export async function getOpenDisputes(storeId: string, withDeadlines = false): Promise<DataResult<OpenDisputes>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<OpenDisputes>;
  try {
    result = { ok: true, data: (withDeadlines ? await disputesWithDeadlines(storeId) : null) ?? (await disputesBySearchAll(storeId)) };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  // the search fallback after a failed due-date read is usable but lacks the due dates: cached briefly (like an
  // error), so the rows' dates, the due filter and its exports come back soon instead of after the full minute
  return settle(result, "shopifyLive", withDeadlines && result.ok && result.data.dueBy == null);
}

async function disputesBySearchAll(storeId: string): Promise<OpenDisputes> {
  const { data } = await adminGraphql<{ needsResponse: IdPage | null; underReview: IdPage | null }>(storeId, OPEN_DISPUTES_QUERY, {
    first: OPEN_DISPUTES_MAX,
    needsResponse: `chargeback_status:${DISPUTE_SEARCH.NEEDS_RESPONSE}`,
    underReview: `chargeback_status:${DISPUTE_SEARCH.UNDER_REVIEW}`,
  });
  const byOrder: Record<string, OpenDisputeStatus> = {};
  for (const n of data.underReview?.nodes ?? []) byOrder[String(n.legacyResourceId)] = "UNDER_REVIEW";
  // needs response wins if an order somehow has both (it is the one the store must act on)
  for (const n of data.needsResponse?.nodes ?? []) byOrder[String(n.legacyResourceId)] = "NEEDS_RESPONSE";
  return {
    byOrder,
    dueBy: null,
    count: Object.keys(byOrder).length,
    more: Boolean(data.needsResponse?.pageInfo.hasNextPage || data.underReview?.pageInfo.hasNextPage),
  };
}

/** The disputes API's open disputes with their due dates, or null when it can't be read (the caller falls back). */
async function disputesWithDeadlines(storeId: string): Promise<OpenDisputes | null> {
  const status = async (query: string) => {
    const nodes: NonNullable<DeadlinePage["disputes"]>["nodes"] = [];
    let after: string | null = null;
    for (let page = 0; page < DISPUTE_PAGES; page++) {
      const variables: Record<string, unknown> = { first: DISPUTE_PAGE, after, query };
      const res: { data: DeadlinePage; errors: GraphqlError[] } = await adminGraphql<DeadlinePage>(storeId, DISPUTE_DEADLINES_QUERY, variables);
      const conn = res.data.disputes;
      if (!conn || res.errors.length) return null; // denied (scope) or partial: don't trust it
      nodes.push(...conn.nodes);
      const next: string | null = conn.pageInfo.hasNextPage ? conn.pageInfo.endCursor : null;
      if (!next) return { nodes, more: false };
      after = next;
    }
    return { nodes, more: true };
  };
  try {
    const [needs, review] = await Promise.all([status(`status:${DISPUTE_SEARCH.NEEDS_RESPONSE}`), status(`status:${DISPUTE_SEARCH.UNDER_REVIEW}`)]);
    if (!needs || !review) return null;
    const byOrder: Record<string, OpenDisputeStatus> = {};
    const dueBy: Record<string, string> = {};
    for (const d of review.nodes) if (d.order) byOrder[String(d.order.legacyResourceId)] = "UNDER_REVIEW";
    for (const d of needs.nodes) {
      if (!d.order) continue;
      const id = String(d.order.legacyResourceId);
      byOrder[id] = "NEEDS_RESPONSE";
      if (d.evidenceDueBy && (!dueBy[id] || Date.parse(d.evidenceDueBy) < Date.parse(dueBy[id]))) dueBy[id] = d.evidenceDueBy;
    }
    return { byOrder, dueBy, count: Object.keys(byOrder).length, more: needs.more || review.more };
  } catch {
    return null;
  }
}

export type OrderDispute = {
  /** DisputeStatus (NEEDS_RESPONSE, UNDER_REVIEW, WON, LOST, ACCEPTED, CHARGE_REFUNDED). */
  status: string;
  /** CHARGEBACK | INQUIRY; null when only the search could be used (no read_shopify_payments_disputes). */
  initiatedAs: string | null;
};

const ORDER_DISPUTES_QUERY = /* GraphQL */ `
  query OrderDisputes($id: ID!) {
    order(id: $id) { disputes { status initiatedAs } }
  }
`;

const ORDER_DISPUTE_SEARCH_QUERY = /* GraphQL */ `
  query OrderDisputeSearch(
    $NEEDS_RESPONSE: String!
    $UNDER_REVIEW: String!
    $WON: String!
    $LOST: String!
    $ACCEPTED: String!
    $CHARGE_REFUNDED: String!
  ) {
    NEEDS_RESPONSE: orders(first: 1, query: $NEEDS_RESPONSE) { nodes { id } }
    UNDER_REVIEW: orders(first: 1, query: $UNDER_REVIEW) { nodes { id } }
    WON: orders(first: 1, query: $WON) { nodes { id } }
    LOST: orders(first: 1, query: $LOST) { nodes { id } }
    ACCEPTED: orders(first: 1, query: $ACCEPTED) { nodes { id } }
    CHARGE_REFUNDED: orders(first: 1, query: $CHARGE_REFUNDED) { nodes { id } }
  }
`;

/** Open disputes first (the one to act on), then closed ones. */
const DISPUTE_ORDER = Object.keys(DISPUTE_SEARCH);
const byUrgency = (a: OrderDispute, b: OrderDispute) => DISPUTE_ORDER.indexOf(a.status) - DISPUTE_ORDER.indexOf(b.status);

/**
 * The disputes of one order (usually none), for the order page's "Tranh chấp" card and header badge.
 * With read_shopify_payments_disputes (`withScope`): `Order.disputes` (status + chargeback/inquiry) in its own
 * request; if that is denied or fails, or without the scope: one `id:<id> chargeback_status:<s>` search per status
 * (status only). Never part of the order query, so a denied field can't take the order page down.
 */
export async function getOrderDisputes(storeId: string, id: string, withScope: boolean): Promise<DataResult<OrderDispute[]>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`, `order:${storeId}:${id}`);
  let result: DataResult<OrderDispute[]>;
  try {
    if (!/^\d{1,20}$/.test(id)) result = { ok: true, data: [] };
    else {
      const direct = withScope ? await disputesOfOrder(storeId, id) : null;
      result = { ok: true, data: (direct ?? (await disputesBySearch(storeId, id))).sort(byUrgency) };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/** `Order.disputes`, or null when it can't be read (denied scope, error) — the caller falls back to the search. */
async function disputesOfOrder(storeId: string, id: string): Promise<OrderDispute[] | null> {
  try {
    const { data, errors } = await adminGraphql<{ order: { disputes: { status: string; initiatedAs: string | null }[] | null } | null }>(
      storeId,
      ORDER_DISPUTES_QUERY,
      { id: orderGid(id) },
    );
    const list = data.order?.disputes;
    if (!list || errors.length) return null;
    return list.map((d) => ({ status: d.status, initiatedAs: d.initiatedAs ?? null }));
  } catch {
    return null;
  }
}

async function disputesBySearch(storeId: string, id: string): Promise<OrderDispute[]> {
  const variables = Object.fromEntries(Object.entries(DISPUTE_SEARCH).map(([status, value]) => [status, `id:${id} chargeback_status:${value}`]));
  const { data } = await adminGraphql<Record<DisputeStatus, { nodes: { id: string }[] } | null>>(storeId, ORDER_DISPUTE_SEARCH_QUERY, variables);
  return (Object.keys(DISPUTE_SEARCH) as DisputeStatus[])
    .filter((status) => (data[status]?.nodes.length ?? 0) > 0)
    .map((status) => ({ status, initiatedAs: null }));
}

/* ------------------------------------------------------------------ paid orders waiting too long for fulfillment */

/** A paid order still unfulfilled this many shop-local calendar days after it was placed is "stale". */
export const STALE_UNFULFILLED_DAYS = 3;

/**
 * Shopify search for stale orders: the Unfulfilled view's terms (open, unshipped or partly shipped), paid, created
 * before the start of `today − (days − 1)` in the shop's time zone — i.e. on `today − days` or earlier, the same
 * calendar-day count as the list's age chip.
 */
export function staleUnfulfilledSearch(today: string, timeZone: string, days = STALE_UNFULFILLED_DAYS): string {
  return `${VIEW_QUERIES.unfulfilled} financial_status:paid created_at:<'${zonedDayStartISO(addDays(today, -(days - 1)), timeZone)}'`;
}

export type StaleUnfulfilled = {
  count: number;
  precision: "EXACT" | "AT_LEAST";
  /** Shop-local day ("YYYY-MM-DD") of the oldest one; null when there are none. */
  oldestDay: string | null;
};

const STALE_UNFULFILLED_QUERY = /* GraphQL */ `
  query StaleUnfulfilled($query: String!) {
    ordersCount(query: $query, limit: 10000) { count precision }
    orders(first: 1, sortKey: CREATED_AT, query: $query) { nodes { createdAt } }
  }
`;

/**
 * How many paid orders have waited STALE_UNFULFILLED_DAYS or more for fulfillment, and the day of the oldest
 * (one request; read_orders only). For the Unfulfilled tab's banner and the home page's to-do column; link to
 * them with staleUnfulfilledParams.
 */
export async function getStaleUnfulfilled(storeId: string, timeZone: string, today: string): Promise<DataResult<StaleUnfulfilled>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<StaleUnfulfilled>;
  if (!isValidYmd(today)) {
    result = { ok: false, error: { code: "invalid_range", message: `Invalid date ${today}` } };
    return settle(result, "shopifyLive");
  }
  try {
    const { data, errors } = await adminGraphql<{ ordersCount: OrderCount | null; orders: { nodes: { createdAt: string }[] } | null }>(
      storeId,
      STALE_UNFULFILLED_QUERY,
      { query: staleUnfulfilledSearch(today, timeZone) },
    );
    const c = data.ordersCount;
    const oldest = data.orders?.nodes[0]?.createdAt;
    result = c
      ? { ok: true, data: { count: c.count, precision: c.precision, oldestDay: oldest ? todayInZone(timeZone, new Date(oldest)) : null } }
      : { ok: false, error: { code: "graphql_error", message: errors[0]?.message ?? "ordersCount returned no data" } };
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

/**
 * Orders-list URL params that show exactly the stale orders, oldest first — only params the list already has
 * (view, payment, sort, dir, range=custom&from&to). E.g. `${base}/orders?${new URLSearchParams(staleUnfulfilledParams(s.oldestDay, today))}`.
 */
export function staleUnfulfilledParams(oldestDay: string, today: string, days = STALE_UNFULFILLED_DAYS): Record<string, string> {
  const to = addDays(today, -days);
  return { view: "unfulfilled", payment: "paid", sort: "created_at", dir: "asc", range: "custom", from: oldestDay < to ? oldestDay : to, to };
}

/* ------------------------------------------------------------------ detail */

const ORDER_DETAIL_QUERY = /* GraphQL */ `
  query OrderDetail($id: ID!, $withCustomer: Boolean!, $withProduct: Boolean!) {
    order(id: $id) {
      id
      legacyResourceId
      name
      createdAt
      processedAt
      cancelledAt
      cancelReason
      closed
      closedAt
      test
      note
      tags
      email
      phone
      presentmentCurrencyCode
      taxesIncluded
      displayFinancialStatus
      displayFulfillmentStatus
      returnStatus
      sourceName
      app { name }
      attribution { displayName }
      customer @include(if: $withCustomer) {
        id
        displayName
        numberOfOrders
        defaultEmailAddress { emailAddress }
        defaultPhoneNumber { phoneNumber }
      }
      shippingAddress { name company address1 address2 city province zip country phone }
      billingAddress { name company address1 address2 city province zip country phone }
      customAttributes { key value }
      paymentGatewayNames
      discountCodes
      shippingLine { title }
      currentSubtotalLineItemsQuantity
      currentSubtotalPriceSet { shopMoney { amount currencyCode } }
      currentTotalDiscountsSet { shopMoney { amount currencyCode } }
      currentShippingPriceSet { shopMoney { amount currencyCode } }
      currentTotalTaxSet { shopMoney { amount currencyCode } }
      currentTotalDutiesSet { shopMoney { amount currencyCode } }
      currentTotalAdditionalFeesSet { shopMoney { amount currencyCode } }
      currentTotalPriceSet { shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }
      totalReceivedSet { shopMoney { amount currencyCode } }
      totalRefundedSet { shopMoney { amount currencyCode } }
      netPaymentSet { shopMoney { amount currencyCode } }
      totalOutstandingSet { shopMoney { amount currencyCode } }
      lineItems(first: 50) {
        pageInfo { hasNextPage }
        nodes {
          id
          name
          title
          variantTitle
          sku
          quantity
          currentQuantity
          image { url(transform: { maxWidth: 80, maxHeight: 80 }) altText }
          product @include(if: $withProduct) { legacyResourceId }
          originalUnitPriceSet { shopMoney { amount currencyCode } }
          discountedUnitPriceAfterAllDiscountsSet { shopMoney { amount currencyCode } }
          discountedTotalSet { shopMoney { amount currencyCode } }
        }
      }
      transactions(first: 25) {
        id
        kind
        status
        gateway
        formattedGateway
        test
        processedAt
        createdAt
        errorCode
        amountSet { shopMoney { amount currencyCode } presentmentMoney { amount currencyCode } }
        paymentDetails {
          __typename
          ... on CardPaymentDetails { company number paymentMethodName wallet }
          ... on PaypalWalletPaymentDetails { paymentMethodName }
        }
      }
      fulfillments(first: 10) {
        id
        name
        status
        displayStatus
        createdAt
        deliveredAt
        estimatedDeliveryAt
        totalQuantity
        trackingInfo(first: 5) { company number url }
      }
      risk { recommendation assessments { riskLevel provider { title } } }
    }
  }
`;

type Bag = { shopMoney: Money } | null;
type PresentmentBag = { shopMoney: Money; presentmentMoney: Money };

export type Address = {
  name: string | null;
  company: string | null;
  address1: string | null;
  address2: string | null;
  city: string | null;
  province: string | null;
  zip: string | null;
  country: string | null;
  phone: string | null;
};

export type OrderLineItem = {
  id: string;
  name: string;
  title: string;
  variantTitle: string | null;
  sku: string | null;
  quantity: number;
  currentQuantity: number;
  image: { url: string; altText: string | null } | null;
  /** The product's numeric id (its detail page), null when it was deleted or read_products isn't granted. */
  productId: string | null;
  originalUnitPrice: Money;
  discountedUnitPrice: Money;
  total: Money;
};

export type OrderTransaction = {
  id: string;
  kind: string;
  status: string;
  gateway: string | null;
  formattedGateway: string | null;
  test: boolean;
  processedAt: string | null;
  createdAt: string;
  errorCode: string | null;
  amount: Money;
  presentmentAmount: Money;
  paymentDetails:
    | { __typename: "CardPaymentDetails"; company: string | null; number: string | null; paymentMethodName: string | null; wallet: string | null }
    | { __typename: "PaypalWalletPaymentDetails"; paymentMethodName: string | null }
    | { __typename: string }
    | null;
};

export type OrderFulfillment = {
  id: string;
  name: string;
  status: string;
  displayStatus: string | null;
  createdAt: string;
  deliveredAt: string | null;
  estimatedDeliveryAt: string | null;
  totalQuantity: number;
  trackingInfo: { company: string | null; number: string | null; url: string | null }[];
};

export type OrderDetail = {
  id: string;
  name: string;
  createdAt: string;
  processedAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  closed: boolean;
  closedAt: string | null;
  test: boolean;
  note: string | null;
  tags: string[];
  email: string | null;
  phone: string | null;
  presentmentCurrencyCode: string;
  taxesIncluded: boolean;
  financialStatus: string | null;
  fulfillmentStatus: string;
  returnStatus: string;
  sourceName: string | null;
  appName: string | null;
  channel: string | null;
  customer: {
    id: string;
    displayName: string;
    numberOfOrders: number;
    email: string | null;
    phone: string | null;
  } | null;
  shippingAddress: Address | null;
  billingAddress: Address | null;
  customAttributes: { key: string; value: string | null }[];
  paymentGatewayNames: string[];
  discountCodes: string[];
  shippingTitle: string | null;
  itemCount: number;
  subtotal: Money | null;
  discounts: Money | null;
  shipping: Money | null;
  tax: Money | null;
  duties: Money | null;
  fees: Money | null;
  total: Money;
  presentmentTotal: Money;
  received: Money | null;
  refunded: Money | null;
  netPayment: Money | null;
  outstanding: Money | null;
  lineItems: OrderLineItem[];
  moreLineItems: boolean;
  transactions: OrderTransaction[];
  fulfillments: OrderFulfillment[];
  risk: { recommendation: string | null; assessments: { riskLevel: string; provider: string | null }[] };
  /** Some protected customer fields came back null with an error (PCD) or the scope is missing. */
  customerRedacted: boolean;
  /** When this cache entry was filled (ISO): "Cập nhật 3 phút trước" in the page header. */
  fetchedAt: string;
};

type RawDetail = {
  order:
    | (Omit<
        OrderDetail,
        | "id"
        | "financialStatus"
        | "fulfillmentStatus"
        | "appName"
        | "channel"
        | "customer"
        | "shippingTitle"
        | "itemCount"
        | "subtotal"
        | "discounts"
        | "shipping"
        | "tax"
        | "duties"
        | "fees"
        | "total"
        | "presentmentTotal"
        | "received"
        | "refunded"
        | "netPayment"
        | "outstanding"
        | "lineItems"
        | "moreLineItems"
        | "transactions"
        | "risk"
        | "customerRedacted"
      > & {
        id: string;
        legacyResourceId: string | number;
        displayFinancialStatus: string | null;
        displayFulfillmentStatus: string;
        app: { name: string | null } | null;
        attribution: { displayName: string } | null;
        customer?: {
          id: string;
          displayName: string;
          numberOfOrders: string | number;
          defaultEmailAddress: { emailAddress: string | null } | null;
          defaultPhoneNumber: { phoneNumber: string | null } | null;
        } | null;
        shippingLine: { title: string } | null;
        currentSubtotalLineItemsQuantity: number;
        currentSubtotalPriceSet: Bag;
        currentTotalDiscountsSet: Bag;
        currentShippingPriceSet: Bag;
        currentTotalTaxSet: Bag;
        currentTotalDutiesSet: Bag;
        currentTotalAdditionalFeesSet: Bag;
        currentTotalPriceSet: PresentmentBag;
        totalReceivedSet: Bag;
        totalRefundedSet: Bag;
        netPaymentSet: Bag;
        totalOutstandingSet: Bag;
        lineItems: {
          pageInfo: { hasNextPage: boolean };
          nodes: (Omit<OrderLineItem, "originalUnitPrice" | "discountedUnitPrice" | "total" | "productId"> & {
            product?: { legacyResourceId: string } | null;
            originalUnitPriceSet: { shopMoney: Money };
            discountedUnitPriceAfterAllDiscountsSet: { shopMoney: Money };
            discountedTotalSet: { shopMoney: Money };
          })[];
        };
        transactions: (Omit<OrderTransaction, "amount" | "presentmentAmount"> & { amountSet: PresentmentBag })[];
        risk: { recommendation: string | null; assessments: { riskLevel: string; provider: { title: string } | null }[] } | null;
      })
    | null;
};

const money = (b: Bag | undefined): Money | null => (b?.shopMoney ? { amount: b.shopMoney.amount, currencyCode: b.shopMoney.currencyCode } : null);

/** `error.code` of getOrder when Shopify doesn't know the order (or it is outside the 60-day window). */
export const ORDER_NOT_FOUND = "not_found";

/**
 * One order by numeric id. A missing order is `{ ok: false, error: { code: "not_found" } }` —
 * the page turns that into notFound().
 */
export async function getOrder(storeId: string, id: string, withCustomer: boolean, withProduct = false): Promise<DataResult<OrderDetail>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`, `order:${storeId}:${id}`);
  let result: DataResult<OrderDetail>;
  try {
    result = await loadOrder(storeId, id, withCustomer, withProduct);
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}

async function loadOrder(storeId: string, id: string, withCustomer: boolean, withProduct: boolean): Promise<DataResult<OrderDetail>> {
  const missing = { ok: false, error: { code: ORDER_NOT_FOUND, message: `Order ${id} was not found.` } } as const;
  if (!/^\d{1,20}$/.test(id)) return missing;

  const { data, errors } = await adminGraphql<RawDetail>(storeId, ORDER_DETAIL_QUERY, { id: orderGid(id), withCustomer, withProduct });
  const o = data.order;
  if (!o) return missing;

  return { ok: true, data: { ...toOrderDetail(o, errors, withCustomer), fetchedAt: new Date().toISOString() } };
}

function toOrderDetail(o: NonNullable<RawDetail["order"]>, errors: GraphqlError[], withCustomer: boolean): Omit<OrderDetail, "fetchedAt"> {
  return {
    id: String(o.legacyResourceId ?? gidToId(o.id)),
    name: o.name,
    createdAt: o.createdAt,
    processedAt: o.processedAt,
    cancelledAt: o.cancelledAt,
    cancelReason: o.cancelReason,
    closed: o.closed,
    closedAt: o.closedAt,
    test: o.test,
    note: o.note,
    tags: o.tags,
    email: o.email,
    phone: o.phone,
    presentmentCurrencyCode: o.presentmentCurrencyCode,
    taxesIncluded: o.taxesIncluded,
    financialStatus: o.displayFinancialStatus,
    fulfillmentStatus: o.displayFulfillmentStatus,
    returnStatus: o.returnStatus,
    sourceName: o.sourceName,
    appName: o.app?.name ?? null,
    channel: o.attribution?.displayName ?? null,
    customer: o.customer
      ? {
          id: gidToId(o.customer.id),
          displayName: o.customer.displayName,
          numberOfOrders: Number(o.customer.numberOfOrders) || 0,
          email: o.customer.defaultEmailAddress?.emailAddress ?? null,
          phone: o.customer.defaultPhoneNumber?.phoneNumber ?? null,
        }
      : null,
    shippingAddress: o.shippingAddress,
    billingAddress: o.billingAddress,
    customAttributes: o.customAttributes ?? [],
    paymentGatewayNames: o.paymentGatewayNames ?? [],
    discountCodes: o.discountCodes ?? [],
    shippingTitle: o.shippingLine?.title ?? null,
    itemCount: o.currentSubtotalLineItemsQuantity,
    subtotal: money(o.currentSubtotalPriceSet),
    discounts: money(o.currentTotalDiscountsSet),
    shipping: money(o.currentShippingPriceSet),
    tax: money(o.currentTotalTaxSet),
    duties: money(o.currentTotalDutiesSet),
    fees: money(o.currentTotalAdditionalFeesSet),
    total: o.currentTotalPriceSet.shopMoney,
    presentmentTotal: o.currentTotalPriceSet.presentmentMoney,
    received: money(o.totalReceivedSet),
    refunded: money(o.totalRefundedSet),
    netPayment: money(o.netPaymentSet),
    outstanding: money(o.totalOutstandingSet),
    lineItems: o.lineItems.nodes.map((li) => ({
      id: li.id,
      name: li.name,
      title: li.title,
      variantTitle: li.variantTitle,
      sku: li.sku,
      quantity: li.quantity,
      currentQuantity: li.currentQuantity,
      image: li.image ? { url: li.image.url, altText: li.image.altText } : null,
      productId: li.product?.legacyResourceId ? String(li.product.legacyResourceId) : null,
      originalUnitPrice: li.originalUnitPriceSet.shopMoney,
      discountedUnitPrice: li.discountedUnitPriceAfterAllDiscountsSet.shopMoney,
      total: li.discountedTotalSet.shopMoney,
    })),
    moreLineItems: o.lineItems.pageInfo.hasNextPage,
    transactions: o.transactions.map((t) => ({
      id: t.id,
      kind: t.kind,
      status: t.status,
      gateway: t.gateway,
      formattedGateway: t.formattedGateway,
      test: t.test,
      processedAt: t.processedAt,
      createdAt: t.createdAt,
      errorCode: t.errorCode,
      amount: t.amountSet.shopMoney,
      presentmentAmount: t.amountSet.presentmentMoney,
      paymentDetails: t.paymentDetails,
    })),
    fulfillments: o.fulfillments,
    risk: {
      recommendation: o.risk?.recommendation ?? null,
      assessments: (o.risk?.assessments ?? []).map((a) => ({ riskLevel: a.riskLevel, provider: a.provider?.title ?? null })),
    },
    customerRedacted: withCustomer ? isCustomerError(errors) : false,
  };
}

/* ------------------------------------------------------------------ metrics bar (ShopifyQL) */

/**
 * `abs`: ShopifyQL reports `reversed_quantity` as a NEGATIVE number (real store: -1 for one returned
 * item) — the strip shows the number of returned items, like the Shopify admin.
 */
export const ORDER_METRICS = [
  { key: "orders", column: "orders", invert: false, abs: false },
  { key: "items", column: "quantity_ordered", invert: false, abs: false },
  { key: "returns", column: "reversed_quantity", invert: true, abs: true },
  { key: "fulfilled", column: "orders_fulfilled", invert: false, abs: false },
  { key: "delivered", column: "orders_delivered", invert: false, abs: false },
] as const;
export type OrderMetricKey = (typeof ORDER_METRICS)[number]["key"];

export type OrderMetric = {
  key: OrderMetricKey;
  value: number;
  /** Same metric in the comparison period (null when ShopifyQL returned no comparison). */
  previous: number | null;
  /** Relative change vs `previous` as a fraction (null when undefined, e.g. previous = 0). */
  change: number | null;
  /** One point per bucket (hours for a single day, days/weeks/months otherwise). */
  series: number[];
  previousSeries: number[];
};

export type OrderMetrics = {
  metrics: OrderMetric[];
  granularity: "hour" | "day" | "week" | "month";
};

/**
 * Shopify-style metrics strip (Orders · Items ordered · Returns · Orders fulfilled · Orders delivered)
 * for one shop-local date span, compared to the previous period. One ShopifyQL call.
 *
 * Verified on the real store (2026-11-13): `SINCE today UNTIL now … COMPARE TO previous_period` returns
 * hourly rows up to the current hour with `comparison_<m>__previous_period` = yesterday up to the same
 * time, and `<m>__totals` / `comparison_<m>__previous_period__totals`. A delta is only undefined when the
 * comparison value is 0 (the UI then shows "from 0" instead of a percentage).
 *
 * Multi-day spans that end today ("SINCE <from> UNTIL <today>", whole days) — verified live 2026-11-13:
 * the `comparison_*__totals` columns hold the FULL previous days (month to date on the 13th at 05:48 →
 * all of Oct 19–31) while `percent_change_*__totals` is ShopifyQL's documented period-to-date comparison
 * (same point in the grain). So the delta comes from PERCENT_CHANGE there, and `previous` is derived from
 * it to match. ("UNTIL now" is no fix: it compares against the exact duration right before the range,
 * shifted by the hours elapsed today.)
 */
export async function getOrderMetrics(storeId: string, from: string, to: string, today: string): Promise<DataResult<OrderMetrics>> {
  "use cache";
  cacheTag(`store:${storeId}`, `orders:${storeId}`);
  let result: DataResult<OrderMetrics>;
  if (!isValidYmd(from) || !isValidYmd(to) || !isValidYmd(today) || from > to) {
    result = { ok: false, error: { code: "invalid_range", message: `Invalid date range ${from} – ${to}` } };
    return settle(result, "shopifyLive");
  }
  const isToday = from === today && to === today;
  /** Partial current period measured in whole days: the comparison columns are NOT cut at the same point. */
  const toDate = to === today && from < today;
  const granularity = isToday ? "hour" : autoGranularity(diffDays(from, to) + 1);
  const span = isToday ? "SINCE today UNTIL now" : `SINCE ${from} UNTIL ${to}`;
  const columns = ORDER_METRICS.map((m) => m.column).join(", ");
  const query = `FROM sales, fulfillments SHOW ${columns} TIMESERIES ${granularity} WITH TOTALS${toDate ? ", PERCENT_CHANGE" : ""} ${span} COMPARE TO previous_period ORDER BY ${granularity} ASC`;

  const { metrics } = await runShopifyQL(storeId, { metrics: query });
  if (!metrics.ok) {
    result = { ok: false, error: { code: metrics.code ?? "graphql_error", message: metrics.error } };
    return settle(result, "shopifyLive");
  }
  const rows = metrics.table.rows;
  const head = rows[0];
  const hasCompare = metrics.table.columns.some((c) => c.name.startsWith("comparison_"));
  const fix = (abs: boolean) => (v: number) => (abs ? Math.abs(v) : v);
  result = {
    ok: true,
    data: {
      granularity,
      metrics: ORDER_METRICS.map((m) => {
        const f = fix(m.abs);
        const series = rows.map((r) => f(num(r, m.column) ?? 0));
        const previousSeries = rows.map((r) => f(num(r, `comparison_${m.column}__previous_period`) ?? 0));
        const total = num(head, `${m.column}__totals`);
        const prevTotal = num(head, `comparison_${m.column}__previous_period__totals`);
        const value = total != null ? f(total) : series.reduce((a, b) => a + b, 0);
        let previous = !rows.length || !hasCompare ? null : prevTotal != null ? f(prevTotal) : previousSeries.reduce((a, b) => a + b, 0);
        let change = previous == null ? null : percentChange(value, previous);
        // Period-to-date comparison (see above). Counts only: `abs` metrics are negative in ShopifyQL and the
        // sign convention of its percent change for negative values is unverified → they keep the full days.
        const pct = toDate && !m.abs && previous != null ? num(head, `percent_change_${m.column}__previous_period__totals`) : null;
        if (pct != null && Number.isFinite(pct)) {
          change = pct / 100;
          if (value !== 0 && pct > -100) previous = Math.round(value / (1 + change));
        }
        return { key: m.key, value, previous, change, series, previousSeries };
      }),
    },
  };
  return settle(result, "shopifyLive");
}
