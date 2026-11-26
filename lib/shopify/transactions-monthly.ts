import "server-only";
import { lockSheetTab, syncRowsToSheet, type SheetRow, type SheetSchema, type SyncResult } from "@/lib/google/sheet-sync";
import { sheetsClient, SheetsError, type SheetsApi } from "@/lib/google/sheets";
import { EMPTY_SEARCH } from "./transactions";
import { exportTransactionRows, type ExportIO, type ExportRequest } from "./transactions-export";
import { toSheetRow, TRANSACTIONS_SHEET } from "./transactions-sheet";

/**
 * Automatic monthly export: one tab per store and month ("SOL Footwear 11/2026"), refreshed by the daily cron
 * (app/api/cron/sheets/route.ts). Each run upserts every Order transaction of the month so far, so new
 * transactions are added and payout statuses (pending → in_transit → paid) are kept current.
 * Months follow the shop's timezone, like Shopify admin and the CSV export's "Items by date".
 */

export type Month = { year: number; month: number };
export type MonthFormat = "MM/YYYY" | "MM/YY";

/** Days into a month during which the previous month is refreshed too (its payouts land in the first days). */
export const PREVIOUS_MONTH_GRACE_DAYS = 10;

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Spelling of new month tabs: GOOGLE_SHEET_MONTH_FORMAT (MM/YY → "11/26", MM/YYYY → "11/2026") when set,
 * otherwise whichever the spreadsheet's existing month tabs use most (ties and no month tabs → MM/YY).
 */
export function monthFormat(tabs: { title: string }[] = []): MonthFormat {
  const env = process.env.GOOGLE_SHEET_MONTH_FORMAT?.trim().toUpperCase();
  if (env === "MM/YY" || env === "MM/YYYY") return env;
  let short = 0;
  let long = 0;
  for (const t of tabs) {
    const title = t.title.trim();
    if (/\s(0[1-9]|1[0-2])\/\d{4}$/.test(title)) long++;
    else if (/\s(0[1-9]|1[0-2])\/\d{2}$/.test(title)) short++;
  }
  return long > short ? "MM/YYYY" : "MM/YY";
}

/** Daily automatic export is on for this store: CRON_SECRET set (the cron can call in) and not opted out. */
export function monthlyAutoEnabled(store: { sheet?: { monthly?: boolean } }): boolean {
  return (process.env.CRON_SECRET?.trim().length ?? 0) >= 16 && store.sheet?.monthly !== false;
}

export function monthTabName(base: string, m: Month, format: MonthFormat): string {
  return `${base} ${pad(m.month)}/${format === "MM/YY" ? pad(m.year % 100) : m.year}`;
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** The month's tab: an existing one in either spelling ("… 11/2026" or "… 11/26"), else the configured spelling. */
export function resolveMonthTab(tabs: { title: string }[], base: string, m: Month): { title: string; exists: boolean } {
  const names = [monthTabName(base, m, "MM/YYYY"), monthTabName(base, m, "MM/YY")].map(norm);
  const found = tabs.find((t) => names.includes(norm(t.title)));
  return found ? { title: found.title, exists: true } : { title: monthTabName(base, m, monthFormat(tabs)), exists: false };
}

/** `base` itself (any letter case) — the one tab of a dataset that isn't split by month — else that name, to be created. */
export function resolveFixedTab(tabs: { title: string }[], base: string): { title: string; exists: boolean } {
  const found = tabs.find((t) => norm(t.title) === norm(base));
  return found ? { title: found.title, exists: true } : { title: base, exists: false };
}

/** The month of one of `base`'s month tabs ("SOL Footwear 10/26" or "SOL Footwear 10/2026"), else null. */
export function monthOfTabName(base: string, name: string): Month | null {
  const b = norm(base);
  const n = norm(name);
  if (!n.startsWith(b + " ")) return null;
  const m = /^(0[1-9]|1[0-2])\/(\d{2}|\d{4})$/.exec(n.slice(b.length + 1));
  if (!m) return null;
  return { year: m[2].length === 2 ? 2000 + Number(m[2]) : Number(m[2]), month: Number(m[1]) };
}

export function isMonthTabOf(base: string, name: string): boolean {
  return monthOfTabName(base, name) !== null;
}

export function monthOf(ymd: string): Month {
  const [y, m] = ymd.split("-").map(Number);
  return { year: y, month: m };
}

/** "2026-09" → month (null when malformed). */
export function parseMonth(s: string | null | undefined): Month | null {
  const m = s?.trim().match(/^(\d{4})-(\d{2})$/);
  if (!m) return null;
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? { year: Number(m[1]), month } : null;
}

export function monthKey(m: Month): string {
  return `${m.year}-${pad(m.month)}`;
}

/** Current month, plus the previous one during its first PREVIOUS_MONTH_GRACE_DAYS days. */
export function monthsToSync(today: string, graceDays = PREVIOUS_MONTH_GRACE_DAYS): Month[] {
  const current = monthOf(today);
  const day = Number(today.slice(8, 10));
  if (day > graceDays) return [current];
  const previous = current.month === 1 ? { year: current.year - 1, month: 12 } : { year: current.year, month: current.month - 1 };
  return [previous, current];
}

/** Inclusive shop-local days of the month, capped at today. */
export function monthSpan(m: Month, today: string): { from: string; to: string } {
  const from = `${m.year}-${pad(m.month)}-01`;
  const last = new Date(Date.UTC(m.year, m.month, 0)).getUTCDate();
  const end = `${m.year}-${pad(m.month)}-${pad(last)}`;
  return { from, to: end < today ? end : today };
}

export type MonthSyncResult = SyncResult & { month: string; total: number; span: { from: string; to: string } };

export type MonthSyncArgs = {
  io: ExportIO;
  /** The store's id (PayPal reads by store, not through `io`). */
  storeId: string;
  account: Parameters<typeof sheetsClient>[0];
  spreadsheetId: string;
  /** Base tab name: the store's label. */
  base: string;
  month: Month;
  timeZone: string;
  today: string;
  api?: SheetsApi;
  /** Stops reading Shopify and skips the write (a write already started finishes). */
  signal?: AbortSignal;
  /** Rows read from Shopify so far, then rows being written to the sheet. */
  onProgress?: (event: { phase: "reading" | "writing"; rows: number; tab: string }) => void;
  /** Stop writing to Google once this timestamp (ms) has passed (throws `partial`; a re-run finishes the tab). */
  writeDeadline?: number;
  /**
   * Daily cron, previous month during its grace days: the dataset may read only rows changed lately, since the
   * in-month runs already wrote the rest (Orders do; transactions always read the whole month).
   */
  incremental?: boolean;
};

/**
 * Upserts every row of `month` into its tab (created when missing), for any dataset: `read` yields the
 * month's rows (shop-local days, capped at today) page by page, `schema` is the tab layout.
 * `io.deadline` stops reading Shopify in time; the tab is locked against a concurrent manual export.
 * `fixedTab`: every month goes to the `base` tab itself instead of "<base> MM/YY" (the PayPal account's one tab).
 */
export async function syncMonthTab(
  opts: MonthSyncArgs & {
    schema: SheetSchema;
    read: (span: { from: string; to: string }, ctx: { tabExists: boolean }) => AsyncIterable<SheetRow[]>;
    fixedTab?: boolean;
  },
): Promise<MonthSyncResult> {
  const { month, today } = opts;
  if (monthKey(month) > today.slice(0, 7)) throw new SheetsError("bad_request", `${monthKey(month)} is in the future.`);
  const api = opts.api ?? sheetsClient(opts.account, opts.spreadsheetId);
  const book = await api.getSpreadsheet();
  const resolved = opts.fixedTab ? resolveFixedTab(book.tabs, opts.base) : resolveMonthTab(book.tabs, opts.base, month);
  const tab = resolved.title;
  const release = lockSheetTab(opts.spreadsheetId, tab);
  if (!release) throw new SheetsError("busy", `Another export to tab "${tab}" is still running.`);
  try {
    const span = monthSpan(month, today);
    const rows: SheetRow[] = [];
    opts.onProgress?.({ phase: "reading", rows: 0, tab });
    const cancelled = () => new SheetsError("cancelled", "The export was cancelled.");
    for await (const page of opts.read(span, { tabExists: resolved.exists })) {
      if (opts.signal?.aborted) throw cancelled(); // closes the generator: no more Shopify pages
      rows.push(...page);
      opts.onProgress?.({ phase: "reading", rows: rows.length, tab });
    }
    if (opts.signal?.aborted) throw cancelled(); // never create or write a tab for a cancelled run
    const result = await syncRowsToSheet(api, tab, rows, opts.schema, {
      book,
      deadline: opts.writeDeadline,
      // one tab for every month: a month exported after a later one is sorted into place
      keepDateOrder: opts.fixedTab,
      onPhase: (_, n) => opts.onProgress?.({ phase: "writing", rows: n, tab }),
    });
    return { ...result, month: monthKey(month), total: rows.length, span };
  } finally {
    release();
  }
}

/** Order transactions of `month` → "<label> MM/YY". */
export function syncMonth(opts: MonthSyncArgs): Promise<MonthSyncResult> {
  return syncMonthTab({
    ...opts,
    schema: TRANSACTIONS_SHEET,
    read: async function* (span) {
      const request: ExportRequest = {
        scope: "dates",
        format: "plain",
        search: EMPTY_SEARCH,
        reverse: false,
        after: null,
        before: null,
        dates: span,
        timeZone: opts.timeZone,
        today: opts.today,
        pageSize: 250,
      };
      for await (const page of exportTransactionRows(opts.io, request)) yield page.map(toSheetRow);
    },
  });
}
