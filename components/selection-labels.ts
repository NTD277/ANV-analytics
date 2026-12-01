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
 * The selection's reset key: the page's whole URL query. Another page, filter, sort or date range is another list,
 * on which nothing is ticked (like Shopify).
 */
export function selectionKey(sp: Record<string, string | string[] | undefined>): string {
  return JSON.stringify(
    Object.keys(sp)
      .sort()
      .map((k) => [k, sp[k] ?? null]),
  );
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
