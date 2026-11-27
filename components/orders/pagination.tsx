import { Suspense } from "react";
import { TransitionLink } from "@/components/client/filters";
import { errorMessage } from "@/components/store-gate";
import { IconChevronLeft, IconChevronRight } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { pageRangeLabel } from "@/components/ui/nav";
import { Skeleton } from "@/components/ui/primitives";
import { formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { ordersMessages } from "@/lib/i18n/messages/orders";
import type { DataResult } from "@/lib/shopify/result";
import type { OrderCount } from "@/lib/shopify/orders";

/** Where the page sits in the list: its number (`p`, null when unknown), the page size and its rows. */
type PagePosition = { page: number | null; pageSize: number; rows: number };

/**
 * Orders list footer: previous / next cursor links around "51–100 / 5.676 đơn hàng".
 * Same look as components/ui/nav CursorPagination, but the count is a PROMISE streamed in its own
 * <Suspense> — `ordersCount` runs in parallel with the list and never holds the table back. Until it arrives (or
 * when it fails) the footer shows the range alone ("51–100").
 */
export function OrdersPagination({
  prevHref,
  nextHref,
  prevLabel,
  nextLabel,
  count,
  lang,
  page = null,
  pageSize = 50,
  rows = 0,
}: {
  prevHref: string | null;
  nextHref: string | null;
  prevLabel: string;
  nextLabel: string;
  count: Promise<DataResult<OrderCount>>;
  lang: Locale;
} & Partial<PagePosition>) {
  const btn = "grid size-7 place-items-center rounded-lg bg-surface shadow-[var(--shadow-button)] hover:bg-surface-hover";
  const off = "grid size-7 place-items-center rounded-lg bg-surface-muted text-faint";
  const position = { page, pageSize, rows };
  const range = pageRangeLabel(lang, position);
  return (
    <div className="flex items-center justify-center gap-2 border-t border-line bg-surface-muted px-4 py-2.5">
      {prevHref ? (
        <TransitionLink href={prevHref} className={btn}>
          <IconChevronLeft />
          <span className="sr-only">{prevLabel}</span>
        </TransitionLink>
      ) : (
        <span className={off} aria-disabled>
          <IconChevronLeft />
          <span className="sr-only">{prevLabel}</span>
        </span>
      )}
      <Suspense fallback={range ? <span className="text-xs text-subdued tnum">{range}</span> : <Skeleton className="h-3 w-16" />}>
        <CountLabel count={count} lang={lang} position={position} />
      </Suspense>
      {nextHref ? (
        <TransitionLink href={nextHref} className={btn}>
          <IconChevronRight />
          <span className="sr-only">{nextLabel}</span>
        </TransitionLink>
      ) : (
        <span className={off} aria-disabled>
          <IconChevronRight />
          <span className="sr-only">{nextLabel}</span>
        </span>
      )}
    </div>
  );
}

async function CountLabel({ count, lang, position }: { count: Promise<DataResult<OrderCount>>; lang: Locale; position: PagePosition }) {
  const t = ordersMessages[lang];
  const res = await count;
  if (!res.ok) {
    // The list is usable without the total: keep the range, and say why the total is missing (tap or keyboard).
    const range = pageRangeLabel(lang, position);
    return (
      <span className="text-xs text-subdued tnum">
        {range ? `${range} · ` : null}
        <InfoTip label={t.countUnavailable} trigger={t.countUnavailable} align="center">
          {errorMessage(res.error, lang)}
        </InfoTip>
      </span>
    );
  }
  const total = countLabel(res.data, lang);
  return <span className="text-xs text-subdued tnum">{pageRangeLabel(lang, { ...position, total }) ?? total}</span>;
}

export function countLabel(count: OrderCount, lang: Locale): string {
  const t = ordersMessages[lang];
  const n = formatNumber(count.count, lang);
  if (count.precision === "AT_LEAST") return fmt(t.countLabelAtLeast, { count: n });
  return count.count === 1 ? t.countLabelOne : fmt(t.countLabel, { count: n });
}
