import type { Locale } from "@/lib/i18n/config";
import { paypalEventLabels, paypalMessages } from "@/lib/i18n/messages/paypal";
import type { EventGroup } from "./events";

/**
 * Display names of PayPal event codes and statuses. The page uses the viewer's language; exports (CSV, Google
 * Sheets, the daily cron) always use "en" so a re-export never rewrites rows only because of the language.
 */

export function eventLabel(code: string, group: EventGroup, lang: Locale): string {
  const known = (paypalEventLabels[lang] as Record<string, string>)[code];
  if (known) return known;
  const g = (paypalMessages[lang] as Record<string, string>)[`ev_${group}`];
  return code ? `${g} (${code})` : g;
}

/** "Completed" / "Pending" / "Denied" / "Reversed" for PayPal's S / P / D / V; anything else as PayPal sent it. */
export function statusLabel(status: string, lang: Locale): string {
  return (paypalMessages[lang] as Record<string, string>)[`pst_${status}`] ?? status;
}
