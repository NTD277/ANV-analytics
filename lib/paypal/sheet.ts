import "server-only";
import type { SheetRow, SheetSchema } from "@/lib/google/sheet-sync";
import type { CellValue } from "@/lib/google/sheets";
import { syncMonthTab, type MonthSyncArgs, type MonthSyncResult } from "@/lib/shopify/transactions-monthly";
import { PAYPAL_EXPORT_COLUMNS, paypalCsvCells, readPaypalExport, type PaypalExportRow } from "./export";

/**
 * "Export to Sheets" of the PayPal account activity: the CSV's columns, "Transaction ID" (PayPal's) last as the
 * row id — re-exporting rewrites a row in place when it changed (Pending → Completed …) and adds new ones below.
 * PayPal goes to its own spreadsheet (GOOGLE_PAYPAL_SHEET_ID), month tabs "<store> PayPal MM/YY".
 */

export const PAYPAL_SHEET: SheetSchema = {
  columns: PAYPAL_EXPORT_COLUMNS,
  idColumn: "Transaction ID",
  legacyKey: ["Date", "Event code", "Gross"],
  numericKey: ["Gross"],
  // an orders tab ("Lineitem ID") or an Order transactions tab ("Payout ID") is refused
  foreignIds: ["Lineitem ID", "Payout ID"],
  // without read_all_orders Shopify only finds the last 60 days of orders: re-exporting an older month must not
  // erase the order names written while they were still findable
  keepWhenEmpty: ["Shopify order"],
};

const AMOUNTS = new Set(["Gross", "Fee", "Net"].map((c) => PAYPAL_EXPORT_COLUMNS.indexOf(c as (typeof PAYPAL_EXPORT_COLUMNS)[number])));

/** Amounts as numbers (the sheet can sum them); an order that isn't found stays empty (see keepWhenEmpty). */
export function toPaypalSheetRow(r: PaypalExportRow, timeZone: string): SheetRow {
  const cells = paypalCsvCells(r, timeZone);
  const values: CellValue[] = cells.map((v, i) => (AMOUNTS.has(i) ? Math.round((Number(v) || 0) * 100) / 100 : (v ?? "")));
  return { id: r.txn.id, date: r.txn.date, values };
}

/** PayPal activity of `month` (shop-local days, capped at today) → "<label> PayPal MM/YY", read whole every time. */
export function syncPaypalMonth(opts: MonthSyncArgs): Promise<MonthSyncResult> {
  return syncMonthTab({
    ...opts,
    schema: PAYPAL_SHEET,
    read: async function* (span) {
      const rows = await readPaypalExport(
        opts.storeId,
        // a shared PayPal account: each store's tab gets only its own transactions
        { scope: "dates", format: "plain", range: span, events: [], page: 1, dates: span, view: "store", timeZone: opts.timeZone, today: opts.today },
        { nowMs: Date.now(), deadline: opts.io.deadline },
      );
      yield rows.map((r) => toPaypalSheetRow(r, opts.timeZone));
    },
  });
}
