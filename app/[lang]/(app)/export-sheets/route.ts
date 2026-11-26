import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { isSameOriginJson } from "@/lib/auth/same-origin";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { spreadsheetUrl } from "@/lib/google/sheets";
import { isLocale } from "@/lib/i18n/config";
import { adminGraphql, adminRest } from "@/lib/shopify/client";
import { mapPool } from "@/lib/pool";
import { DATASETS, parseDataset, STORE_CONCURRENCY, WRITE_DEADLINE_MS, type SheetDataset } from "@/lib/shopify/sheet-datasets";
import { loadStoreTargets, publicTarget } from "@/lib/shopify/sheet-stores";
import type { Gql, RestGet } from "@/lib/shopify/transactions";
import { monthKey, parseMonth } from "@/lib/shopify/transactions-monthly";

/**
 * "Export all stores" (Order transactions or Orders → Google Sheets, one month, several stores).
 * `dataset` = "transactions" (default; spreadsheet GOOGLE_SHEET_ID) or "orders" (GOOGLE_ORDERS_SHEET_ID).
 *
 * GET  ?month=YYYY-MM&dataset=… → every connected store: can it be exported, and its month tab
 *                       ("SOL Footwear 10/26", existing or to be created).
 * POST { month: "YYYY-MM", stores: ["<store id>", …], dataset } → upserts that month for each store into its tab
 *      (created when missing), stores in parallel. NDJSON events, each tagged with the store id:
 *      {"type":"progress","store","phase":"reading"|"writing","rows","tab"} → {"type":"done","store",…} |
 *      {"type":"error","store","code","message"}; finally {"type":"end"}.
 * Closing the dialog cancels the request: stores still reading Shopify stop and write nothing
 * (a write to Google that has already started finishes).
 */

export const maxDuration = 300;

function fail(code: string, message: string, status: number): Response {
  return Response.json({ code, message }, { status, headers: { "Cache-Control": "no-store" } });
}

async function authorized(req: NextRequest, ctx: RouteContext<"/[lang]/export-sheets">, now: number): Promise<Response | null> {
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, now))) return fail("unauthorized", "Session expired.", 401);
  const { lang } = await ctx.params;
  if (!isLocale(lang)) return fail("not_found", "Not found.", 404);
  return null;
}

/** "Export all accounts" (PayPal account section): super admin only, hidden from everyone else (lib/auth/session.ts). */
async function superadminDenied(req: NextRequest, dataset: SheetDataset, now: number): Promise<Response | null> {
  if (dataset !== "paypalAccount" || (await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, now))) return null;
  return fail("not_found", "Not found.", 404);
}

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/export-sheets">) {
  await io(); // per-request clock
  const now = Date.now();
  const denied = await authorized(req, ctx, now);
  if (denied) return denied;
  const month = parseMonth(req.nextUrl.searchParams.get("month"));
  if (!month) return fail("bad_request", "month must be YYYY-MM.", 400);
  const dataset = parseDataset(req.nextUrl.searchParams.get("dataset"));
  const locked = await superadminDenied(req, dataset, now);
  if (locked) return locked;
  const targets = await loadStoreTargets(month, new Date(now), dataset);
  return Response.json({ month: monthKey(month), dataset, stores: targets.map(publicTarget) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest, ctx: RouteContext<"/[lang]/export-sheets">) {
  await io();
  const started = Date.now();
  if (!isSameOriginJson(req)) return fail("forbidden", "Cross-site request refused.", 403);
  const denied = await authorized(req, ctx, started);
  if (denied) return denied;

  const body = (await req.json().catch(() => null)) as { month?: unknown; stores?: unknown; dataset?: unknown } | null;
  const dataset = parseDataset(body?.dataset);
  const locked = await superadminDenied(req, dataset, started);
  if (locked) return locked;
  const month = parseMonth(typeof body?.month === "string" ? body.month : null);
  if (!month) return fail("bad_request", "month must be YYYY-MM.", 400);
  const wanted = new Set(Array.isArray(body?.stores) ? body.stores.filter((s): s is string => typeof s === "string").slice(0, 100) : []);
  if (!wanted.size) return fail("bad_request", "Choose at least one store.", 400);

  const targets = (await loadStoreTargets(month, new Date(started), dataset)).filter((t) => wanted.has(t.id));
  if (!targets.length) return fail("bad_request", "None of these stores is connected.", 400);
  const missing = [...wanted].filter((id) => !targets.some((t) => t.id === id)); // removed since the list was loaded

  const encoder = new TextEncoder();
  let closed = false;
  const stop = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        } catch {
          /* the client went away (cancel() stops the exports) */
        }
      };
      const deadline = started + DATASETS[dataset].readMs; // leave time for the Google writes
      for (const id of missing) send({ type: "error", store: id, code: "not_found", message: "This store is no longer connected." });
      // a few stores at a time: they share one Google service account (per-minute quota)
      void mapPool(targets, STORE_CONCURRENCY, async (t) => {
        if (!t.run) {
          send({ type: "error", store: t.id, code: t.reason ?? "error", message: t.detail ?? "" });
          return;
        }
        if (stop.signal.aborted) return; // cancelled while this store was still queued
        const run = t.run;
        const gql: Gql = <T>(query: string, variables?: Record<string, unknown>) => adminGraphql<T>(t.id, query, variables);
        const rest: RestGet = <T>(path: string) => adminRest<T>(t.id, path);
        try {
          const r = await DATASETS[dataset].syncMonth({
            io: { gql, rest, deadline },
            storeId: t.id,
            account: run.account,
            spreadsheetId: run.spreadsheetId,
            base: run.base,
            month,
            timeZone: run.timeZone,
            today: run.today,
            writeDeadline: started + WRITE_DEADLINE_MS,
            signal: stop.signal,
            onProgress: (p) => send({ type: "progress", store: t.id, ...p }),
          });
          send({
            type: "done",
            store: t.id,
            tab: r.tab,
            createdTab: r.createdTab,
            appended: r.appended,
            updated: r.updated,
            unchanged: r.unchanged,
            total: r.total,
            url: spreadsheetUrl(run.spreadsheetId, r.sheetId),
          });
        } catch (e) {
          const err = e as { code?: string; message?: string };
          if (err?.code === "cancelled") return;
          console.error(`[export-sheets] ${dataset} ${t.id} ${monthKey(month)} failed: ${err?.code ?? ""} ${err?.message ?? String(e)}`);
          send({ type: "error", store: t.id, code: err?.code ?? "error", message: err?.message ?? String(e) });
        }
      }).finally(() => {
        send({ type: "end" });
        closed = true;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      });
    },
    cancel() {
      closed = true;
      stop.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    },
  });
}
