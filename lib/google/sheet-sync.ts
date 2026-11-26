import "server-only";
import { a1, columnLetter, SheetsError, type CellValue, type SheetsApi, type SheetTab } from "@/lib/google/sheets";

/**
 * Upserts export rows into one tab of a Google Sheet — shared by "Export to Sheets" of Order transactions
 * (lib/shopify/transactions-sheet.ts) and of Orders (lib/shopify/orders-sheet.ts). A `SheetSchema` names the
 * export columns, the trailing id column that makes repeated exports idempotent, and the columns that identify
 * a row without an id.
 *
 * Columns are matched BY NAME in row 1 (case/space-insensitive), so the user can reorder columns or insert
 * their own ("Ads fees" …):
 *  - a tab column the export doesn't know is never written (cells are sent as null = left unchanged);
 *  - an export column the tab doesn't have is skipped — except the id column, which is added after the
 *    last header cell when missing (repeat exports need it);
 *  - an empty tab gets the full export header.
 * Rows:
 *  - a row already in the tab (same id) is rewritten in place when one of its export cells changed,
 *    left alone otherwise; a row without an id (e.g. pasted from Shopify's CSV) is matched on the schema's
 *    legacy key columns and gets its id filled in;
 *  - new rows go below the last row holding export data, oldest first (a running ledger).
 * Values are written RAW (numbers as numbers, everything else as text — never parsed as formulas).
 */

export type SheetSchema = {
  /** Export columns in order, the id column included (last). */
  columns: readonly string[];
  /** Column holding the row id. */
  idColumn: string;
  /** Columns that together identify a row that has no id yet. */
  legacyKey: readonly string[];
  /** Legacy-key columns compared as numbers (39.9, "39.9" and "39.90" are the same price). */
  numericKey?: readonly string[];
  /** Id columns of the other exports: a tab whose row 1 has one belongs to another dataset and is refused. */
  foreignIds?: readonly string[];
  /**
   * Columns whose empty value means "not known this time" rather than "now empty": it never overwrites what the
   * tab already holds (e.g. a looked-up name that a later lookup can no longer find).
   */
  keepWhenEmpty?: readonly string[];
  /**
   * A text column whose values sort chronologically ("2026-11-15 22:40:31 +0000", one offset): with
   * SyncOptions.keepDateOrder the tab is re-sorted by it when new rows would otherwise sit above older ones.
   */
  dateColumn?: string;
};

/** `seq`: order among rows of the same instant (lower first) — e.g. PayPal's own order, which its balances follow. */
export type SheetRow = { id: string; date: string; values: CellValue[]; seq?: number };

export type SyncResult = {
  appended: number;
  updated: number;
  unchanged: number;
  tab: string;
  sheetId: number;
  spreadsheetTitle: string;
  createdTab: boolean;
  /** Export columns the tab has no column for (not written). */
  skippedColumns: string[];
  /** The data rows were re-sorted by date (keepDateOrder). */
  sorted?: boolean;
};

export type SyncOptions = {
  /** Create the tab when it doesn't exist (default true). */
  allowCreate?: boolean;
  onPhase?: (phase: "writing", rows: number) => void;
  /** The spreadsheet as just read by the caller (saves a request against Google's per-minute quota). */
  book?: { title: string; tabs: SheetTab[] };
  /**
   * Stop between write requests once this timestamp (ms) has passed, before the platform kills the function:
   * throws `partial`. Rows go in oldest first and the upsert is idempotent, so running the export again finishes it.
   */
  deadline?: number;
  /**
   * One tab for every month (a PayPal account's): rows appended for an older period than the tab's last rows would
   * break the ledger order, so the data rows are then sorted by `schema.dateColumn` (whole rows move).
   */
  keepDateOrder?: boolean;
};

/** Cells per values:batchUpdate request (keeps each request near Google's ~2 MB guidance; 2000 rows max). */
const WRITE_CELLS = 60_000;
const MAX_WRITE_ROWS = 2000;

/**
 * One export per spreadsheet tab at a time (per server instance): two would both append below the same row.
 * Returns the release function, or null when the tab is busy.
 */
const g = globalThis as typeof globalThis & { __sheetExportLocks?: Set<string> };
const locks = (g.__sheetExportLocks ??= new Set<string>());
export function lockSheetTab(spreadsheetId: string, tab: string): (() => void) | null {
  const key = `${spreadsheetId}|${tab.trim().toLowerCase()}`;
  if (locks.has(key)) return null;
  locks.add(key);
  return () => locks.delete(key);
}

const text = (v: CellValue | undefined) => (v == null ? "" : String(v).trim());
const headerKey = (v: CellValue | undefined) => text(v).replace(/\s+/g, " ").toLowerCase();

function findTab(tabs: SheetTab[], name: string): SheetTab | undefined {
  return tabs.find((t) => t.title === name) ?? tabs.find((t) => t.title.trim().toLowerCase() === name.trim().toLowerCase());
}

/** Oldest first; same instant → lower seq, then lower id first (numeric ids compare by length, then text). */
function byDate(a: SheetRow, b: SheetRow): number {
  const d = Date.parse(a.date) - Date.parse(b.date);
  if (d) return d;
  return (a.seq ?? 0) - (b.seq ?? 0) || a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export async function syncRowsToSheet(
  api: SheetsApi,
  tabName: string,
  incoming: SheetRow[],
  schema: SheetSchema,
  opts: SyncOptions = {},
): Promise<SyncResult> {
  const COLUMNS = schema.columns;
  const field = (name: string) => {
    const i = COLUMNS.indexOf(name);
    if (i < 0) throw new Error(`Sheet schema has no column "${name}"`);
    return i;
  };
  const ID_FIELD = field(schema.idColumn);
  const LEGACY_KEY = schema.legacyKey.map(field);
  const NUMERIC_KEY = new Set((schema.numericKey ?? []).map(field));
  const KEEP = new Set((schema.keepWhenEmpty ?? []).map(field));
  /** An empty value in a keepWhenEmpty column = "unknown this time": the cell is left as it is. */
  const keeps = (f: number, v: CellValue | undefined) => KEEP.has(f) && text(v) === "";

  const book = opts.book ?? (await api.getSpreadsheet());
  let tab = findTab(book.tabs, tabName);
  if (!tab && opts.allowCreate === false) throw new SheetsError("tab_not_found", `Tab "${tabName}" doesn't exist in the spreadsheet.`);
  const createdTab = !tab;
  // A new tab is sized to its rows: Google counts empty grid cells against the spreadsheet's 10M-cell limit.
  if (!tab) tab = await api.addTab(tabName, { rows: 1 + new Set(incoming.map((r) => r.id)).size, cols: COLUMNS.length });

  const existing = createdTab ? [] : await api.getValues(a1(tab.title, `A1:${columnLetter(Math.max(1, tab.cols))}`));
  const hasData = existing.some((row) => row.some((v) => text(v) !== ""));
  const header = hasData ? (existing[0] ?? []) : [];
  const writes: { range: string; values: CellValue[][]; rows: number }[] = [];

  /* ---- column layout: export field → 0-based sheet column (-1 = the tab has no such column) */
  let colOf: number[];
  if (!hasData) {
    colOf = COLUMNS.map((_, i) => i);
    writes.push({ range: a1(tab.title, `A1:${columnLetter(COLUMNS.length)}1`), values: [[...COLUMNS]], rows: 1 });
  } else {
    if (header.every((v) => text(v) === "")) {
      throw new SheetsError("sheet_no_header", `Row 1 of tab "${tab.title}" is empty but the tab has data below it.`);
    }
    const index = new Map<string, number>();
    header.forEach((h, i) => {
      const k = headerKey(h);
      if (k && !index.has(k)) index.set(k, i);
    });
    const foreign = (schema.foreignIds ?? []).find((c) => index.has(headerKey(c)));
    if (foreign) {
      throw new SheetsError("sheet_wrong_dataset", `Tab "${tab.title}" holds another export (it has a "${foreign}" column).`);
    }
    colOf = COLUMNS.map((c) => index.get(headerKey(c)) ?? -1);
    if (!colOf.some((c, f) => f !== ID_FIELD && c >= 0)) {
      throw new SheetsError("sheet_no_columns", `Tab "${tab.title}" has none of the export's columns in row 1.`);
    }
    if (colOf[ID_FIELD] < 0) {
      let last = header.length - 1;
      while (last >= 0 && text(header[last]) === "") last--;
      colOf[ID_FIELD] = last + 1;
      const col = columnLetter(last + 2);
      writes.push({ range: a1(tab.title, `${col}1:${col}1`), values: [[schema.idColumn]], rows: 1 });
    }
  }
  const width = Math.max(...colOf) + 1;
  const lastLetter = columnLetter(width);
  const mapped = colOf.flatMap((c, f) => (c >= 0 ? [[f, c] as const] : []));
  const skippedColumns = COLUMNS.filter((_, f) => colOf[f] < 0);
  const chunkRows = Math.max(100, Math.min(MAX_WRITE_ROWS, Math.floor(WRITE_CELLS / Math.max(1, width))));

  /** A sheet row's cells for one export row: export values in their columns, null (= untouched) elsewhere. */
  const toCells = (values: CellValue[]): CellValue[] => {
    const out: CellValue[] = new Array(width).fill(null);
    for (const [f, c] of mapped) out[c] = keeps(f, values[f]) ? null : (values[f] ?? "");
    return out;
  };
  const sameRow = (row: CellValue[] | undefined, values: CellValue[]) =>
    mapped.every(([f, c]) => keeps(f, values[f]) || text(row?.[c]) === text(values[f]));
  const legacyUsable = LEGACY_KEY.length > 0 && LEGACY_KEY.every((f) => colOf[f] >= 0);
  const keyPart = (f: number, v: CellValue | undefined) => {
    const s = text(v);
    const n = Number(s);
    return NUMERIC_KEY.has(f) && s !== "" && Number.isFinite(n) ? String(n) : s;
  };
  const legacyKey = (get: (f: number) => CellValue | undefined) => LEGACY_KEY.map((f) => keyPart(f, get(f))).join("|");

  /* ---- index the rows already there */
  const idCol = colOf[ID_FIELD];
  const rowOf = new Map<string, number>(); // id → 1-based row
  const legacy = new Map<string, number[]>(); // rows without an id, by legacy key
  let lastDataRow = hasData ? 1 : 0;
  for (let i = 1; i < existing.length; i++) {
    const row = existing[i] ?? [];
    if (!mapped.some(([, c]) => text(row[c]) !== "")) continue; // only the user's own columns
    lastDataRow = i + 1;
    const id = text(row[idCol]);
    if (id) {
      if (!rowOf.has(id)) rowOf.set(id, i + 1);
    } else if (legacyUsable) {
      const k = legacyKey((f) => row[colOf[f]]);
      legacy.set(k, [...(legacy.get(k) ?? []), i + 1]);
    }
  }

  /* ---- decide per row */
  const seen = new Set<string>();
  const updates: { row: number; values: CellValue[] }[] = [];
  const fresh: SheetRow[] = [];
  let unchanged = 0;
  for (const r of incoming) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    let at = rowOf.get(r.id);
    if (at == null && legacyUsable) at = legacy.get(legacyKey((f) => r.values[f]))?.shift();
    if (at == null) fresh.push(r);
    else if (sameRow(existing[at - 1], r.values)) unchanged++;
    else updates.push({ row: at, values: r.values });
  }
  fresh.sort(byDate);

  /* ---- grid size, then writes */
  const firstFree = Math.max(lastDataRow, 1) + 1;
  const lastNeeded = firstFree - 1 + fresh.length;
  const addRows = lastNeeded > tab.rows ? lastNeeded - tab.rows : 0;
  const addCols = width > tab.cols ? width - tab.cols : 0;
  if (addRows || addCols) await api.expand(tab.sheetId, { rows: addRows, cols: addCols });

  for (const u of updates) writes.push({ range: a1(tab.title, `A${u.row}:${lastLetter}${u.row}`), values: [toCells(u.values)], rows: 1 });
  for (let i = 0; i < fresh.length; i += chunkRows) {
    const part = fresh.slice(i, i + chunkRows);
    const start = firstFree + i;
    writes.push({ range: a1(tab.title, `A${start}:${lastLetter}${start + part.length - 1}`), values: part.map((r) => toCells(r.values)), rows: part.length });
  }

  opts.onPhase?.("writing", updates.length + fresh.length);
  const total = writes.reduce((n, w) => n + w.rows, 0);
  let written = 0;
  const flush = async (part: typeof writes) => {
    if (opts.deadline && Date.now() > opts.deadline) {
      throw new SheetsError("partial", `Wrote ${written} of ${total} rows to tab "${tab.title}" before the time limit.`);
    }
    await api.writeValues(part);
    written += part.reduce((n, w) => n + w.rows, 0);
  };
  let batch: typeof writes = [];
  let batchRows = 0;
  for (const w of writes) {
    if (batch.length && batchRows + w.rows > chunkRows) {
      await flush(batch);
      batch = [];
      batchRows = 0;
    }
    batch.push(w);
    batchRows += w.rows;
  }
  if (batch.length) await flush(batch);

  if (!hasData) await api.styleHeader(tab.sheetId).catch(() => {}); // cosmetic only

  /* ---- one tab for every period: keep its rows in date order (only when this run broke it, or it already was) */
  let sorted = false;
  const dateField = schema.dateColumn ? COLUMNS.indexOf(schema.dateColumn) : -1;
  const dateCol = dateField >= 0 ? colOf[dateField] : -1;
  if (opts.keepDateOrder && dateCol >= 0 && lastNeeded > 2) {
    const rewritten = new Map(updates.map((u) => [u.row, text(u.values[dateField])]));
    const dates: string[] = [];
    for (let r = 2; r <= lastDataRow; r++) {
      const d = rewritten.get(r) ?? text(existing[r - 1]?.[dateCol]);
      if (d) dates.push(d);
    }
    for (const r of fresh) {
      const d = text(r.values[dateField]);
      if (d) dates.push(d);
    }
    // a sort is cosmetic: past the deadline it waits for the next export
    if (dates.some((d, i) => i > 0 && dates[i - 1] > d) && !(opts.deadline && Date.now() > opts.deadline)) {
      await api.sortRows(tab.sheetId, { start: 1, end: lastNeeded }, Math.max(tab.cols + addCols, width), dateCol);
      sorted = true;
    }
  }

  return {
    sorted,
    appended: fresh.length,
    updated: updates.length,
    unchanged,
    tab: tab.title,
    sheetId: tab.sheetId,
    spreadsheetTitle: book.title,
    createdTab,
    skippedColumns,
  };
}
