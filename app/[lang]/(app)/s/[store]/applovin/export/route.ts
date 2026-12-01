import { io } from "next/cache";
import type { NextRequest } from "next/server";
import { appLovinCsvFileName, appLovinCsvLines } from "@/lib/applovin/export";
import { apiQueryOf, HOURLY_LOOKBACK_DAYS, LOOKBACK_DAYS, parseAppLovinQuery } from "@/lib/applovin/params";
import { buildAppLovinTable, getAppLovinReport } from "@/lib/applovin/report";
import { SESSION_COOKIE, SUPERADMIN_COOKIE, verifySessionToken, verifySuperadminToken } from "@/lib/auth/session";
import { addDays } from "@/lib/date-range";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { applovinFiltersMessages } from "@/lib/i18n/messages/applovin-filters";
import { getStore } from "@/lib/stores/repository";

/**
 * GET /[lang]/s/[store]/applovin/export?<the report page's query> — the AppLovin report as CSV, the results toolbar's
 * export icon (user's decision 5, 2026-11-30): the WHOLE filtered table (every page, not just the one on screen), the
 * visible columns in their visible order, English headers like AppLovin's, the Total row last (lib/applovin/export.ts).
 *
 * It parses the same URL the page does and reads the same cached report (getAppLovinReport with the same
 * AppLovinApiQuery), so an export right after viewing costs no AppLovin call; sort, columns, week / month and the
 * code-side filters are applied by the same buildAppLovinTable. UTF-8 with a BOM and CRLF line ends, so Excel opens
 * it as-is (and spreadsheets read the locale-free numbers as numbers).
 *
 * Failures answer one plain-text line, in the page's language, that the toolbar shows inline: the page's own error
 * text with AppLovin's message — masked by lib/applovin (the Report Key never leaves the cache scope, never reaches a
 * response or a log). A range wholly older than AppLovin keeps (params.ts `outside`) reads nothing: 400 with the
 * page's note. Never cached.
 * The session — and the super admin cookie: the report is super admin only — is re-verified here: proxy.ts is only an
 * optimistic gate.
 */

export const maxDuration = 60;

function text(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
  });
}

/** HTTP status of a failed AppLovin read (lib/applovin/client.ts AppLovinErrorCode). */
function statusOf(code: string): number {
  switch (code) {
    case "not_configured":
      return 409;
    case "invalid_request":
      return 400;
    case "rate_limited":
      return 429;
    case "timeout":
      return 504;
    default:
      return 502;
  }
}

export async function GET(req: NextRequest, ctx: RouteContext<"/[lang]/s/[store]/applovin/export">) {
  await io(); // the clock reads below are per request
  const started = Date.now();
  if (!(await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value, started))) return text("Unauthorized", 401);
  // super admin only, and hidden from everyone else (user's request 2026-12-01; proxy.ts answers 404 first)
  if (!(await verifySuperadminToken(req.cookies.get(SUPERADMIN_COOKIE)?.value, started))) return text("Not found", 404);

  const { lang: langParam, store } = await ctx.params;
  const lang: Locale = isLocale(langParam) ? langParam : "en";
  const m = applovinMessages[lang];
  const config = isLocale(langParam) ? await getStore(store) : null;
  if (!config) return text(applovinFiltersMessages[lang].storeNotFound, 404);
  if (!config.applovin?.reportKey) return text(m.err_not_configured, 409);

  // AppLovin's calendar is UTC: "today" (and the presets) as the page resolved them
  const query = parseAppLovinQuery(req.nextUrl.searchParams, new Date(started).toISOString().slice(0, 10));
  if (query.outside) {
    const days = query.clamped === "hourly" ? HOURLY_LOOKBACK_DAYS : LOOKBACK_DAYS;
    const note = query.clamped === "hourly" ? m.outsideHourly : m.outsideLookback;
    return text(fmt(note, { days: days + 1, oldest: addDays(query.today, -days), from: query.from, to: query.to }), 400);
  }
  const res = await getAppLovinReport(store, apiQueryOf(query));
  if (!res.ok) {
    // ids and codes only in the log (the message is AppLovin's text: it goes to the user, not the log)
    console.warn(`[applovin-export] ${store} ${query.from}…${query.to}: ${res.error.code}`);
    const template = (m as Record<string, string>)[`err_${res.error.code}`] ?? m.err_generic;
    return text(fmt(template, { detail: res.error.message }).slice(0, 400), statusOf(res.error.code));
  }

  const table = buildAppLovinTable(res.data, query, { paged: false });
  const body = "﻿" + appLovinCsvLines(table, "\r\n").join("");
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${appLovinCsvFileName(store, query.from, query.to)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
