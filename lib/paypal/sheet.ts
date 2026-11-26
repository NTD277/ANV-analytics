import "server-only";
import type { SheetRow, SheetSchema } from "@/lib/google/sheet-sync";
import type { CellValue } from "@/lib/google/sheets";
import { ExportError } from "@/lib/shopify/transactions-export";
import { syncMonthTab, type MonthSyncArgs, type MonthSyncResult } from "@/lib/shopify/transactions-monthly";
import { getPaypalAccountById } from "./account";
import { PAYPAL_ACCOUNT_COLUMNS, paypalAccountCsvCells, readPaypalAccountExport, type PaypalAccountRow } from "./account-export";
import { PAYPAL_EXPORT_COLUMNS, paypalCsvCells, readPaypalExport, type PaypalExportRequest, type PaypalExportRow } from "./export";

/**
 * "Export to Sheets" of the PayPal account activity: the CSV's columns, "Transaction ID" (PayPal's) last as the
 * row id — re-exporting rewrites a row in place when it changed (Pending → Completed …) and adds new ones below.
 * PayPal goes to its own spreadsheet (GOOGLE_PAYPAL_SHEET_ID), month tabs "<store> PayPal MM/YY"; a whole PayPal
 * account's ("PayPal account" page) goes to the same spreadsheet, ONE tab per account named after its email
 * ("name@example.com") that every month is added to (the user's choice, 2026-11-16).
 */

export const PAYPAL_SHEET: SheetSchema = {
  columns: PAYPAL_EXPORT_COLUMNS,
  idColumn: "Transaction ID",
  legacyKey: ["Date", "Event code", "Gross"],
  numericKey: ["Gross"],
  // an orders tab ("Lineitem ID"), an Order transactions tab ("Payout ID") or a PayPal account tab ("Balance")
  // is refused
  foreignIds: ["Lineitem ID", "Payout ID", "Balance"],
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

/* ------------------------------------------------------------------ the whole PayPal account */

/**
 * A PayPal account's tabs: the store tabs' columns plus "Store" and "Balance". Store / Shopify order are kept when a
 * later export can't find the order (60 days of orders without read_all_orders, a store's Shopify unreachable).
 */
export const PAYPAL_ACCOUNT_SHEET: SheetSchema = {
  columns: PAYPAL_ACCOUNT_COLUMNS,
  idColumn: "Transaction ID",
  legacyKey: ["Date", "Event code", "Gross"],
  numericKey: ["Gross"],
  foreignIds: ["Lineitem ID", "Payout ID"],
  keepWhenEmpty: ["Store", "Shopify order", "Balance"],
  // always UTC ("… +0000"), so the text sorts by time: the one tab of every month stays in date order
  dateColumn: "Date",
};

const ACCOUNT_AMOUNTS = new Set(
  ["Gross", "Fee", "Net", "Balance"].map((c) => PAYPAL_ACCOUNT_COLUMNS.indexOf(c as (typeof PAYPAL_ACCOUNT_COLUMNS)[number])),
);

/** Amounts (and the balance) as numbers; a balance PayPal didn't send stays empty. */
export function toPaypalAccountSheetRow(r: PaypalAccountRow, timeZone: string): SheetRow {
  const cells = paypalAccountCsvCells(r, timeZone);
  const values: CellValue[] = cells.map((v, i) => (ACCOUNT_AMOUNTS.has(i) && v != null ? Math.round((Number(v) || 0) * 100) / 100 : (v ?? "")));
  return { id: r.txn.id, date: r.txn.date, values };
}

/**
 * Rows of an account export (newest first, PayPal's order within a second) → sheet rows that keep that order when
 * appended oldest first, so each Balance follows from the row above it.
 */
export function toPaypalAccountSheetRows(rows: PaypalAccountRow[], timeZone: string): SheetRow[] {
  return rows.map((r, i) => ({ ...toPaypalAccountSheetRow(r, timeZone), seq: rows.length - 1 - i }));
}

/**
 * A PayPal account's activity of `month` → its one tab "<account email>" (upserted, read whole every time).
 * `storeId` is the account's id (PaypalAccountContext.id) and `timeZone` the accounts' (UTC).
 */
export function syncPaypalAccountMonth(opts: MonthSyncArgs): Promise<MonthSyncResult> {
  return syncMonthTab({
    ...opts,
    fixedTab: true,
    schema: PAYPAL_ACCOUNT_SHEET,
    read: async function* (span) {
      const account = await getPaypalAccountById(opts.storeId);
      if (!account) throw new ExportError("paypal_not_configured", "This PayPal account is no longer configured");
      const request: PaypalExportRequest = {
        scope: "dates",
        format: "plain",
        range: span,
        events: [],
        page: 1,
        dates: span,
        view: "account",
        timeZone: opts.timeZone,
        today: opts.today,
      };
      const rows = await readPaypalAccountExport(account, request, { nowMs: Date.now(), deadline: opts.io.deadline });
      yield toPaypalAccountSheetRows(rows, opts.timeZone);
    },
  });
}
