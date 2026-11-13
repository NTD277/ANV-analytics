import { Suspense } from "react";
import { TransitionLink } from "@/components/client/filters";
import { errorMessage } from "@/components/store-gate";
import { IconChevronLeft, IconChevronRight } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/primitives";
import { formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { ordersMessages } from "@/lib/i18n/messages/orders";
import type { DataResult } from "@/lib/shopify/result";
import type { OrderCount } from "@/lib/shopify/orders";

/**
 * Orders list footer: previous / next cursor links around the order count.
 * Same look as components/ui/nav CursorPagination, but the count is a PROMISE streamed in its own
 * <Suspense> — `ordersCount` runs in parallel with the list and never holds the table back.
 */
export function OrdersPagination({
  prevHref,
  nextHref,
  prevLabel,
  nextLabel,
  count,
  lang,
}: {
  prevHref: string | null;
  nextHref: string | null;
  prevLabel: string;
  nextLabel: string;
  count: Promise<DataResult<OrderCount>>;
  lang: Locale;
}) {
  const btn = "grid size-7 place-items-center rounded-lg bg-surface shadow-[var(--shadow-button)] hover:bg-surface-hover";
  const off = "grid size-7 place-items-center rounded-lg bg-surface-muted text-faint";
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
      <Suspense fallback={<Skeleton className="h-3 w-16" />}>
        <CountLabel count={count} lang={lang} />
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

async function CountLabel({ count, lang }: { count: Promise<DataResult<OrderCount>>; lang: Locale }) {
  const t = ordersMessages[lang];
  const res = await count;
  if (!res.ok) {
    // The list is usable without the total; say why it's missing instead of silently dropping it.
    return (
      <span className="cursor-help text-xs text-faint" title={errorMessage(res.error, lang)}>
        {t.countUnavailable}
        <span className="sr-only">: {errorMessage(res.error, lang)}</span>
      </span>
    );
  }
  return <span className="text-xs text-subdued tnum">{countLabel(res.data, lang)}</span>;
}

export function countLabel(count: OrderCount, lang: Locale): string {
  const t = ordersMessages[lang];
  const n = formatNumber(count.count, lang);
  if (count.precision === "AT_LEAST") return fmt(t.countLabelAtLeast, { count: n });
  return count.count === 1 ? t.countLabelOne : fmt(t.countLabel, { count: n });
}
