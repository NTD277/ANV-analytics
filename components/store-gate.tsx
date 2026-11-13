import Link from "next/link";
import type { ReactNode } from "react";
import { Banner, Page } from "@/components/ui/primitives";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import type { StoreStatus } from "@/lib/shopify/status";
import type { StoreContext } from "@/lib/store-context";

type FailedStatus = Extract<StoreStatus, { ok: false }>;

export function statusExplanation(status: FailedStatus, lang: Locale): string {
  const t = statusMessages[lang];
  const known = (t as Record<string, string>)[status.code];
  return known ?? fmt(t.generic, { message: status.message });
}

/** Full-page explanation shown instead of a store page when the store isn't eligible. */
export function StoreNotReady({ ctx, title }: { ctx: StoreContext; title: string }) {
  if (ctx.status.ok) return null;
  const t = common[ctx.lang];
  return (
    <Page title={title} subtitle={ctx.name}>
      <Banner tone="critical" title={t.storeNotEligible}>
        <p>{statusExplanation(ctx.status, ctx.lang)}</p>
        <p className="mt-2">
          <Link href={`/${ctx.lang}/connect?domain=${encodeURIComponent(ctx.store.domain)}`} className="font-medium text-accent hover:underline">
            {statusMessages[ctx.lang].howToFix} →
          </Link>
        </p>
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

/** Banner for a failed data load inside a card/table. */
export function DataError({ error, lang }: { error: unknown; lang: Locale }) {
  return (
    <div className="p-4">
      <Banner tone="critical" title={common[lang].errorTitle}>
        {errorMessage(error, lang)}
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
