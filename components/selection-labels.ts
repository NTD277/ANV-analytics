import type { SelectionLabels } from "@/components/client/selection";
import type { Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";

/**
 * Server-side helpers of the row checkboxes (components/client/selection.tsx): the bar's strings — the generic ones
 * from `common`, the list's own nouns ("Select all 1,234 orders") from its page's messages — and the reset key.
 */

/** The list-specific strings (orders / payouts / paypal messages). */
type ListLabels = { selMatching: string; selMatchingNone: string; selAllSelected: string; selAllSelectedNone: string; selActions: string };

export function selectionLabels(lang: Locale, list: ListLabels): SelectionLabels {
  const c = common[lang];
  return {
    selected: c.selCount,
    selectPage: c.selPage,
    unselectAll: c.selNone,
    menu: c.selMenu,
    selectMatching: list.selMatching,
    selectMatchingNone: list.selMatchingNone,
    allSelected: list.selAllSelected,
    allSelectedNone: list.selAllSelectedNone,
    actions: list.selActions,
  };
}

/**
 * The list's paging params (orders / order transactions: after, before, p; PayPal: page): moving between the pages
 * of a list keeps its ticks (user request 2026-12-01: tick 50 on page 1, then 10 more on page 2 = 60).
 */
const PAGING_PARAMS: ReadonlySet<string> = new Set(["after", "before", "p", "page"]);

/**
 * The selection's reset key: the store and the page's URL query without its paging. Another filter, sort, view or
 * date range is another list, on which nothing is ticked (like Shopify); another page of the same list is not.
 */
export function selectionKey(storeId: string, sp: Record<string, string | string[] | undefined>): string {
  return JSON.stringify([
    storeId,
    Object.keys(sp)
      .filter((k) => !PAGING_PARAMS.has(k))
      .sort()
      .map((k) => [k, sp[k] ?? null]),
  ]);
}

/**
 * A row's highlight while its checkbox is ticked (add to the <tr> / <li>). Here, not in the "use client" module: a
 * server component importing a plain value from there gets a client reference, not the string.
 */
export const tickedRowClass = "has-[[data-row-check]:checked]:bg-surface-selected has-[[data-row-check]:checked]:hover:bg-surface-selected";

/** A row checkbox's name for screen readers: "Select #SOL 7065". */
export function selectRowLabel(lang: Locale, name: string): string {
  return common[lang].selRow.replace("{name}", name);
}
