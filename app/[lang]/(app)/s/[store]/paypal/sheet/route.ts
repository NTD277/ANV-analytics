import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { paypalSheetGet, paypalSheetPost } from "@/lib/paypal/sheet-route";

/**
 * GET  /[lang]/s/[store]/paypal/sheet — tabs of the PayPal spreadsheet (tab picker).
 * POST /[lang]/s/[store]/paypal/sheet — PayPal "Export to Sheets": the store's own transactions (on a shared PayPal
 * account, only those of its orders) → "<label> PayPal" tabs. See lib/paypal/sheet-route.ts.
 */

export const maxDuration = 300;

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/sheet">) {
  await io();
  return paypalSheetGet(req, ctx.params, "store");
}

export async function POST(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/sheet">) {
  await io(); // the clock reads below are per request
  return paypalSheetPost(req, ctx.params, "store", Date.now());
}
