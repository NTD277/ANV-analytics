import type { ReactNode } from "react";
import { TransitionLink } from "@/components/client/filters";
import { ViewTabsNav } from "@/components/client/view-tabs-nav";
import { formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { IconChevronLeft, IconChevronRight } from "./icons";
import { cx, localeOfHref } from "./primitives";

/** Search params as Next passes them to a page. */
type SearchParams = Record<string, string | string[] | undefined>;

/**
 * URL param holding the 1-based page number of a cursor-paginated list, next to its cursor (`after` / `before`):
 * the footer can say "51–100", and "previous" from page 2 is the plain list URL instead of `?before=<cursor>`.
 * It belongs to the cursor: client filter changes drop it with the cursor (PAGINATION_KEYS in url-state.tsx), and
 * `hrefWith` drops it whenever an update clears both `after` and `before` (view tabs, sort links).
 */
export const PAGE_INDEX_PARAM = "p";

/**
 * Builds an href from the current search params with some keys replaced/removed.
 * Server-side counterpart of `useUrlState().setParams`. An update that clears both cursors (`after: null,
 * before: null`) also drops the page number (`p`) unless it sets one itself.
 */
export function hrefWith(
  pathname: string,
  current: SearchParams,
  updates: Record<string, string | string[] | null | undefined>,
): string {
  const dropsCursor =
    ("after" in updates || "before" in updates) && !updates.after && !updates.before && !(PAGE_INDEX_PARAM in updates);
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(current)) {
    if (k in updates || v == null || (dropsCursor && k === PAGE_INDEX_PARAM)) continue;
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

/**
 * Shopify-style view tabs ("All", "Unfulfilled", "Unpaid" …) rendered as transition links. A tab click adds a
 * history entry, so Back returns to the previous tab. `label` names the tab bar (default: common.views in the
 * language of the tabs' links). On a phone the bar scrolls sideways and starts on the active tab (ViewTabsNav).
 */
export function ViewTabs({ tabs, label }: { tabs: { label: string; href: string; active: boolean }[]; label?: string }) {
  return (
    <ViewTabsNav
      className="flex gap-1 overflow-x-auto px-2 pt-2 pb-1.5"
      label={label ?? common[localeOfHref(tabs[0]?.href ?? "")].views}
      active={tabs.findIndex((t) => t.active)}
    >
      {tabs.map((t) => (
        <TransitionLink
          key={t.href}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={cx(
            "inline-flex h-7 items-center rounded-lg px-3 text-xs font-medium whitespace-nowrap",
            t.active ? "bg-surface-selected text-ink" : "text-subdued hover:bg-surface-hover",
          )}
        >
          {t.label}
        </TransitionLink>
      ))}
    </ViewTabsNav>
  );
}

/* ------------------------------------------------------------------ cursor pagination */

const firstOf = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * The page number of a cursor-paginated list: 1 without a cursor, `p` with one, null when a cursor came without a
 * valid `p` (a link from before page numbers existed) — the position is then unknown and no range is shown.
 */
export function cursorPageIndex(sp: SearchParams): number | null {
  if (!firstOf(sp.after) && !firstOf(sp.before)) return 1;
  const n = Number(firstOf(sp[PAGE_INDEX_PARAM]));
  return Number.isInteger(n) && n >= 2 && n <= 100_000 ? n : null;
}

export type CursorPageInfo = { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null };

/**
 * Previous / next links of a cursor-paginated list that carry the page number (`p`):
 * next = `after=<endCursor>&p=N+1`; previous = `before=<startCursor>&p=N-1`, or the plain list URL (no cursor,
 * no `p`) when that is page 1, so page 1 is always the same shareable URL. `extra` = more params to set on both.
 * Returns the current page number too (for `pageRangeLabel`).
 */
export function cursorPageHrefs(
  pathname: string,
  sp: SearchParams,
  pageInfo: CursorPageInfo,
  extra: Record<string, string | null> = {},
): { prevHref: string | null; nextHref: string | null; page: number | null } {
  const page = cursorPageIndex(sp);
  const hasPrev = page == null ? pageInfo.hasPreviousPage : page > 1;
  const prevHref = !hasPrev
    ? null
    : page === 2
      ? hrefWith(pathname, sp, { ...extra, after: null, before: null, [PAGE_INDEX_PARAM]: null })
      : pageInfo.startCursor
        ? hrefWith(pathname, sp, { ...extra, before: pageInfo.startCursor, after: null, [PAGE_INDEX_PARAM]: page ? String(page - 1) : null })
        : null;
  const nextHref =
    pageInfo.hasNextPage && pageInfo.endCursor
      ? hrefWith(pathname, sp, { ...extra, after: pageInfo.endCursor, before: null, [PAGE_INDEX_PARAM]: page ? String(page + 1) : null })
      : null;
  return { prevHref, nextHref, page };
}

/**
 * Previous / next links of a list paged by number alone (`p`, no cursor — e.g. the orders' due sort): page 1 is the
 * plain URL (no `p`), like cursorPageHrefs; any cursor in the URL is dropped.
 */
export function numberPageHrefs(pathname: string, sp: SearchParams, page: number, hasNextPage: boolean): { prevHref: string | null; nextHref: string | null; page: number } {
  const at = (n: number) => hrefWith(pathname, sp, { after: null, before: null, [PAGE_INDEX_PARAM]: n > 1 ? String(n) : null });
  return { prevHref: page > 1 ? at(page - 1) : null, nextHref: hasNextPage ? at(page + 1) : null, page };
}

/**
 * "51–100": the rows of this page, from its number — or "51–100 / 5.676 đơn hàng" ("51–100 of 5,676 orders")
 * with `total`, an already formatted count. Null when the page number is unknown or the page is empty.
 */
export function pageRangeLabel(
  lang: Locale,
  { page, pageSize, rows, total }: { page: number | null; pageSize: number; rows: number; total?: string },
): string | null {
  if (page == null || rows <= 0 || pageSize <= 0) return null;
  const from = (page - 1) * pageSize + 1;
  const values = { from: formatNumber(from, lang), to: formatNumber(from + rows - 1, lang) };
  return total ? fmt(common[lang].pageRangeOf, { ...values, total }) : fmt(common[lang].pageRange, values);
}

/**
 * Previous / next cursor pagination footer. `label` sits between the arrows: a page range from `pageRangeLabel`,
 * "Trang 2 / 29", or a node (e.g. a <Suspense> that streams in a total).
 */
export function CursorPagination({
  prevHref,
  nextHref,
  label,
  prevLabel,
  nextLabel,
}: {
  prevHref: string | null;
  nextHref: string | null;
  label?: ReactNode;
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
