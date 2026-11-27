import { InfoTip } from "@/components/ui/info-tip";
import { cx } from "@/components/ui/primitives";
import { fmt, type Locale } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";

/**
 * A PayPal read that failed for one account (a table row, a card's line): a short "Couldn't read … (403)" with the
 * full explanation — often the steps to fix it in the PayPal app — in a popover, instead of a paragraph across the
 * row. Same idea as the home table's one-line store errors.
 */

type PaypalFailure = { code: string; message: string };

/** Codes fixed in the PayPal app's settings or the env credentials (the popover says how), not by waiting. */
const FIXABLE = new Set(["forbidden", "unauthorized", "not_configured"]);

/** The HTTP status PayPal answered with ("403"), when the failure's detail starts with it (lib/paypal/client.ts). */
export function paypalErrorStatus(error: PaypalFailure): string | null {
  return /^(\d{3})\b/.exec(error.message)?.[1] ?? null;
}

/** The page's explanation of a PayPal failure (err_<code>, with PayPal's own detail). */
export function paypalErrorText(lang: Locale, error: PaypalFailure): string {
  const t = paypalMessages[lang] as Record<string, string>;
  return fmt(t[`err_${error.code}`] ?? t.err_generic, { detail: error.message });
}

/**
 * "Couldn't read the balance (403) · How to fix" — `short` is the one-line text without the status; `detail`
 * replaces the default explanation (e.g. the disputes permission instead of Transaction Search's).
 */
export function PaypalErrorNote({
  lang,
  error,
  short,
  detail,
  className,
}: {
  lang: Locale;
  error: PaypalFailure;
  short: string;
  detail?: string;
  className?: string;
}) {
  const t = paypalMessages[lang];
  const status = paypalErrorStatus(error);
  const action = FIXABLE.has(error.code) ? t.howToFix : t.errorDetails;
  return (
    <span className={cx("inline-flex flex-wrap items-baseline gap-x-1.5", className)}>
      <span>{status ? `${short} (${status})` : short}</span>
      <InfoTip label={`${short}: ${action}`} trigger={action} align="end">
        {detail ?? paypalErrorText(lang, error)}
      </InfoTip>
    </span>
  );
}

/** The disputes permission's own explanation for a 401 / 403 (Transaction Search's err_forbidden names the wrong feature). */
export function disputesErrorText(lang: Locale, error: PaypalFailure): string {
  const t = paypalMessages[lang];
  return error.code === "forbidden" || error.code === "unauthorized"
    ? fmt(t.disputesForbidden, { detail: error.message })
    : paypalErrorText(lang, error);
}
