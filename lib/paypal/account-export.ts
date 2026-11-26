import "server-only";
import type { OrderCell } from "@/lib/shopify/orders-export";
import { decimal2, ExportError, formatExportDateTime, type ExportScope } from "@/lib/shopify/transactions-export";
import { accountOwners, type PaypalAccountContext } from "./account";
import { ordersSince } from "./attribution";
import { csvChunks, exportError, MAX_EXPORT_ROWS, PAYPAL_PAGE_SIZE, type PaypalExportRequest } from "./export";
import { eventLabel, statusLabel } from "./labels";
import { fetchPaypalTransactions, getPaypalTransactions, type PaypalActivity, type PaypalTxn } from "./reporting";

/**
 * Export of a whole PayPal account (the "PayPal account" page): every balance-affecting transaction of the account,
 * whichever store it belongs to — the CSV "Export", "Export to Sheets" and the daily month tabs share it. The PayPal
 * page's columns plus "Store" (the store whose order the transaction belongs to; empty for withdrawals, conversions
 * and payments of no connected store) and "Balance" (PayPal's available balance right after it). Same scopes and
 * URL params as the PayPal page's export (lib/paypal/export.ts), in the accounts' timezone (UTC).
 */

export const PAYPAL_ACCOUNT_COLUMNS = [
  "Date",
  "Event",
  "Event code",
  "Status",
  "Store",
  "Shopify order",
  "Name",
  "Invoice ID",
  "Currency",
  "Gross",
  "Fee",
  "Net",
  "Balance",
  "Transaction ID",
] as const;

export type PaypalAccountRow = {
  txn: PaypalTxn;
  /** Name of the store the transaction belongs to; null = none found. */
  store: string | null;
  /** That store's order name ("#SOL 5918"); null = none found. */
  order: string | null;
};

/**
 * The rows of an account export, newest first (like the page), each with its store and order when found. Throws
 * ExportError (`paypal_<code>`, `too_large`). `req.timeZone` must be the account's (PaypalAccountContext.timeZone).
 * Shopify lookups that fail leave the Store / Shopify order cells empty rather than failing the export.
 */
export async function readPaypalAccountExport(
  account: PaypalAccountContext,
  req: PaypalExportRequest,
  opts: { nowMs: number; deadline?: number },
): Promise<PaypalAccountRow[]> {
  const span = req.scope === "dates" && req.dates ? req.dates : req.range;
  let txns: PaypalTxn[];
  if (req.scope === "current") {
    // exactly the table on screen: same cached read, same filter, same page
    const res = await getPaypalTransactions(account.id, req.range.from, req.range.to, req.timeZone);
    if (!res.ok) throw new ExportError(`paypal_${res.error.code}`, res.error.message);
    const filtered = req.events.length ? res.data.rows.filter((r) => req.events.includes(r.group)) : res.data.rows;
    const pages = Math.max(1, Math.ceil(filtered.length / PAYPAL_PAGE_SIZE));
    const page = Math.min(req.page, pages);
    txns = filtered.slice((page - 1) * PAYPAL_PAGE_SIZE, page * PAYPAL_PAGE_SIZE);
  } else {
    let res: PaypalActivity;
    try {
      res = await fetchPaypalTransactions(account.id, span.from, span.to, req.timeZone, {
        nowMs: opts.nowMs,
        maxRows: MAX_EXPORT_ROWS,
        deadline: opts.deadline,
      });
    } catch (e) {
      throw exportError(e);
    }
    if (res.truncated) throw new ExportError("too_large", `More than ${MAX_EXPORT_ROWS} PayPal transactions in these dates.`);
    txns = req.events.length ? res.rows.filter((r) => req.events.includes(r.group)) : res.rows;
  }
  const { owners, failed } = await accountOwners(account, txns, ordersSince(span.from), { deadline: opts.deadline });
  if (failed.length) console.error(`[paypal-account-export] ${account.id}: orders not read for ${failed.join(", ")}`);
  return txns.map((txn) => {
    const owner = txn.invoiceId ? owners.get(txn.invoiceId) : undefined;
    return { txn, store: owner?.store ?? null, order: owner?.order.name ?? null };
  });
}

/** The CSV cells of one row (amounts as "12.34", dates in the account's timezone). */
export function paypalAccountCsvCells(r: PaypalAccountRow, timeZone: string): OrderCell[] {
  const t = r.txn;
  return [
    formatExportDateTime(t.date, timeZone),
    eventLabel(t.code, t.group, "en"),
    t.code || null,
    statusLabel(t.status, "en") || null,
    r.store,
    r.order,
    t.name,
    t.invoiceId,
    t.currency || null,
    decimal2(t.gross),
    decimal2(t.fee),
    decimal2(t.net),
    t.balance == null ? null : decimal2(t.balance),
    t.id,
  ];
}

export function* paypalAccountCsvChunks(rows: PaypalAccountRow[], req: Pick<PaypalExportRequest, "format" | "timeZone">): Generator<string> {
  yield* csvChunks(PAYPAL_ACCOUNT_COLUMNS, rows, (r) => paypalAccountCsvCells(r, req.timeZone), req.format);
}

/** Download file name, e.g. paypal_account_export_name@example.com_2026-10-17_2026-11-16.csv */
export function paypalAccountExportFileName(account: string, span: { from: string; to: string }, scope: ExportScope): string {
  const safe = account.replace(/[^a-z0-9._@-]/gi, "").slice(0, 80) || "account";
  return `paypal_account_export_${safe}_${span.from}_${span.to}${scope === "current" ? "_page" : ""}.csv`;
}
