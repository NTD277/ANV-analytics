import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { postedExportParams } from "@/lib/export-request";
import { isLocale } from "@/lib/i18n/config";
import { loadPaypalAccount } from "@/lib/paypal/account";
import { paypalAccountCsvChunks, paypalAccountExportFileName, readPaypalAccountExport, type PaypalAccountRow } from "@/lib/paypal/account-export";
import { parsePaypalExportParams } from "@/lib/paypal/export";
import { getStoreStatus } from "@/lib/shopify/status";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/paypal/account/export — the store's whole PayPal account as CSV (the PayPal account page's
 * columns: Store and Balance included), dates in UTC (every PayPal account's).
 *
 * Query: scope=current|all|search|dates|selected (+ ids=<the ticked rows' ids>), format=excel|plain, the page's params (range/from/to, event, page),
 * efrom/eto=YYYY-MM-DD (dates scope, inclusive). PayPal is read completely before the response starts, so a PayPal
 * error is a real HTTP error rather than a cut-off file. Never cached.
 * POST: the same, the query as a JSON body {"params": …} (lib/export-request.ts) — the dialog's "selected" export,
 * whose ids (ticked on several pages) can be too many for a URL.
 */

export const maxDuration = 300;

type Ctx = RouteContext<"/[lang]/s/[store]/paypal/account/export">;

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export function GET(req: NextRequest, ctx: Ctx) {
  return exportCsv(req, ctx, async () => req.nextUrl.searchParams);
}

export function POST(req: NextRequest, ctx: Ctx) {
  return exportCsv(req, ctx, () => postedExportParams(req));
}

async function exportCsv(req: NextRequest, ctx: Ctx, readParams: () => Promise<URLSearchParams | Response>) {
  await io(); // the clock reads below are per request
  const started = Date.now();
  // Re-verify the session: proxy.ts is only an optimistic gate.
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, started))) return text("Unauthorized", 401);
  // super admin only, and hidden from everyone else (lib/auth/session.ts; proxy.ts answers 404 first)
  if (!(await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, started))) return text("Not found", 404);

  const { lang, store } = await ctx.params;
  const config = isLocale(lang) ? await getStore(store) : null;
  if (!config) return text("Not found", 404);
  if (!config.paypal) return text("PayPal is not configured for this store.", 409);
  const status = await getStoreStatus(store);
  if (!status.ok) return text(`Store is not ready (${status.code}).`, 409);
  const account = await loadPaypalAccount(config);
  if (!account) return text("PayPal is not configured for this store.", 409);

  const params = await readParams();
  if (params instanceof Response) return params;
  const parsed = parsePaypalExportParams(params, { timeZone: account.timeZone, now: new Date(started) });
  if (!parsed.ok) return text(parsed.message, 400);
  const { request, span } = parsed;

  let rows: PaypalAccountRow[];
  try {
    rows = await readPaypalAccountExport(account, request, { nowMs: started, deadline: started + 240_000 });
  } catch (e) {
    const err = e as { code?: string; message?: string };
    console.error(`[paypal-account-export] ${store} scope=${request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
    return text(`PayPal export failed (${err?.code ?? "error"}).`, err?.code === "too_large" ? 413 : 502);
  }

  const chunks = paypalAccountCsvChunks(rows, request);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      const { value, done } = chunks.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
    cancel() {
      chunks.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${paypalAccountExportFileName(account.name, span, request.scope)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
