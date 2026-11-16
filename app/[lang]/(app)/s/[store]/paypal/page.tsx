import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { one, type SP } from "@/components/payouts/params";
import { FiltersSkeleton, PageSkeleton, StatsSkeleton } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, Page, SkeletonTable } from "@/components/ui/primitives";
import { rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { parsePaypalView } from "@/lib/paypal/attribution";
import { isDemoStore } from "@/lib/shopify/demo";
import { loadStoreContext } from "@/lib/store-context";
import { listStores } from "@/lib/stores/repository";
import { PaypalActivity, PaypalBalancesCard, PaypalSetupCard, PaypalStoreSplit, PaypalWithdrawalsCard } from "./account-section";
import { PaypalExportAction, PaypalExportActionSkeleton } from "./export-action";

/**
 * PayPal: the PayPal account via PayPal's REST Reporting API (balances, withdrawals, activity).
 * The "PayPal payments in Shopify orders" section (./shopify-section.tsx) is hidden at the user's request (2026-11-16);
 * its components are kept, so it can come back by rendering ShopifyPaypalTotals / ShopifyPaypalTable again.
 * URL: ?range=…|from/to (default last_30_days) &event=withdrawal… &page=N (PayPal table)
 *      &view=account (a PayPal account shared by several stores: every transaction, not only this store's)
 * Export all stores / Export to Sheets / Export (./export-action.tsx) → ./export, ./sheet, /[lang]/export-sheets.
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/paypal">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => paypalMessages[l].title) };
}

export default function PaypalPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/paypal">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={5}>
          <StatsSkeleton count={2} />
          <Card padded={false}>
            <FiltersSkeleton />
            <SkeletonTable rows={10} cols={8} />
          </Card>
        </PageSkeleton>
      }
    >
      <PaypalView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function PaypalView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/paypal">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;

  const now = new Date();
  const today = todayInZone(ctx.timeZone, now);
  const range = resolveRange(rangeParamsFrom(sp), ctx.timeZone, now, { range: "last_30_days", compare: "none" });
  // one PayPal account for several stores: this store's transactions only, unless ?view=account
  const shared = ctx.store.paypalSharedWith;
  const storeView = parsePaypalView(one(sp.view)) === "store";
  const sharedNames = shared
    ? await listStores().then((all) => shared.map((id) => all.find((s) => s.id === id)?.label ?? id).sort((a, b) => a.localeCompare(b)))
    : [];

  return (
    <Page
      title={t.title}
      subtitle={ctx.name}
      actions={
        <>
          <DateRangeControl lang={ctx.lang} range={range} today={today} />
          <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
          {/* exports need the PayPal API; the demo store's fixtures never go to the real spreadsheet */}
          {ctx.store.hasPayPal && !isDemoStore(ctx.store) ? (
            <Suspense fallback={<PaypalExportActionSkeleton lang={ctx.lang} />}>
              <PaypalExportAction ctx={ctx} sp={sp} range={range} today={today} />
            </Suspense>
          ) : null}
        </>
      }
    >
      <PendingArea className="flex flex-col gap-6">
        <Section
          id="pp-account"
          title={t.sectionAccount}
          hint={`${t.sectionAccountHint} ${t.latency}`}
          badge={
            <>
              {ctx.store.paypalEmail ? (
                // SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL: PayPal's API doesn't return the account's own email
                <span className="min-w-0 truncate text-[13px] font-normal text-subdued">
                  <span className="sr-only">, {t.accountEmail}: </span>
                  {ctx.store.paypalEmail}
                </span>
              ) : null}
              {ctx.store.hasPayPal && ctx.store.paypalSandbox ? <Badge tone="warning">{t.sandbox}</Badge> : null}
            </>
          }
        >
          {ctx.store.hasPayPal ? (
            <>
              {shared ? (
                <Banner tone="info" title={fmt(t.sharedTitle, { count: shared.length })}>
                  <p>{fmt(storeView ? t.sharedStoreView : t.sharedAccountView, { store: ctx.name, stores: sharedNames.join(", ") })}</p>
                  {storeView && !ctx.status.features.allOrders ? <p className="mt-1">{t.sharedHistory}</p> : null}
                  <Link
                    href={hrefWith(`${ctx.base}/paypal`, sp, { view: storeView ? "account" : null, page: null })}
                    className="mt-1 inline-block font-medium text-accent hover:underline"
                  >
                    {storeView ? t.viewAccount : fmt(t.viewStore, { store: ctx.name })} →
                  </Link>
                </Banner>
              ) : null}
              <div className={storeView && shared ? "grid gap-4" : "grid gap-4 md:grid-cols-2"}>
                <Suspense fallback={<StatsSkeleton count={2} />}>
                  <PaypalBalancesCard ctx={ctx} />
                </Suspense>
                {/* withdrawals belong to the account, not to one of the stores sharing it */}
                {storeView && shared ? null : (
                  <Suspense fallback={<StatsSkeleton count={2} />}>
                    <PaypalWithdrawalsCard ctx={ctx} range={range} />
                  </Suspense>
                )}
              </div>
              {shared ? (
                <Suspense
                  fallback={
                    <Card padded={false}>
                      <SkeletonTable rows={Math.min(shared.length, 6)} cols={7} />
                    </Card>
                  }
                >
                  <PaypalStoreSplit ctx={ctx} sp={sp} range={range} />
                </Suspense>
              ) : null}
              <Suspense
                fallback={
                  <>
                    <StatsSkeleton count={4} />
                    <Card padded={false}>
                      <FiltersSkeleton />
                      <SkeletonTable rows={10} cols={8} />
                    </Card>
                  </>
                }
              >
                <PaypalActivity ctx={ctx} sp={sp} range={range} />
              </Suspense>
            </>
          ) : (
            <PaypalSetupCard ctx={ctx} />
          )}
        </Section>
      </PendingArea>
    </Page>
  );
}

function Section({ id, title, hint, badge, children }: { id: string; title: string; hint: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <div>
        <h2 id={id} className="flex items-center gap-2 text-base leading-6 font-semibold text-ink">
          {title}
          {badge}
        </h2>
        <p className="text-subdued">{hint}</p>
      </div>
      {children}
    </section>
  );
}
