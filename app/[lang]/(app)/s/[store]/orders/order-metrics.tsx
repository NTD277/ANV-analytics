import { Change } from "@/components/analytics/ui";
import { Sparkline } from "@/components/charts/bars";
import { errorMessage, RetryFailed } from "@/components/store-gate";
import { InfoTip } from "@/components/ui/info-tip";
import { cx, Skeleton } from "@/components/ui/primitives";
import { formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { analyticsMessages } from "@/lib/i18n/messages/analytics";
import { ordersMessages } from "@/lib/i18n/messages/orders";
import { getOrderMetrics, ORDER_METRICS, type OrderMetricKey } from "@/lib/shopify/orders";

const LABEL_KEY = {
  orders: "metricOrders",
  items: "metricItems",
  returns: "metricReturns",
  fulfilled: "metricFulfilled",
  delivered: "metricDelivered",
} as const satisfies Record<OrderMetricKey, string>;

const INVERT = Object.fromEntries(ORDER_METRICS.map((m) => [m.key, m.invert])) as Record<OrderMetricKey, boolean>;
/** Metrics whose comparison is the full previous days even for a range ending today (see getOrderMetrics). */
const ABS = Object.fromEntries(ORDER_METRICS.map((m) => [m.key, m.abs])) as Record<OrderMetricKey, boolean>;

const strip = "@container relative overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]";

/*
 * Range caption + five metrics = six cells, sized by the strip's own width (the app sidebar narrows it from md up):
 * 3 × 2 below 48rem, then one row of six. A sparkline needs a ~200px cell to leave room for the VI labels, so it
 * shows in the 3 × 2 grid from 38rem and in the single row from 70rem (the 1440px desktop), not on phones.
 * gap-px over bg-line draws the dividers.
 */
const grid = "grid grid-cols-3 gap-px bg-line @3xl:grid-cols-6 @min-[70rem]:grid-cols-[auto_repeat(5,minmax(0,1fr))]";
const cell = "flex min-w-0 items-center bg-surface px-3 py-2.5 @min-[70rem]:px-4";
const sparkWide = "hidden shrink-0 @min-[38rem]:block @3xl:hidden @min-[70rem]:block";

/**
 * Shopify Orders-page metrics strip (one ShopifyQL call, own Suspense boundary).
 * A single day ("Today", "Yesterday", a one-day custom range) is drawn hourly; longer spans daily/weekly.
 * When ShopifyQL fails, a slim notice with the specific reason replaces the strip — the list stays usable.
 *
 * The first cell is a caption, not a control (no calendar icon, plain text): the period follows the list's date
 * filter, and with no filter ("Toàn bộ thời gian") it says "Chỉ số hôm nay".
 */
export async function OrderMetricsBar({
  storeId,
  lang,
  from,
  to,
  today,
  rangeLabel,
}: {
  storeId: string;
  lang: Locale;
  from: string;
  to: string;
  today: string;
  rangeLabel: string;
}) {
  const t = ordersMessages[lang];
  const res = await getOrderMetrics(storeId, from, to, today);

  if (!res.ok) {
    return (
      <section aria-label={t.metricsLabel} className={strip}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-4 py-3 text-xs">
          <span className="font-medium whitespace-nowrap text-subdued">{rangeLabel}</span>
          <span className="text-subdued">{fmt(t.metricsUnavailable, { reason: errorMessage(res.error, lang) })}</span>
          <RetryFailed error={res.error} lang={lang} storeId={storeId} />
        </div>
      </section>
    );
  }

  // Today is compared with yesterday UP TO THE SAME TIME, a range ending today with the same point of the previous
  // period (getOrderMetrics) — say so, or "Kỳ so sánh: 19" reads as yesterday's whole day.
  const isToday = from === today && to === today;
  const toDate = to === today && from < today;
  const prevTemplate = (key: OrderMetricKey) =>
    isToday ? t.metricPrevSameTime : toDate && !ABS[key] ? t.metricPrevToDate : analyticsMessages[lang].previousValue;
  return (
    <section aria-label={t.metricsLabel} className={strip}>
      <div className={grid}>
        <div className={cx(cell, "text-xs font-medium text-subdued @min-[70rem]:whitespace-nowrap")}>
          <span className="min-w-0">{rangeLabel}</span>
        </div>
        {res.data.metrics.map((m) => {
          const change = <Change change={m.change} value={m.value} previous={m.previous} invert={INVERT[m.key]} lang={lang} />;
          const prev = m.previous == null ? null : fmt(prevTemplate(m.key), { value: formatNumber(m.previous, lang) });
          return (
            <div key={m.key} className={cx(cell, "justify-between gap-3")}>
              <div className="min-w-0">
                <p className="truncate text-xs text-subdued" title={t[LABEL_KEY[m.key]]}>
                  {t[LABEL_KEY[m.key]]}
                </p>
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-[15px] leading-6 font-semibold text-ink tnum">{formatNumber(m.value, lang)}</span>
                  {/* the comparison value opens on tap / Enter too (a title= tooltip only shows on mouse hover) */}
                  {prev ? (
                    <InfoTip label={prev} trigger={change} title={prev}>
                      {prev}
                    </InfoTip>
                  ) : (
                    change
                  )}
                </p>
              </div>
              {m.series.length > 1 ? (
                <div className={sparkWide}>
                  <Sparkline values={m.series} comparison={m.previousSeries} width={64} height={28} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function OrderMetricsSkeleton() {
  return (
    <div aria-hidden className={strip}>
      <div className={grid}>
        <div className={cell}>
          <Skeleton className="h-3 w-16" />
        </div>
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className={cell}>
            <div className="flex min-w-0 flex-col gap-2 py-1">
              <Skeleton className="h-2.5 w-20 max-w-full" />
              <Skeleton className="h-3.5 w-10" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
