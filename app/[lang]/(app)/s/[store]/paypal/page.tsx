import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import type { SP } from "@/components/payouts/params";
import { FiltersSkeleton, PageSkeleton, StatsSkeleton } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { Badge, Banner, Card, Page, Skeleton, SkeletonTable } from "@/components/ui/primitives";
import { rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { loadStoreContext } from "@/lib/store-context";
import { PaypalActivity, PaypalBalancesCard, PaypalSetupCard, PaypalWithdrawalsCard } from "./account-section";
import { ShopifyPaypalTable, ShopifyPaypalTotals } from "./shopify-section";

/**
 * PayPal: (a) PayPal payments recorded on Shopify orders, (b) the PayPal account via PayPal's REST Reporting API.
 * URL: ?range=…|from/to (default last_30_days) &after|before (Shopify orders) &event=withdrawal… &page=N (PayPal table)
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/paypal">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => paypalMessages[l].title) };
}

export default function PaypalPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/paypal">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={2}>
          <Skeleton className="h-16 w-full rounded-xl" />
          <StatsSkeleton count={4} />
          <Card padded={false}>
            <SkeletonTable rows={6} cols={6} />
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
  const reports = ctx.status.features.reports;

  return (
    <Page
      title={t.title}
      subtitle={ctx.name}
      actions={
        <>
          <DateRangeControl lang={ctx.lang} range={range} today={today} />
          <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
        </>
      }
    >
      <PendingArea className="flex flex-col gap-6">
        <Banner tone="info" title={t.introTitle}>
          <ul className="mt-1 flex list-disc flex-col gap-1 pl-5">
            <li>{t.introShopify}</li>
            <li>{t.introAccount}</li>
          </ul>
        </Banner>

        <Section id="pp-shopify" title={t.sectionShopify} hint={t.sectionShopifyHint}>
          {reports ? (
            <Suspense fallback={<StatsSkeleton count={4} />}>
              <ShopifyPaypalTotals ctx={ctx} range={range} />
            </Suspense>
          ) : null}
          <Card padded={false}>
            <Suspense fallback={<SkeletonTable rows={6} cols={6} />}>
              <ShopifyPaypalTable ctx={ctx} sp={sp} range={range} showPageTotals={!reports} />
            </Suspense>
          </Card>
          <ul className="flex flex-col gap-1 text-xs text-subdued">
            <li>{t.noFeesNote}</li>
            <li>{t.walletNote}</li>
          </ul>
        </Section>

        <Section
          id="pp-account"
          title={t.sectionAccount}
          hint={`${t.sectionAccountHint} ${t.latency}`}
          badge={ctx.store.hasPayPal && ctx.store.paypalSandbox ? <Badge tone="warning">{t.sandbox}</Badge> : null}
        >
          {ctx.store.hasPayPal ? (
            <>
              <div className="grid gap-4 md:grid-cols-2">
                <Suspense fallback={<StatsSkeleton count={2} />}>
                  <PaypalBalancesCard ctx={ctx} />
                </Suspense>
                <Suspense fallback={<StatsSkeleton count={2} />}>
                  <PaypalWithdrawalsCard ctx={ctx} range={range} />
                </Suspense>
              </div>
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
