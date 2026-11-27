import { intlLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";

/** Intl formatter construction is expensive; memoize by options. */
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>();

function numberFormat(locale: Locale, opts: Intl.NumberFormatOptions): Intl.NumberFormat {
  const k = `n|${locale}|${JSON.stringify(opts)}`;
  let f = cache.get(k) as Intl.NumberFormat | undefined;
  if (!f) {
    f = new Intl.NumberFormat(intlLocale[locale], opts);
    cache.set(k, f);
  }
  return f;
}

function dateFormat(locale: Locale, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const k = `d|${locale}|${JSON.stringify(opts)}`;
  let f = cache.get(k) as Intl.DateTimeFormat | undefined;
  if (!f) {
    f = new Intl.DateTimeFormat(intlLocale[locale], opts);
    cache.set(k, f);
  }
  return f;
}

export function formatMoney(
  amount: number | string | null | undefined,
  currency: string,
  locale: Locale,
  opts: { compact?: boolean; signDisplay?: Intl.NumberFormatOptions["signDisplay"] } = {},
): string {
  const n = typeof amount === "string" ? Number(amount) : amount ?? 0;
  if (!Number.isFinite(n)) return "—";
  return numberFormat(locale, {
    style: "currency",
    currency: currency || "USD",
    notation: opts.compact ? "compact" : "standard",
    maximumFractionDigits: opts.compact ? 1 : undefined,
    signDisplay: opts.signDisplay,
  }).format(n);
}

export function formatNumber(n: number | null | undefined, locale: Locale, compact = false): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return numberFormat(locale, {
    notation: compact ? "compact" : "standard",
    maximumFractionDigits: compact ? 1 : 2,
  }).format(n);
}

/** `ratio` is a fraction (0.034 → 3.4%). */
export function formatPercent(ratio: number | null | undefined, locale: Locale, digits = 1): string {
  if (ratio == null || !Number.isFinite(ratio)) return "—";
  return numberFormat(locale, {
    style: "percent",
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  }).format(ratio);
}

/** Percent change between two values as a fraction, or null when not meaningful. */
export function percentChange(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

/** e.g. "Nov 13 at 9:41 am" in the shop's timezone. */
export function formatDateTime(iso: string | null | undefined, timeZone: string, locale: Locale): string {
  if (!iso) return "—";
  return dateFormat(locale, {
    timeZone,
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDate(
  iso: string | null | undefined,
  timeZone: string,
  locale: Locale,
  style: "short" | "medium" | "long" = "medium",
): string {
  if (!iso) return "—";
  const opts: Intl.DateTimeFormatOptions =
    style === "short"
      ? { timeZone, month: "short", day: "numeric" }
      : style === "long"
        ? { timeZone, weekday: "short", month: "long", day: "numeric", year: "numeric" }
        : { timeZone, month: "short", day: "numeric", year: "numeric" };
  return dateFormat(locale, opts).format(new Date(iso));
}

/**
 * Format a calendar date string "YYYY-MM-DD" (already in shop time) without timezone shifts.
 */
export function formatCalendarDate(
  ymd: string,
  locale: Locale,
  opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", year: "numeric" },
): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return dateFormat(locale, { ...opts, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

/* ------------------------------------------------------------------ time zones and freshness */

const MINUS = "−";

/**
 * Short name of an IANA time zone, to say which clock a page's times are on: "UTC", "GMT−8 · Los Angeles",
 * "GMT+5:30 · Kolkata" (the offset from Intl `timeZoneName: "shortOffset"`, the city from the IANA id; Etc/* and
 * UTC zones get no city). The offset is the one in force at `at` (daylight saving time).
 *
 * `at` is required so the clock is never read by accident: under cacheComponents, `new Date()` in a prerendered
 * server component fails the build. Pass a date the page already has — the store's `today` ("YYYY-MM-DD"), a
 * timestamp being shown, or `Date.now()` where reading the clock is fine (request-time code, a client effect).
 * An unknown zone comes back as given.
 */
export function formatTimeZone(timeZone: string, locale: Locale, at: Date | string | number): string {
  let name = "";
  try {
    const date = typeof at === "string" && /^\d{4}-\d{2}-\d{2}$/.test(at) ? new Date(`${at}T12:00:00Z`) : new Date(at);
    name =
      dateFormat(locale, { timeZone, timeZoneName: "shortOffset" })
        .formatToParts(Number.isFinite(date.getTime()) ? date : new Date(0))
        .find((p) => p.type === "timeZoneName")?.value ?? "";
  } catch {
    return timeZone; // RangeError: not a zone this runtime knows
  }
  // "GMT", "GMT+0", "GMT-8", "GMT+5:30" (some engines write "UTC" or a U+2212 minus)
  const m = /^(?:GMT|UTC)(?:([+\-−])(\d{1,2})(?::?(\d{2}))?)?$/.exec(name.trim());
  let offset = name || timeZone;
  if (m) {
    const hours = Number(m[2] ?? 0);
    const minutes = Number(m[3] ?? 0);
    offset =
      hours === 0 && minutes === 0
        ? "UTC"
        : `GMT${m[1] === "+" ? "+" : MINUS}${hours}${minutes ? `:${String(minutes).padStart(2, "0")}` : ""}`;
  }
  const city = /^(Etc\/|UTC$|GMT$|Universal$|Zulu$)/.test(timeZone) || !timeZone.includes("/")
    ? null
    : timeZone.slice(timeZone.lastIndexOf("/") + 1).replace(/_/g, " ");
  return city ? `${offset} · ${city}` : offset;
}

function relativeFormat(locale: Locale): Intl.RelativeTimeFormat {
  const k = `r|${locale}`;
  let f = cache.get(k) as Intl.RelativeTimeFormat | undefined;
  if (!f) {
    // numeric "always": "1 ngày trước" — "auto" gives a capitalised "Hôm qua" in the middle of a sentence
    f = new Intl.RelativeTimeFormat(intlLocale[locale], { numeric: "always", style: "long" });
    cache.set(k, f);
  }
  return f;
}

/**
 * "3 phút trước" / "3 minutes ago"; "vừa xong" / "just now" under 45 seconds; then hours, days, months, years
 * (whole units, rounded down). Future times read "in 3 minutes".
 *
 * `now` (epoch ms) is required: the caller decides where the clock is read (see components/client/updated-at.tsx,
 * which reads it only in the browser, after hydration).
 */
export function formatRelativeTime(at: Date | string | number, locale: Locale, now: number): string {
  const t = new Date(at).getTime();
  if (!Number.isFinite(t) || !Number.isFinite(now)) return "—";
  const seconds = (now - t) / 1000;
  const abs = Math.abs(seconds);
  if (abs < 45) return common[locale].justNow;
  const [value, unit]: [number, Intl.RelativeTimeFormatUnit] =
    abs < 3600
      ? [Math.max(1, Math.floor(abs / 60)), "minute"]
      : abs < 86_400
        ? [Math.floor(abs / 3600), "hour"]
        : abs < 30 * 86_400
          ? [Math.floor(abs / 86_400), "day"]
          : abs < 365 * 86_400
            ? [Math.floor(abs / (30 * 86_400)), "month"]
            : [Math.floor(abs / (365 * 86_400)), "year"];
  return relativeFormat(locale).format(seconds >= 0 ? -value : value, unit);
}
