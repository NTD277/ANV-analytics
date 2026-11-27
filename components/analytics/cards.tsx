import { Sparkline } from "@/components/charts/bars";
import { UpdatedAt } from "@/components/client/updated-at";
import { canRetry, errorMessage, RetryFailed, StatusRemedy } from "@/components/store-gate";
import { Badge, Banner, cx } from "@/components/ui/primitives";
import { formatCalendarDate, formatNumber, formatPercent } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { analyticsMessages } from "@/lib/i18n/messages/analytics";
import { addDays } from "@/lib/date-range";
import {
  getAttributedSales,
  getFulfillmentSeries,
  getSalesBreakdown,
  getSalesByChannel,
  getSalesByProduct,
  getSalesBySocialReferrer,
  getSalesSeries,
  getSessionsByCountry,
  getSessionsByDevice,
  getSessionsByLandingPage,
  getSessionsByReferrer,
  getSessionsSeries,
  type BreakdownData,
  type BreakdownRow,
  type MetricSeries,
  type QlRangeArgs,
  type SeriesData,
} from "@/lib/shopify/analytics";
import { failureCacheKind } from "@/lib/shopify/error-codes";
import { DISPUTE_RATE_AMBER, DISPUTE_RATE_RED, disputeRateTone, loadStoreAttention, type StoreAttention } from "@/lib/shopify/overview";
import type { DataResult } from "@/lib/shopify/result";
import {
  brandName,
  bucketAxisLabel,
  bucketTooltipLabel,
  deviceLabel,
  formatTick,
  formatValue,
  sourceLabel,
  type AnalyticsEnv,
  type ValueKind,
} from "./format";
import { TrendChart, type TrendSeries } from "./trend-chart";
import { AnalyticsCard, BarsLegend, CardError, Change, EmptyCardBody, KPI_ROW, KPI_TILE, MetricTitle, RankedBars, type RankedRow } from "./ui";

/**
 * Analytics cards — async server components, each awaiting ONE cached ShopifyQL function and wrapped
 * in its own <Suspense> by the page so they stream independently. Cards that share a query
 * (KPI tiles, series charts, notices) get the same React.cache'd promise.
 */

export type CardProps = { env: AnalyticsEnv; qr: QlRangeArgs };

const C1 = "var(--color-chart-1)";
const C1_SOFT = "var(--color-chart-1-soft)";
const C3 = "var(--color-chart-3)";

/**
 * Loaders RETURN failures as DataResult (with the Shopify error code + message, see lib/shopify/analytics).
 * The catch only guards against an unexpected throw so one card can never take the page down.
 */
async function attempt<T>(p: Promise<DataResult<T>>): Promise<DataResult<T>> {
  try {
    return await p;
  } catch (e) {
    return { ok: false, error: { code: "http_error", message: e instanceof Error ? e.message : String(e) } };
  }
}

const relChange = (cur: number | null | undefined, prev: number | null | undefined) =>
  cur == null || prev == null || prev === 0 ? null : (cur - prev) / Math.abs(prev);

/* ------------------------------------------------------------------ shared chart builder */

function seriesChart({
  data,
  metric,
  kind,
  env,
  title,
  extra = [],
}: {
  data: SeriesData;
  metric: string;
  kind: ValueKind;
  env: AnalyticsEnv;
  title: string;
  extra?: TrendSeries[];
}) {
  const t = analyticsMessages[env.lang];
  const m = data.metrics[metric];
  const g = { ...env, granularity: data.granularity };
  const series: TrendSeries[] = [
    { label: env.rangeLabel, values: m.values, color: C1, area: true, pointTitles: data.buckets.map((b) => bucketTooltipLabel(b, g)) },
  ];
  if (m.comparison && env.compareLabel) {
    series.push({
      label: env.compareLabel,
      values: m.comparison,
      color: C1_SOFT,
      dashed: true,
      pointTitles: (data.comparisonBuckets ?? []).map((b) => bucketTooltipLabel(b, g)),
    });
  }
  return (
    <TrendChart
      series={[...series, ...extra]}
      xLabels={data.buckets.map((b) => bucketAxisLabel(b, g))}
      formatTick={(n) => formatTick(kind, n, env)}
      formatValue={(n) => formatValue(kind, n, env)}
      ariaLabel={fmt(t.chartLabel, { title, range: env.rangeLabel })}
    />
  );
}

async function SeriesCard({
  env,
  load,
  metric,
  kind,
  title,
  info,
}: {
  env: AnalyticsEnv;
  load: Promise<DataResult<SeriesData>>;
  metric: string;
  kind: ValueKind;
  title: string;
  info: string;
}) {
  const res = await attempt(load);
  if (!res.ok) return <CardError title={title} info={info} error={res.error} lang={env.lang} />;
  const m = res.data.metrics[metric];
  return (
    <AnalyticsCard lang={env.lang}
      title={title}
      info={info}
      headline={formatValue(kind, m.total, env)}
      change={<Change change={m.change} value={m.total} previous={m.comparisonTotal} lang={env.lang} hidden={!env.compareLabel} />}
    >
      {seriesChart({ data: res.data, metric, kind, env, title })}
    </AnalyticsCard>
  );
}

/* ------------------------------------------------------------------ header bits */

/**
 * "Làm mới lần cuối: 3 phút trước", from when the sales series was fetched from Shopify (its cache fill), not the
 * render clock; a tap shows the absolute time and the store's zone.
 */
export async function LastRefreshed({ env, qr }: CardProps) {
  const res = await attempt(getSalesSeries(env.storeId, qr));
  if (!res.ok) return null;
  return (
    <span className="text-xs">
      <UpdatedAt at={res.data.fetchedAt} lang={env.lang} timeZone={env.timeZone} template={analyticsMessages[env.lang].lastRefreshed} />
    </span>
  );
}

/**
 * Every loader of the page, in page order: the three series behind the KPI tiles first, then the cards top to
 * bottom. Same React.cache'd promises the cards await, so nothing is fetched twice. The order matters: this
 * component renders above the cards, so its calls are the ones that line up in the store's ShopifyQL queue.
 */
function allLoads(env: AnalyticsEnv, qr: QlRangeArgs): Promise<DataResult<unknown>>[] {
  const id = env.storeId;
  return [
    getSalesSeries(id, qr),
    getFulfillmentSeries(id, qr),
    getSessionsSeries(id, qr),
    getSalesBreakdown(id, qr),
    getSalesByChannel(id, qr),
    getSalesBySocialReferrer(id, qr),
    getSalesByProduct(id, qr),
    getAttributedSales(id, qr),
    getSessionsByDevice(id, qr),
    getSessionsByCountry(id, qr),
    getSessionsByReferrer(id, qr),
    getSessionsByLandingPage(id, qr),
  ].map((p) => attempt<unknown>(p));
}

/**
 * One notice for all the cards that failed (they only show "—" and the reason), with the way out: "Try again" when
 * waiting can help — after a throttle it waits out the 5 s the failure stays cached, then reloads only the missing
 * cards; other transient failures expire the store's cache first — or the Connect / Shopify admin link when it can't.
 * Renders once every query has settled, so it never shows for a card that is merely slow.
 */
export async function AnalyticsLoadNotice({ env, qr, domain }: CardProps & { domain: string }) {
  const t = analyticsMessages[env.lang];
  const results = await Promise.all(allLoads(env, qr));
  const failed = results.flatMap((r) => (r.ok ? [] : [r.error]));
  if (!failed.length) return null;
  const retryable = failed.filter((e) => canRetry(e));
  const throttledOnly = failed.every((e) => failureCacheKind(e.code) === "throttled");
  // a non-throttled failure stays cached 30 s: retry with it so the button expires the store's cache first
  const retryWith = retryable.find((e) => failureCacheKind(e.code) !== "throttled") ?? retryable[0];
  return (
    <Banner tone="warning" title={throttledOnly ? t.loadThrottledTitle : t.loadFailedTitle}>
      <p>{throttledOnly ? t.loadThrottledBody : t.loadFailedBody}</p>
      {retryWith ? (
        <div className="mt-2">
          <RetryFailed error={retryWith} lang={env.lang} storeId={env.storeId} />
        </div>
      ) : (
        <StatusRemedy lang={env.lang} code={failed[0].code} storeId={env.storeId} domain={domain} className="mt-2" />
      )}
    </Banner>
  );
}

/** ShopifyQL parseWarnings (e.g. the sessions migration notice), deduped, as info banners. */
export async function AnalyticsNotices({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const results = await Promise.all([attempt(getSessionsSeries(env.storeId, qr)), attempt(getSalesSeries(env.storeId, qr))]);
  const warnings = [...new Set(results.flatMap((r) => (r.ok ? r.data.warnings : [])))].filter((w) => !w.startsWith("Attribution Dimension Recommended"));
  if (!warnings.length) return null;
  return (
    <div className="flex flex-col gap-2">
      {warnings.map((w) =>
        w.startsWith("Sessions Migration Calculation Changed") ? (
          <Banner key={w} tone="info" title={t.sessionsMigrationTitle}>
            {env.lang === "en" ? w.replace(/^Sessions Migration Calculation Changed:\s*/, "") : t.sessionsMigrationBody}
          </Banner>
        ) : (
          <Banner key={w} tone="info" title={t.shopifyNotice}>
            {w}
          </Banner>
        ),
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ KPI tiles */

export type KpiMetric = "gross_sales" | "returning_customer_rate" | "orders_fulfilled" | "orders" | "sessions" | "conversion_rate";

const KPI: Record<KpiMetric, { source: "sales" | "fulfillments" | "sessions"; kind: ValueKind; label: "grossSales" | "returningCustomerRate" | "ordersFulfilled" | "orders" | "sessions" | "conversionRate" }> = {
  gross_sales: { source: "sales", kind: "money", label: "grossSales" },
  returning_customer_rate: { source: "sales", kind: "percent", label: "returningCustomerRate" },
  orders_fulfilled: { source: "fulfillments", kind: "number", label: "ordersFulfilled" },
  orders: { source: "sales", kind: "number", label: "orders" },
  sessions: { source: "sessions", kind: "number", label: "sessions" },
  conversion_rate: { source: "sessions", kind: "percent", label: "conversionRate" },
};

export async function KpiTile({ env, qr, metric }: CardProps & { metric: KpiMetric }) {
  const t = analyticsMessages[env.lang];
  const spec = KPI[metric];
  const load = spec.source === "sales" ? getSalesSeries : spec.source === "sessions" ? getSessionsSeries : getFulfillmentSeries;
  const res = await attempt(load(env.storeId, qr));
  const m = res.ok ? res.data.metrics[metric] : null;
  // Three rows (title / value / sparkline) on the KPI grid's subgrid (see KPI_TILE), so a title that wraps in
  // one tile keeps the other tiles in that row lined up: every value starts at the top of the shared value row
  // (one baseline), every sparkline ends at its bottom. The change always has its own line under the value: inline,
  // it wrapped under a long value ("240.259,86 US$") in one tile only, and that tile's sparkline then sat lower.
  return (
    <div className={KPI_TILE}>
      <MetricTitle info={t[`${spec.label}Info`]} lang={env.lang}>
        {t[spec.label]}
      </MetricTitle>
      {m ? (
        <>
          <div className="flex min-w-0 flex-col items-start">
            <span className="text-lg leading-7 font-semibold text-ink tnum">{formatValue(spec.kind, m.total, env)}</span>
            <Change
              change={m.change}
              value={m.total}
              previous={m.comparisonTotal}
              lang={env.lang}
              hidden={!env.compareLabel}
              detail={
                <>
                  {fmt(t.previousValue, { value: formatValue(spec.kind, m.comparisonTotal, env) })}
                  <br />
                  <span className="text-subdued">{env.compareLabel}</span>
                </>
              }
            />
          </div>
          <div className="self-end pt-1">
            <Sparkline values={m.values.map((v) => v ?? 0)} comparison={m.comparison?.map((v) => v ?? 0)} width={140} height={36} />
          </div>
        </>
      ) : (
        <>
          <span className="text-lg leading-7 font-semibold text-faint">—</span>
          <p className="line-clamp-2 text-xs text-negative">{res.ok ? t.noData : errorMessage(res.error, env.lang)}</p>
        </>
      )}
    </div>
  );
}

/**
 * "Tỷ lệ tranh chấp 90 ngày": orders with a chargeback (any status) / all orders, created in the last `days` days (60
 * without read_all_orders, see disputeRateDays). Amber from DISPUTE_RATE_AMBER, red from DISPUTE_RATE_RED — the ratio
 * card networks and Shopify Payments act on, which a count of open disputes hides. It reads home's "Cần xử lý" counts
 * (loadStoreAttention): one request and one cache entry for both pages, so they never show different rates. A
 * full-width row under the tiles (KPI_ROW): it has its own fixed window instead of the page's date range, and a 7th
 * tile would leave holes in the 2 / 3 / 6-column grid. Its own Suspense; a failure only empties this row.
 */
export async function DisputeRateTile({ env, days }: { env: AnalyticsEnv; days: number }) {
  const t = analyticsMessages[env.lang];
  // null = store not ready, which never gets here (the page shows StoreNotReady instead): render nothing then
  const res = await attempt(loadStoreAttention(env.storeId).then((r): DataResult<StoreAttention | null> => r ?? { ok: true, data: null }));
  if (res.ok && !res.data) return null;
  const d = res.ok ? res.data : null;
  const rateDays = d?.rateDays ?? days;
  const title = fmt(t.disputeRate, { days: rateDays });
  const info = fmt(t.disputeRateInfo, {
    days: rateDays,
    warn: formatPercent(DISPUTE_RATE_AMBER, env.lang, 1),
    high: formatPercent(DISPUTE_RATE_RED, env.lang, 0),
  });
  const rate = d?.disputeRate ?? null;
  const tone = disputeRateTone(rate);
  return (
    <div className={KPI_ROW}>
      <MetricTitle info={info} lang={env.lang}>
        {title}
      </MetricTitle>
      {d && rate != null ? (
        <>
          <span className="text-lg leading-7 font-semibold text-ink tnum">{formatPercent(rate, env.lang, 2)}</span>
          {tone ? <Badge tone={tone}>{tone === "critical" ? t.disputeHigh : t.disputeWatch}</Badge> : null}
          <span className="text-xs text-subdued tnum">
            {fmt(t.disputeCounts, {
              disputed: formatNumber(d.disputed, env.lang),
              total: formatNumber(d.recentOrders, env.lang),
              // the window's first day, as getStoreAttention counts it (created on or after its start)
              since: formatCalendarDate(addDays(env.today, -d.rateDays), env.lang),
            })}
          </span>
        </>
      ) : (
        <>
          <span aria-hidden className="text-lg leading-7 font-semibold text-faint">
            —
          </span>
          <span className={cx("text-xs", res.ok ? "text-subdued" : "text-negative")}>
            {res.ok ? fmt(t.disputeNoOrders, { days: rateDays }) : errorMessage(res.error, env.lang)}
          </span>
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ sales */

export function TotalSalesOverTimeCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  return <SeriesCard env={env} load={getSalesSeries(env.storeId, qr)} metric="total_sales" kind="money" title={t.totalSalesOverTime} info={t.totalSalesInfo} />;
}

export function AverageOrderValueCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  return <SeriesCard env={env} load={getSalesSeries(env.storeId, qr)} metric="average_order_value" kind="money" title={t.aovOverTime} info={t.aovInfo} />;
}

const BREAKDOWN_ROWS = [
  { metric: "gross_sales", label: "grossSales", negative: false, strong: false },
  { metric: "discounts", label: "discounts", negative: true, strong: false },
  { metric: "sales_reversals", label: "returns", negative: true, strong: false },
  { metric: "net_sales", label: "netSales", negative: false, strong: true },
  { metric: "shipping_charges", label: "shippingCharges", negative: false, strong: false },
  { metric: "duties", label: "duties", negative: false, strong: false },
  { metric: "additional_fees", label: "additionalFees", negative: false, strong: false },
  { metric: "taxes", label: "taxes", negative: false, strong: false },
  { metric: "total_sales", label: "totalSales", negative: false, strong: true },
] as const;

export async function SalesBreakdownCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSalesBreakdown(env.storeId, qr));
  if (!res.ok) return <CardError title={t.totalSalesBreakdown} info={t.breakdownInfo} error={res.error} lang={env.lang} />;
  const d = res.data;
  // Shopify shows discounts and returns as negative amounts whatever sign the API uses.
  const shown = (v: number | null | undefined, negative: boolean) => (v == null ? null : negative && v !== 0 ? -Math.abs(v) : v);
  const withCompare = Boolean(d.comparison && env.compareLabel);
  return (
    <AnalyticsCard lang={env.lang} title={t.totalSalesBreakdown} info={t.breakdownInfo}>
      <div className="@container relative -mx-4 overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <caption className="sr-only">{`${t.totalSalesBreakdown}, ${env.rangeLabel}`}</caption>
          {/*
            Labels, amounts and changes never wrap; the period headers are what give way in a narrow card:
            they break after the dash onto two lines. The comparison-period column needs ~440px, so it is
            shown by the card's own width (@md = 28rem), not the viewport's: hidden on phones and in the
            narrow 2-column rows next to the sidebar, shown everywhere else. Where it is hidden, each
            comparison amount moves under its current amount as a muted second line (same width, so phone
            rows still fit), the period header gains a matching muted "Comparison" line, and rows align
            to the top so label, amount and change stay on the first line.
            Without a comparison the period column is the last one and takes the card's edge padding.
          */}
          <thead>
            <tr className="text-xs text-subdued">
              <th scope="col" className="pr-2 pb-2 pl-4 text-left font-medium">
                <span className="sr-only">{t.metric}</span>
              </th>
              <th scope="col" className={cx("pb-2 pl-2 text-right font-medium", withCompare ? "pr-2" : "pr-4")}>
                <RangeHeading label={env.rangeLabel} />
                {withCompare ? (
                  // Visual key for the muted second line in the cells below (they carry their own sr text).
                  <span aria-hidden className="block font-normal whitespace-nowrap text-subdued @md:hidden">
                    {t.comparisonColumn}
                  </span>
                ) : null}
              </th>
              {withCompare ? (
                <th scope="col" className="hidden px-2 pb-2 text-right font-medium @md:table-cell">
                  <RangeHeading label={env.compareLabel} />
                </th>
              ) : null}
              {withCompare ? (
                <th scope="col" className="pr-4 pb-2 pl-2 text-right font-medium whitespace-nowrap">
                  {t.change}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {BREAKDOWN_ROWS.map((r) => {
              const prev = withCompare ? formatValue("money", shown(d.comparison?.[r.metric], r.negative), env) : null;
              return (
                <tr key={r.metric} className={cx("border-t border-line align-top", r.strong && "font-semibold")}>
                  <th scope="row" className={cx("py-2 pr-2 pl-4 text-left whitespace-nowrap", r.strong ? "font-semibold text-ink" : "font-normal text-ink")}>
                    {t[r.label]}
                  </th>
                  <td className={cx("py-2 pl-2 text-right whitespace-nowrap tnum", withCompare ? "pr-2" : "pr-4")}>
                    {formatValue("money", shown(d.values[r.metric], r.negative), env)}
                    {prev != null ? (
                      <span className="block text-xs text-subdued @md:hidden">
                        <span aria-hidden>{prev}</span>
                        <span className="sr-only">{fmt(t.previousValue, { value: prev })}</span>
                      </span>
                    ) : null}
                  </td>
                  {prev != null ? (
                    <td className="hidden px-2 py-2 text-right whitespace-nowrap text-subdued tnum @md:table-cell">
                      {prev}
                    </td>
                  ) : null}
                  {withCompare ? (
                    <td className="py-2 pr-4 pl-2 text-right whitespace-nowrap">
                      <Change
                        change={d.change?.[r.metric]}
                        value={d.values[r.metric]}
                        previous={d.comparison?.[r.metric]}
                        lang={env.lang}
                        invert={r.negative}
                      />
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </AnalyticsCard>
  );
}

/**
 * A period label ("Oct 27 – Nov 25, 2026", see formatRangeLabel) as a column header that may only break
 * after the dash, so a narrow column shows two clean lines ("Oct 27 –" / "Nov 25, 2026") rather than
 * splitting a date. Same text as the plain label for screen readers.
 */
function RangeHeading({ label }: { label: string | null }) {
  if (!label) return null;
  const i = label.indexOf(" – ");
  if (i < 0) return <span className="whitespace-nowrap">{label}</span>;
  return (
    <>
      <span className="whitespace-nowrap">{label.slice(0, i + 2)}</span>
      {" "}
      <span className="whitespace-nowrap">{label.slice(i + 3)}</span>
    </>
  );
}

/** Rows for a single-dimension breakdown, with "Other" moved last. */
function rankedRows(
  data: BreakdownData,
  env: AnalyticsEnv,
  opts: {
    dim: string;
    metric: string;
    kind: ValueKind;
    label: (row: BreakdownRow) => string;
    sublabel?: (row: BreakdownRow) => string | undefined;
    share?: boolean;
  },
): RankedRow[] {
  const t = analyticsMessages[env.lang];
  const total = data.totals?.[opts.metric] ?? data.rows.reduce((s, r) => s + (r.values[opts.metric] ?? 0), 0);
  const rows = [...data.rows.filter((r) => !r.other), ...data.rows.filter((r) => r.other)];
  return rows.map((r, i) => {
    const v = r.values[opts.metric] ?? 0;
    return {
      key: `${i}-${r.dims[opts.dim] ?? ""}`,
      label: r.other ? t.other : opts.label(r),
      sublabel: r.other ? undefined : opts.sublabel?.(r),
      value: v,
      valueText: formatValue(opts.kind, v, env),
      comparison: env.compareLabel ? (r.comparison?.[opts.metric] ?? null) : null,
      meta: opts.share && total ? formatPercent(v / total, env.lang, 0) : undefined,
      change: env.compareLabel ? (
        <Change change={r.change?.[opts.metric]} value={r.values[opts.metric]} previous={r.comparison?.[opts.metric]} lang={env.lang} />
      ) : undefined,
      muted: r.other,
    };
  });
}

export async function SalesByChannelCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSalesByChannel(env.storeId, qr));
  if (!res.ok) return <CardError title={t.salesByChannel} info={t.channelInfo} error={res.error} lang={env.lang} />;
  const rows = rankedRows(res.data, env, {
    dim: "sales_channel",
    metric: "total_sales",
    kind: "money",
    label: (r) => r.dims.sales_channel ?? t.none,
    sublabel: (r) => fmt(t.ordersCount, { count: formatValue("number", r.values.orders, env) }),
  });
  return (
    <AnalyticsCard lang={env.lang} title={t.salesByChannel} info={t.channelInfo}>
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function SalesByProductCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSalesByProduct(env.storeId, qr));
  if (!res.ok) return <CardError title={t.salesByProduct} info={t.productInfo} error={res.error} lang={env.lang} />;
  // A null product_title (not the TOP-N remainder) is the part of total sales not tied to a product:
  // on the real store = shipping charges (+ shipping refunds), quantity 0 — label it as such, not "(none)".
  const rows = rankedRows(res.data, env, {
    dim: "product_title",
    metric: "total_sales",
    kind: "money",
    label: (r) => r.dims.product_title ?? t.noProduct,
    sublabel: (r) => (r.dims.product_title ? undefined : t.noProductInfo),
  });
  return (
    <AnalyticsCard lang={env.lang} title={t.salesByProduct} info={t.productInfo}>
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function CustomersCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSalesSeries(env.storeId, qr));
  if (!res.ok) return <CardError title={t.customersOverTime} info={t.customersInfo} error={res.error} lang={env.lang} />;
  const d = res.data;
  const g = { ...env, granularity: d.granularity };
  const titles = d.buckets.map((b) => bucketTooltipLabel(b, g));
  const fresh = d.metrics.new_customers;
  const back = d.metrics.returning_customers;
  const rate = d.metrics.returning_customer_rate;
  const series: TrendSeries[] = [
    { label: t.newCustomers, values: fresh.values, color: C1, pointTitles: titles.map((x) => `${x} · ${t.newCustomers}`) },
    { label: t.returningCustomers, values: back.values, color: C3, pointTitles: titles.map((x) => `${x} · ${t.returningCustomers}`) },
  ];
  const stat = (label: string, value: string, m: MetricSeries) => (
    <div className="min-w-0">
      <p className="line-clamp-2 text-xs text-subdued" title={label}>
        {label}
      </p>
      <p className="flex flex-wrap items-center gap-x-1.5 font-semibold text-ink tnum">
        {value}
        <Change change={m.change} value={m.total} previous={m.comparisonTotal} lang={env.lang} hidden={!env.compareLabel} />
      </p>
    </div>
  );
  return (
    <AnalyticsCard lang={env.lang}
      title={t.customersOverTime}
      info={t.customersInfo}
      headline={formatValue("number", d.metrics.customers.total, env)}
      change={
        <Change
          change={d.metrics.customers.change}
          value={d.metrics.customers.total}
          previous={d.metrics.customers.comparisonTotal}
          lang={env.lang}
          hidden={!env.compareLabel}
        />
      }
    >
      <div className="mb-3 grid grid-cols-3 items-end gap-3">
        {stat(t.newCustomers, formatValue("number", fresh.total, env), fresh)}
        {stat(t.returningCustomers, formatValue("number", back.total, env), back)}
        {stat(t.returningCustomerRate, formatValue("percent", rate.total, env), rate)}
      </div>
      <TrendChart
        series={series}
        xLabels={d.buckets.map((b) => bucketAxisLabel(b, g))}
        formatTick={(n) => formatTick("number", n, env)}
        formatValue={(n) => formatValue("number", n, env)}
        ariaLabel={fmt(t.chartLabel, { title: t.customersOverTime, range: env.rangeLabel })}
        height={180}
      />
    </AnalyticsCard>
  );
}

export async function SalesBySocialCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSalesBySocialReferrer(env.storeId, qr));
  if (!res.ok) return <CardError title={t.salesBySocial} info={t.socialSalesInfo} error={res.error} lang={env.lang} />;
  const rows = rankedRows(res.data, env, {
    dim: "order_referrer_name",
    metric: "total_sales",
    kind: "money",
    label: (r) => (r.dims.order_referrer_name ? brandName(r.dims.order_referrer_name) : sourceLabel(null, env.lang)),
    sublabel: (r) => fmt(t.ordersCount, { count: formatValue("number", r.values.orders, env) }),
  });
  return (
    <AnalyticsCard lang={env.lang}
      title={t.salesBySocial}
      info={t.socialSalesInfo}
      headline={res.data.totals ? formatValue("money", res.data.totals.total_sales, env) : undefined}
      change={
        <Change
          change={res.data.totalChange?.total_sales}
          value={res.data.totals?.total_sales}
          previous={res.data.comparisonTotals?.total_sales}
          lang={env.lang}
          hidden={!env.compareLabel || !res.data.totals}
        />
      }
    >
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function AttributedSalesCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getAttributedSales(env.storeId, qr));
  if (!res.ok) return <CardError title={t.salesAttributed} info={t.attributionInfo} error={res.error} lang={env.lang} />;
  const rows = res.data.rows;
  const N = "net_sales__last_non_direct_click";
  const S = "total_sales__last_non_direct_click";
  const O = "orders__last_non_direct_click";
  const total = rows.reduce((s, r) => s + (r.values[S] ?? 0), 0);
  return (
    <AnalyticsCard lang={env.lang} title={t.salesAttributed} info={t.attributionInfo} headline={formatValue("money", total, env)} aside={t.lastNonDirectClick}>
      {rows.length ? (
        // Four columns need ~420px. Below the card's own @md (28rem: phones, and the narrow 2-column rows next to
        // the sidebar) "Net sales" and "Orders" are hidden and the order count moves under the channel name, like
        // the sales-by-channel card ("Online Store 4.212 đơn hàng"), so no column sits past the card edge unseen.
        <div className="@container relative -mx-4 overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">{`${t.salesAttributed}, ${env.rangeLabel}`}</caption>
            <thead>
              <tr className="text-xs text-subdued">
                <th scope="col" className="px-4 pb-2 text-left font-medium">
                  {t.channel}
                </th>
                <th scope="col" className="px-2 pb-2 text-right font-medium @max-md:hidden">
                  {t.netSales}
                </th>
                <th scope="col" className="pr-2 pb-2 pl-2 text-right font-medium @max-md:pr-4">
                  {t.totalSales}
                </th>
                <th scope="col" className="px-4 pb-2 text-right font-medium @max-md:hidden">
                  {t.orders}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={`${i}-${r.dims.referring_channel ?? ""}`} className="border-t border-line align-top">
                  <th scope="row" className="px-4 py-2 text-left font-normal text-ink">
                    {r.other ? t.other : sourceLabel(r.dims.referring_channel, env.lang)}
                    <span className="block text-xs text-subdued tnum @md:hidden">
                      {fmt(t.ordersCount, { count: formatValue("number", r.values[O], env) })}
                    </span>
                  </th>
                  <td className="px-2 py-2 text-right whitespace-nowrap tnum @max-md:hidden">{formatValue("money", r.values[N], env)}</td>
                  <td className="py-2 pr-2 pl-2 text-right whitespace-nowrap tnum @max-md:pr-4">{formatValue("money", r.values[S], env)}</td>
                  <td className="px-4 py-2 text-right tnum @max-md:hidden">{formatValue("number", r.values[O], env)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyCardBody>{t.noData}</EmptyCardBody>
      )}
    </AnalyticsCard>
  );
}

/* ------------------------------------------------------------------ sessions */

export function SessionsOverTimeCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  return <SeriesCard env={env} load={getSessionsSeries(env.storeId, qr)} metric="sessions" kind="number" title={t.sessionsOverTime} info={t.sessionsInfo} />;
}

export function ConversionOverTimeCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  return (
    <SeriesCard env={env} load={getSessionsSeries(env.storeId, qr)} metric="conversion_rate" kind="percent" title={t.conversionOverTime} info={t.conversionRateInfo} />
  );
}

export async function ConversionBreakdownCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSessionsSeries(env.storeId, qr));
  if (!res.ok) return <CardError title={t.conversionBreakdown} info={t.conversionBreakdownInfo} error={res.error} lang={env.lang} />;
  const m = res.data.metrics;
  const sessions = m.sessions.total;
  const prevSessions = m.sessions.comparisonTotal;
  const steps = [
    { key: "sessions_with_cart_additions", label: t.addedToCart },
    { key: "sessions_that_reached_checkout", label: t.reachedCheckout },
    { key: "sessions_that_completed_checkout", label: t.sessionsConverted },
  ].map((s) => {
    const count = m[s.key].total;
    const prev = m[s.key].comparisonTotal;
    const rate = count != null && sessions ? count / sessions : null;
    const prevRate = prev != null && prevSessions ? prev / prevSessions : null;
    return { ...s, count, rate, prevRate, change: relChange(rate, prevRate) };
  });
  const maxRate = Math.max(1e-9, ...steps.map((s) => s.rate ?? 0));
  return (
    <AnalyticsCard lang={env.lang}
      title={t.conversionBreakdown}
      info={t.conversionBreakdownInfo}
      headline={formatValue("percent", m.conversion_rate.total, env)}
      change={
        <Change
          change={m.conversion_rate.change}
          value={m.conversion_rate.total}
          previous={m.conversion_rate.comparisonTotal}
          lang={env.lang}
          hidden={!env.compareLabel}
        />
      }
    >
      <ol className="flex flex-col">
        <li className="flex items-center justify-between gap-3 border-b border-line py-2.5">
          <span className="text-ink">{t.sessions}</span>
          <span className="flex items-center gap-2">
            <span className="font-medium text-ink tnum">{formatValue("number", sessions, env)}</span>
            <span className="w-14 text-right">
              <Change change={m.sessions.change} value={sessions} previous={prevSessions} lang={env.lang} hidden={!env.compareLabel} />
            </span>
          </span>
        </li>
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-col gap-1.5 border-b border-line py-2.5 last:border-b-0">
            <div className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block truncate text-ink">{s.label}</span>
                <span className="block text-xs text-subdued tnum">
                  {fmt(t.sessionsCount, { count: formatValue("number", s.count, env) })}
                  {i > 0 && steps[i - 1].count
                    ? ` · ${fmt(t.fromPreviousStep, { pct: formatValue("percent", (s.count ?? 0) / (steps[i - 1].count as number), env) })}`
                    : ""}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="font-medium text-ink tnum">{formatValue("percent", s.rate, env)}</span>
                <span className="w-14 text-right">
                  <Change change={s.change} value={s.rate} previous={s.prevRate} lang={env.lang} hidden={!env.compareLabel} />
                </span>
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-sm bg-surface-muted" aria-hidden>
              <div className="h-full rounded-sm bg-chart-1" style={{ width: `${Math.max(0.5, ((s.rate ?? 0) / maxRate) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ol>
    </AnalyticsCard>
  );
}

export async function SessionsByDeviceCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSessionsByDevice(env.storeId, qr));
  if (!res.ok) return <CardError title={t.sessionsByDevice} info={t.deviceInfo} error={res.error} lang={env.lang} />;
  const rows = rankedRows(res.data, env, {
    dim: "session_device_type",
    metric: "sessions",
    kind: "number",
    label: (r) => deviceLabel(r.dims.session_device_type, env.lang),
    share: true,
  });
  return (
    <AnalyticsCard lang={env.lang} title={t.sessionsByDevice} info={t.deviceInfo}>
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function SessionsByLocationCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSessionsByCountry(env.storeId, qr));
  if (!res.ok) return <CardError title={t.sessionsByLocation} info={t.locationInfo} error={res.error} lang={env.lang} />;
  const rows = rankedRows(res.data, env, {
    dim: "session_country",
    metric: "sessions",
    kind: "number",
    label: (r) => r.dims.session_country ?? t.none,
    share: true,
  });
  return (
    <AnalyticsCard lang={env.lang} title={t.sessionsByLocation} info={t.locationInfo}>
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function SessionsByReferrerCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSessionsByReferrer(env.storeId, qr));
  if (!res.ok) return <CardError title={t.sessionsByReferrer} info={t.referrerInfo} error={res.error} lang={env.lang} />;
  const rows = rankedRows(res.data, env, {
    dim: "referrer_name",
    metric: "sessions",
    kind: "number",
    label: (r) => (r.dims.referrer_name ? brandName(r.dims.referrer_name) : sourceLabel(r.dims.referrer_source, env.lang)),
    sublabel: (r) => (r.dims.referrer_name ? sourceLabel(r.dims.referrer_source, env.lang) : undefined),
  });
  return (
    <AnalyticsCard lang={env.lang} title={t.sessionsByReferrer} info={t.referrerInfo}>
      <RankedBars rows={rows} emptyLabel={t.noData} />
      {rows.length ? <BarsLegend current={env.rangeLabel} comparison={env.compareLabel} /> : null}
    </AnalyticsCard>
  );
}

export async function SessionsByLandingPageCard({ env, qr }: CardProps) {
  const t = analyticsMessages[env.lang];
  const res = await attempt(getSessionsByLandingPage(env.storeId, qr));
  if (!res.ok) return <CardError title={t.sessionsByLanding} info={t.landingInfo} error={res.error} lang={env.lang} />;
  const rows = [...res.data.rows.filter((r) => !r.other), ...res.data.rows.filter((r) => r.other)];
  const total = rows.reduce((s, r) => s + (r.values.sessions ?? 0), 0);
  return (
    <AnalyticsCard lang={env.lang} title={t.sessionsByLanding} info={t.landingInfo} headline={formatValue("number", total, env)}>
      {rows.length ? (
        // From sm the numeric columns are w-px (as narrow as their content), so all spare width goes to the path, which
        // only truncates when it really doesn't fit; auto layout spread it over the numbers instead (paths cut at
        // ~245px in a 1,150px card). Phones keep auto widths so the headers may wrap instead of squeezing the path.
        <div className="relative -mx-4 overflow-x-auto">
          <table className="w-full border-collapse text-[13px]">
            <caption className="sr-only">{`${t.sessionsByLanding}, ${env.rangeLabel}`}</caption>
            <thead>
              <tr className="text-xs text-subdued">
                <th scope="col" className="px-4 pb-2 text-left font-medium">
                  {t.landingPage}
                </th>
                <th scope="col" className="px-2 pb-2 text-right font-medium sm:w-px sm:whitespace-nowrap">
                  {t.sessions}
                </th>
                <th scope="col" className="hidden px-2 pb-2 text-right font-medium sm:table-cell sm:w-px sm:whitespace-nowrap">
                  {t.share}
                </th>
                <th scope="col" className="px-4 pb-2 text-right font-medium sm:w-px sm:whitespace-nowrap">
                  {t.conversionRate}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => {
                const path = r.dims.landing_page_path;
                const v = r.values.sessions ?? 0;
                const share = total ? formatValue("percent", v / total, env) : "—";
                // Phones hide the Share column; its figure then sits muted before the session count (as in
                // RankedBars), which keeps the counts right-aligned and only takes width from the truncating path.
                return (
                  <tr key={`${i}-${path ?? ""}`} className="border-t border-line">
                    <th scope="row" className="max-w-0 px-4 py-2 text-left font-normal">
                      <span className={cx("block truncate", r.other ? "text-subdued" : "text-ink")} title={path ?? undefined}>
                        {r.other ? t.other : (path ?? t.none)}
                      </span>
                    </th>
                    <td className="px-2 py-2 text-right whitespace-nowrap tnum sm:w-px">
                      <span className="mr-1.5 text-xs text-subdued sm:hidden">
                        <span className="sr-only">{`${t.share}: `}</span>
                        {share}
                      </span>
                      {formatValue("number", v, env)}
                    </td>
                    <td className="hidden px-2 py-2 text-right whitespace-nowrap text-subdued tnum sm:table-cell sm:w-px">{share}</td>
                    <td className="px-4 py-2 text-right whitespace-nowrap tnum sm:w-px">{formatValue("percent", r.values.conversion_rate, env)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyCardBody>{t.noData}</EmptyCardBody>
      )}
    </AnalyticsCard>
  );
}
