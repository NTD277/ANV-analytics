import Link from "next/link";
import type { ReactNode } from "react";
import { DataError, FeatureUnavailable } from "@/components/store-gate";
import { Banner } from "@/components/ui/primitives";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import type { StoreContext } from "@/lib/store-context";

function InactiveBanner({ ctx }: { ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  return (
    <Banner tone="info" title={t.inactiveTitle}>
      <p>{t.inactiveBody}</p>
      <p className="mt-2">
        <Link href={`${ctx.base}/paypal`} className="font-medium text-accent hover:underline">
          {t.openPaypal} →
        </Link>
      </p>
    </Banner>
  );
}

/**
 * Explains why Shopify Payments data can't be shown (missing scopes / Payments not active), or null when it can.
 * Uses the cached store status, so it costs nothing.
 */
export function paymentsGate(ctx: StoreContext): ReactNode | null {
  if (!ctx.status.ok) return null;
  const t = payoutsMessages[ctx.lang];
  if (!ctx.status.features.paymentsScopes) return <FeatureUnavailable title={t.scopesTitle} message={t.scopesBody} />;
  if (!ctx.status.paymentsActivated) return <InactiveBanner ctx={ctx} />;
  return null;
}

/** Data error inside a payouts card; "no account" / "access denied" get the same explanations as the gate. */
export function PaymentsDataError({ error, ctx }: { error: { code: string; message: string }; ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  if (error.code === "no_payments_account") {
    return (
      <div className="p-4">
        <InactiveBanner ctx={ctx} />
      </div>
    );
  }
  if (error.code === "access_denied") {
    return (
      <div className="p-4">
        <FeatureUnavailable title={t.scopesTitle} message={`${t.scopesBody} — Shopify: “${error.message}”`} />
      </div>
    );
  }
  return <DataError error={error} lang={ctx.lang} storeId={ctx.storeId} />;
}
