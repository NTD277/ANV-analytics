import "server-only";
import { a1, columnLetter, SheetsError, type CellValue, type SheetsApi, type SheetTab } from "@/lib/google/sheets";
import { EXPORT_COLUMNS, type ExportedRow } from "./transactions-export";

/**
 * "Export to Sheets": writes Order transactions into one tab of a Google Sheet, Shopify export columns
 * plus a trailing "Transaction ID" that makes repeated exports idempotent.
 *
 * Columns are matched BY NAME in row 1 (case/space-insensitive), so the user can reorder columns or insert
 * their own ("Ads fees" …):
 *  - a tab column the export doesn't know is never written (cells are sent as null = left unchanged);
 *  - an export column the tab doesn't have is skipped — except "Transaction ID", which is added after the
 *    last header cell when missing (repeat exports need it);
 *  - an empty tab gets the full export header.
 * Rows:
 *  - a transaction already in the tab (same Transaction ID) is rewritten in place when one of its export
 *    cells changed (payout status pending → in_transit → paid, payout date / ID …), left alone otherwise;
 *    a row without an ID (e.g. pasted from Shopify's CSV) is matched on Transaction Date + Type + Order + Amount
 *    and gets its ID filled in;
 *  - new transactions go below the last row holding export data, oldest first (a running ledger).
 * Values are written RAW (numbers as numbers, everything else as text — never parsed as formulas).
 */

export const SHEET_COLUMNS = [...EXPORT_COLUMNS, "Transaction ID"] as const;
const FIELD = (name: (typeof SHEET_COLUMNS)[number]) => (SHEET_COLUMNS as readonly string[]).indexOf(name);
const ID_FIELD = FIELD("Transaction ID");
/** Amount, Fee, Net, Presentment Amount → numbers, so the sheet can sum them. */
const NUMERIC = new Set([FIELD("Amount"), FIELD("Fee"), FIELD("Net"), FIELD("Presentment Amount")]);
/** Identifies a transaction in a row that has no Transaction ID. */
const LEGACY_KEY = [FIELD("Transaction Date"), FIELD("Type"), FIELD("Order"), FIELD("Amount")];
/** Rows per values:batchUpdate request (keeps each request well under Google's ~2 MB guidance). */
const WRITE_CHUNK = 2000;

export type SheetRow = { id: string; date: string; values: CellValue[] };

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

export function toSheetRow(r: ExportedRow): SheetRow {
  const values: CellValue[] = r.cells.map((c, i) => (NUMERIC.has(i) && c !== "" && Number.isFinite(Number(c)) ? Number(c) : c));
  values.push(r.id);
  return { id: r.id, date: r.date, values };
}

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
};

export type SyncOptions = {
  /** Create the tab when it doesn't exist (default true). */
  allowCreate?: boolean;
  onPhase?: (phase: "writing", rows: number) => void;
};

const text = (v: CellValue | undefined) => (v == null ? "" : String(v).trim());
const headerKey = (v: CellValue | undefined) => text(v).replace(/\s+/g, " ").toLowerCase();

function findTab(tabs: SheetTab[], name: string): SheetTab | undefined {
  return tabs.find((t) => t.title === name) ?? tabs.find((t) => t.title.trim().toLowerCase() === name.trim().toLowerCase());
}

/** Oldest first; same instant → lower id first. */
function byDate(a: SheetRow, b: SheetRow): number {
  const d = Date.parse(a.date) - Date.parse(b.date);
  if (d) return d;
  return a.id.length - b.id.length || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

export async function syncRowsToSheet(api: SheetsApi, tabName: string, incoming: SheetRow[], opts: SyncOptions = {}): Promise<SyncResult> {
  const book = await api.getSpreadsheet();
  let tab = findTab(book.tabs, tabName);
  if (!tab && opts.allowCreate === false) throw new SheetsError("tab_not_found", `Tab "${tabName}" doesn't exist in the spreadsheet.`);
  const createdTab = !tab;
  if (!tab) tab = await api.addTab(tabName);

  const existing = createdTab ? [] : await api.getValues(a1(tab.title, `A1:${columnLetter(Math.max(1, tab.cols))}`));
  const hasData = existing.some((row) => row.some((v) => text(v) !== ""));
  const header = hasData ? (existing[0] ?? []) : [];
  const writes: { range: string; values: CellValue[][]; rows: number }[] = [];

  /* ---- column layout: export field → 0-based sheet column (-1 = the tab has no such column) */
  let colOf: number[];
  if (!hasData) {
    colOf = SHEET_COLUMNS.map((_, i) => i);
    writes.push({ range: a1(tab.title, `A1:${columnLetter(SHEET_COLUMNS.length)}1`), values: [[...SHEET_COLUMNS]], rows: 1 });
  } else {
    if (header.every((v) => text(v) === "")) {
      throw new SheetsError("sheet_no_header", `Row 1 of tab "${tab.title}" is empty but the tab has data below it.`);
    }
    const index = new Map<string, number>();
    header.forEach((h, i) => {
      const k = headerKey(h);
      if (k && !index.has(k)) index.set(k, i);
    });
    colOf = SHEET_COLUMNS.map((c) => index.get(headerKey(c)) ?? -1);
    if (!colOf.some((c, f) => f !== ID_FIELD && c >= 0)) {
      throw new SheetsError("sheet_no_columns", `Tab "${tab.title}" has none of the export's columns in row 1.`);
    }
    if (colOf[ID_FIELD] < 0) {
      let last = header.length - 1;
      while (last >= 0 && text(header[last]) === "") last--;
      colOf[ID_FIELD] = last + 1;
      const col = columnLetter(last + 2);
      writes.push({ range: a1(tab.title, `${col}1:${col}1`), values: [["Transaction ID"]], rows: 1 });
    }
  }
  const width = Math.max(...colOf) + 1;
  const lastLetter = columnLetter(width);
  const mapped = colOf.flatMap((c, f) => (c >= 0 ? [[f, c] as const] : []));
  const skippedColumns = SHEET_COLUMNS.filter((_, f) => colOf[f] < 0);

  /** A sheet row's cells for one transaction: export values in their columns, null (= untouched) elsewhere. */
  const toCells = (values: CellValue[]): CellValue[] => {
    const out: CellValue[] = new Array(width).fill(null);
    for (const [f, c] of mapped) out[c] = values[f] ?? "";
    return out;
  };
  const sameRow = (row: CellValue[] | undefined, values: CellValue[]) => mapped.every(([f, c]) => text(row?.[c]) === text(values[f]));
  const legacyUsable = LEGACY_KEY.every((f) => colOf[f] >= 0);
  const legacyKey = (get: (f: number) => CellValue | undefined) => LEGACY_KEY.map((f) => text(get(f))).join("|");

  /* ---- index the rows already there */
  const idCol = colOf[ID_FIELD];
  const rowOf = new Map<string, number>(); // id → 1-based row
  const legacy = new Map<string, number[]>(); // rows without an id, by date|type|order|amount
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

  /* ---- decide per transaction */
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
  for (let i = 0; i < fresh.length; i += WRITE_CHUNK) {
    const part = fresh.slice(i, i + WRITE_CHUNK);
    const start = firstFree + i;
    writes.push({ range: a1(tab.title, `A${start}:${lastLetter}${start + part.length - 1}`), values: part.map((r) => toCells(r.values)), rows: part.length });
  }

  opts.onPhase?.("writing", updates.length + fresh.length);
  let batch: typeof writes = [];
  let batchRows = 0;
  for (const w of writes) {
    if (batch.length && batchRows + w.rows > WRITE_CHUNK) {
      await api.writeValues(batch);
      batch = [];
      batchRows = 0;
    }
    batch.push(w);
    batchRows += w.rows;
  }
  if (batch.length) await api.writeValues(batch);

  if (!hasData) await api.styleHeader(tab.sheetId).catch(() => {}); // cosmetic only

  return {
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
