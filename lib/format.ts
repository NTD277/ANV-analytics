import { intlLocale, type Locale } from "@/lib/i18n/config";

/** Intl formatter construction is expensive; memoize by options. */
const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat>();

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
