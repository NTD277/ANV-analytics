import { Change } from "@/components/analytics/ui";
import { Sparkline } from "@/components/charts/bars";
import { errorMessage } from "@/components/store-gate";
import { IconCalendar } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/primitives";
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

const strip = "relative overflow-x-auto rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]";

/**
 * Shopify Orders-page metrics strip (one ShopifyQL call, own Suspense boundary).
 * A single day ("Today", "Yesterday", a one-day custom range) is drawn hourly; longer spans daily/weekly.
 * When ShopifyQL fails, a slim notice with the specific reason replaces the strip — the list stays usable.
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
        <div className="flex items-center gap-2 px-4 py-3 text-xs">
          <IconCalendar size={14} className="shrink-0 text-subdued" />
          <span className="font-medium whitespace-nowrap text-ink">{rangeLabel}</span>
          <span className="text-subdued">{fmt(t.metricsUnavailable, { reason: errorMessage(res.error, lang) })}</span>
        </div>
      </section>
    );
  }

  const prevTitle = analyticsMessages[lang].previousValue;
  return (
    <section aria-label={t.metricsLabel} className={strip}>
      <div className="flex min-w-max divide-x divide-line">
        <div className="flex items-center gap-1.5 px-4 py-3 text-xs font-medium whitespace-nowrap text-ink">
          <IconCalendar size={14} className="text-subdued" />
          {rangeLabel}
        </div>
        {res.data.metrics.map((m) => (
          <div key={m.key} className="flex min-w-40 flex-1 items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="text-xs whitespace-nowrap text-subdued">{t[LABEL_KEY[m.key]]}</p>
              <p className="flex items-baseline gap-2">
                <span className="text-[15px] leading-6 font-semibold text-ink tnum">{formatNumber(m.value, lang)}</span>
                <Change
                  change={m.change}
                  value={m.value}
                  previous={m.previous}
                  invert={INVERT[m.key]}
                  lang={lang}
                  title={m.previous == null ? undefined : fmt(prevTitle, { value: formatNumber(m.previous, lang) })}
                />
              </p>
            </div>
            {m.series.length > 1 ? <Sparkline values={m.series} comparison={m.previousSeries} width={64} height={28} /> : null}
          </div>
        ))}
      </div>
    </section>
  );
}

export function OrderMetricsSkeleton() {
  return (
    <div aria-hidden className="flex h-[60px] items-center gap-8 overflow-hidden rounded-[var(--radius-card)] bg-surface px-4 shadow-[var(--shadow-card)]">
      <Skeleton className="h-3 w-16" />
      {Array.from({ length: 5 }, (_, i) => (
        <div key={i} className="flex flex-col gap-2">
          <Skeleton className="h-2.5 w-20" />
          <Skeleton className="h-3.5 w-10" />
        </div>
      ))}
    </div>
  );
}
