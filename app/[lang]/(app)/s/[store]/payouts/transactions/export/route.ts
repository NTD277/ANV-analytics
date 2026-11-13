import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/auth/session";
import { isValidYmd, resolveRange, todayInZone } from "@/lib/date-range";
import { isLocale } from "@/lib/i18n/config";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { TXN_PAGE_SIZE } from "@/lib/shopify/payouts";
import { getStoreStatus } from "@/lib/shopify/status";
import { TXN_GROUP_KEYS, TXN_PAYOUT_STATUSES, type Gql, type RestGet, type TxnSearch } from "@/lib/shopify/transactions";
import {
  EXPORT_SCOPES,
  exportFileName,
  exportTransactionsCsv,
  type ExportRequest,
  type ExportScope,
} from "@/lib/shopify/transactions-export";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/payouts/transactions/export — Shopify-format CSV of Shopify Payments balance transactions.
 *
 * Query: scope=current|all|search|dates, format=excel|plain, the page filters (type, payout_status, range/from/to),
 * dir=asc, after|before (current page), efrom/eto=YYYY-MM-DD (dates scope, shop timezone, inclusive).
 * Streams the header immediately, then one enriched page at a time. Never cached.
 */

// Long exports ("All items") need more than the default function timeout on Vercel.
export const maxDuration = 300;

const CURSOR = /^[A-Za-z0-9+/=_-]{1,512}$/;

function text(body: string, status: number): Response {
  return new Response(body, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/payouts/transactions/export">) {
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

  const sp = req.nextUrl.searchParams;
  const values = (k: string) => sp.getAll(k).flatMap((v) => v.split(",")).map((v) => v.trim().toLowerCase());
  const pick = <T extends string>(k: string, allowed: readonly T[]) => allowed.filter((a) => values(k).includes(a.toLowerCase()));

  const scopeParam = sp.get("scope") ?? "current";
  const scope: ExportScope = (EXPORT_SCOPES as readonly string[]).includes(scopeParam) ? (scopeParam as ExportScope) : "current";
  const now = new Date(started);
  const today = todayInZone(timeZone, now);
  const range = sp.get("range")
    ? resolveRange(
        { range: sp.get("range") ?? undefined, from: sp.get("from") ?? undefined, to: sp.get("to") ?? undefined },
        timeZone,
        now,
        { range: "last_30_days", compare: "none" },
      )
    : null;
  const search: TxnSearch = {
    groups: pick("type", TXN_GROUP_KEYS),
    payoutStatuses: pick("payout_status", TXN_PAYOUT_STATUSES),
    from: range?.searchFrom ?? null,
    toExclusive: range?.searchToExclusive ?? null,
    payoutId: null,
  };
  const after = sp.get("after");
  const before = sp.get("before");

  let dates: ExportRequest["dates"] = null;
  if (scope === "dates") {
    const a = sp.get("efrom");
    const b = sp.get("eto") ?? a;
    if (!isValidYmd(a) || !isValidYmd(b)) return text("efrom and eto must be dates (YYYY-MM-DD).", 400);
    const lo = a <= b ? a : b;
    const hi = a <= b ? b : a;
    dates = { from: lo > today ? today : lo, to: hi > today ? today : hi };
  }

  const request: ExportRequest = {
    scope,
    format: sp.get("format") === "plain" ? "plain" : "excel",
    search,
    reverse: sp.get("dir") !== "asc",
    after: after && CURSOR.test(after) ? after : null,
    before: !after && before && CURSOR.test(before) ? before : null,
    dates,
    timeZone,
    today,
    pageSize: TXN_PAGE_SIZE,
  };

  const span = dates ?? (scope !== "all" && range ? { from: range.from, to: range.to } : null);
  const fileName = exportFileName(store, span?.from ?? null, span?.to ?? null, scope, today);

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
        console.error(`[export] ${store} scope=${scope} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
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
