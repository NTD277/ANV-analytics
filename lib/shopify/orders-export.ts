import "server-only";
import { addDays, isValidYmd, resolveRange, todayInZone, zonedDayStartISO } from "@/lib/date-range";
import type { GraphqlError } from "./client";
import {
  buildOrdersSearchQuery,
  DISPUTES_SCOPE,
  DUE_SORT,
  dueOrderIds,
  dueSortIds,
  getOpenDisputes,
  listOrderIds,
  listPageNumber,
  orderIdGroup,
  parseOrderFilters,
  resolveDue,
  SORT_FIELDS,
  type ListSort,
  type SortDir,
} from "./orders";
import type { Gql } from "./transactions";
import { decimal2, ExportError, formatExportDateTime, parseSelectedIds, type ExportFormat, type ExportScope } from "./transactions-export";

/**
 * CSV export of orders in the columns of Shopify admin's Orders → Export ("orders_export.csv"): 79 columns,
 * one row per line item. Unlike Shopify's file (order fields on an order's first row only, the following rows
 * blank but for Name, Email, Created at and the line columns), EVERY row of an order repeats all of its order
 * fields — Paid at, statuses, Subtotal … Total, Discount Amount, addresses, payment, Id, taxes … — so each row
 * stands on its own when filtered or sorted (user request 2026-11-27, for CSV, Sheets and the cron alike).
 * Summing an order-level column (Total, Subtotal …) over rows therefore counts an order once per line item:
 * de-duplicate on Name / Id first. Apart from that fill, the cells match real Shopify exports of the same orders,
 * checked cell by cell (scratchpad compare script):
 *  - dates in the shop timezone, "2026-11-14 21:57:43 UTC" (Rails Time#to_s: "UTC" for UTC shops,
 *    "+0700"-style offsets otherwise); a numeric zip gets a leading apostrophe ("'35146") like Shopify's;
 *  - Shopify writes some empty values as "" (Discount Code, Note Attributes, Tags, and the Lineitem compare
 *    at price / sku of non-first rows) and others as nothing — reproduced, so files diff cleanly;
 *  - Payment Reference / Payment ID = the first successful authorization or sale's payment id,
 *    Payment References = every transaction's payment id joined with " + ".
 * Known differences: "Paid at" can be ~1 s earlier than Shopify's (Shopify stamps the order update, we use
 * the capture/sale time); for orders in another market's currency, "Lineitem compare at price" is the
 * variant's base compare-at price; Employee / Location / Device ID / Receipt Number (POS) are left empty.
 */

export const ORDER_EXPORT_COLUMNS = [
  "Name",
  "Email",
  "Financial Status",
  "Paid at",
  "Fulfillment Status",
  "Fulfilled at",
  "Accepts Marketing",
  "Currency",
  "Subtotal",
  "Shipping",
  "Taxes",
  "Total",
  "Discount Code",
  "Discount Amount",
  "Shipping Method",
  "Created at",
  "Lineitem quantity",
  "Lineitem name",
  "Lineitem price",
  "Lineitem compare at price",
  "Lineitem sku",
  "Lineitem requires shipping",
  "Lineitem taxable",
  "Lineitem fulfillment status",
  "Billing Name",
  "Billing Street",
  "Billing Address1",
  "Billing Address2",
  "Billing Company",
  "Billing City",
  "Billing Zip",
  "Billing Province",
  "Billing Country",
  "Billing Phone",
  "Shipping Name",
  "Shipping Street",
  "Shipping Address1",
  "Shipping Address2",
  "Shipping Company",
  "Shipping City",
  "Shipping Zip",
  "Shipping Province",
  "Shipping Country",
  "Shipping Phone",
  "Notes",
  "Note Attributes",
  "Cancelled at",
  "Payment Method",
  "Payment Reference",
  "Refunded Amount",
  "Vendor",
  "Outstanding Balance",
  "Employee",
  "Location",
  "Device ID",
  "Id",
  "Tags",
  "Risk Level",
  "Source",
  "Lineitem discount",
  "Tax 1 Name",
  "Tax 1 Value",
  "Tax 2 Name",
  "Tax 2 Value",
  "Tax 3 Name",
  "Tax 3 Value",
  "Tax 4 Name",
  "Tax 4 Value",
  "Tax 5 Name",
  "Tax 5 Value",
  "Phone",
  "Receipt Number",
  "Duties",
  "Billing Province Name",
  "Shipping Province Name",
  "Payment ID",
  "Payment Terms Name",
  "Next Payment Due At",
  "Payment References",
] as const;

export type OrderColumn = (typeof ORDER_EXPORT_COLUMNS)[number];

/**
 * A cell: text, "" = an empty value Shopify writes as `""`, null = an empty value written as nothing.
 * Sheets treat both empties the same.
 */
export type OrderCell = string | null;

/** One exported line item row. `id` = the line item's numeric id ("order-<id>" for an order without lines). */
export type OrderExportRow = { id: string; orderId: string; date: string; cells: OrderCell[] };

export type OrdersExportRequest = {
  scope: ExportScope;
  format: ExportFormat;
  /** The orders page's Shopify search query (view + filters + date range + search box). */
  query: string;
  /** The page's sort (the "current" scope exports exactly that page, in its order). DUE_SORT comes with `order`. */
  sort: ListSort;
  dir: SortDir;
  /**
   * The exact orders to export, in this order (the due sort, which Shopify can't do: the page's rows for "current",
   * the ticked ones for "selected", put in due order by prepareOrdersExport). Read by id in chunks, each put back in
   * this order; the scope's own plan is then not used.
   */
  order?: string[];
  after: string | null;
  before: string | null;
  /** Inclusive shop-local days of the "dates" scope (created_at). */
  dates: { from: string; to: string } | null;
  /** "dates" scope only: just orders updated since this ISO instant (the cron's incremental refresh). */
  updatedSince?: string | null;
  /** "selected" scope: the ticked orders' numeric ids (legacyResourceId). */
  ids?: string[];
  timeZone: string;
  today: string;
};

export type OrdersIO = {
  gql: Gql;
  now?: () => number;
  /** Abort with `too_large` once this timestamp (ms) has passed, rather than being killed mid-file. */
  deadline?: number;
};

/** Orders per page of the orders list (the "current" scope). */
export const ORDERS_PAGE_SIZE = 50;
/** Orders per request for the other scopes (real store: ≈3–5 s, actual cost ≈110–180 points). */
const EXPORT_PAGE_SIZE = 250;
const LINES_FIRST = 50;

/* ------------------------------------------------------------------ query */

const MONEY = "shopMoney { amount }";
const LINE_FIELDS = /* GraphQL */ `
  id
  quantity
  name
  sku
  vendor
  requiresShipping
  taxable
  fulfillmentStatus
  unfulfilledQuantity
  originalUnitPriceSet { ${MONEY} }
  variant { compareAtPrice }
  totalDiscountSet { ${MONEY} }
`;
const ADDRESS = "name address1 address2 company city zip province provinceCode countryCodeV2 phone";

const ORDER_FIELDS = /* GraphQL */ `
  id
  legacyResourceId
  name
  email
  phone
  createdAt
  cancelledAt
  displayFinancialStatus
  displayFulfillmentStatus
  customerAcceptsMarketing
  currencyCode
  subtotalPriceSet { ${MONEY} }
  totalShippingPriceSet { ${MONEY} }
  totalTaxSet { ${MONEY} }
  totalPriceSet { ${MONEY} }
  totalDiscountsSet { ${MONEY} }
  totalRefundedSet { ${MONEY} }
  totalOutstandingSet { ${MONEY} }
  currentTotalDutiesSet { ${MONEY} }
  discountCodes
  shippingLine { title }
  note
  customAttributes { key value }
  tags
  sourceName
  risk { assessments { riskLevel } }
  paymentGatewayNames
  transactions(first: 50) { kind status gateway paymentId processedAt }
  taxLines { title ratePercentage priceSet { ${MONEY} } }
  billingAddress { ${ADDRESS} }
  shippingAddress { ${ADDRESS} }
  paymentTerms { paymentTermsName paymentSchedules(first: 1) { nodes { dueAt } } }
  fulfillments(first: 50) { createdAt status }
  lineItems(first: ${LINES_FIRST}) { pageInfo { hasNextPage endCursor } nodes { ${LINE_FIELDS} } }
`;

const ORDERS_EXPORT_QUERY = /* GraphQL */ `
  query OrdersExport($first: Int, $after: String, $last: Int, $before: String, $query: String, $sortKey: OrderSortKeys!, $reverse: Boolean!) {
    orders(first: $first, after: $after, last: $last, before: $before, query: $query, sortKey: $sortKey, reverse: $reverse) {
      pageInfo { hasNextPage endCursor }
      nodes { ${ORDER_FIELDS} }
    }
  }
`;

const ORDER_LINES_QUERY = /* GraphQL */ `
  query OrderExportLines($id: ID!, $after: String) {
    order(id: $id) {
      lineItems(first: 250, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${LINE_FIELDS} } }
    }
  }
`;

type Amount = { shopMoney: { amount: string } } | null;
type RawAddress = {
  name: string | null;
  address1: string | null;
  address2: string | null;
  company: string | null;
  city: string | null;
  zip: string | null;
  province: string | null;
  provinceCode: string | null;
  countryCodeV2: string | null;
  phone: string | null;
} | null;
export type RawLine = {
  id: string;
  quantity: number;
  name: string;
  sku: string | null;
  vendor: string | null;
  requiresShipping: boolean;
  taxable: boolean;
  fulfillmentStatus: string | null;
  unfulfilledQuantity: number;
  originalUnitPriceSet: Amount;
  variant: { compareAtPrice: string | null } | null;
  /** Shopify's line "total discount": per-line (EACH) discounts; an order-wide code spread ACROSS lines isn't counted. */
  totalDiscountSet: Amount;
};
type LinePage = { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawLine[] };
export type RawOrder = {
  id: string;
  legacyResourceId: string | number;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
  cancelledAt: string | null;
  displayFinancialStatus: string | null;
  displayFulfillmentStatus: string | null;
  customerAcceptsMarketing: boolean;
  currencyCode: string;
  subtotalPriceSet: Amount;
  totalShippingPriceSet: Amount;
  totalTaxSet: Amount;
  totalPriceSet: Amount;
  totalDiscountsSet: Amount;
  totalRefundedSet: Amount;
  totalOutstandingSet: Amount;
  currentTotalDutiesSet: Amount;
  discountCodes: string[];
  shippingLine: { title: string | null } | null;
  note: string | null;
  customAttributes: { key: string; value: string | null }[];
  tags: string[];
  sourceName: string | null;
  risk: { assessments: { riskLevel: string | null }[] } | null;
  paymentGatewayNames: string[];
  transactions: { kind: string; status: string; gateway: string | null; paymentId: string | null; processedAt: string | null }[];
  taxLines: { title: string; ratePercentage: number | null; priceSet: Amount }[];
  billingAddress: RawAddress;
  shippingAddress: RawAddress;
  paymentTerms: { paymentTermsName: string | null; paymentSchedules: { nodes: { dueAt: string | null }[] } } | null;
  fulfillments: { createdAt: string; status: string }[];
  lineItems: LinePage;
};

/**
 * Fields that need protected customer data access: when Shopify withholds them the export keeps going
 * with those cells empty. Same for fields behind optional scopes — `variant` (read_products: Lineitem compare at
 * price) and `paymentTerms` (read_payment_terms) — when access is denied. Any other GraphQL error fails the export.
 */
const PROTECTED = new Set(["email", "phone", "billingAddress", "shippingAddress", "customer"]);
const OPTIONAL_SCOPE_FIELDS = new Set(["variant", "paymentTerms"]);
function fatalErrors(errors: GraphqlError[] | undefined): GraphqlError[] {
  const on = (e: GraphqlError, set: Set<string>) => Boolean(e.path?.some((p) => typeof p === "string" && set.has(p)));
  return (errors ?? []).filter((e) => !on(e, PROTECTED) && !(e.extensions?.code === "ACCESS_DENIED" && on(e, OPTIONAL_SCOPE_FIELDS)));
}

/* ------------------------------------------------------------------ value formatting */

const UTC_ZONES = new Set(["UTC", "Etc/UTC", "Etc/UCT", "UCT", "Etc/Universal", "Universal", "Etc/Zulu", "Zulu"]);

/** "2026-11-14 21:57:43 UTC" (UTC shops) / "2026-11-14 14:57:43 -0700" in the shop timezone; null when absent. */
export function formatOrderDateTime(iso: string | null | undefined, tz: string): string | null {
  if (!iso || !Number.isFinite(Date.parse(iso))) return null;
  const local = formatExportDateTime(iso, tz);
  return UTC_ZONES.has(tz) ? `${local.slice(0, 19)} UTC` : local;
}

const money = (a: Amount): string => decimal2(Number(a?.shopMoney.amount ?? 0));
const optMoney = (a: Amount): string | null => (a ? decimal2(Number(a.shopMoney.amount)) : null);
const orNull = (v: string | null | undefined): string | null => (v == null || v === "" ? null : v);

/** Shopify prefixes an all-digit zip with an apostrophe so spreadsheets keep its leading zeros. */
export function exportZip(zip: string | null | undefined): string | null {
  if (!zip) return null;
  return /^\d+$/.test(zip) ? `'${zip}` : zip;
}

/** Gateway handles → the names Shopify's export prints (others are printed as Shopify returns them). */
const GATEWAY_NAMES: Record<string, string> = {
  paypal: "PayPal Express Checkout",
  shopify_payments: "Shopify Payments",
  gift_card: "Gift Card",
  manual: "Manual",
  bogus: "Bogus",
  shop_cash: "Shop Cash",
};
export function paymentMethodName(gateways: string[]): string | null {
  const names = [...new Set(gateways.filter(Boolean).map((g) => GATEWAY_NAMES[g] ?? g))];
  return names.length ? names.join(" + ") : null;
}

const FULFILLMENT_STATUS: Record<string, string> = {
  FULFILLED: "fulfilled",
  PARTIALLY_FULFILLED: "partial",
  RESTOCKED: "restocked",
};
/** Order-level Fulfillment Status: fulfilled / partial / restocked, everything else "unfulfilled". */
export function orderFulfillmentStatus(display: string | null): string {
  return display ? (FULFILLMENT_STATUS[display] ?? "unfulfilled") : "unfulfilled";
}

/** Line-level status as Shopify's export words it ("pending" = not fulfilled yet). */
export function lineFulfillmentStatus(line: Pick<RawLine, "fulfillmentStatus" | "unfulfilledQuantity" | "quantity">): string {
  const s = line.fulfillmentStatus?.toLowerCase();
  if (s === "fulfilled" || s === "partial" || s === "restocked") return s;
  if (s && s !== "unfulfilled" && s !== "pending") return s;
  if (line.quantity > 0 && line.unfulfilledQuantity === 0 && s !== "unfulfilled") return "fulfilled";
  return "pending";
}

const RISK_ORDER = ["HIGH", "MEDIUM", "LOW"] as const;
/** Highest assessed risk, capitalized like Shopify's export ("Low" / "Medium" / "High"). */
export function riskLevel(risk: RawOrder["risk"]): string | null {
  const levels = new Set((risk?.assessments ?? []).map((a) => a.riskLevel));
  const top = RISK_ORDER.find((l) => levels.has(l));
  return top ? top[0] + top.slice(1).toLowerCase() : null;
}

/** "CA State Tax 7.25%" — Shopify's Tax n Name. */
export function taxName(t: { title: string; ratePercentage: number | null }): string {
  if (t.ratePercentage == null) return t.title;
  const pct = Number(t.ratePercentage.toFixed(4)).toString();
  return `${t.title} ${pct}%`;
}

const SUCCESS = (t: RawOrder["transactions"][number]) => t.status === "SUCCESS";

/** When the order became paid: its last successful capture/sale (never before the order itself). */
export function paidAt(o: Pick<RawOrder, "transactions" | "createdAt">): string | null {
  const times = o.transactions.filter((t) => SUCCESS(t) && (t.kind === "SALE" || t.kind === "CAPTURE") && t.processedAt).map((t) => t.processedAt!);
  if (!times.length) return null;
  const last = times.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
  return Date.parse(last) < Date.parse(o.createdAt) ? o.createdAt : last;
}

/** Payment ID / Payment Reference: the first successful authorization or sale (else any successful transaction). */
export function paymentId(o: Pick<RawOrder, "transactions">): string | null {
  const ok = o.transactions.filter((t) => SUCCESS(t) && t.paymentId);
  return (ok.find((t) => t.kind === "AUTHORIZATION" || t.kind === "SALE") ?? ok[0])?.paymentId ?? null;
}

/** Payment References: every transaction's payment id (attempts included), in order. */
export function paymentReferences(o: Pick<RawOrder, "transactions">): string | null {
  const ids = [...new Set(o.transactions.map((t) => t.paymentId).filter((x): x is string => Boolean(x)))];
  return ids.length ? ids.join(" + ") : null;
}

function fulfilledAt(o: RawOrder): string | null {
  if (o.displayFulfillmentStatus !== "FULFILLED") return null;
  const done = o.fulfillments.filter((f) => f.status === "SUCCESS").map((f) => f.createdAt);
  if (!done.length) return null;
  return done.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
}

function street(a: RawAddress): string | null {
  if (!a) return null;
  const parts = [a.address1, a.address2].filter((x): x is string => Boolean(x));
  return parts.length ? parts.join(", ") : null;
}

function addressCells(prefix: "Billing" | "Shipping", a: RawAddress): Partial<Record<OrderColumn, OrderCell>> {
  return {
    [`${prefix} Name`]: orNull(a?.name),
    [`${prefix} Street`]: street(a),
    [`${prefix} Address1`]: orNull(a?.address1),
    [`${prefix} Address2`]: orNull(a?.address2),
    [`${prefix} Company`]: orNull(a?.company),
    [`${prefix} City`]: orNull(a?.city),
    [`${prefix} Zip`]: exportZip(a?.zip),
    [`${prefix} Province`]: orNull(a?.provinceCode),
    [`${prefix} Country`]: orNull(a?.countryCodeV2),
    [`${prefix} Phone`]: orNull(a?.phone),
    [`${prefix} Province Name`]: orNull(a?.province),
  } as Partial<Record<OrderColumn, OrderCell>>;
}

function lineCells(l: RawLine, first: boolean): Partial<Record<OrderColumn, OrderCell>> {
  const compare = l.variant?.compareAtPrice;
  return {
    "Lineitem quantity": String(l.quantity),
    "Lineitem name": l.name,
    "Lineitem price": money(l.originalUnitPriceSet),
    // Shopify leaves these two out on an order's first row and writes "" on the following rows
    "Lineitem compare at price": compare ? decimal2(Number(compare)) : first ? null : "",
    "Lineitem sku": l.sku ? l.sku : first ? null : "",
    "Lineitem requires shipping": String(l.requiresShipping),
    "Lineitem taxable": String(l.taxable),
    "Lineitem fulfillment status": lineFulfillmentStatus(l),
    Vendor: orNull(l.vendor),
    "Lineitem discount": money(l.totalDiscountSet),
  };
}

/** The rows of one order, in the export's column order (all of its line items must be in `lines`). */
export function orderExportRows(o: RawOrder, lines: RawLine[], tz: string): OrderExportRow[] {
  const created = formatOrderDateTime(o.createdAt, tz);
  const orderId = String(o.legacyResourceId);
  const taxes = o.taxLines.slice(0, 5);
  const orderLevel: Partial<Record<OrderColumn, OrderCell>> = {
    "Financial Status": orNull(o.displayFinancialStatus?.toLowerCase()),
    "Paid at": formatOrderDateTime(paidAt(o), tz),
    "Fulfillment Status": orderFulfillmentStatus(o.displayFulfillmentStatus),
    "Fulfilled at": formatOrderDateTime(fulfilledAt(o), tz),
    "Accepts Marketing": o.customerAcceptsMarketing ? "yes" : "no",
    Currency: o.currencyCode,
    Subtotal: money(o.subtotalPriceSet),
    Shipping: money(o.totalShippingPriceSet),
    Taxes: money(o.totalTaxSet),
    Total: money(o.totalPriceSet),
    "Discount Code": o.discountCodes.join(", "),
    "Discount Amount": money(o.totalDiscountsSet),
    "Shipping Method": orNull(o.shippingLine?.title),
    ...addressCells("Billing", o.billingAddress),
    ...addressCells("Shipping", o.shippingAddress),
    Notes: orNull(o.note),
    "Note Attributes": o.customAttributes.map((a) => `${a.key}: ${a.value ?? ""}`).join("\n"),
    "Cancelled at": formatOrderDateTime(o.cancelledAt, tz),
    "Payment Method": paymentMethodName(o.paymentGatewayNames),
    "Payment Reference": paymentId(o),
    "Refunded Amount": money(o.totalRefundedSet),
    "Outstanding Balance": money(o.totalOutstandingSet),
    Id: orderId,
    Tags: o.tags.join(", "),
    "Risk Level": riskLevel(o.risk),
    Source: orNull(o.sourceName),
    Phone: orNull(o.phone),
    Duties: optMoney(o.currentTotalDutiesSet),
    "Payment ID": paymentId(o),
    "Payment Terms Name": orNull(o.paymentTerms?.paymentTermsName),
    "Next Payment Due At": formatOrderDateTime(o.paymentTerms?.paymentSchedules.nodes[0]?.dueAt, tz),
    "Payment References": paymentReferences(o),
  };
  taxes.forEach((t, i) => {
    orderLevel[`Tax ${i + 1} Name` as OrderColumn] = taxName(t);
    orderLevel[`Tax ${i + 1} Value` as OrderColumn] = money(t.priceSet);
  });

  const base = { Name: o.name, Email: orNull(o.email), "Created at": created };
  const toCells = (rec: Partial<Record<OrderColumn, OrderCell>>) => ORDER_EXPORT_COLUMNS.map((c) => rec[c] ?? null);
  if (!lines.length) return [{ id: `order-${orderId}`, orderId, date: o.createdAt, cells: toCells({ ...base, ...orderLevel }) }];
  return lines.map((l, i) => ({
    id: l.id.slice(l.id.lastIndexOf("/") + 1),
    orderId,
    date: o.createdAt,
    // every row carries the order's fields (not only the first, as in Shopify's own file)
    cells: toCells({ ...base, ...orderLevel, ...lineCells(l, i === 0) }),
  }));
}

/* ------------------------------------------------------------------ fetching */

type Plan = { query: string; sortKey: string; reverse: boolean; size: number; after: string | null; before: string | null; single: boolean };

/**
 * Shopify's sort key for a list sort. DUE_SORT has none: its exports come with `order` (exportOrderRows); without
 * one (shouldn't happen) newest first, which is how the due sort orders the orders without a due date.
 */
function shopifySort(sort: ListSort, dir: SortDir): { sortKey: string; reverse: boolean } {
  return sort === DUE_SORT ? { sortKey: "ID", reverse: true } : { sortKey: SORT_FIELDS[sort], reverse: dir === "desc" };
}

/** The search + paging an export scope means. Bulk scopes go oldest first, like Shopify's file. */
export function ordersExportPlan(req: OrdersExportRequest): Plan {
  const bulk = { sortKey: "CREATED_AT", reverse: false, size: EXPORT_PAGE_SIZE, after: null, before: null, single: false };
  switch (req.scope) {
    case "selected": {
      // exactly the ticked orders, from however many pages ("id:1 OR id:2 …" — checked on a real store: exact with up
      // to 500 ids = MAX_SELECTED_IDS), whatever the page's filters say now, in the list's sort (so the file lists
      // them as the list does, whichever order they were ticked in)
      const ids = req.ids ?? [];
      if (!ids.length) throw new ExportError("bad_request", "No orders are selected.");
      return {
        query: ids.map((id) => `id:${id}`).join(" OR "),
        ...shopifySort(req.sort, req.dir),
        size: EXPORT_PAGE_SIZE,
        after: null,
        before: null,
        single: false,
      };
    }
    case "current":
      return {
        query: req.query,
        ...shopifySort(req.sort, req.dir),
        size: ORDERS_PAGE_SIZE,
        after: req.after,
        before: req.before,
        single: true,
      };
    case "search":
      return { ...bulk, query: req.query };
    case "dates": {
      const d = req.dates;
      if (!d || !isValidYmd(d.from) || !isValidYmd(d.to)) throw new ExportError("bad_request", "A start and end date are required.");
      const [from, to] = d.from <= d.to ? [d.from, d.to] : [d.to, d.from];
      const created = `created_at:>='${zonedDayStartISO(from, req.timeZone)}' created_at:<'${zonedDayStartISO(addDays(to, 1), req.timeZone)}'`;
      const query = req.updatedSince ? `${created} updated_at:>='${req.updatedSince}'` : created;
      return { ...bulk, query };
    }
    default:
      return { ...bulk, query: "" };
  }
}

type OrdersPageData = { orders: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: RawOrder[] } };

async function fetchOrdersPage(gql: Gql, plan: Plan, after: string | null, before: string | null) {
  const paging = before ? { last: plan.size, before } : { first: plan.size, after };
  const { data, errors } = await gql<OrdersPageData>(ORDERS_EXPORT_QUERY, {
    ...paging,
    query: plan.query || null,
    sortKey: plan.sortKey,
    reverse: plan.reverse,
  });
  const fatal = fatalErrors(errors);
  if (fatal.length || !data?.orders) throw new ExportError("shopify_error", fatal[0]?.message ?? "Shopify returned no orders.");
  return data.orders;
}

/** All of an order's line items (the first 50 come with the page; more are fetched here). */
async function allLines(gql: Gql, o: RawOrder): Promise<RawLine[]> {
  const lines = [...o.lineItems.nodes];
  let page: LinePage = o.lineItems;
  while (page.pageInfo.hasNextPage && page.pageInfo.endCursor) {
    const { data, errors } = await gql<{ order: { lineItems: LinePage } | null }>(ORDER_LINES_QUERY, { id: o.id, after: page.pageInfo.endCursor });
    const fatal = fatalErrors(errors);
    if (fatal.length || !data?.order) throw new ExportError("shopify_error", fatal[0]?.message ?? `Line items of ${o.name} are unavailable.`);
    page = data.order.lineItems;
    lines.push(...page.nodes);
  }
  return lines;
}

/**
 * Yields the export one page of orders at a time (each order's rows together), in the requested order.
 * The next page is fetched while the current one is turned into rows.
 */
export async function* exportOrderRows(io: OrdersIO, req: OrdersExportRequest): AsyncGenerator<OrderExportRow[], void, undefined> {
  if (req.order) {
    yield* exportOrderedRows(io, req, req.order);
    return;
  }
  const plan = ordersExportPlan(req);
  const now = io.now ?? Date.now;
  type Page = Awaited<ReturnType<typeof fetchOrdersPage>>;
  let fetching: Promise<Page> | null = fetchOrdersPage(io.gql, plan, plan.after, plan.before);
  let pages = 0;
  while (fetching) {
    const page: Page = await fetching;
    pages++;
    const more = !plan.single && page.pageInfo.hasNextPage && Boolean(page.pageInfo.endCursor);
    fetching = more ? fetchOrdersPage(io.gql, plan, page.pageInfo.endCursor, null) : null;
    fetching?.catch(() => {}); // awaited on the next turn
    const rows: OrderExportRow[] = [];
    for (const o of page.nodes) rows.push(...orderExportRows(o, await allLines(io.gql, o), req.timeZone));
    yield rows;
    if (io.deadline && fetching && now() > io.deadline) {
      throw new ExportError("too_large", `Export stopped after ${pages} pages: it is too large to finish in time.`);
    }
  }
}

/**
 * Exactly the orders of `order`, in that order (the due sort): read by id, EXPORT_PAGE_SIZE at a time (an id group
 * stays under MAX_ID_GROUP), each chunk put back in `order`'s order — so the chunks, in turn, keep the whole order.
 * An id Shopify no longer returns is skipped.
 */
async function* exportOrderedRows(io: OrdersIO, req: OrdersExportRequest, order: readonly string[]): AsyncGenerator<OrderExportRow[], void, undefined> {
  const now = io.now ?? Date.now;
  for (let i = 0; i < order.length; i += EXPORT_PAGE_SIZE) {
    const chunk = order.slice(i, i + EXPORT_PAGE_SIZE);
    const page = await fetchOrdersPage(
      io.gql,
      { query: orderIdGroup(chunk), sortKey: "ID", reverse: false, size: chunk.length, after: null, before: null, single: true },
      null,
      null,
    );
    const pos = new Map(chunk.map((id, k) => [id, k]));
    const at = (o: RawOrder) => pos.get(String(o.legacyResourceId)) ?? chunk.length;
    const rows: OrderExportRow[] = [];
    for (const o of [...page.nodes].sort((a, b) => at(a) - at(b))) rows.push(...orderExportRows(o, await allLines(io.gql, o), req.timeZone));
    yield rows;
    if (io.deadline && i + EXPORT_PAGE_SIZE < order.length && now() > io.deadline) {
      throw new ExportError("too_large", `Export stopped after ${i + chunk.length} orders: it is too large to finish in time.`);
    }
  }
}

/* ------------------------------------------------------------------ CSV */

/**
 * A cell Excel would run as a formula (=, @, tab, CR, or +/- not followed by a number / phone). Customer-typed
 * fields (names, addresses, notes, cart attributes) can start like that.
 */
const FORMULA = /^[=@\t\r]|^[+-](?![\d\s().-]*$)/;

/**
 * RFC 4180 field; "" is written as `""` and null as nothing, like Shopify's file. `excel` = the "CSV for Excel"
 * flavour, where a would-be formula gets a leading apostrophe (the plain file stays identical to Shopify's).
 */
function orderCsvCell(v: OrderCell, excel: boolean): string {
  if (v == null) return "";
  if (v === "") return '""';
  const safe = excel && FORMULA.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function orderCsvLine(cells: readonly OrderCell[], eol: string, excel = false): string {
  return cells.map((c) => orderCsvCell(c, excel)).join(",") + eol;
}

/** The CSV as text chunks: header first (BOM + CRLF for Excel; plain = like Shopify's file), then one chunk per page. */
export async function* exportOrdersCsv(io: OrdersIO, req: OrdersExportRequest): AsyncGenerator<string, void, undefined> {
  const excel = req.format === "excel";
  const eol = excel ? "\r\n" : "\n";
  yield (excel ? "﻿" : "") + orderCsvLine(ORDER_EXPORT_COLUMNS, eol);
  for await (const rows of exportOrderRows(io, req)) yield rows.map((r) => orderCsvLine(r.cells, eol, excel)).join("");
}

/* ------------------------------------------------------------------ request parsing (route handlers) */

const SCOPES: readonly ExportScope[] = ["current", "all", "search", "dates", "selected"];

/** The export scope of request params (an unknown one is "current", as parseOrdersExportParams reads it). */
function scopeOf(sp: URLSearchParams): ExportScope {
  const s = sp.get("scope") ?? "current";
  return (SCOPES as readonly string[]).includes(s) ? (s as ExportScope) : "current";
}

/**
 * The response-due filter of export params as the orders it matches today, for parseOrdersExportParams' `dueIds`:
 * the same cached read of the store's open disputes as the list (getOpenDisputes), so the file has the orders the
 * page showed. `ids: null` when nothing needs resolving — no due filter, or a scope that doesn't use the page's search
 * (all / dates / selected). A failure is a message for the route to return: never an export of every order instead.
 */
export async function exportDueIds(
  storeId: string,
  sp: URLSearchParams,
  opts: { timeZone: string; now: Date; withDeadlines: boolean },
): Promise<{ ok: true; ids: string[] | null } | { ok: false; status: number; message: string }> {
  const scope = scopeOf(sp);
  if (scope !== "current" && scope !== "search") return { ok: true, ids: null };
  const { due } = parseOrderFilters(toRecord(sp), { dueSort: opts.withDeadlines });
  if (!due) return { ok: true, ids: null };
  const res = await getOpenDisputes(storeId, opts.withDeadlines);
  if (!res.ok) return { ok: false, status: 502, message: `The disputes' due dates could not be read: ${res.error.message}` };
  if (!res.data.dueBy)
    return opts.withDeadlines
      ? { ok: false, status: 502, message: "Shopify did not return the disputes' due dates this time. Try again." }
      : { ok: false, status: 409, message: `${DISPUTES_SCOPE} is required for the response-due filter.` };
  return { ok: true, ids: dueOrderIds(res.data.dueBy, resolveDue(due, todayInZone(opts.timeZone, opts.now)), opts.timeZone) };
}

/** URLSearchParams → the record parseOrderFilters reads (repeatable keys stay arrays). */
function toRecord(sp: URLSearchParams): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const key of new Set(sp.keys())) {
    const all = sp.getAll(key).map((v) => v.slice(0, 300));
    out[key] = all.length > 1 ? all.slice(0, 20) : all[0];
  }
  return out;
}

/**
 * Export request from URL params: scope=current|all|search|dates|selected, format=excel|plain, the orders page's own
 * params (view, q, payment, fulfillment, status, delivery, return, channel, risk, tag, range/from/to, sort, dir,
 * after|before), efrom/eto=YYYY-MM-DD (dates scope, shop timezone, inclusive), ids=<numeric order ids, comma-separated>
 * (selected scope: the ticked orders). `span` = dates for the file name.
 * The page's response-due filter (due/due_from/due_to) needs the store's dispute due dates: pass `dueIds` from
 * exportDueIds; without them a due filter matches no order (buildOrdersSearchQuery). `withDeadlines` (the store has
 * DISPUTES_SCOPE) reads the sort as the page does, DUE_SORT included — whose `order` prepareOrdersExport adds.
 * Routes call prepareOrdersExport, which does all three.
 */
export function parseOrdersExportParams(
  sp: URLSearchParams,
  opts: { timeZone: string; now: Date; dueIds?: readonly string[] | null; withDeadlines?: boolean },
): { ok: true; request: OrdersExportRequest; span: { from: string; to: string } | null } | { ok: false; message: string } {
  const { timeZone, now } = opts;
  const scope = scopeOf(sp);
  const today = todayInZone(timeZone, now);
  const filters = parseOrderFilters(toRecord(sp), { dueSort: opts.withDeadlines ?? false });
  const range = filters.range ? resolveRange(filters.range, timeZone, now, { range: "last_30_days", compare: "none" }) : null;

  let dates: OrdersExportRequest["dates"] = null;
  if (scope === "dates") {
    const a = sp.get("efrom");
    const b = sp.get("eto") ?? a;
    if (!isValidYmd(a) || !isValidYmd(b)) return { ok: false, message: "efrom and eto must be dates (YYYY-MM-DD)." };
    const lo = a <= b ? a : b;
    const hi = a <= b ? b : a;
    dates = { from: lo > today ? today : lo, to: hi > today ? today : hi };
  }
  let ids: string[] | undefined;
  if (scope === "selected") {
    const picked = parseSelectedIds(sp, /^\d{1,20}$/);
    if (!picked.ok) return picked;
    ids = picked.ids;
  }

  const request: OrdersExportRequest = {
    scope,
    format: sp.get("format") === "plain" ? "plain" : "excel",
    query: buildOrdersSearchQuery(filters, range, opts.dueIds ?? null),
    sort: filters.sort,
    dir: filters.dir,
    after: filters.after,
    before: filters.before,
    dates,
    ...(ids ? { ids } : {}),
    timeZone,
    today,
  };
  // the ticked orders may be from any dates: the file is named "selected_<today>", not after the page's range
  const span = dates ?? (scope !== "all" && scope !== "selected" && range ? { from: range.from, to: range.to } : null);
  return { ok: true, request, span };
}

/**
 * An orders export request, ready to run, from the page's params (both export routes): the response-due filter turned
 * into its orders (exportDueIds), the params parsed (parseOrdersExportParams), and — with the due sort — the `order`
 * the page shows: "current" = that page's rows (the page number is `p`, as the list reads it), "selected" = the ticked
 * orders in due order. The other scopes keep their own order. Uses the list's cached reads (getOpenDisputes,
 * listOrderIds), so the file matches what was on screen. A failure is a message + HTTP status for the route.
 */
export async function prepareOrdersExport(
  storeId: string,
  sp: URLSearchParams,
  opts: { timeZone: string; now: Date; withDeadlines: boolean },
): Promise<{ ok: true; request: OrdersExportRequest; span: { from: string; to: string } | null } | { ok: false; status: number; message: string }> {
  const due = await exportDueIds(storeId, sp, opts);
  if (!due.ok) return due;
  const parsed = parseOrdersExportParams(sp, { ...opts, dueIds: due.ids });
  if (!parsed.ok) return { ok: false, status: 400, message: parsed.message };
  const { request } = parsed;
  if (request.sort !== DUE_SORT || (request.scope !== "current" && request.scope !== "selected")) return parsed;

  // The due dates, as the list sorted by them. This read is its own (the page's may have expired): without due dates
  // now, the file can't be the page's order or rows — refused, like a due filter, rather than a different page.
  const open = await getOpenDisputes(storeId, opts.withDeadlines);
  if (!open.ok) return { ok: false, status: 502, message: `The disputes' due dates could not be read: ${open.error.message}` };
  const dueBy = open.data.dueBy;
  if (!dueBy) return { ok: false, status: 502, message: "Shopify did not return the disputes' due dates this time. Try again." };
  if (request.scope === "selected") return { ...parsed, request: { ...request, order: dueSortIds(request.ids ?? [], dueBy, request.dir) } };

  const all = await listOrderIds(storeId, request.query);
  if (!all.ok) return { ok: false, status: 502, message: `The orders could not be read: ${all.error.message}` };
  const ordered = dueSortIds(all.data.ids, dueBy, request.dir);
  const pages = Math.max(1, Math.ceil(ordered.length / ORDERS_PAGE_SIZE));
  const page = Math.min(listPageNumber(sp.get("p")), pages); // read and clamped exactly like the list
  return { ...parsed, request: { ...request, order: ordered.slice((page - 1) * ORDERS_PAGE_SIZE, page * ORDERS_PAGE_SIZE) } };
}

/** Download file name, e.g. orders_export_sol_2026-11-01_2026-11-14.csv */
export function ordersExportFileName(store: string, span: { from: string; to: string } | null, scope: ExportScope, today: string): string {
  const safe = store.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "store";
  const part = span ? `${span.from}_${span.to}` : `${scope === "current" ? "page" : scope}_${today}`;
  return `orders_export_${safe}_${part}.csv`;
}
