import type { Granularity } from "@/lib/date-range";
import { formatCalendarDate, formatMoney, formatNumber, formatPercent } from "@/lib/format";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { analyticsMessages } from "@/lib/i18n/messages/analytics";

/** Server-side formatting helpers for the analytics cards (shop currency + shop timezone). */

export type ValueKind = "money" | "number" | "percent";

/** Everything a card needs to format and label its data. Plain JSON. */
export type AnalyticsEnv = {
  lang: Locale;
  storeId: string;
  currency: string;
  timeZone: string;
  granularity: Granularity;
  /** Legend label of the current period, e.g. "Oct 14 – Nov 12, 2026". */
  rangeLabel: string;
  /** Legend label of the comparison period; null when compare = none. */
  compareLabel: string | null;
  /** More than one calendar day (hour labels then include the date). */
  multiDay: boolean;
  /** Today's date in the shop timezone. */
  today: string;
};

export function formatValue(kind: ValueKind, n: number | null | undefined, env: Pick<AnalyticsEnv, "lang" | "currency">): string {
  if (n == null || !Number.isFinite(n)) return "—";
  if (kind === "money") return formatMoney(n, env.currency, env.lang);
  if (kind === "percent") return formatPercent(n, env.lang, 2);
  return formatNumber(n, env.lang);
}

/** Compact y-axis labels: $1.2K, 3.4K, 12%. */
export function formatTick(kind: ValueKind, n: number, env: Pick<AnalyticsEnv, "lang" | "currency">): string {
  if (kind === "money") return formatMoney(n, env.currency, env.lang, { compact: true });
  if (kind === "percent") return formatPercent(n, env.lang, n !== 0 && Math.abs(n) < 0.1 ? 1 : 0);
  return formatNumber(n, env.lang, true);
}

/** "12%" / "4.5%" — magnitude only; direction is shown by the arrow. */
export function changeLabel(change: number, lang: Locale): string {
  const a = Math.abs(change);
  return formatPercent(a, lang, a < 0.1 ? 1 : 0);
}

export function changeSrText(change: number, lang: Locale): string {
  const t = analyticsMessages[lang];
  if (Math.abs(change) < 0.0005) return t.noChange;
  return fmt(change > 0 ? t.upBy : t.downBy, { pct: changeLabel(change, lang) });
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(lang: Locale, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${lang}|${JSON.stringify(opts)}`;
  let f = dtfCache.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(intlLocale[lang], opts);
    dtfCache.set(key, f);
  }
  return f;
}

/**
 * X-axis label for a bucket key. HOUR keys are UTC instants (rendered in the shop timezone);
 * DAY/WEEK/MONTH keys are shop-local calendar dates.
 */
export function bucketAxisLabel(key: string, env: Pick<AnalyticsEnv, "lang" | "timeZone" | "granularity" | "multiDay">): string {
  if (!key) return "";
  switch (env.granularity) {
    case "hour":
      return dtf(env.lang, env.multiDay ? { timeZone: env.timeZone, month: "short", day: "numeric", hour: "numeric" } : { timeZone: env.timeZone, hour: "numeric" }).format(
        new Date(key),
      );
    case "month":
      return formatCalendarDate(key, env.lang, { month: "short", year: "numeric" });
    default:
      return formatCalendarDate(key, env.lang, { month: "short", day: "numeric" });
  }
}

/** Tooltip heading for a bucket key (full date, "Week of …", month name, or date + hour). */
export function bucketTooltipLabel(key: string | null, env: Pick<AnalyticsEnv, "lang" | "timeZone" | "granularity">): string {
  if (!key) return "—";
  switch (env.granularity) {
    case "hour":
      return dtf(env.lang, { timeZone: env.timeZone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(key));
    case "week":
      return fmt(analyticsMessages[env.lang].weekOf, { date: formatCalendarDate(key, env.lang) });
    case "month":
      return formatCalendarDate(key, env.lang, { month: "long", year: "numeric" });
    default:
      return formatCalendarDate(key, env.lang, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  }
}

/** "google" → "Google", "shopify_email" → "Shopify Email" (ShopifyQL returns lowercase names). */
export function titleCase(s: string): string {
  return s.replace(/_/g, " ").replace(/(^|[\s-])(\p{L})/gu, (_m, sep: string, ch: string) => sep + ch.toUpperCase());
}

/**
 * Official spelling of referrer / channel names ShopifyQL returns in lowercase
 * (seen on the real store: applovin, duckduckgo, shopify_email, gmail, qq …).
 */
const BRANDS: Record<string, string> = {
  applovin: "AppLovin",
  duckduckgo: "DuckDuckGo",
  shopify_email: "Shopify Email",
  youtube: "YouTube",
  tiktok: "TikTok",
  linkedin: "LinkedIn",
  qq: "QQ",
  chatgpt: "ChatGPT",
  openai: "OpenAI",
  whatsapp: "WhatsApp",
  wechat: "WeChat",
  msn: "MSN",
  aol: "AOL",
  x: "X",
};

/** Referrer / channel name → display name ("applovin" → "AppLovin", "pinterest" → "Pinterest"). */
export function brandName(value: string): string {
  return BRANDS[value.toLowerCase()] ?? titleCase(value);
}

/**
 * Localized label for referrer_source / referring_channel / traffic_type values.
 * A null source (no referrer data at all) reads "Unknown", like the Shopify admin.
 */
export function sourceLabel(value: string | null, lang: Locale): string {
  const t = analyticsMessages[lang] as Record<string, string>;
  if (!value) return t.src_unknown;
  return t[`src_${value.toLowerCase()}`] ?? brandName(value);
}

export function deviceLabel(value: string | null, lang: Locale): string {
  const t = analyticsMessages[lang] as Record<string, string>;
  if (!value) return t.none;
  return t[`dev_${value.toLowerCase()}`] ?? titleCase(value);
}

/** "10:42 AM" in the shop timezone (adds the date when not today in the shop timezone). */
export function formatClock(iso: string, env: Pick<AnalyticsEnv, "lang" | "timeZone">, today: string): string {
  const d = new Date(iso);
  const day = dtf("en", { timeZone: env.timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (type: string) => day.find((p) => p.type === type)?.value ?? "";
  const sameDay = `${get("year")}-${get("month")}-${get("day")}` === today;
  return dtf(
    env.lang,
    sameDay ? { timeZone: env.timeZone, hour: "numeric", minute: "2-digit" } : { timeZone: env.timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" },
  ).format(d);
}
