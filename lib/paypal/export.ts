import "server-only";
import { isValidYmd, resolveRange, todayInZone } from "@/lib/date-range";
import { mapPool } from "@/lib/pool";
import { orderCsvLine, type OrderCell } from "@/lib/shopify/orders-export";
import { findOrdersByPaymentIds, isPaymentIdLike } from "@/lib/shopify/paypal-orders";
import {
  decimal2,
  EXPORT_SCOPES,
  ExportError,
  formatExportDateTime,
  parseSelectedIds,
  type ExportFormat,
  type ExportScope,
} from "@/lib/shopify/transactions-export";
import { getStore, isPaypalShared } from "@/lib/stores/repository";
import {
  getStorePaypalActivity,
  listStorePaypalPayments,
  ordersSince,
  ownTransactions,
  parsePaypalView,
  paypalSourceId,
  type OrderRef,
  type PaypalView,
} from "./attribution";
import { PaypalError } from "./client";
import { EVENT_GROUPS, type EventGroup } from "./events";
import { eventLabel, statusLabel } from "./labels";
import { fetchPaypalTransactions, type PaypalActivity, type PaypalTxn } from "./reporting";

/**
 * Export of the PayPal account activity (the PayPal page's table) — the CSV "Export", "Export to Sheets" and the
 * monthly tabs share it. Columns are the table's, with the code, currency and ids in their own columns. Labels
 * are always English (like Shopify's exports) so a re-export never rewrites a row only because of the language.
 * Scopes:
 *   current = the table page on screen (date range + event filter + ?page, 50 rows, from the page's cache)
 *   all     = every event in the selected dates
 *   search  = the selected dates, only the filtered events
 *   dates   = picked dates (efrom/eto), every event
 *   selected = the rows ticked on the list, on one or more of its pages (ids=<transaction ids>): picked out of the
 *              page's dates, from its cache, in the list's order
 * Everything else reads PayPal fresh (not the page's 15-minute cache).
 */

/** A PayPal transaction id as an export's `ids` may name it ("5TY05013RG002845M"). */
const PAYPAL_TXN_ID = /^[A-Za-z0-9_-]{1,64}$/;

export const PAYPAL_EXPORT_COLUMNS = [
  "Date",
  "Event",
  "Event code",
  "Status",
  "Name",
  "Invoice ID",
  "Shopify order",
  "Currency",
  "Gross",
  "Fee",
  "Net",
  "Transaction ID",
] as const;

/** Rows per table page on the PayPal page ("current" scope). */
export const PAYPAL_PAGE_SIZE = 50;
/** An export never silently drops rows: past this many it fails with `too_large`. */
export const MAX_EXPORT_ROWS = 50_000;
/** findOrdersByPaymentIds takes ≤ 50 ids per call. */
const ORDER_LOOKUP_CHUNK = 50;

export type PaypalExportRequest = {
  scope: ExportScope;
  format: ExportFormat;
  /** The page's date range (shop-local days, inclusive): current / all / search. */
  range: { from: string; to: string };
  /** The page's event filter: current / search (empty = every event). */
  events: EventGroup[];
  /** The page's table page ("current"). */
  page: number;
  /** Picked days ("dates" scope), capped at today. */
  dates: { from: string; to: string } | null;
  /** A shared PayPal account: only this store's transactions ("store") or the whole account. */
  view: PaypalView;
  /** "selected" scope: the ticked rows' transaction ids (looked up in `range`). */
  ids?: string[];
  timeZone: string;
  today: string;
};

/**
 * The page's rows of a "current" or "selected" export, out of its (cached) read of the date range: the table page
 * on screen (event filter + ?page), or the ticked transactions wherever they are in the range — on any of the
 * table's pages — in its order.
 */
export function pageRowsOf(rows: PaypalTxn[], req: Pick<PaypalExportRequest, "scope" | "events" | "page" | "ids">): PaypalTxn[] {
  if (req.scope === "selected") {
    const ids = new Set(req.ids ?? []);
    return rows.filter((r) => ids.has(r.id));
  }
  const filtered = req.events.length ? rows.filter((r) => req.events.includes(r.group)) : rows;
  const pages = Math.max(1, Math.ceil(filtered.length / PAYPAL_PAGE_SIZE));
  const page = Math.min(req.page, pages);
  return filtered.slice((page - 1) * PAYPAL_PAGE_SIZE, page * PAYPAL_PAGE_SIZE);
}

export type PaypalExportRow = {
  txn: PaypalTxn;
  /** Shopify order name ("#SOL 5918") whose payment id is the PayPal invoice id; null = not found. */
  order: string | null;
};

/**
 * Export request from URL params: scope, format=excel|plain, the PayPal page's params (range/from/to, event, page),
 * efrom/eto=YYYY-MM-DD (dates scope, shop timezone, inclusive), ids=<transaction ids, comma-separated> (selected
 * scope). `span` = the dates the export covers.
 */
export function parsePaypalExportParams(
  sp: URLSearchParams,
  opts: { timeZone: string; now: Date },
): { ok: true; request: PaypalExportRequest; span: { from: string; to: string } } | { ok: false; message: string } {
  const { timeZone, now } = opts;
  const scopeParam = sp.get("scope") ?? "current";
  const scope: ExportScope = (EXPORT_SCOPES as readonly string[]).includes(scopeParam) ? (scopeParam as ExportScope) : "current";
  const today = todayInZone(timeZone, now);
  // the page's own default (last 30 days) when the URL has no range
  const resolved = resolveRange(
    { range: sp.get("range") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined },
    timeZone,
    now,
    { range: "last_30_days", compare: "none" },
  );
  const wanted = sp.getAll("event").flatMap((v) => v.split(",")).map((v) => v.trim().toLowerCase());
  const events = EVENT_GROUPS.filter((g) => wanted.includes(g));
  const pageRaw = Number(sp.get("page"));
  const page = Number.isInteger(pageRaw) && pageRaw >= 1 && pageRaw <= 10_000 ? pageRaw : 1;

  let dates: PaypalExportRequest["dates"] = null;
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
    const picked = parseSelectedIds(sp, PAYPAL_TXN_ID);
    if (!picked.ok) return picked;
    ids = picked.ids;
  }
  const range = { from: resolved.from, to: resolved.to };
  const request: PaypalExportRequest = {
    scope,
    format: sp.get("format") === "plain" ? "plain" : "excel",
    range,
    events: scope === "current" || scope === "search" ? events : [],
    page,
    dates,
    view: parsePaypalView(sp.get("view")),
    ...(ids ? { ids } : {}),
    timeZone,
    today,
  };
  return { ok: true, request, span: dates ?? range };
}

/**
 * PayPal failures as export errors: `paypal_<code>` (the dialogs explain each with the page's PayPal texts);
 * too many rows / out of time is the generic `too_large` every export dialog already explains.
 */
export function exportError(e: unknown): unknown {
  if (e instanceof PaypalError) return new ExportError(e.code === "too_large" ? "too_large" : `paypal_${e.code}`, e.detail);
  return e;
}

/**
 * The rows of an export, newest first (like the page), each with its Shopify order when one matches.
 * Throws ExportError (`paypal_<code>`, `too_large`). `deadline` (epoch ms) bounds the PayPal reads; the order
 * lookups after it are skipped (their cells stay empty) rather than failing the export.
 */
export async function readPaypalExport(
  storeId: string,
  req: PaypalExportRequest,
  opts: { nowMs: number; deadline?: number },
): Promise<PaypalExportRow[]> {
  const store = await getStore(storeId);
  if (!store?.paypal) throw new ExportError("paypal_not_configured", "No PayPal credentials for this store");
  let txns: PaypalTxn[];
  /** This store's orders by payment ID, when the account is shared and only the store's own rows are exported. */
  let own: Record<string, OrderRef> | null = null;
  if (req.scope === "current" || req.scope === "selected") {
    // exactly the table on screen (or the rows ticked in it): same cached reads, same filter, same page. A shared
    // account's store view only holds the store's own rows, so no other store's transaction can be picked by id.
    const res = await getStorePaypalActivity(store, req.range.from, req.range.to, req.timeZone, req.view);
    if (!res.ok) throw new ExportError(`paypal_${res.error.code}`, res.error.message);
    own = res.data.orders;
    txns = pageRowsOf(res.data.rows, req);
  } else {
    const span = req.dates ?? req.range;
    let res: PaypalActivity;
    try {
      res = await fetchPaypalTransactions(paypalSourceId(store), span.from, span.to, req.timeZone, {
        nowMs: opts.nowMs,
        maxRows: MAX_EXPORT_ROWS,
        deadline: opts.deadline,
      });
    } catch (e) {
      throw exportError(e);
    }
    if (res.truncated) throw new ExportError("too_large", `More than ${MAX_EXPORT_ROWS} PayPal transactions in these dates.`);
    let rows = res.rows;
    if (isPaypalShared(store) && req.view === "store") {
      const payments = await listStorePaypalPayments(store.id, ordersSince(span.from));
      if (!payments.ok) throw new ExportError("paypal_orders_lookup", `${payments.error.code}: ${payments.error.message}`);
      own = payments.data.payments;
      rows = ownTransactions(rows, own);
    }
    txns = req.events.length ? rows.filter((r) => req.events.includes(r.group)) : rows;
  }
  const orders = own ? new Map(Object.entries(own).map(([id, o]) => [id, o.name])) : await matchOrders(storeId, txns, opts.deadline);
  return txns.map((txn) => ({ txn, order: (txn.invoiceId && orders.get(txn.invoiceId)) || null }));
}

/** PayPal invoice id = Shopify payment id (Express Checkout) → order name. Failures leave the cells empty. */
async function matchOrders(storeId: string, txns: PaypalTxn[], deadline?: number): Promise<Map<string, string>> {
  const ids = [...new Set(txns.map((t) => t.invoiceId).filter(isPaymentIdLike))].sort();
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += ORDER_LOOKUP_CHUNK) chunks.push(ids.slice(i, i + ORDER_LOOKUP_CHUNK));
  const out = new Map<string, string>();
  await mapPool(chunks, 3, async (chunk) => {
    if (deadline && Date.now() > deadline) return;
    const res = await findOrdersByPaymentIds(storeId, chunk).catch(() => null);
    if (res?.ok) for (const [id, o] of Object.entries(res.data)) out.set(id, o.name);
  });
  return out;
}

/** The CSV cells of one row (amounts as "12.34", dates in the shop timezone like Shopify's exports). */
export function paypalCsvCells(r: PaypalExportRow, timeZone: string): OrderCell[] {
  const t = r.txn;
  return [
    formatExportDateTime(t.date, timeZone),
    eventLabel(t.code, t.group, "en"),
    t.code || null,
    statusLabel(t.status, "en") || null,
    t.name,
    t.invoiceId,
    r.order,
    t.currency || null,
    decimal2(t.gross),
    decimal2(t.fee),
    decimal2(t.net),
    t.id,
  ];
}

/**
 * The CSV text, a chunk at a time (the dialog's progress counts the lines). excel = BOM + CRLF and a leading
 * apostrophe on cells a spreadsheet would run as a formula (names and invoice ids come from buyers).
 */
export function* paypalCsvChunks(rows: PaypalExportRow[], req: Pick<PaypalExportRequest, "format" | "timeZone">): Generator<string> {
  yield* csvChunks(PAYPAL_EXPORT_COLUMNS, rows, (r) => paypalCsvCells(r, req.timeZone), req.format);
}

/** CSV text of a PayPal export layout, 250 rows per chunk (see paypalCsvChunks). */
export function* csvChunks<R>(columns: readonly string[], rows: R[], cells: (r: R) => OrderCell[], format: ExportFormat): Generator<string> {
  const excel = format === "excel";
  const eol = excel ? "\r\n" : "\n";
  yield (excel ? "﻿" : "") + orderCsvLine(columns, eol);
  for (let i = 0; i < rows.length; i += 250) {
    yield rows
      .slice(i, i + 250)
      .map((r) => orderCsvLine(cells(r), eol, excel))
      .join("");
  }
}

/** Download file name, e.g. paypal_activity_export_sol-28248807_2026-10-17_2026-11-16.csv */
export function paypalExportFileName(store: string, span: { from: string; to: string }, scope: ExportScope, view: PaypalView = "store"): string {
  const safe = store.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "store";
  // "_account": the whole shared PayPal account, not only this store's transactions
  return `paypal_activity_export_${safe}${view === "account" ? "_account" : ""}_${span.from}_${span.to}${scopeSuffix(scope)}.csv`;
}

/** File name ending of an export of part of the page's dates: "_page" (the table page) or "_selected" (ticked rows). */
export function scopeSuffix(scope: ExportScope): string {
  return scope === "current" ? "_page" : scope === "selected" ? "_selected" : "";
}
