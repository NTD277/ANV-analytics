import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { paypalSheetGet, paypalSheetPost } from "@/lib/paypal/sheet-route";

/**
 * GET  /[lang]/s/[store]/paypal/account/sheet — tabs of the PayPal spreadsheet (tab picker).
 * POST /[lang]/s/[store]/paypal/account/sheet — "Export to Sheets" of the store's whole PayPal account (every
 * transaction, with its store and the balance) → "<account email>" tabs, the same whichever store of a shared account
 * exports. See lib/paypal/sheet-route.ts.
 */

export const maxDuration = 300;

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/account/sheet">) {
  await io();
  return paypalSheetGet(req, ctx.params, "account");
}

export async function POST(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/paypal/account/sheet">) {
  await io(); // the clock reads below are per request
  return paypalSheetPost(req, ctx.params, "account", Date.now());
}
