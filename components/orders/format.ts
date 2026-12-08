import { addDays, diffDays, todayInZone } from "@/lib/date-range";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import type { OrdersMessages } from "@/lib/i18n/messages/orders";

/** Shopify-style relative order dates in the shop's timezone ("Today at 3:12 pm", "Wednesday at 9:05 am"). */

const formatters = new Map<string, Intl.DateTimeFormat>();
function dtf(locale: Locale, tz: string, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${tz}|${JSON.stringify(opts)}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(intlLocale[locale], { timeZone: tz, ...opts });
    formatters.set(key, f);
  }
  return f;
}

export function formatTime(iso: string, tz: string, locale: Locale): string {
  const s = dtf(locale, tz, { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
  return locale === "en" ? s.replace(/\s?AM$/, " am").replace(/\s?PM$/, " pm") : s;
}

/**
 * `today` is the shop-local calendar date ("YYYY-MM-DD") computed once per request.
 * Today / Yesterday / weekday (within the last week) / "Nov 3 at 9:41 am" (this year) / "Nov 3, 2025".
 */
export function formatOrderDate(iso: string, tz: string, locale: Locale, today: string, t: OrdersMessages): string {
  const ymd = todayInZone(tz, new Date(iso));
  const time = formatTime(iso, tz, locale);
  if (ymd === today) return fmt(t.todayAt, { time });
  if (ymd === addDays(today, -1)) return fmt(t.yesterdayAt, { time });
  const ago = diffDays(ymd, today);
  if (ago > 0 && ago < 7) {
    const day = dtf(locale, tz, { weekday: "long" }).format(new Date(iso));
    return fmt(t.weekdayAt, { day: locale === "vi" ? day.charAt(0).toUpperCase() + day.slice(1) : day, time });
  }
  if (ymd.slice(0, 4) === today.slice(0, 4)) {
    return fmt(t.dateAt, { date: dtf(locale, tz, { month: "short", day: "numeric" }).format(new Date(iso)), time });
  }
  return dtf(locale, tz, { month: "short", day: "numeric", year: "numeric" }).format(new Date(iso));
}

/**
 * A dispute's response deadline (evidenceDueBy) against the shop's `today`: `short` for a row badge ("Due today",
 * "Due tomorrow", "Due Dec 17"), `full` for screen readers and the order page ("Response due December 17, 2026 at
 * 11:00 pm (10 days left)", like the admin's banner), `days` until that shop-local day (negative when past).
 */
export function dueParts(
  iso: string,
  tz: string,
  locale: Locale,
  today: string,
  t: OrdersMessages,
): { short: string; full: string; long: string; left: string; days: number } {
  const at = new Date(iso);
  const day = todayInZone(tz, at);
  const days = diffDays(today, day);
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  const date = dtf(locale, tz, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }).format(at);
  const short = days === 0 ? t.dueOnToday : days === 1 ? t.dueOnTomorrow : fmt(t.dueOn, { date });
  const left = days < 0 ? t.dueLeftPast : days === 0 ? t.dueLeftToday : days === 1 ? t.dueLeftOne : fmt(t.dueLeft, { count: days });
  const long = fmt(t.dateAt, { date: dtf(locale, tz, { dateStyle: "long" }).format(at), time: formatTime(iso, tz, locale) });
  return { short, full: fmt(t.dueFull, { date: long, left }), long, left, days };
}

/**
 * Payment gateway handle / formattedGateway → display name. Real store values: gateway "paypal"
 * (formattedGateway "Paypal"), "shopify_payments" ("Shopify Payments"); ShopifyQL payment_gateway "paypal".
 */
const GATEWAYS: Record<string, string> = {
  paypal: "PayPal",
  paypal_express_checkout: "PayPal Express Checkout",
  "paypal express checkout": "PayPal Express Checkout",
  shopify_payments: "Shopify Payments",
  shop_pay_installments: "Shop Pay Installments",
  manual: "Manual",
  gift_card: "Gift card",
  bogus: "Bogus (test)",
};

export function gatewayLabel(gateway: string | null | undefined, formatted?: string | null): string | null {
  const raw = (gateway || formatted || "").trim();
  if (!raw) return null;
  const known = GATEWAYS[raw.toLowerCase()] ?? (formatted ? GATEWAYS[formatted.trim().toLowerCase()] : undefined);
  if (known) return known;
  return formatted?.trim() || raw.replace(/_/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}
