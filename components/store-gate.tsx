import Link from "next/link";
import type { ReactNode } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { RetryButton } from "@/components/client/retry-button";
import { IconExternal } from "@/components/ui/icons";
import { Banner, Page } from "@/components/ui/primitives";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import { failureCacheKind, failureRemedy, THROTTLED_RETRY_MS } from "@/lib/shopify/error-codes";
import type { StoreStatus } from "@/lib/shopify/status";
import type { StoreContext } from "@/lib/store-context";

type FailedStatus = Extract<StoreStatus, { ok: false }>;

export function statusExplanation(status: FailedStatus, lang: Locale): string {
  const t = statusMessages[lang];
  const known = (t as Record<string, string>)[status.code];
  return known ?? fmt(t.generic, { message: status.message });
}

/**
 * What to offer under a not-ready / failure explanation (error-codes.ts failureRemedy):
 * credential, domain and scope problems → "How to fix →" (Connect page); a frozen or locked store → its Shopify
 * admin (re-testing credentials can't fix it); a timeout / rate limit / 5xx → the store's Refresh button;
 * anything else → nothing. `className` goes on the wrapper (spacing), which is omitted when there is nothing to offer.
 */
export function StatusRemedy({
  lang,
  code,
  storeId,
  domain,
  className,
}: {
  lang: Locale;
  code: string;
  storeId: string;
  domain: string;
  className?: string;
}) {
  const t = statusMessages[lang];
  const link = "font-medium text-accent hover:underline";
  switch (failureRemedy(code)) {
    case "connect":
      return (
        <div className={className}>
          <Link href={`/${lang}/connect?domain=${encodeURIComponent(domain)}`} className={link}>
            {t.howToFix} →
          </Link>
        </div>
      );
    case "admin":
      return (
        <div className={className}>
          <a href={`https://${domain}/admin`} target="_blank" rel="noopener noreferrer" className={`inline-flex items-center gap-1 ${link}`}>
            {t.openShopifyAdmin}
            <IconExternal size={14} />
          </a>
        </div>
      );
    case "retry":
      return (
        <div className={className}>
          <RefreshButton storeId={storeId} label={common[lang].refresh} pendingLabel={common[lang].refreshing} />
        </div>
      );
    default:
      return null;
  }
}

/** Full-page explanation shown instead of a store page when the store isn't eligible. */
export function StoreNotReady({ ctx, title }: { ctx: StoreContext; title: string }) {
  if (ctx.status.ok) return null;
  const t = common[ctx.lang];
  return (
    <Page title={title}>
      <Banner tone="critical" title={t.storeNotEligible}>
        <p>{statusExplanation(ctx.status, ctx.lang)}</p>
        <StatusRemedy lang={ctx.lang} code={ctx.status.code} storeId={ctx.storeId} domain={ctx.store.domain} className="mt-2" />
      </Banner>
    </Page>
  );
}

/**
 * Renders children only when the store is eligible; otherwise the explanation page.
 * Usage inside a page's dynamic part:  <StoreGate ctx={ctx} title={t.orders}>…</StoreGate>
 */
export function StoreGate({ ctx, title, children }: { ctx: StoreContext; title: string; children: ReactNode }) {
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={title} />;
  return <>{children}</>;
}

/**
 * Human message for any error thrown by the Shopify/PayPal data layer (duck-typed on `.code`).
 * Known codes use their own text; a text with a {message} slot also keeps Shopify's own explanation.
 */
export function errorMessage(error: unknown, lang: Locale): string {
  const t = statusMessages[lang];
  const code = (error as { code?: unknown })?.code;
  const raw = (error as { message?: unknown })?.message;
  const message = typeof raw === "string" ? raw : String(error);
  if (typeof code === "string" && Object.hasOwn(t, code)) return fmt((t as Record<string, string>)[code], { message });
  return fmt(t.generic, { message });
}

const codeOf = (error: unknown): string => {
  const raw = (error as { code?: unknown })?.code;
  return typeof raw === "string" ? raw : "";
};

/** True when trying the failed load again can help (timeout, rate limit, 5xx, unknown) — see RetryFailed. */
export function canRetry(error: unknown): boolean {
  return failureRemedy(codeOf(error)) === "retry";
}

/**
 * "Try again" for a failed load, or null when waiting can't help (wrong credentials, missing scope …).
 * Rate limited → re-render after the 5 s the failure stays cached (only the failed parts refetch). Other
 * failures stay cached 30 s, so with `storeId` the store's cache is expired first (like Refresh).
 */
export function RetryFailed({ error, lang, storeId }: { error: unknown; lang: Locale; storeId?: string }) {
  if (!canRetry(error)) return null;
  const throttled = failureCacheKind(codeOf(error)) === "throttled";
  return (
    <RetryButton
      label={common[lang].errorRetry}
      pendingLabel={statusMessages[lang].retrying}
      storeId={throttled ? undefined : storeId}
      waitMs={throttled ? THROTTLED_RETRY_MS : 0}
    />
  );
}

/**
 * Banner for a failed data load inside a card/table, with "Try again" when retrying can help.
 * Pass `storeId` so a non-throttled failure (cached 30 s) can be retried at once.
 */
export function DataError({ error, lang, storeId }: { error: unknown; lang: Locale; storeId?: string }) {
  return (
    <div className="p-4">
      <Banner tone="critical" title={common[lang].errorTitle}>
        <p>{errorMessage(error, lang)}</p>
        {canRetry(error) ? (
          <div className="mt-2">
            <RetryFailed error={error} lang={lang} storeId={storeId} />
          </div>
        ) : null}
      </Banner>
    </div>
  );
}

/** Inline banner for a soft feature that is unavailable (missing scope, Payments inactive …). */
export function FeatureUnavailable({ title, message }: { title: string; message: string }) {
  return (
    <Banner tone="warning" title={title}>
      {message}
    </Banner>
  );
}
