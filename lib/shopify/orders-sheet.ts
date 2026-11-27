import "server-only";
import { addDays, zonedDayStartISO } from "@/lib/date-range";
import type { SheetRow, SheetSchema } from "@/lib/google/sheet-sync";
import type { CellValue } from "@/lib/google/sheets";
import { exportOrderRows, ORDER_EXPORT_COLUMNS, type OrderExportRow, type OrdersExportRequest } from "./orders-export";
import { monthKey, syncMonthTab, type MonthSyncArgs, type MonthSyncResult } from "./transactions-monthly";

/** How far back the incremental previous-month refresh looks (covers a couple of missed daily runs). */
const INCREMENTAL_DAYS = 3;

/**
 * "Export to Sheets" of Orders: Shopify's order export columns (one row per line item, every row repeating the
 * order's fields — the same layout as the CSV; summing Total / Subtotal over rows counts an order once per line
 * item, so de-duplicate on Name / Id first) plus a trailing
 * "Lineitem ID" that makes repeated exports idempotent: a line already in the tab is rewritten in place when
 * one of its cells changed (paid, fulfilled, refunded …). A row without an ID (pasted from Shopify's CSV) is
 * matched on Name + Lineitem name + Lineitem quantity + Lineitem price.
 * Orders go to their own spreadsheet (GOOGLE_ORDERS_SHEET_ID): a busy store fills ~1 million cells a month.
 */

export const ORDERS_SHEET_COLUMNS = [...ORDER_EXPORT_COLUMNS, "Lineitem ID"] as const;

export const ORDERS_SHEET: SheetSchema = {
  columns: ORDERS_SHEET_COLUMNS,
  idColumn: "Lineitem ID",
  legacyKey: ["Name", "Lineitem name", "Lineitem quantity", "Lineitem price"],
  numericKey: ["Lineitem quantity", "Lineitem price"],
  foreignIds: ["Transaction ID"],
};

const FIELD = (name: (typeof ORDERS_SHEET_COLUMNS)[number]) => (ORDERS_SHEET_COLUMNS as readonly string[]).indexOf(name);

/** Amounts and quantities → numbers, so the sheet can sum them. */
const NUMERIC = new Set(
  (
    [
      "Subtotal",
      "Shipping",
      "Taxes",
      "Total",
      "Discount Amount",
      "Lineitem quantity",
      "Lineitem price",
      "Lineitem compare at price",
      "Refunded Amount",
      "Outstanding Balance",
      "Lineitem discount",
      "Tax 1 Value",
      "Tax 2 Value",
      "Tax 3 Value",
      "Tax 4 Value",
      "Tax 5 Value",
      "Duties",
    ] as const
  ).map(FIELD),
);
/** The CSV's apostrophe keeps a zip's leading zeros in Excel; a RAW sheet cell is text already. */
const ZIPS = new Set([FIELD("Billing Zip"), FIELD("Shipping Zip")]);

export function toOrderSheetRow(r: OrderExportRow): SheetRow {
  const values: CellValue[] = r.cells.map((c, i) => {
    if (c == null || c === "") return "";
    if (NUMERIC.has(i) && Number.isFinite(Number(c))) return Number(c);
    if (ZIPS.has(i) && c.startsWith("'")) return c.slice(1);
    return c;
  });
  values.push(r.id);
  return { id: r.id, date: r.date, values };
}

/**
 * Orders created in `month` → "<label> MM/YY" in the orders spreadsheet. With `incremental` (the cron's
 * previous-month refresh) and the tab already there, only orders updated in the last few days are read — the
 * in-month runs wrote the rest, and the upsert never removes rows it isn't sent. The 1st of the month still reads
 * the whole previous month once.
 */
export function syncOrdersMonth(opts: MonthSyncArgs): Promise<MonthSyncResult> {
  return syncMonthTab({
    ...opts,
    schema: ORDERS_SHEET,
    read: async function* (span, { tabExists }) {
      const past = monthKey(opts.month) < opts.today.slice(0, 7);
      const sinceDay = opts.incremental && tabExists && past && opts.today.slice(8, 10) !== "01" ? addDays(opts.today, -INCREMENTAL_DAYS) : null;
      const request: OrdersExportRequest = {
        scope: "dates",
        format: "plain",
        query: "",
        sort: "created_at",
        dir: "asc",
        after: null,
        before: null,
        dates: span,
        updatedSince: sinceDay ? zonedDayStartISO(sinceDay, opts.timeZone) : null,
        timeZone: opts.timeZone,
        today: opts.today,
      };
      for await (const page of exportOrderRows(opts.io, request)) yield page.map(toOrderSheetRow);
    },
  });
}
