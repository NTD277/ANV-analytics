import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { postedExportParams } from "@/lib/export-request";
import { isLocale } from "@/lib/i18n/config";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { TXN_PAGE_SIZE } from "@/lib/shopify/payouts";
import { getStoreStatus } from "@/lib/shopify/status";
import type { Gql, RestGet } from "@/lib/shopify/transactions";
import { exportFileName, exportTransactionsCsv, parseExportParams } from "@/lib/shopify/transactions-export";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/payouts/transactions/export — Shopify-format CSV of Shopify Payments balance transactions.
 *
 * Query: scope=current|all|search|dates|selected (+ ids=<the ticked rows' ids>), format=excel|plain, the page filters (type, payout_status, range/from/to),
 * dir=asc, after|before (current page), efrom/eto=YYYY-MM-DD (dates scope, shop timezone, inclusive).
 * Streams the header immediately, then one enriched page at a time. Never cached.
 * POST: the same, the query as a JSON body {"params": …} (lib/export-request.ts) — the dialog's "selected" export,
 * whose ids (ticked on several pages) can be too many for a URL.
 */

// Long exports ("All items") need more than the default function timeout on Vercel.
export const maxDuration = 300;

type Ctx = RouteContext<"/[lang]/s/[store]/payouts/transactions/export">;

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
  if (!status.features.paymentsScopes) return text("Shopify Payments scopes are not granted.", 403);
  const timeZone = status.shop.ianaTimezone || "UTC";

  const params = await readParams();
  if (params instanceof Response) return params;
  const parsed = parseExportParams(params, { timeZone, now: new Date(started), pageSize: TXN_PAGE_SIZE });
  if (!parsed.ok) return text(parsed.message, 400);
  const { request, span } = parsed;
  const fileName = exportFileName(store, span?.from ?? null, span?.to ?? null, request.scope, request.today);

  const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(store, query, variables);
  const rest: RestGet = <T>(path: string) => adminRest<T>(store, path);
  const rows = exportTransactionsCsv({ gql, rest, deadline: started + 280_000 }, request);
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await rows.next();
        if (done) controller.close();
        else controller.enqueue(encoder.encode(value));
      } catch (e) {
        const err = e as { code?: string; message?: string };
        console.error(`[export] ${store} scope=${request.scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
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
