import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { runSheetsCron } from "@/lib/shopify/sheet-cron";

/**
 * GET /api/cron/paypal-account-sheets — daily automatic export of each whole PayPal account (every transaction, with
 * the store it belongs to and the balance) to Google Sheets (GOOGLE_PAYPAL_SHEET_ID): the account's one tab
 * "<account email>", this month's transactions upserted (and last month's during its first days).
 * One run per account: by its lead store; the other stores sharing it are skipped.
 * Vercel Cron, 01:00 UTC (an hour after /api/cron/paypal-sheets, which reads the same accounts),
 * `Authorization: Bearer $CRON_SECRET`. Manual runs: ?store=<lead store id>, ?month=YYYY-MM. See lib/shopify/sheet-cron.ts.
 */

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  await io(); // per-request clock below
  return runSheetsCron(req, "paypalAccount", Date.now());
}
