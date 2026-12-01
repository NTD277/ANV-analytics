import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { filterValueLabel } from "@/components/applovin/filter-labels";
import { dimensionDef, isFilterDimKey, LOOKBACK_DAYS } from "@/lib/applovin/params";
import { getAppLovinValues } from "@/lib/applovin/report";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { addDays, isValidYmd } from "@/lib/date-range";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { applovinFiltersMessages } from "@/lib/i18n/messages/applovin-filters";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/applovin/values?dim=<row>&from=YYYY-MM-DD&to=YYYY-MM-DD — the options of a "Customize filters"
 * value picker (components/applovin/filter-values.tsx loads them when the picker is first opened, never before: one
 * AppLovin call per row, and only for the rows someone actually opens).
 *
 * → 200 `{ ok: true, values: [{ value, label }] }` | 4xx/5xx `{ ok: false, code?, message }` (message in the page's
 * language, AppLovin's own detail already masked by lib/applovin). Values are what the URL stores: campaign / creative
 * set ids (label = the name; a name shared by several ids carries the id's start), lowercase country codes ("US — United
 * States"), "0"–"23" for hours (no AppLovin call), EMPTY_VALUE for AppLovin's empty string ("(none)").
 *
 * The data comes from getAppLovinValues ('use cache', 15 min, tags `store:<id>` + `applovin:<id>`): the Report Key is
 * read inside that cache scope, so it never reaches this handler, its response or a log line. `from`/`to` are clamped
 * to AppLovin's window (today − LOOKBACK_DAYS … today, UTC) BEFORE the cached call, so every request for the same
 * window shares one cache entry — the card asks for the whole window (one list per row and day, whatever the report's
 * dates), and the card's server part warms the same entry when it names the ids already in the URL.
 *
 * The session is re-verified here: proxy.ts is only an optimistic gate. The response is per user and never cached by
 * the browser or a CDN.
 */

type ValuesBody = { ok: true; values: { value: string; label: string }[] } | { ok: false; code?: string; message: string };

function json(body: ValuesBody, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** AppLovin error code → HTTP status of this route (the body says what happened either way). */
function statusOf(code: string): number {
  if (code === "not_configured") return 409;
  if (code === "invalid_request") return 400;
  if (code === "rate_limited") return 429;
  if (code === "timeout") return 504;
  return 502;
}

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/applovin/values">) {
  await io(); // the session check and "today" below are per request
  const now = Date.now();
  const { lang: langParam, store } = await ctx.params;
  const lang: Locale = isLocale(langParam) ? langParam : "en";
  const t = applovinFiltersMessages[lang];

  // Re-verify the session: proxy.ts is only an optimistic gate.
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, now))) {
    return json({ ok: false, code: "unauthorized", message: t.sessionExpired }, 401);
  }
  // super admin only, and hidden from everyone else (user's request 2026-12-01; proxy.ts answers 404 first)
  if (!(await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, now))) {
    return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const config = isLocale(langParam) ? await getStore(store) : null;
  if (!config) return json({ ok: false, code: "not_found", message: t.storeNotFound }, 404);
  if (!config.applovin) return json({ ok: false, code: "not_configured", message: applovinMessages[lang].err_not_configured }, 409);

  const sp = req.nextUrl.searchParams;
  const dim = sp.get("dim");
  if (!isFilterDimKey(dim)) return json({ ok: false, code: "invalid_request", message: t.badDimension }, 400);

  // AppLovin's window, UTC: a missing date means its edge; anything outside is clamped (a tab left open across UTC
  // midnight asks for yesterday's window: still answered, from the canonical cache entry)
  const today = new Date(now).toISOString().slice(0, 10);
  const oldest = addDays(today, -LOOKBACK_DAYS);
  const fromRaw = sp.get("from") || oldest;
  const toRaw = sp.get("to") || today;
  if (!isValidYmd(fromRaw) || !isValidYmd(toRaw) || fromRaw > toRaw) {
    return json({ ok: false, code: "invalid_request", message: t.badDates }, 400);
  }
  const to = toRaw > today ? today : toRaw < oldest ? oldest : toRaw;
  const from = fromRaw < oldest ? oldest : fromRaw > to ? to : fromRaw;

  const res = await getAppLovinValues(store, dim, from, to);
  if (!res.ok) {
    const m = applovinMessages[lang];
    const template = (m as Record<string, string>)[`err_${res.error.code}`] ?? m.err_generic;
    return json({ ok: false, code: res.error.code, message: fmt(template, { detail: res.error.message }) }, statusOf(res.error.code));
  }
  // ids keep AppLovin's names; every other row is named in the page's language (countries) by the shared helper
  const named = dimensionDef(dim).idColumn != null;
  const values = res.data.map((v) => ({ value: v.value, label: named ? v.label : filterValueLabel(dim, v.value, lang, t.noneValue) }));
  return json({ ok: true, values });
}
