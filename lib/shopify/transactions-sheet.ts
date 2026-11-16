import "server-only";
import { syncRowsToSheet as syncSchemaRows, type SheetRow, type SheetSchema, type SyncOptions, type SyncResult } from "@/lib/google/sheet-sync";
import type { CellValue, SheetsApi } from "@/lib/google/sheets";
import { EXPORT_COLUMNS, type ExportedRow } from "./transactions-export";

/**
 * "Export to Sheets" of Order transactions: Shopify's transaction export columns plus a trailing
 * "Transaction ID" that makes repeated exports idempotent. The upsert itself (column matching by name,
 * updates in place, new rows appended oldest first) is lib/google/sheet-sync.ts.
 *
 * A transaction already in the tab is rewritten when one of its cells changed (payout status
 * pending → in_transit → paid, payout date / ID …); a row without an ID (e.g. pasted from Shopify's CSV)
 * is matched on Transaction Date + Type + Order + Amount and gets its ID filled in.
 */

export { lockSheetTab } from "@/lib/google/sheet-sync";
export type { SheetRow, SyncOptions, SyncResult } from "@/lib/google/sheet-sync";

export const SHEET_COLUMNS = [...EXPORT_COLUMNS, "Transaction ID"] as const;

export const TRANSACTIONS_SHEET: SheetSchema = {
  columns: SHEET_COLUMNS,
  idColumn: "Transaction ID",
  legacyKey: ["Transaction Date", "Type", "Order", "Amount"],
  numericKey: ["Amount"],
  foreignIds: ["Lineitem ID", "Event code"],
};

const FIELD = (name: (typeof SHEET_COLUMNS)[number]) => (SHEET_COLUMNS as readonly string[]).indexOf(name);
/** Amount, Fee, Net, Presentment Amount → numbers, so the sheet can sum them. */
const NUMERIC = new Set([FIELD("Amount"), FIELD("Fee"), FIELD("Net"), FIELD("Presentment Amount")]);

export function toSheetRow(r: ExportedRow): SheetRow {
  const values: CellValue[] = r.cells.map((c, i) => (NUMERIC.has(i) && c !== "" && Number.isFinite(Number(c)) ? Number(c) : c));
  values.push(r.id);
  return { id: r.id, date: r.date, values };
}

export function syncRowsToSheet(api: SheetsApi, tabName: string, incoming: SheetRow[], opts: SyncOptions = {}): Promise<SyncResult> {
  return syncSchemaRows(api, tabName, incoming, TRANSACTIONS_SHEET, opts);
}
