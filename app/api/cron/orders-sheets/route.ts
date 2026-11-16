import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { runSheetsCron } from "@/lib/shopify/sheet-cron";

/**
 * GET /api/cron/orders-sheets — daily automatic export of Orders to Google Sheets (GOOGLE_ORDERS_SHEET_ID),
 * "<label> MM/YY" tabs, one row per line item. Vercel Cron, 00:00 UTC, `Authorization: Bearer $CRON_SECRET`.
 * Manual runs: ?store=<store id>, ?month=YYYY-MM. See lib/shopify/sheet-cron.ts.
 */

export const maxDuration = 300;

export async function GET(req: NextRequest) {
  await io(); // per-request clock below
  return runSheetsCron(req, "orders", Date.now());
}
