import { formatCalendarDate } from "@/lib/format";
import type { Locale } from "@/lib/i18n/config";

/**
 * Date ranges in the SHOP's timezone (like Shopify admin). Calendar dates are "YYYY-MM-DD" strings;
 * arithmetic is done on UTC midnights so it never drifts with the server's timezone.
 *
 * URL params (shared by Analytics, Orders, Payouts, PayPal):
 *   ?range=<preset>            one of RANGE_PRESETS
 *   ?range=custom&from=YYYY-MM-DD&to=YYYY-MM-DD
 *   ?compare=previous_period | previous_year | previous_year_match_day_of_week | none
 */

export const RANGE_PRESETS = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "last_365_days",
  "last_week",
  "last_month",
  "last_quarter",
  "last_year",
  "week_to_date",
  "month_to_date",
  "quarter_to_date",
  "year_to_date",
] as const;
export type RangePreset = (typeof RANGE_PRESETS)[number];

export const COMPARE_PRESETS = ["previous_period", "previous_year", "previous_year_match_day_of_week", "none"] as const;
export type ComparePreset = (typeof COMPARE_PRESETS)[number];

export type Granularity = "hour" | "day" | "week" | "month";

export type RangeParams = { range?: string; from?: string; to?: string; compare?: string };

export type ResolvedRange = {
  preset: RangePreset | "custom";
  /** Inclusive shop-local calendar dates. */
  from: string;
  to: string;
  days: number;
  today: string;
  includesToday: boolean;
  granularity: Granularity;
  compare: ComparePreset;
  compareFrom: string | null;
  compareTo: string | null;
  /** ShopifyQL date clause, e.g. "SINCE 2026-11-01 UNTIL 2026-11-07" (or "SINCE today UNTIL now"). */
  qlRange: string;
  /** ShopifyQL comparison clause ("" when compare = none). */
  qlCompare: string;
  /** Reference used in generated column names (comparison_<m>__<ref>), null when compare = none. */
  compareRef: ComparePreset | null;
  /** Admin API search bounds: start of `from` (inclusive) and start of the day after `to` (exclusive), with offset. */
  searchFrom: string;
  searchToExclusive: string;
};

/* ------------------------------------------------------------------ calendar math */

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function toUTC(ymd: string): number {
  const [y, m, d] = ymd.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
}
function fromUTC(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}
export function addDays(ymd: string, n: number): string {
  return fromUTC(toUTC(ymd) + n * 86_400_000);
}
export function diffDays(a: string, b: string): number {
  return Math.round((toUTC(b) - toUTC(a)) / 86_400_000);
}
function addMonthsClamped(ymd: string, months: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, lastDay));
  return fromUTC(target.getTime());
}
/** First day of the date's calendar month ("2026-11-17" → "2026-11-01"). */
export function startOfMonth(ymd: string): string {
  return `${ymd.slice(0, 7)}-01`;
}
/** Last day of the date's calendar month ("2026-11-17" → "2026-11-30"). */
export function endOfMonth(ymd: string): string {
  const [y, m] = ymd.split("-").map(Number);
  return fromUTC(Date.UTC(y, m, 0));
}
function startOfQuarter(ymd: string): string {
  const [y, m] = ymd.split("-").map(Number);
  const q = Math.floor((m - 1) / 3) * 3 + 1;
  return `${y}-${String(q).padStart(2, "0")}-01`;
}
/**
 * Weeks start on Monday (same as ShopifyQL, and AppLovin's dashboard: its "This week" / "Last week" presets and week
 * rows are dayjs `isoWeek`s). Exported for the AppLovin report's week roll-up (lib/applovin/report.ts).
 */
export function startOfWeek(ymd: string): string {
  const dow = (new Date(toUTC(ymd)).getUTCDay() + 6) % 7; // 0 = Monday
  return addDays(ymd, -dow);
}
export function isValidYmd(v: unknown): v is string {
  if (typeof v !== "string" || !YMD.test(v)) return false;
  return fromUTC(toUTC(v)) === v;
}

/* ------------------------------------------------------------------ timezone */

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtfCache.set(tz, f);
  }
  return f;
}

function zonedParts(ms: number, tz: string) {
  const p = Object.fromEntries(dtf(tz).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour % 24, mi: +p.minute, s: +p.second };
}

/** Offset of `tz` from UTC at the given instant, in minutes (e.g. +420 for UTC+7). */
export function tzOffsetMinutes(ms: number, tz: string): number {
  const p = zonedParts(ms, tz);
  return Math.round((Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000) / 60_000);
}

function fmtOffset(min: number): string {
  const sign = min >= 0 ? "+" : "-";
  const a = Math.abs(min);
  return `${sign}${String(Math.floor(a / 60)).padStart(2, "0")}:${String(a % 60).padStart(2, "0")}`;
}

/** "2026-11-01" in Asia/Bangkok → "2026-11-01T00:00:00+07:00" (DST-safe). */
export function zonedDayStartISO(ymd: string, tz: string): string {
  const guess = toUTC(ymd);
  let off = tzOffsetMinutes(guess, tz);
  const off2 = tzOffsetMinutes(guess - off * 60_000, tz);
  if (off2 !== off) off = off2;
  return `${ymd}T00:00:00${fmtOffset(off)}`;
}

/** Today's calendar date in `tz`. */
export function todayInZone(tz: string, now: Date): string {
  const p = zonedParts(now.getTime(), tz);
  return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ presets */

function presetBounds(preset: RangePreset, today: string): [string, string] {
  const yesterday = addDays(today, -1);
  switch (preset) {
    case "today":
      return [today, today];
    case "yesterday":
      return [yesterday, yesterday];
    // "Last N days" = the N complete days before today (Shopify admin behaviour)
    case "last_7_days":
      return [addDays(today, -7), yesterday];
    case "last_30_days":
      return [addDays(today, -30), yesterday];
    case "last_90_days":
      return [addDays(today, -90), yesterday];
    case "last_365_days":
      return [addDays(today, -365), yesterday];
    case "last_week": {
      const s = addDays(startOfWeek(today), -7);
      return [s, addDays(s, 6)];
    }
    case "last_month": {
      const s = addMonthsClamped(startOfMonth(today), -1);
      return [s, addDays(startOfMonth(today), -1)];
    }
    case "last_quarter": {
      const s = addMonthsClamped(startOfQuarter(today), -3);
      return [s, addDays(startOfQuarter(today), -1)];
    }
    case "last_year": {
      const y = Number(today.slice(0, 4)) - 1;
      return [`${y}-01-01`, `${y}-12-31`];
    }
    case "week_to_date":
      return [startOfWeek(today), today];
    case "month_to_date":
      return [startOfMonth(today), today];
    case "quarter_to_date":
      return [startOfQuarter(today), today];
    case "year_to_date":
      return [`${today.slice(0, 4)}-01-01`, today];
  }
}

export function autoGranularity(days: number): Granularity {
  if (days <= 1) return "hour";
  if (days <= 92) return "day";
  if (days <= 400) return "week";
  return "month";
}

const MAX_CUSTOM_DAYS = 366 * 3;

function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Pick the date-range params out of Next's searchParams object. */
export function rangeParamsFrom(sp: Record<string, string | string[] | undefined>): RangeParams {
  return { range: one(sp.range), from: one(sp.from), to: one(sp.to), compare: one(sp.compare) };
}

export function resolveRange(
  params: RangeParams,
  tz: string,
  now: Date,
  defaults: { range: RangePreset; compare: ComparePreset } = { range: "last_30_days", compare: "previous_period" },
): ResolvedRange {
  const today = todayInZone(tz, now);
  let preset: RangePreset | "custom" = defaults.range;
  let from: string;
  let to: string;

  if (params.range === "custom" && isValidYmd(params.from) && isValidYmd(params.to)) {
    from = params.from <= params.to ? params.from : params.to;
    to = params.from <= params.to ? params.to : params.from;
    if (diffDays(from, to) + 1 > MAX_CUSTOM_DAYS) from = addDays(to, -(MAX_CUSTOM_DAYS - 1));
    if (to > today) to = today;
    if (from > today) from = today;
    preset = "custom";
  } else {
    if ((RANGE_PRESETS as readonly string[]).includes(params.range ?? "")) preset = params.range as RangePreset;
    [from, to] = presetBounds(preset as RangePreset, today);
  }

  const days = diffDays(from, to) + 1;
  const compare: ComparePreset = (COMPARE_PRESETS as readonly string[]).includes(params.compare ?? "")
    ? (params.compare as ComparePreset)
    : defaults.compare;

  let compareFrom: string | null = null;
  let compareTo: string | null = null;
  if (compare === "previous_period") {
    compareFrom = addDays(from, -days);
    compareTo = addDays(from, -1);
  } else if (compare === "previous_year") {
    compareFrom = addMonthsClamped(from, -12);
    compareTo = addMonthsClamped(to, -12);
  } else if (compare === "previous_year_match_day_of_week") {
    compareFrom = addDays(from, -364);
    compareTo = addDays(to, -364);
  }

  const includesToday = to === today;
  const granularity = autoGranularity(days);
  // Multi-day ranges ending today stay whole days on purpose. Verified live (2026-11-13):
  // `SINCE <date> UNTIL now … COMPARE TO previous_period` compares against the exact duration right
  // before the range (hourly: Mon 00:00 ↔ Wed 18:00), not whole days. With whole days the comparison
  // buckets line up and PERCENT_CHANGE is period-to-date; the loaders handle the two side effects
  // (future hours zero-filled, full-day comparison totals) — see analytics.ts parseSeries / overview.ts metric.
  const qlRange = days === 1 && includesToday ? "SINCE today UNTIL now" : `SINCE ${from} UNTIL ${to}`;

  return {
    preset,
    from,
    to,
    days,
    today,
    includesToday,
    granularity,
    compare,
    compareFrom,
    compareTo,
    qlRange,
    qlCompare: compare === "none" ? "" : `COMPARE TO ${compare}`,
    compareRef: compare === "none" ? null : compare,
    searchFrom: zonedDayStartISO(from, tz),
    searchToExclusive: zonedDayStartISO(addDays(to, 1), tz),
  };
}

/** Admin API search fragment: `created_at:>='…' created_at:<'…'` (field configurable). */
export function searchDateFilter(range: Pick<ResolvedRange, "searchFrom" | "searchToExclusive">, field = "created_at"): string {
  return `${field}:>='${range.searchFrom}' ${field}:<'${range.searchToExclusive}'`;
}

/** "Nov 1 – Nov 30, 2026" / "Nov 13, 2026". */
export function formatRangeLabel(from: string, to: string, locale: Locale): string {
  if (from === to) return formatCalendarDate(from, locale);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const a = formatCalendarDate(from, locale, sameYear ? { month: "short", day: "numeric" } : undefined);
  return `${a} – ${formatCalendarDate(to, locale)}`;
}

/* ------------------------------------------------------------------ whole months ("YYYY-MM") */

const YM = /^(\d{4})-(0[1-9]|1[0-2])$/;

/** First and last day of a calendar month, or null for a malformed "YYYY-MM". */
export function monthBounds(ym: string): { from: string; to: string } | null {
  const m = YM.exec(ym);
  if (!m) return null;
  const last = new Date(Date.UTC(Number(m[1]), Number(m[2]), 0)).getUTCDate();
  return { from: `${ym}-01`, to: `${ym}-${String(last).padStart(2, "0")}` };
}

/**
 * The calendar month a resolved range is, as "YYYY-MM": a whole past month, or the current month from its
 * 1st up to today (the Month filter's own URL, "Month to date", "Last month", a custom range re-applied …).
 */
export function monthOfResolved(range: Pick<ResolvedRange, "from" | "to" | "today"> | null): string | null {
  if (!range) return null;
  const ym = range.from.slice(0, 7);
  const b = monthBounds(ym);
  if (!b || range.from !== b.from) return null;
  if (range.to === b.to) return ym;
  return ym === range.today.slice(0, 7) && range.to === range.today ? ym : null;
}

/** The `count` months up to and including today's month, newest first. */
export function recentMonths(today: string, count: number): string[] {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (--m === 0) {
      m = 12;
      y--;
    }
  }
  return out;
}

/** "November 2026" / "Tháng 11/2026". */
export function formatMonthLabel(ym: string, locale: Locale): string {
  const [y, m] = ym.split("-").map(Number);
  if (locale === "vi") return `Tháng ${m}/${y}`;
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, 1)));
}

/** Every calendar date in [from, to] (for zero-filling day series). */
export function eachDay(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}
