import Link from "next/link";
import { RetryFailed } from "@/components/store-gate";
import { Banner } from "@/components/ui/primitives";
import { fmt, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { statusMessages } from "@/lib/i18n/messages/status";
import { fixableOnConnectPage } from "@/lib/shopify/error-codes";

/**
 * A failed AppLovin read inside the report's results card, worded for AppLovin (the shared DataError reads
 * statusMessages, whose texts blame Shopify): `applovinMessages.err_<code>` (codes of lib/applovin/client.ts
 * AppLovinErrorCode; an unknown one falls back to err_generic) with `{detail}` = AppLovin's own message, already
 * stripped of the Report Key by lib/applovin (maskKey) — this component never sees the key.
 *
 * Remedies (lib/shopify/error-codes.ts): a timeout, rate limit, network or server failure gets "Try again"
 * (RetryFailed — a rate limit waits out its 5 s cache entry, anything else expires the store's cache first, so the
 * retry really asks AppLovin again); a rejected key (`unauthorized`) links to the Connect page, where the Report Key
 * is tested and saved (env-configured stores: SHOPIFY_STORE_<KEY>_REPORTING_KEY, named in err_unauthorized);
 * a refused request (`invalid_request`, e.g. a start beyond AppLovin's lookback) shows AppLovin's text only — waiting
 * won't change it, other dates or filters will.
 */
export function AppLovinErrorBanner({
  error,
  lang,
  storeId,
  domain,
}: {
  error: { code: string; message: string };
  lang: Locale;
  storeId: string;
  /** The store's shop domain: the Connect page's `?domain=` (which store to edit). */
  domain: string;
}) {
  const t = applovinMessages[lang];
  const template = (t as Record<string, string>)[`err_${error.code}`] ?? t.err_generic;
  // a long AppLovin text (an HTML error page …) is cut: the banner is a sentence, not a log
  const detail = error.message.length > 300 ? `${error.message.slice(0, 300)}…` : error.message;
  return (
    <div className="p-4">
      <Banner tone="critical" title={t.errorTitle}>
        <p>{fmt(template, { detail: detail || error.code })}</p>
        {fixableOnConnectPage(error.code) ? (
          <Link href={`/${lang}/connect?domain=${encodeURIComponent(domain)}`} className="mt-2 inline-block font-medium text-accent hover:underline">
            {statusMessages[lang].howToFix} →
          </Link>
        ) : (
          <div className="mt-2 empty:hidden">
            <RetryFailed error={error} lang={lang} storeId={storeId} />
          </div>
        )}
      </Banner>
    </div>
  );
}
