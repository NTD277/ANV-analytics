import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { postedExportParams } from "@/lib/export-request";
import { isLocale } from "@/lib/i18n/config";
import { adminGraphql } from "@/lib/shopify/client";
import { DISPUTES_SCOPE } from "@/lib/shopify/orders";
import { exportOrdersCsv, ordersExportFileName, prepareOrdersExport } from "@/lib/shopify/orders-export";
import { getStoreStatus, hasScope } from "@/lib/shopify/status";
import type { Gql } from "@/lib/shopify/transactions";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/orders/export — orders as Shopify's "orders_export.csv" (79 columns, one row per line item).
 *
 * Query: scope=current|all|search|dates|selected (+ ids=<the ticked rows' ids>), format=excel|plain, the orders page's params (view, q, payment, fulfillment,
 * status, delivery, return, channel, risk, tag, range/from/to, due/due_from/due_to, sort, dir, after|before), efrom/eto=YYYY-MM-DD
 * (dates scope, shop timezone, inclusive). Streams the header immediately, then one page of orders at a time.
 * A response-due filter is turned into the orders it matches first, and the due sort into the page's exact orders
 * (prepareOrdersExport); if the due dates can't be read a due filter is refused rather than widened.
 * Never cached. Without read_all_orders Shopify only returns the last 60 days.
 * POST: the same, the query as a JSON body {"params": …} (lib/export-request.ts) — the dialog's "selected" export,
 * whose ids (ticked on several pages) can be too many for a URL.
 */

export const maxDuration = 300;

type Ctx = RouteContext<"/[lang]/s/[store]/orders/export">;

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

  const { lang, store } = await ctx.params;
  if (!isLocale(lang) || !(await getStore(store))) return text("Not found", 404);
  const status = await getStoreStatus(store);
  if (!status.ok) return text(`Store is not ready (${status.code}).`, 409);
  const timeZone = status.shop.ianaTimezone || "UTC";

  const params = await readParams();
  if (params instanceof Response) return params;
  const parsed = await prepareOrdersExport(store, params, { timeZone, now: new Date(started), withDeadlines: hasScope(status.scopes, DISPUTES_SCOPE) });
  if (!parsed.ok) return text(parsed.message, parsed.status);
  const { request, span } = parsed;
  const fileName = ordersExportFileName(store, span, request.scope, request.today);

  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store, query, variables);
  const rows = exportOrdersCsv({ gql, deadline: started + 280_000 }, request);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await rows.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        const err = e as { code?: string; message?: string };
        console.error(`[orders-export] ${store} scope=${request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
        controller.error(e);
      }
    },
    async cancel() {
      await rows.return(undefined);
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${fileName}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
