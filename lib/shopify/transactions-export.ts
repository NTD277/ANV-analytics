import "server-only";
import { addDays, isValidYmd, resolveRange, todayInZone, tzOffsetMinutes, zonedDayStartISO } from "@/lib/date-range";
import { MAX_SELECTED_IDS } from "@/lib/export-limits";
import {
  createAvailableOnIndex,
  EMPTY_SEARCH,
  enrichTxnRows,
  fetchAvailableOnDates,
  fetchPendingPayoutDates,
  fetchTxnPage,
  fetchTxnsByIds,
  presentmentFor,
  TXN_GROUP_KEYS,
  TXN_PAYOUT_STATUSES,
  type BaseTxn,
  type Gql,
  type OrderTxnInfo,
  type PayoutInfo,
  type RestGet,
  type TxnError,
  type TxnRow,
  type TxnPage,
  type TxnSearch,
} from "./transactions";

/**
 * CSV export of Shopify Payments balance transactions, in the exact column layout of Shopify admin's
 * "Export transactions" file. Streams: the header first, then one chunk per enriched 250-row page.
 * Never cached (an export must be fresh). Shopify access is injected (`ExportIO`) so a plain node
 * script can run the very same code against a real store.
 */

export const EXPORT_COLUMNS = [
  "Transaction Date",
  "Type",
  "Order",
  "Card Brand",
  "Card Source",
  "Payout Status",
  "Payout Date",
  "Payout ID",
  "Available On",
  "Amount",
  "Fee",
  "Net",
  "Checkout",
  "Payment Method Name",
  "Presentment Amount",
  "Presentment Currency",
  "Currency",
] as const;

/** "selected" = the rows ticked on the page (Shopify's "Selected: N items"), by id: `ids=…` (MAX_SELECTED_IDS at most). */
export const EXPORT_SCOPES = ["current", "all", "search", "dates", "selected"] as const;
export type ExportScope = (typeof EXPORT_SCOPES)[number];
export type ExportFormat = "excel" | "plain";

/**
 * The `ids` of a "selected" export (comma-separated, repeatable), each matching `pattern`, without repeats, in the
 * order given. The rows may come from several pages of the list (the ticks persist across its pages); each export
 * puts them back in the list's order. None, a malformed one or more than MAX_SELECTED_IDS (lib/export-limits.ts) →
 * a 400 message.
 */
export function parseSelectedIds(sp: URLSearchParams, pattern: RegExp): { ok: true; ids: string[] } | { ok: false; message: string } {
  const ids = [
    ...new Set(
      sp
        .getAll("ids")
        .flatMap((v) => v.split(","))
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ];
  if (!ids.length) return { ok: false, message: "No rows are selected (ids)." };
  if (ids.length > MAX_SELECTED_IDS) return { ok: false, message: `At most ${MAX_SELECTED_IDS} selected rows can be exported at once.` };
  if (!ids.every((id) => pattern.test(id))) return { ok: false, message: "ids must be the selected rows' ids." };
  return { ok: true, ids };
}

export type ExportRequest = {
  scope: ExportScope;
  format: ExportFormat;
  /** Current page filters (used by "current" and "search"). */
  search: TxnSearch;
  /** true = newest first. */
  reverse: boolean;
  /** Cursor of the current page ("current" scope). */
  after: string | null;
  before: string | null;
  /** Inclusive shop-local days ("dates" scope). */
  dates: { from: string; to: string } | null;
  timeZone: string;
  /** Today in the shop timezone (start of the pending payout-date scan). */
  today: string;
  /** Rows per page on the transactions page (the "current" scope exports exactly that page). */
  pageSize: number;
  /** Numeric balance-transaction ids, ticked on one or more pages of the list ("selected" scope). */
  ids?: string[];
};

export type ExportIO = {
  gql: Gql;
  rest: RestGet;
  now?: () => number;
  /** Abort with `too_large` once this timestamp (ms) has passed, rather than being killed mid-file. */
  deadline?: number;
};

export class ExportError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "ExportError";
    this.code = code;
  }
}

/* ------------------------------------------------------------------ value formatting */

/**
 * GraphQL ShopifyPaymentsTransactionType → the lowercase type of Shopify's export / REST balance transactions.
 * Validated against REST on a real store: CHARGE→charge, REFUND→refund, DISPUTE_WITHDRAWAL/DISPUTE_REVERSAL→dispute,
 * RESERVED_FUNDS_WITHDRAWAL/RESERVED_FUNDS_REVERSAL→reserve, TRANSFER→payout, ADJUSTMENT (negative)→debit.
 * From the REST docs' value list: payout_failure, payout_cancellation, credit, adjustment. Others: lowercase enum.
 */
export function exportType(type: string, amount: number): string {
  switch (type) {
    case "CHARGE":
      return "charge";
    case "REFUND":
      return "refund";
    case "DISPUTE_WITHDRAWAL":
    case "DISPUTE_REVERSAL":
      return "dispute";
    case "RESERVED_FUNDS":
    case "RESERVED_FUNDS_WITHDRAWAL":
    case "RESERVED_FUNDS_REVERSAL":
      return "reserve";
    case "TRANSFER":
      return "payout";
    case "TRANSFER_FAILURE":
      return "payout_failure";
    case "TRANSFER_CANCEL":
      return "payout_cancellation";
    case "ADJUSTMENT":
      return amount < 0 ? "debit" : "credit";
    case "CHARGE_ADJUSTMENT":
    case "REFUND_ADJUSTMENT":
      return "adjustment";
    default:
      return type.toLowerCase();
  }
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0");

const partsCache = new Map<string, Intl.DateTimeFormat>();
function zoned(ms: number, tz: string) {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: p.year, m: p.month, d: p.day, h: pad(Number(p.hour) % 24), mi: p.minute, s: p.second };
}

/** "2026-11-13 04:35:40 +0000" in the shop timezone (Shopify export format). */
export function formatExportDateTime(iso: string, tz: string): string {
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return "";
  const z = zoned(ms, tz);
  const off = tzOffsetMinutes(ms, tz);
  const a = Math.abs(off);
  return `${z.y}-${z.m}-${z.d} ${z.h}:${z.mi}:${z.s} ${off < 0 ? "-" : "+"}${pad(Math.floor(a / 60))}${pad(a % 60)}`;
}

/** Plain decimal with 2 places ("688.73", "-934.35"); never "-0.00". */
export function decimal2(n: number): string {
  const s = (Math.round(n * 100) / 100).toFixed(2);
  return s === "-0.00" ? "0.00" : s;
}

/** RFC 4180 field: quoted when it contains a comma, quote, CR or LF (quotes doubled). */
export function csvCell(v: string): string {
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function csvLine(cells: readonly string[], eol: string): string {
  return cells.map(csvCell).join(",") + eol;
}

export function exportCells(r: TxnRow, availableOn: Map<string, string>, checkouts: Map<string, string>, tz: string): string[] {
  const info: OrderTxnInfo | null = r.info;
  const card = info?.isCard ? info : null;
  const p = presentmentFor(r);
  const checkout = r.order ? checkouts.get(r.order.id) : undefined;
  return [
    formatExportDateTime(r.date, tz),
    exportType(r.type, r.amount),
    r.order?.name ?? "",
    card?.cardBrand ?? "",
    card ? (card.cardPresent ? "card_present" : "online") : "",
    r.payout.status.toLowerCase(),
    r.payoutDate ?? "",
    r.payout.id ?? "",
    availableOn.get(r.id) ?? "",
    decimal2(r.amount),
    decimal2(r.fee),
    decimal2(r.net),
    checkout ? `#${checkout}` : "",
    info?.paymentMethodName ?? "",
    p ? decimal2(p.amount) : "",
    p ? p.currency : "",
    r.currency,
  ];
}

/* ------------------------------------------------------------------ checkout ids (REST) */

/** {order id → checkout_id} via REST orders.json (GraphQL doesn't expose it); ≤250 ids per call. Orders Shopify doesn't return map to "". */
export async function fetchCheckoutIds(rest: RestGet, orderIds: string[], cache?: Map<string, string>): Promise<Map<string, string>> {
  const out = cache ?? new Map<string, string>();
  const todo = [...new Set(orderIds)].filter((id) => /^\d{1,20}$/.test(id) && !out.has(id));
  for (let i = 0; i < todo.length; i += 250) {
    const part = todo.slice(i, i + 250);
    const res = await rest<{ orders?: { id: number | string; checkout_id: number | string | null }[] }>(
      `orders.json?ids=${part.join(",")}&status=any&fields=id,checkout_id&limit=250`,
    );
    part.forEach((id) => out.set(id, ""));
    for (const o of res.orders ?? []) if (o.checkout_id != null) out.set(String(o.id), String(o.checkout_id));
  }
  return out;
}

/* ------------------------------------------------------------------ scopes */

/** Rows per batch of a "selected" export: each batch is enriched like one page of the list. */
const SELECTED_BATCH = 50;
/**
 * The most processed dates one batch of a "selected" export spans: its "available on" lookup searches the days from
 * its oldest row on (fetchAvailableOnDates), so rows ticked far apart go to separate batches.
 */
const SELECTED_SPAN_MS = 3 * 86_400_000;

/**
 * The ticked transactions in the list's order — processed date, newest first unless dir=asc, like the list
 * (balanceTransactions sortKey PROCESSED_AT), equal dates by id — cut into batches of at most SELECTED_BATCH rows
 * spanning at most SELECTED_SPAN_MS. The ticks may come from several pages, in any order.
 */
export function selectedTxnBatches(rows: readonly BaseTxn[], reverse: boolean): BaseTxn[][] {
  const at = (r: BaseTxn) => Date.parse(r.date) || 0;
  const byId = (a: string, b: string) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0); // numeric strings
  const sorted = [...rows].sort((a, b) => {
    const d = at(a) - at(b) || byId(a.id, b.id);
    return reverse ? -d : d;
  });
  const batches: BaseTxn[][] = [];
  let batch: BaseTxn[] = [];
  for (const row of sorted) {
    if (batch.length && (batch.length >= SELECTED_BATCH || Math.abs(at(row) - at(batch[0])) > SELECTED_SPAN_MS)) {
      batches.push(batch);
      batch = [];
    }
    batch.push(row);
  }
  if (batch.length) batches.push(batch);
  return batches;
}

/** The search + paging an export scope means. */
export function exportPlan(req: ExportRequest): { search: TxnSearch; size: number; after: string | null; before: string | null; single: boolean } {
  switch (req.scope) {
    case "selected":
      // read by id and cut into batches (exportTransactionRows, selectedTxnBatches), never searched: no filter
      return { search: EMPTY_SEARCH, size: SELECTED_BATCH, after: null, before: null, single: false };
    case "current":
      return { search: req.search, size: req.pageSize, after: req.after, before: req.before, single: true };
    case "search":
      return { search: { ...req.search, payoutId: req.search.payoutId }, size: 250, after: null, before: null, single: false };
    case "dates": {
      const d = req.dates;
      if (!d || !isValidYmd(d.from) || !isValidYmd(d.to)) throw new ExportError("bad_request", "A start and end date are required.");
      const [from, to] = d.from <= d.to ? [d.from, d.to] : [d.to, d.from];
      return {
        search: { ...EMPTY_SEARCH, from: zonedDayStartISO(from, req.timeZone), toExclusive: zonedDayStartISO(addDays(to, 1), req.timeZone) },
        size: 250,
        after: null,
        before: null,
        single: false,
      };
    }
    default:
      return { search: EMPTY_SEARCH, size: 250, after: null, before: null, single: false };
  }
}

/* ------------------------------------------------------------------ the stream */

/** Pages whose enrichment may run at the same time (the next page is fetched while they run). */
const LOOKAHEAD = 3;

/** One exported transaction: its balance-transaction id, ISO date and the EXPORT_COLUMNS cells. */
export type ExportedRow = { id: string; date: string; cells: string[] };

/**
 * Yields the export one page of rows at a time, in the requested order.
 * Each 250-row page is enriched with: order transactions (card, presentment), payouts (payout date),
 * the pending payout-date estimates (fetched once), available-on dates (day searches shared across pages)
 * and REST checkout ids. Up to LOOKAHEAD pages are enriched concurrently while the next page is fetched.
 */
export async function* exportTransactionRows(io: ExportIO, req: ExportRequest): AsyncGenerator<ExportedRow[], void, undefined> {
  const plan = exportPlan(req);
  const now = io.now ?? Date.now;

  const payoutCache = new Map<string, PayoutInfo | null>();
  let pendingPromise: Promise<Record<string, string>> | null = null;
  const pendingDates = () => (pendingPromise ??= fetchPendingPayoutDates(io.gql, req.today));
  // Multi-page exports share available_on day searches, narrowed to the export's processed_at bounds.
  const bounds = [
    plan.search.from ? `processed_at:>='${plan.search.from}'` : "",
    plan.search.toExclusive ? `processed_at:<'${plan.search.toExclusive}'` : "",
  ]
    .filter(Boolean)
    .join(" ");
  // (a "selected" export's batches are far apart in time: each looks up its own days, fetchAvailableOnDates)
  const availableIndex = plan.single || req.scope === "selected" ? null : createAvailableOnIndex(io.gql, req.timeZone, bounds || null);

  const enrich = async (rows: BaseTxn[]): Promise<ExportedRow[]> => {
    if (!rows.length) return [];
    const orderIds = rows.map((r) => r.order?.id).filter((x): x is string => Boolean(x));
    const [enriched, availableOn, checkouts] = await Promise.all([
      enrichTxnRows(io.gql, rows, {
        timeZone: req.timeZone,
        pendingDates,
        payoutCache,
        orderTxnFetch: { fees: false, chunkSize: 50, concurrency: 5 },
        orderIcons: false, // display-only; the CSV never shows icons
        strict: true,
      }),
      availableIndex ? availableIndex.resolve(rows) : fetchAvailableOnDates(io.gql, rows, req.timeZone),
      fetchCheckoutIds(io.rest, orderIds),
    ]);
    return enriched.rows.map((r) => ({ id: r.id, date: r.date, cells: exportCells(r, availableOn, checkouts, req.timeZone) }));
  };

  type PageResult = Awaited<ReturnType<typeof fetchTxnPage>>;
  // "selected": the ticked rows by id (they may sit anywhere in the store's history), read once, then served as
  // pages of batches (the cursor is the batch's index)
  let selected: Promise<{ ok: true; data: BaseTxn[][] } | { ok: false; error: TxnError }> | null = null;
  const selectedPage = (after: string | null): Promise<PageResult> =>
    (selected ??= fetchTxnsByIds(io.gql, req.ids ?? []).then((r) => (r.ok ? { ok: true as const, data: selectedTxnBatches(r.data, req.reverse) } : r))).then(
      (r): PageResult => {
        if (!r.ok) return r;
        const i = Number(after ?? 0) || 0;
        const next = i + 1 < r.data.length;
        const pageInfo = { hasNextPage: next, hasPreviousPage: i > 0, startCursor: String(i), endCursor: next ? String(i + 1) : null };
        return { ok: true, data: { rows: r.data[i] ?? [], pageInfo } };
      },
    );
  const fetchPage = (after: string | null, before: string | null): Promise<PageResult> =>
    req.scope === "selected" ? selectedPage(after) : fetchTxnPage(io.gql, { search: plan.search, reverse: req.reverse, size: plan.size, after, before });

  let fetching: Promise<PageResult> | null = fetchPage(plan.after, plan.before);
  const queue: Promise<ExportedRow[]>[] = [];
  let pages = 0;
  for (;;) {
    while (fetching && queue.length < LOOKAHEAD) {
      const page: PageResult = await fetching;
      if (!page.ok) throw new ExportError(page.error.code, page.error.message);
      pages++;
      const { rows, pageInfo }: TxnPage = page.data;
      const more: boolean = !plan.single && pageInfo.hasNextPage && Boolean(pageInfo.endCursor);
      fetching = more ? fetchPage(pageInfo.endCursor, null) : null;
      fetching?.catch(() => {}); // awaited on a later turn
      const text = enrich(rows);
      text.catch(() => {}); // awaited in order below
      queue.push(text);
    }
    const next = queue.shift();
    if (!next) return;
    yield await next;
    if (io.deadline && (fetching || queue.length) && now() > io.deadline) {
      throw new ExportError("too_large", `Export stopped after ${pages} pages: it is too large to finish in time.`);
    }
  }
}

/** The CSV as text chunks: header (with BOM for Excel) first, then one chunk per page, in order. */
export async function* exportTransactionsCsv(io: ExportIO, req: ExportRequest): AsyncGenerator<string, void, undefined> {
  const excel = req.format === "excel";
  const eol = excel ? "\r\n" : "\n";
  yield (excel ? "﻿" : "") + csvLine(EXPORT_COLUMNS, eol);
  for await (const rows of exportTransactionRows(io, req)) yield rows.map((r) => csvLine(r.cells, eol)).join("");
}

/* ------------------------------------------------------------------ request parsing (route handlers) */

const CURSOR = /^[A-Za-z0-9+/=_-]{1,512}$/;

/**
 * Export request from URL params: scope=current|all|search|dates|selected (+ ids=<the ticked rows' ids>), format=excel|plain, the page filters
 * (type, payout_status, range/from/to), dir=asc, after|before (current page), efrom/eto=YYYY-MM-DD
 * (dates scope, shop timezone, inclusive). `span` = the dates the export covers, for the file name.
 */
export function parseExportParams(
  sp: URLSearchParams,
  opts: { timeZone: string; now: Date; pageSize: number },
): { ok: true; request: ExportRequest; span: { from: string; to: string } | null } | { ok: false; message: string } {
  const { timeZone, now } = opts;
  const values = (k: string) => sp.getAll(k).flatMap((v) => v.split(",")).map((v) => v.trim().toLowerCase());
  const pick = <T extends string>(k: string, allowed: readonly T[]) => allowed.filter((a) => values(k).includes(a.toLowerCase()));

  const scopeParam = sp.get("scope") ?? "current";
  const scope: ExportScope = (EXPORT_SCOPES as readonly string[]).includes(scopeParam) ? (scopeParam as ExportScope) : "current";
  const today = todayInZone(timeZone, now);
  const range = sp.get("range")
    ? resolveRange(
        { range: sp.get("range") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined },
        timeZone,
        now,
        { range: "last_30_days", compare: "none" },
      )
    : null;
  const search: TxnSearch = {
    groups: pick("type", TXN_GROUP_KEYS),
    payoutStatuses: pick("payout_status", TXN_PAYOUT_STATUSES),
    from: range?.searchFrom ?? null,
    toExclusive: range?.searchToExclusive ?? null,
    payoutId: null,
  };
  const after = sp.get("after");
  const before = sp.get("before");

  let ids: string[] | undefined;
  if (scope === "selected") {
    const picked = parseSelectedIds(sp, /^\d{1,20}$/);
    if (!picked.ok) return picked;
    ids = picked.ids;
  }

  let dates: ExportRequest["dates"] = null;
  if (scope === "dates") {
    const a = sp.get("efrom");
    const b = sp.get("eto") ?? a;
    if (!isValidYmd(a) || !isValidYmd(b)) return { ok: false, message: "efrom and eto must be dates (YYYY-MM-DD)." };
    const lo = a <= b ? a : b;
    const hi = a <= b ? b : a;
    dates = { from: lo > today ? today : lo, to: hi > today ? today : hi };
  }

  const request: ExportRequest = {
    scope,
    format: sp.get("format") === "plain" ? "plain" : "excel",
    search,
    reverse: sp.get("dir") !== "asc",
    after: after && CURSOR.test(after) ? after : null,
    before: !after && before && CURSOR.test(before) ? before : null,
    dates,
    timeZone,
    today,
    pageSize: opts.pageSize,
    ...(ids ? { ids } : {}),
  };
  // the ticked rows may be from any dates: the file is named "selected_<today>", not after the page's range
  const span = dates ?? (scope !== "all" && scope !== "selected" && range ? { from: range.from, to: range.to } : null);
  return { ok: true, request, span };
}

/** Download file name, e.g. payment_transactions_export_sol_2026-11-01_2026-11-13.csv */
export function exportFileName(store: string, from: string | null, to: string | null, scope: ExportScope, today: string): string {
  const safe = store.replace(/[^a-z0-9-]/gi, "").slice(0, 60) || "store";
  const span = from && to ? `${from}_${to}` : `${scope === "current" ? "page" : scope}_${today}`;
  return `payment_transactions_export_${safe}_${span}.csv`;
}
