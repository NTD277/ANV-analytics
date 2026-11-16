import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { runSheetsCron } from "@/lib/shopify/sheet-cron";

/**
 * GET /api/cron/paypal-sheets — daily automatic export of the PayPal account activity to Google Sheets
 * (GOOGLE_PAYPAL_SHEET_ID), "<label> PayPal MM/YY" tabs, for stores with PayPal API credentials.
 * Vercel Cron, 00:00 UTC, `Authorization: Bearer $CRON_SECRET`. Manual runs: ?store=<store id>, ?month=YYYY-MM.
 * See lib/shopify/sheet-cron.ts.
 */

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  await io(); // per-request clock below
  return runSheetsCron(req, "paypal", Date.now());
}
