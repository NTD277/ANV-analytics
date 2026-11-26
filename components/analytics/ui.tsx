import { useId, type ReactNode } from "react";
import { Delta } from "@/components/charts/bars";
import { errorMessage } from "@/components/store-gate";
import { Banner, cx, Skeleton } from "@/components/ui/primitives";
import type { Locale } from "@/lib/i18n/config";
import { analyticsMessages } from "@/lib/i18n/messages/analytics";
import { common } from "@/lib/i18n/messages/common";
import { changeLabel, changeSrText } from "./format";

/** Building blocks shared by the analytics cards (server components). */

/** Metric/card title with a dotted underline and a definition (mouse: title tooltip; AT: aria-describedby). */
export function MetricTitle({ children, info, as: Tag = "h2", className }: { children: ReactNode; info?: string; as?: "h2" | "h3" | "p"; className?: string }) {
  const id = useId();
  return (
    <>
      <Tag className={cx("text-[13px] leading-5 font-semibold text-ink", className)} aria-describedby={info ? id : undefined}>
        <span title={info} className={info ? "cursor-help border-b border-dashed border-line-strong" : undefined}>
          {children}
        </span>
      </Tag>
      {info ? (
        <span id={id} className="sr-only">
          {info}
        </span>
      ) : null}
    </>
  );
}

/**
 * Comparison indicator (arrow + %) with a screen-reader sentence. Renders nothing when hidden.
 *
 * A relative change is undefined when the comparison value is 0 (ShopifyQL returns percent_change
 * null). Pass `value` + `previous` so that case still says something useful: "0%" when both are 0,
 * "▲ from 0" / "▼ from 0" otherwise. `title` adds a mouse tooltip (e.g. the comparison value).
 */
export function Change({
  change,
  lang,
  hidden = false,
  invert = false,
  value,
  previous,
  title,
}: {
  change: number | null | undefined;
  lang: Locale;
  hidden?: boolean;
  invert?: boolean;
  value?: number | null;
  previous?: number | null;
  title?: string;
}) {
  if (hidden) return null;
  const t = analyticsMessages[lang];
  let shown: number | null = change != null && Number.isFinite(change) ? change : null;
  let label = shown != null ? changeLabel(shown, lang) : "";
  let sr = shown != null ? changeSrText(shown, lang) : null;
  if (shown == null && previous === 0 && value != null && Number.isFinite(value)) {
    if (value === 0) {
      shown = 0;
      label = changeLabel(0, lang);
      sr = t.noChange;
    } else {
      shown = value > 0 ? 1 : -1;
      label = t.fromZero;
      sr = value > 0 ? t.upFromZero : t.downFromZero;
    }
  }
  if (shown == null) return <Delta change={null} label="" />;
  return (
    <span className={cx("inline-flex", title && "cursor-help")} title={title}>
      <span aria-hidden>
        <Delta change={shown} label={label} invert={invert} />
      </span>
      {sr ? <span className="sr-only">{sr}</span> : null}
    </span>
  );
}

export function AnalyticsCard({
  title,
  info,
  headline,
  change,
  aside,
  children,
  className,
}: {
  title: string;
  info?: string;
  headline?: ReactNode;
  change?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx("flex min-w-0 flex-col rounded-[var(--radius-card)] bg-surface p-4 shadow-[var(--shadow-card)]", className)}>
      <header className="mb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <MetricTitle info={info}>{title}</MetricTitle>
          {headline != null ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="text-xl leading-7 font-semibold text-ink tnum">{headline}</span>
              {change}
            </div>
          ) : null}
        </div>
        {aside ? <div className="shrink-0 text-xs text-subdued">{aside}</div> : null}
      </header>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}

/** Card body when the card's query failed (keeps the card in the grid). */
export function CardError({ title, error, lang }: { title: string; error: unknown; lang: Locale }) {
  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-[var(--radius-card)] bg-surface p-4 shadow-[var(--shadow-card)]">
      <MetricTitle>{title}</MetricTitle>
      <Banner tone="critical" title={common[lang].errorTitle}>
        {errorMessage(error, lang)}
      </Banner>
    </section>
  );
}

export function EmptyCardBody({ children }: { children: ReactNode }) {
  return <p className="grid min-h-40 place-items-center px-4 py-10 text-center text-subdued">{children}</p>;
}

export type RankedRow = {
  key: string;
  label: string;
  sublabel?: string;
  value: number;
  valueText: string;
  comparison?: number | null;
  /** Secondary figure shown before the value (e.g. share of total). */
  meta?: string;
  change?: ReactNode;
  muted?: boolean;
};

/** Horizontal ranked bars with value, optional share/change and a thin comparison bar. */
export function RankedBars({ rows, emptyLabel }: { rows: RankedRow[]; emptyLabel: string }) {
  if (!rows.length) return <EmptyCardBody>{emptyLabel}</EmptyCardBody>;
  const max = Math.max(1e-9, ...rows.flatMap((r) => [r.value, r.comparison ?? 0]));
  const width = (v: number) => `${Math.max(0.5, (Math.max(0, v) / max) * 100)}%`;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 sm:items-center">
          {/* Phones: the value columns leave ~150px, so the label (and its sublabel) may use two lines. */}
          <span className="line-clamp-2 min-w-0 break-words sm:line-clamp-1" title={r.sublabel ? `${r.label} · ${r.sublabel}` : r.label}>
            <span className={r.muted ? "text-subdued" : "text-ink"}>{r.label}</span>
            {r.sublabel ? <span className="ml-1.5 text-xs text-faint">{r.sublabel}</span> : null}
          </span>
          <span className="flex items-center justify-end gap-2 whitespace-nowrap">
            {r.meta ? <span className="text-xs text-subdued tnum">{r.meta}</span> : null}
            <span className="font-medium text-ink tnum">{r.valueText}</span>
            {r.change ? <span className="w-14 text-right">{r.change}</span> : null}
          </span>
          <div className="col-span-2 flex flex-col gap-0.5" aria-hidden>
            <div className={cx("h-2 rounded-sm", r.muted ? "bg-chart-1-soft" : "bg-chart-1")} style={{ width: width(r.value) }} />
            {r.comparison != null ? <div className="h-1 rounded-sm bg-line-strong/70" style={{ width: width(r.comparison) }} /> : null}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Legend for RankedBars (current vs comparison bar). */
export function BarsLegend({ current, comparison }: { current: string; comparison: string | null }) {
  return (
    <p className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1 text-xs text-subdued">
      <span className="inline-flex items-center gap-1.5">
        <span className="h-2 w-3 rounded-sm bg-chart-1" aria-hidden />
        {current}
      </span>
      {comparison ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="h-1 w-3 rounded-sm bg-line-strong/70" aria-hidden />
          {comparison}
        </span>
      ) : null}
    </p>
  );
}

/**
 * A KPI tile spans three rows of the KPI grid (title / value / sparkline) and lays its children out on them
 * (subgrid), so all tiles in a grid row share row heights: a 2-line title or a wrapped delta in one tile
 * moves the matching row of its neighbours too. Each tile needs exactly three in-flow children.
 * Contents sit at the TOP of each shared row (items-start), so when one tile's row grows the others'
 * single-line titles and values stay level with its first line instead of centring in the extra
 * height; the sparkline opts out with self-end so all sparklines share a bottom edge.
 * The tile covers the grid's own 1px gutters between those rows; gap-y-1 is the spacing inside it.
 */
export const KPI_TILE = "row-span-3 grid min-w-0 grid-rows-subgrid items-start gap-y-1 bg-surface p-4";

export function KpiSkeleton() {
  return (
    <div className={KPI_TILE} aria-busy="true">
      <Skeleton className="mt-1 h-3 w-24" />
      <Skeleton className="mt-1 h-5 w-28" />
      <Skeleton className="mt-1 h-8 w-full self-end" />
    </div>
  );
}

export function ChartCardSkeleton({ height = 260 }: { height?: number }) {
  return (
    <div className="flex flex-col gap-3 rounded-[var(--radius-card)] bg-surface p-4 shadow-[var(--shadow-card)]" aria-busy="true">
      <Skeleton className="h-3.5 w-40" />
      <Skeleton className="h-5 w-24" />
      <div className="skeleton" style={{ height }} />
    </div>
  );
}
