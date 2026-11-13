import type { Metadata } from "next";
import { Suspense } from "react";
import { ClearFilters, FilterPill, SearchField } from "@/components/client/filters";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { OrderSortMenu } from "@/components/orders/sort-menu";
import { enumLabel } from "@/components/orders/status";
import { TagFilter } from "@/components/orders/tag-filter";
import { StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { hrefWith, ViewTabs } from "@/components/ui/nav";
import { Banner, Card, Page, Skeleton, SkeletonTable } from "@/components/ui/primitives";
import { formatRangeLabel, resolveRange, todayInZone, type RangePreset } from "@/lib/date-range";
import { common } from "@/lib/i18n/messages/common";
import { dates } from "@/lib/i18n/messages/dates";
import { ordersMessages, type OrdersMessages } from "@/lib/i18n/messages/orders";
import {
  buildOrdersSearchQuery,
  countOrders,
  hasActiveFilters,
  listOrders,
  ORDER_FILTER_PARAMS,
  ORDER_VIEWS,
  parseOrderFilters,
  PAYMENT_FILTERS,
  RETURN_FILTERS,
  RISK_FILTERS,
  SORT_DEFAULT_DIR,
  SORT_FIELDS,
  type ListOrdersArgs,
  type SortField,
} from "@/lib/shopify/orders";
import type { DataResult } from "@/lib/shopify/result";
import { loadStoreContext } from "@/lib/store-context";
import { OrderMetricsBar, OrderMetricsSkeleton } from "./order-metrics";
import { OrdersTable } from "./orders-table";

/**
 * Orders index (like Shopify admin → Orders).
 *
 * URL params:
 *   view=unfulfilled|unpaid|open|archived      Shopify's default views (absent = All)
 *   q=<free text>                              order number, customer, email, product, SKU, tag … (field:value terms allowed)
 *   payment=paid|pending|authorized|partially_paid|partially_refunded|refunded|voided|expired|unpaid   (repeatable)
 *   fulfillment=unfulfilled|partial|fulfilled|scheduled|on_hold|request_declined                      (repeatable)
 *   status=open|archived|canceled                                                                     (repeatable)
 *   delivery=shipping|local|pickup|pickup_point|retail|none                                           (repeatable)
 *   return=return_requested|in_progress|inspection_complete|returned|return_failed|no_return          (repeatable)
 *   channel=web|pos|shopify_draft_order        source_name                                           (repeatable)
 *   risk=high|medium|low|none|pending                                                                 (repeatable)
 *   tag=<tag>                                  repeatable, AND-ed
 *   range=<preset>|custom&from=&to=            created_at in the shop timezone (absent = all time)
 *   sort=created_at|number|updated_at|customer|total|items|payment|fulfillment|destination  &dir=asc|desc
 *   after=<cursor> | before=<cursor>           cursor pagination (50 per page)
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/orders">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => ordersMessages[l].title) };
}

export default function OrdersPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/orders">) {
  return (
    <Suspense fallback={<OrdersPageSkeleton />}>
      <OrdersView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const DATE_PRESETS: readonly RangePreset[] = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "last_365_days",
  "last_week",
  "last_month",
  "month_to_date",
  "year_to_date",
];

const SORT_DIR_LABELS: Record<SortField, "date" | "number" | "text"> = {
  created_at: "date",
  updated_at: "date",
  number: "number",
  total: "number",
  items: "number",
  customer: "text",
  destination: "text",
  payment: "text",
  fulfillment: "text",
};

async function OrdersView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/orders">, "params" | "searchParams">) {
  const { lang: rawLang, store } = await params;
  const sp = await searchParams;
  const ctx = await loadStoreContext(rawLang, store);
  const { lang } = ctx;
  const t = ordersMessages[lang];
  const c = common[lang];
  const status = ctx.status;
  if (!status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;

  const filters = parseOrderFilters(sp);
  const now = new Date();
  const today = todayInZone(ctx.timeZone, now);
  const range = filters.range ? resolveRange(filters.range, ctx.timeZone, now, { range: "last_30_days", compare: "none" }) : null;
  const query = buildOrdersSearchQuery(filters, range);
  const filtered = hasActiveFilters(filters);
  const path = `${ctx.base}/orders`;
  const features = status.features;

  const viewLabels = { all: t.viewAll, unfulfilled: t.viewUnfulfilled, unpaid: t.viewUnpaid, open: t.viewOpen, archived: t.viewArchived };
  const tabs = ORDER_VIEWS.map((v) => ({
    label: viewLabels[v],
    href: hrefWith(path, sp, { view: v === "all" ? null : v, after: null, before: null }),
    active: filters.view === v,
  }));

  const sortFields = (Object.keys(SORT_FIELDS) as SortField[]).map((f) => {
    const kind = SORT_DIR_LABELS[f];
    return {
      value: f,
      label: t[`sort_${f}`],
      asc: kind === "date" ? t.sortOldest : kind === "number" ? t.sortLowHigh : t.sortAZ,
      desc: kind === "date" ? t.sortNewest : kind === "number" ? t.sortHighLow : t.sortZA,
      defaultDir: SORT_DEFAULT_DIR[f],
    };
  });

  // Start list + count NOW (in parallel with the metrics strip below); each streams in its own boundary.
  const listArgs: ListOrdersArgs = {
    query,
    sort: filters.sort,
    dir: filters.dir,
    after: filters.after,
    before: filters.before,
    withCustomer: features.customers,
  };
  const list = settled(listOrders(ctx.storeId, listArgs));
  const count = settled(countOrders(ctx.storeId, query));

  const metricsRange = range ? { from: range.from, to: range.to } : { from: today, to: today };
  const metricsLabel = !range ? t.metricToday : range.preset === "custom" ? formatRangeLabel(range.from, range.to, lang) : dates[lang][range.preset];

  return (
    <Page title={t.title} actions={<RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />} wide>
      {!features.allOrders ? (
        <Banner tone="info" title={t.historyBannerTitle}>
          {t.historyBannerBody}
        </Banner>
      ) : null}

      {features.reports ? (
        <Suspense fallback={<OrderMetricsSkeleton />}>
          <OrderMetricsBar
            storeId={ctx.storeId}
            lang={lang}
            from={metricsRange.from}
            to={metricsRange.to}
            today={today}
            rangeLabel={metricsLabel}
          />
        </Suspense>
      ) : null}

      <Card padded={false}>
        <div className="border-b border-line">
          <ViewTabs tabs={tabs} />
        </div>
        <div className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
          <div className="flex items-center gap-2">
            <SearchField value={filters.q} placeholder={t.searchPlaceholder} clearLabel={c.clear} />
            <OrderSortMenu label={t.sortLabel} fields={sortFields} value={filters.sort} dir={filters.dir} />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <DateRangeControl lang={lang} range={range} today={today} allowAll presets={DATE_PRESETS} />
            <FilterPills t={t} filters={filters} clearLabel={c.clear} />
            {filtered ? <ClearFilters params={[...ORDER_FILTER_PARAMS]} label={t.clearAll} /> : null}
          </div>
        </div>
        <PendingArea>
          <Suspense fallback={<SkeletonTable rows={12} cols={9} />}>
            <OrdersTable
              list={list}
              count={count}
              lang={lang}
              timeZone={ctx.timeZone}
              today={today}
              base={ctx.base}
              searchParams={sp}
              filtered={filtered}
              args={listArgs}
            />
          </Suspense>
        </PendingArea>
      </Card>
    </Page>
  );
}

/** Loaders return DataResult; this only guards an unexpected rejection of a promise that may never be awaited. */
function settled<T>(p: Promise<DataResult<T>>): Promise<DataResult<T>> {
  return p.catch((e: unknown) => ({ ok: false, error: { code: "http_error", message: e instanceof Error ? e.message : String(e) } }));
}

function FilterPills({
  t,
  filters,
  clearLabel,
}: {
  t: OrdersMessages;
  filters: ReturnType<typeof parseOrderFilters>;
  clearLabel: string;
}) {
  const payment = PAYMENT_FILTERS.map((v) => ({ value: v, label: enumLabel(t, "fin", v.toUpperCase()) }));
  const fulfillment = [
    { value: "unfulfilled", label: t.optUnfulfilled },
    { value: "partial", label: t.optPartial },
    { value: "fulfilled", label: t.optFulfilled },
    { value: "scheduled", label: t.optScheduled },
    { value: "on_hold", label: t.optOnHold },
    { value: "request_declined", label: t.optRequestDeclined },
  ];
  const statusOptions = [
    { value: "open", label: t.optOpen },
    { value: "archived", label: t.optArchived },
    { value: "canceled", label: t.optCanceled },
  ];
  const delivery = [
    { value: "shipping", label: t.optShipping },
    { value: "local", label: t.optLocalDelivery },
    { value: "pickup", label: t.optPickup },
    { value: "pickup_point", label: t.optPickupPoint },
    { value: "retail", label: t.optRetail },
    { value: "none", label: t.optNoDelivery },
  ];
  const returns = RETURN_FILTERS.map((v) => ({ value: v, label: v === "no_return" ? t.optNoReturn : enumLabel(t, "ret", v.toUpperCase()) }));
  const channels = [
    { value: "web", label: t.channel_web },
    { value: "pos", label: t.channel_pos },
    { value: "shopify_draft_order", label: t.channel_shopify_draft_order },
  ];
  const risk = RISK_FILTERS.map((v) => ({ value: v, label: enumLabel(t, "risk", v.toUpperCase()) }));

  return (
    <>
      <FilterPill label={t.filterPayment} param="payment" options={payment} selected={filters.payment} clearLabel={clearLabel} />
      <FilterPill label={t.filterFulfillment} param="fulfillment" options={fulfillment} selected={filters.fulfillment} clearLabel={clearLabel} />
      <FilterPill label={t.filterStatus} param="status" options={statusOptions} selected={filters.status} clearLabel={clearLabel} />
      <FilterPill label={t.filterDelivery} param="delivery" options={delivery} selected={filters.delivery} clearLabel={clearLabel} />
      <FilterPill label={t.filterReturn} param="return" options={returns} selected={filters.returns} clearLabel={clearLabel} />
      <FilterPill label={t.filterChannel} param="channel" options={channels} selected={filters.channel} clearLabel={clearLabel} />
      <FilterPill label={t.filterRisk} param="risk" options={risk} selected={filters.risk} clearLabel={clearLabel} />
      <TagFilter
        selected={filters.tags}
        labels={{ title: t.filterTag, placeholder: t.tagPlaceholder, add: t.tagAdd, remove: t.tagRemove, clear: clearLabel }}
      />
    </>
  );
}

/** Page-shaped fallback while the session/store context resolves (no params available here). */
function OrdersPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6" aria-busy="true">
      <div className="mb-4 flex h-8 items-center justify-between">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
      <div className="flex flex-col gap-4">
        <OrderMetricsSkeleton />
        <Card padded={false}>
          <div className="flex gap-2 border-b border-line px-3 py-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-4 w-16" />
            ))}
          </div>
          <div className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
            <Skeleton className="h-8 w-full rounded-lg" />
            <div className="flex flex-wrap gap-1.5">
              {Array.from({ length: 7 }, (_, i) => (
                <Skeleton key={i} className="h-7 w-24 rounded-lg" />
              ))}
            </div>
          </div>
          <SkeletonTable rows={12} cols={9} />
        </Card>
      </div>
    </div>
  );
}
