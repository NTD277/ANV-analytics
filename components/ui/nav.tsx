import { TransitionLink } from "@/components/client/filters";
import { IconChevronLeft, IconChevronRight } from "./icons";
import { cx } from "./primitives";

/**
 * Builds an href from the current search params with some keys replaced/removed.
 * Server-side counterpart of `useUrlState().setParams`.
 */
export function hrefWith(
  pathname: string,
  current: Record<string, string | string[] | undefined>,
  updates: Record<string, string | string[] | null | undefined>,
): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) {
    if (k in updates || v == null) continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, x));
    else sp.set(k, v);
  }
  for (const [k, v] of Object.entries(updates)) {
    if (v == null || v === "") continue;
    if (Array.isArray(v)) v.forEach((x) => sp.append(k, x));
    else sp.set(k, v);
  }
  const qs = sp.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

/** Shopify-style view tabs ("All", "Unfulfilled", "Unpaid" …) rendered as transition links. */
export function ViewTabs({ tabs }: { tabs: { label: string; href: string; active: boolean }[] }) {
  return (
    <nav className="flex gap-1 overflow-x-auto px-2 pt-2 pb-1.5" aria-label="Views">
      {tabs.map((t) => (
        <TransitionLink
          key={t.href}
          href={t.href}
          replace
          aria-current={t.active ? "page" : undefined}
          className={cx(
            "inline-flex h-7 items-center rounded-lg px-3 text-xs font-medium whitespace-nowrap",
            t.active ? "bg-surface-selected text-ink" : "text-subdued hover:bg-surface-hover",
          )}
        >
          {t.label}
        </TransitionLink>
      ))}
    </nav>
  );
}

/** Previous / next cursor pagination footer. */
export function CursorPagination({
  prevHref,
  nextHref,
  label,
  prevLabel,
  nextLabel,
}: {
  prevHref: string | null;
  nextHref: string | null;
  label?: string;
  prevLabel: string;
  nextLabel: string;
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
      {label ? <span className="text-xs text-subdued tnum">{label}</span> : null}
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
