import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import {
  AnalyticsLoadNotice,
  AnalyticsNotices,
  AttributedSalesCard,
  AverageOrderValueCard,
  ConversionBreakdownCard,
  ConversionOverTimeCard,
  CustomersCard,
  DisputeRateTile,
  KpiTile,
  LastRefreshed,
  SalesBreakdownCard,
  SalesByChannelCard,
  SalesByProductCard,
  SalesBySocialCard,
  SessionsByDeviceCard,
  SessionsByLandingPageCard,
  SessionsByLocationCard,
  SessionsByReferrerCard,
  SessionsOverTimeCard,
  TotalSalesOverTimeCard,
  type KpiMetric,
} from "@/components/analytics/cards";
import type { AnalyticsEnv } from "@/components/analytics/format";
import { GranularitySelect } from "@/components/analytics/granularity-select";
import { ChartCardSkeleton, KpiRowSkeleton, KpiSkeleton } from "@/components/analytics/ui";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { FeatureUnavailable, StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { Page, Skeleton } from "@/components/ui/primitives";
import { formatRangeLabel, isValidYmd, rangeParamsFrom, resolveRange, type Granularity } from "@/lib/date-range";
import { formatCalendarDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { analyticsMessages } from "@/lib/i18n/messages/analytics";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import { allowedGranularities, analyticsRange } from "@/lib/shopify/analytics";
import { disputeRateDays } from "@/lib/shopify/overview";
import { loadStoreContext } from "@/lib/store-context";

/**
 * Analytics overview (like Shopify admin → Analytics), powered by ShopifyQL.
 *
 * URL params: ?range=<preset>|custom&from=&to=  ?compare=previous_period|previous_year|previous_year_match_day_of_week|none
 *             ?granularity=hour|day|week|month (optional; defaults to the range's automatic granularity)
 *
 * The page is synchronous (static shell); everything that reads params/cookies streams inside <Suspense>.
 * Each KPI tile and card has its own boundary and its own cached ShopifyQL query, so they stream independently.
 * The queries of one store go through a small queue (lib/shopify/shopifyql.ts), KPI series first; cards that still
 * fail show "—" and one notice above them (AnalyticsLoadNotice) explains it and offers "Try again".
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/analytics">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => analyticsMessages[l].title) };
}

export default function AnalyticsPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/analytics">) {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <AnalyticsView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const KPI_ORDER: KpiMetric[] = ["gross_sales", "returning_customer_rate", "orders_fulfilled", "orders", "sessions", "conversion_rate"];

async function AnalyticsView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/analytics">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = await searchParams;
  const ctx = await loadStoreContext(lang, store);
  const t = analyticsMessages[ctx.lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;
  if (!ctx.status.features.reports) {
    return (
      <Page title={t.title}>
        <FeatureUnavailable title={t.featureTitle} message={statusMessages[ctx.lang].featureReports} />
      </Page>
    );
  }

  const requested = rangeParamsFrom(sp);
  const range = resolveRange(requested, ctx.timeZone, new Date());
  // resolveRange caps a custom range at 3 years (counted back from its end): say so instead of silently showing less
  const requestedFrom =
    range.preset === "custom" && isValidYmd(requested.from) && isValidYmd(requested.to)
      ? requested.from <= requested.to
        ? requested.from
        : requested.to
      : null;
  const clampedFrom = requestedFrom && requestedFrom < range.from ? requestedFrom : null;
  // without read_all_orders Shopify only counts the last 60 days of orders (see disputeRateDays)
  const disputeDays = disputeRateDays(ctx.status.features.allOrders);
  const granularityParam = Array.isArray(sp.granularity) ? sp.granularity[0] : sp.granularity;
  const qr = analyticsRange(range, ctx.timeZone, granularityParam);
  const env: AnalyticsEnv = {
    lang: ctx.lang,
    storeId: ctx.storeId,
    currency: ctx.currency,
    timeZone: ctx.timeZone,
    granularity: qr.granularity,
    rangeLabel: formatRangeLabel(range.from, range.to, ctx.lang),
    compareLabel: range.compareFrom && range.compareTo ? formatRangeLabel(range.compareFrom, range.compareTo, ctx.lang) : null,
    multiDay: range.days > 1,
    today: range.today,
  };
  const granularityLabels: Record<Granularity, string> = { hour: t.hourly, day: t.daily, week: t.weekly, month: t.monthly };
  const props = { env, qr };
  const card = (node: ReactNode, height?: number) => <Suspense fallback={<ChartCardSkeleton height={height} />}>{node}</Suspense>;

  return (
    <Page
      wide
      title={t.title}
      subtitle={
        <Suspense fallback={<span className="text-xs">&nbsp;</span>}>
          <LastRefreshed {...props} />
        </Suspense>
      }
      actions={<RefreshButton storeId={ctx.storeId} label={common[ctx.lang].refresh} pendingLabel={common[ctx.lang].refreshing} />}
    >
      <div className="flex flex-wrap items-center gap-2">
        <DateRangeControl lang={ctx.lang} range={range} today={range.today} withComparison timeZone={ctx.timeZone} />
        <GranularitySelect
          key={qr.granularity}
          value={qr.granularity}
          autoValue={range.granularity}
          label={t.groupBy}
          options={allowedGranularities(range.days, range.granularity).map((v) => ({ value: v, label: granularityLabels[v] }))}
        />
        {clampedFrom ? (
          // last line of the row, also on phones where the store-time label moves to the end (order-last)
          <p className="w-full text-xs text-subdued max-sm:order-last">{fmt(t.rangeClamped, { from: formatCalendarDate(clampedFrom, ctx.lang) })}</p>
        ) : null}
      </div>

      <Suspense fallback={null}>
        <AnalyticsNotices {...props} />
      </Suspense>
      <Suspense fallback={null}>
        <AnalyticsLoadNotice {...props} domain={ctx.store.domain} />
      </Suspense>

      <PendingArea className="flex flex-col gap-4">
        <section aria-label={t.keyMetrics} className="overflow-hidden rounded-[var(--radius-card)] bg-surface p-px shadow-[var(--shadow-card)]">
          <div className="grid grid-cols-2 gap-px overflow-hidden rounded-[11px] bg-line sm:grid-cols-3 xl:grid-cols-6">
            {KPI_ORDER.map((metric) => (
              <Suspense key={metric} fallback={<KpiSkeleton />}>
                <KpiTile {...props} metric={metric} />
              </Suspense>
            ))}
            <Suspense fallback={<KpiRowSkeleton />}>
              <DisputeRateTile env={env} days={disputeDays} />
            </Suspense>
          </div>
        </section>

        {/*
          Two columns from lg. Cards keep their own height (items-start) instead of stretching to the row's
          tallest card, so a short list never ends in a block of empty white. Within each topic (sales, then
          sessions) cards are paired by similar height: charts with charts, short lists with short lists (the
          product list is capped at 8 + "Other" to match the 10-row attribution table next to it). One DOM order
          on purpose: two independent columns would line up better but put every right-hand card after all the
          left-hand ones on phones.
        */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
          {card(<TotalSalesOverTimeCard {...props} />)}
          {card(<SalesBreakdownCard {...props} />)}
          {card(<AverageOrderValueCard {...props} />)}
          {card(<CustomersCard {...props} />)}
          {card(<SalesByChannelCard {...props} />, 220)}
          {card(<SalesBySocialCard {...props} />, 220)}
          {card(<SalesByProductCard {...props} />, 320)}
          {card(<AttributedSalesCard {...props} />, 220)}
          {card(<SessionsOverTimeCard {...props} />)}
          {card(<ConversionOverTimeCard {...props} />)}
          {card(<ConversionBreakdownCard {...props} />, 220)}
          {card(<SessionsByDeviceCard {...props} />, 180)}
          {card(<SessionsByLocationCard {...props} />, 320)}
          {card(<SessionsByReferrerCard {...props} />, 320)}
          <div className="min-w-0 lg:col-span-2">{card(<SessionsByLandingPageCard {...props} />, 320)}</div>
        </div>
      </PendingArea>
    </Page>
  );
}

function AnalyticsSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6" aria-busy="true">
      <Skeleton className="mb-2 h-6 w-32" />
      <Skeleton className="mb-5 h-3 w-40" />
      <div className="mb-4 flex gap-2">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="h-8 w-52" />
      </div>
      <div className="mb-4 grid grid-cols-2 gap-px overflow-hidden rounded-[var(--radius-card)] bg-line shadow-[var(--shadow-card)] sm:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <KpiSkeleton key={i} />
        ))}
        <KpiRowSkeleton />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 4 }, (_, i) => (
          <ChartCardSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}
