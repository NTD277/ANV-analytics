"use client";

import { createContext, use, useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover } from "@/components/client/filters";
import { IconChevronDown } from "@/components/ui/icons";
import { buttonClass, cx } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";

/**
 * Shopify-style row selection for the lists that have exports (Orders, Order transactions, PayPal, PayPal account),
 * user requests 2026-12-01:
 *  - a checkbox on every row and one in the header for the page on screen (none of its rows ticked → tick them all;
 *    some or all → untick this page's rows). Shift+click ticks or unticks the rows between the last one clicked and
 *    this one;
 *  - ticks persist across the list's pages: 50 ticked on page 1, then 10 on page 2 = 60 selected, and page 1 still
 *    shows its 50 when you come back. Another filter, sort, view or date range (`resetKey`) is another list and
 *    starts empty, like Shopify;
 *  - while anything is ticked (on any page), a bar covers the header row: "60 selected ⌄" (select all on this page /
 *    select all N matching the filters / unselect all) and the page's export buttons — which open the page's own
 *    Export and Export to Sheets dialogs on "Selected: 60" (or on "N matching your search" / "All" after "Select all
 *    N"). An export takes at most MAX_SELECTED_IDS rows (lib/export-limits.ts).
 *
 * The provider wraps the whole page (the header's export dialogs and the table) and stays mounted while the URL's
 * query changes (Next keeps a page's client state across search-param navigations). The table (a server component)
 * renders RowCheckbox / SelectAllTh / SelectAllControl and lists its row ids once with <SelectionRows>; the export
 * dialogs read the selection (useSelection) and register themselves as the bar's buttons (useSelectionAction).
 */

export type SelectionLabels = {
  /** "{count} selected" */
  selected: string;
  /** "Select all on this page" (also the header checkbox's name) */
  selectPage: string;
  unselectAll: string;
  /** "Select all {count} orders" — every row the page's filters match, on every page */
  selectMatching: string;
  /** The same when the number isn't known */
  selectMatchingNone: string;
  /** "All {count} orders selected" */
  allSelected: string;
  allSelectedNone: string;
  /** Name of the "3 selected ⌄" menu */
  menu: string;
  /** Name of the bar (a toolbar): "Actions for the selected orders" */
  actions: string;
};

/**
 * What an export dialog opens with: the ticked rows of every page (in the order they were ticked: each export puts
 * them back in the list's order), or every row the filters match.
 */
export type SelectionSnapshot = { ids: string[]; allMatching: boolean };

/** How many rows the page's filters match (the export dialogs' ScopeContext), for "Select all N". */
export type SelectionMatching = { count: number | null; hasMore: boolean };

type ActionIcon = "csv" | "sheet";
export type SelectionActionSpec = {
  /** Left to right in the bar. */
  order: number;
  label: string;
  /** Shown instead of `label` when the list is narrow (phones). */
  shortLabel?: string;
  icon: ActionIcon;
  disabled: boolean;
  matching: SelectionMatching;
};
type Action = SelectionActionSpec & { key: string; owner: string; run: () => void };

type Picked = {
  /** The resetKey the ticks belong to: under another one nothing is ticked. */
  key: string;
  /** The ticked rows of every page of the list, in the order they were ticked. */
  ids: ReadonlySet<string>;
  /** "Select all N": every row the filters match, on every page. */
  all: boolean;
  /** The row clicked last (Shift+click ranges start there, when it is on the page on screen). */
  anchor: string | null;
};

type Ctx = {
  /** The rows on screen, in their order. */
  pageIds: readonly string[];
  isTicked: (id: string) => boolean;
  /** Ticked rows on screen (every one after "Select all N"). */
  pageCount: number;
  /** Ticked rows on every page (the bar's "60 selected"); 0 after "Select all N" (allMatching). */
  total: number;
  allMatching: boolean;
  toggle: (id: string, on: boolean, range: boolean) => void;
  /** Ticks every row on screen, keeping the other pages' ticks (only this page's after "Select all N"). */
  selectPage: () => void;
  /** Unticks the rows on screen, keeping the other pages' ticks (nothing after "Select all N"). */
  unselectPage: () => void;
  selectMatching: () => void;
  clear: () => void;
  snapshot: () => SelectionSnapshot;
  setRows: (owner: string, ids: readonly string[] | null) => void;
  setAction: (key: string, owner: string, action: Action | null) => void;
  actions: Action[];
  labels: SelectionLabels;
  locale: string;
};

const SelectionCtx = createContext<Ctx | null>(null);
const NONE: ReadonlySet<string> = new Set();

export function SelectionProvider({
  resetKey,
  labels,
  locale,
  children,
}: {
  /** The list's identity (its URL query): when it changes, nothing is ticked any more. */
  resetKey: string;
  labels: SelectionLabels;
  /** BCP-47 locale for the numbers. */
  locale: string;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<Picked>({ key: resetKey, ids: NONE, all: false, anchor: null });
  const [rows, setRowsState] = useState<{ owner: string; ids: readonly string[] } | null>(null);
  const [actionMap, setActionMap] = useState<Record<string, Action>>({});
  const pageIds = useMemo(() => rows?.ids ?? [], [rows]);
  // Stable (the registering effects depend on them: a new function each render would re-register in a loop).
  const setRows = useCallback(
    (owner: string, list: readonly string[] | null) =>
      setRowsState((prev) => {
        if (list) return { owner, ids: [...new Set(list)] };
        // a table that unmounts only removes its own rows (the next page's table may have registered already)
        return prev?.owner === owner ? null : prev;
      }),
    [],
  );
  const setAction = useCallback(
    (key: string, owner: string, action: Action | null) =>
      setActionMap((prev) => {
        if (action) return { ...prev, [key]: action };
        if (prev[key]?.owner !== owner) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      }),
    [],
  );

  // Another filter / sort / view / date range (not another page: resetKey leaves the paging out): its ticks are
  // dropped for good (going back to the first list doesn't bring them back), and until that update lands they are
  // already treated as gone.
  if (picked.key !== resetKey) setPicked({ key: resetKey, ids: NONE, all: false, anchor: null });
  const current = picked.key === resetKey ? picked : null;
  const ids = current?.ids ?? NONE;
  const all = current?.all ?? false;
  const anchor = current?.anchor ?? null;
  const pageCount = all ? pageIds.length : pageIds.reduce((n, id) => (ids.has(id) ? n + 1 : n), 0);
  const total = all ? 0 : ids.size;

  const value = useMemo<Ctx>(() => {
    const write = (next: Omit<Picked, "key">) => setPicked({ key: resetKey, ...next });
    return {
      pageIds,
      isTicked: (id) => all || ids.has(id),
      pageCount,
      total,
      allMatching: all,
      toggle: (id, on, range) => {
        // after "Select all N", unticking a row leaves this page's other rows ticked (like Shopify); otherwise the
        // other pages' ticks stay as they are
        const next = new Set(all ? pageIds : ids);
        const from = anchor ? pageIds.indexOf(anchor) : -1;
        const to = pageIds.indexOf(id);
        const span = range && from >= 0 && to >= 0 ? pageIds.slice(Math.min(from, to), Math.max(from, to) + 1) : [id];
        for (const x of span) {
          if (on) next.add(x);
          else next.delete(x);
        }
        write({ ids: next, all: false, anchor: id });
      },
      selectPage: () => write({ ids: all ? new Set(pageIds) : new Set([...ids, ...pageIds]), all: false, anchor: null }),
      unselectPage: () => {
        const next = new Set(all ? NONE : ids);
        for (const x of pageIds) next.delete(x);
        write({ ids: next, all: false, anchor: null });
      },
      selectMatching: () => write({ ids: new Set(pageIds), all: true, anchor: null }),
      clear: () => write({ ids: NONE, all: false, anchor: null }),
      snapshot: () => (all ? { ids: [], allMatching: true } : { ids: [...ids], allMatching: false }),
      setRows,
      setAction,
      actions: Object.values(actionMap).sort((a, b) => a.order - b.order),
      labels,
      locale,
    };
  }, [resetKey, pageIds, ids, all, anchor, pageCount, total, setRows, setAction, actionMap, labels, locale]);

  return <SelectionCtx value={value}>{children}</SelectionCtx>;
}

/** The selection around this component; null outside a SelectionProvider (a page without row checkboxes). */
export function useSelection(): Pick<Ctx, "snapshot"> | null {
  return use(SelectionCtx);
}

/**
 * Lists an export dialog as a button of the selection bar (an "Export" opening its dialog on the selection).
 * `run` = the dialog's own open handler; the latest one is called. A layout effect, so a Suspense boundary that
 * shows its fallback again removes the button too.
 */
export function useSelectionAction(key: string, spec: SelectionActionSpec, run: () => void): void {
  const ctx = use(SelectionCtx);
  const owner = useId();
  const latest = useRef(run);
  useLayoutEffect(() => {
    latest.current = run;
  });
  const setAction = ctx?.setAction;
  const { order, label, shortLabel, icon, disabled } = spec;
  const { count, hasMore } = spec.matching;
  useLayoutEffect(() => {
    if (!setAction) return;
    setAction(key, owner, { key, owner, order, label, shortLabel, icon, disabled, matching: { count, hasMore }, run: () => latest.current() });
    return () => setAction(key, owner, null);
  }, [setAction, key, owner, order, label, shortLabel, icon, disabled, count, hasMore]);
}

/** The rows on screen, in their order (render once per list, next to its checkboxes). */
export function SelectionRows({ ids }: { ids: readonly string[] }) {
  const ctx = use(SelectionCtx);
  const owner = useId();
  const setRows = ctx?.setRows;
  const key = ids.join("\n");
  useLayoutEffect(() => {
    if (!setRows) return;
    setRows(owner, key ? key.split("\n") : []);
    return () => setRows(owner, null);
  }, [setRows, owner, key]);
  return null;
}

/* ------------------------------------------------------------------ checkboxes */

const CHECKBOX = "size-4 shrink-0 cursor-pointer accent-primary";

/**
 * A row's checkbox. `cell`: the table's first <td> (the whole cell toggles it, above the row's stretched link);
 * `inline`: the first item of a stacked list row (a flex row).
 */
export function RowCheckbox({ id, label, variant }: { id: string; label: string; variant: "cell" | "inline" }) {
  const ctx = use(SelectionCtx);
  if (!ctx) return variant === "cell" ? <td className="w-10 border-b border-line p-0" /> : null;
  const box = (
    <input
      type="checkbox"
      data-row-check=""
      className={CHECKBOX}
      checked={ctx.isTicked(id)}
      aria-label={label}
      // onClick, not onChange: it carries shiftKey (keyboard Space clicks too). The new state is already in `checked`.
      onClick={(e) => ctx.toggle(id, e.currentTarget.checked, e.shiftKey)}
      onChange={() => {}}
    />
  );
  if (variant === "inline") {
    return <label className="relative z-[1] -m-2 flex shrink-0 cursor-pointer self-start p-2">{box}</label>;
  }
  return (
    // the label fills the cell (a 40×40px target) and sits above the row's stretched link
    <td className="relative h-10 w-10 min-w-10 border-b border-line p-0">
      <label className="absolute inset-0 z-[1] flex cursor-pointer items-center pl-4">{box}</label>
    </td>
  );
}

/** The header checkbox, for the page on screen: ticked when every row on it is, a dash when some are. */
function HeaderCheckbox() {
  const ctx = use(SelectionCtx)!;
  const ref = useRef<HTMLInputElement>(null);
  const rows = ctx.pageIds.length;
  const every = rows > 0 && ctx.pageCount === rows;
  const some = ctx.pageCount > 0 && !every;
  useLayoutEffect(() => {
    if (ref.current) ref.current.indeterminate = some;
  }, [some]);
  return (
    <input
      ref={ref}
      type="checkbox"
      data-select-all=""
      className={CHECKBOX}
      checked={every}
      disabled={rows === 0}
      aria-label={ctx.labels.selectPage}
      // like Shopify, for this page: none of its rows ticked → tick them; some or all → untick them (the other
      // pages' ticks stay; after "Select all N" everything goes)
      onChange={() => (ctx.allMatching ? ctx.clear() : ctx.pageCount > 0 ? ctx.unselectPage() : ctx.selectPage())}
    />
  );
}

/**
 * The header row's checkbox, and the selection bar over the rest of that row while something is ticked.
 * `th`: the table's first header cell (the bar spans the list's width: 100cqw of its @container). `row`: inside a
 * stacked list's header row, which must be `relative` (the bar covers it).
 */
export function SelectAllTh() {
  const ctx = use(SelectionCtx);
  if (!ctx) return <th scope="col" className="h-9 w-10 border-b border-line bg-surface-muted p-0" />;
  return (
    <th scope="col" className="relative h-9 w-10 min-w-10 border-b border-line bg-surface-muted p-0 text-left text-xs font-medium text-subdued">
      <label className="absolute inset-y-0 left-0 z-20 flex cursor-pointer items-center pl-4">
        <HeaderCheckbox />
      </label>
      <SelectionBar className="w-[100cqw]" />
    </th>
  );
}

/** SelectAllTh for a stacked list's header row (a `relative` flex row with `pl-4`): its first item. */
export function SelectAllControl() {
  const ctx = use(SelectionCtx);
  if (!ctx) return null;
  return (
    <>
      <label className="relative z-20 -m-2 flex shrink-0 cursor-pointer p-2">
        <HeaderCheckbox />
      </label>
      <SelectionBar className="right-0" />
    </>
  );
}

/* ------------------------------------------------------------------ the bar */

function SelectionBar({ className }: { className: string }) {
  const ctx = use(SelectionCtx)!;
  const bar = useRef<HTMLDivElement>(null);
  const { labels: l, pageCount, total, allMatching, pageIds, actions } = ctx;
  // shown while anything is ticked, on this page or another one (page 2 with none of its own: "50 selected")
  if (!total && !allMatching) return null;
  // "Unselect all" removes the bar (and the menu item holding the focus): the header checkbox gets the focus
  const clearAndRefocus = () => {
    const box = bar.current?.parentElement?.querySelector<HTMLInputElement>("input[type=checkbox]");
    ctx.clear();
    box?.focus();
  };
  const nf = new Intl.NumberFormat(ctx.locale);
  const matching = actions[0]?.matching ?? null;
  const matched = matching?.count == null ? null : `${nf.format(matching.count)}${matching.hasMore ? "+" : ""}`;
  // "Select all N" only when the filters match more rows than this page shows
  const more = matching != null && (matching.hasMore || matching.count == null || matching.count > pageIds.length);
  const every = pageIds.length > 0 && pageCount === pageIds.length;
  const selectMatchingLabel = matched ? fmt(l.selectMatching, { count: matched }) : l.selectMatchingNone;
  const status = allMatching ? (matched ? fmt(l.allSelected, { count: matched }) : l.allSelectedNone) : fmt(l.selected, { count: nf.format(total) });
  const item = "rounded-lg px-2 py-2 text-left text-[13px] text-ink hover:bg-surface-hover";
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label={l.actions}
      className={cx(
        "absolute inset-y-0 left-0 z-10 flex min-w-0 items-center gap-2 overflow-hidden bg-surface-muted pr-3 pl-11 font-normal whitespace-nowrap text-ink",
        className,
      )}
    >
      <Popover
        label={l.menu}
        width={280}
        className="min-w-0"
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={id}
            aria-haspopup="true"
            className="inline-flex h-7 max-w-full min-w-0 items-center gap-1 rounded-lg px-1.5 text-xs font-semibold text-ink hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="truncate" aria-live="polite">
              {status}
            </span>
            <IconChevronDown size={14} className="shrink-0" />
          </button>
        )}
      >
        {(close) => {
          const pick = (fn: () => void) => () => {
            close();
            fn();
          };
          return (
            <div className="flex flex-col">
              {!every || allMatching ? (
                <button type="button" className={item} onClick={pick(ctx.selectPage)}>
                  {l.selectPage}
                </button>
              ) : null}
              {more && !allMatching ? (
                <button type="button" className={item} onClick={pick(ctx.selectMatching)}>
                  {selectMatchingLabel}
                </button>
              ) : null}
              <button type="button" className={item} onClick={pick(clearAndRefocus)}>
                {l.unselectAll}
              </button>
            </div>
          );
        }}
      </Popover>
      {actions.map((a) => (
        <button
          key={a.key}
          type="button"
          onClick={a.run}
          disabled={a.disabled}
          title={a.label}
          className={cx(buttonClass("secondary", "sm"), "shrink-0")}
        >
          {a.icon === "csv" ? <IconCsv /> : <IconSheet />}
          {a.shortLabel && a.shortLabel !== a.label ? (
            <>
              <span className="@max-lg:hidden">{a.label}</span>
              <span className="@lg:hidden">{a.shortLabel}</span>
            </>
          ) : (
            a.label
          )}
        </button>
      ))}
      {/* Shopify's link after ticking the whole page: every row the filters match, on every page */}
      {every && more && !allMatching ? (
        <button type="button" onClick={ctx.selectMatching} className="hidden shrink-0 text-xs font-medium text-accent hover:underline @2xl:inline">
          {selectMatchingLabel}
        </button>
      ) : null}
    </div>
  );
}

function IconCsv() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden className="shrink-0">
      <path d="M10 13V3.5M6.5 7 10 3.5 13.5 7M4 12.5v2.5a1.5 1.5 0 0 0 1.5 1.5h9A1.5 1.5 0 0 0 16 15v-2.5" />
    </svg>
  );
}

function IconSheet() {
  return (
    <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden className="shrink-0">
      <rect x="3.5" y="2.5" width="13" height="15" rx="1.5" />
      <path d="M3.5 7.5h13M3.5 12.5h13M8.5 7.5v10" />
    </svg>
  );
}
