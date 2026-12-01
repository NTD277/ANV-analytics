"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { IconArrowDown, IconArrowUp, IconCheck, IconChevronDown, IconSearch, IconX } from "@/components/ui/icons";
import { PAGINATION_KEYS, useUrlState } from "./url-state";

/* ------------------------------------------------------------------ Popover */

/**
 * A non-modal disclosure panel under its trigger (filter pills, date range, sort): focus stays on the trigger
 * and the panel follows it in the Tab order. Not a dialog: with `label` it is a named group (role="group"), so a
 * screen reader announces e.g. "Trạng thái thanh toán, group" on entering it. Give the trigger
 * `aria-expanded={open}` and `aria-controls={id}` (it is found by that attribute). Escape, and the `close` handed
 * to `children` (a pick), give the focus back to the trigger when it was inside the panel; a click outside just
 * closes it.
 * Options inside: plain buttons with `aria-pressed` for multi-select, or role="radio" + `aria-checked` inside a
 * role="radiogroup" (with `onKeyDown={radioGroupKeys}`) for pick-one lists.
 */
export function Popover({
  trigger,
  children,
  align = "start",
  width = 240,
  label,
  className,
}: {
  trigger: (props: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  /** Panel width in px (capped to the viewport); may change while open (the panel is placed again). */
  width?: number;
  /** Accessible name of the panel, usually the trigger's label. */
  label?: string;
  /** Extra classes of the wrapper around the trigger (e.g. "min-w-0", so a truncating trigger can shrink in a row). */
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const id = useId();

  // Unmounting the panel while it holds the focus would drop it to <body> (the focus ring and a screen reader's
  // place are lost): move it to the trigger first. By id, not the refs: `children` gets this during render.
  const close = useCallback(() => {
    const inside = document.getElementById(id)?.contains(document.activeElement) ?? false;
    if (inside) document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)?.focus();
    setOpen(false);
  }, [id]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, close]);

  // The panel is position:fixed, anchored to the trigger, so an overflow-hidden ancestor (a Card around a
  // short list) can't clip it. It stays inside the viewport horizontally (phones) and opens upwards when its
  // content doesn't fit below and there is more room above. Placed before paint, and again on scroll / resize
  // and when the content changes size (the date picker's "Custom" adds a calendar). Once placed it keeps its side
  // while the content still fits there, so a calendar growing by a week row doesn't make it jump. Upwards it stops
  // under the sticky app bar (data-app-bar), which would otherwise cover its top rows.
  useLayoutEffect(() => {
    if (!open) return;
    let side: "up" | "down" | null = null;
    const place = () => {
      const anchor = ref.current?.getBoundingClientRect();
      const el = panel.current;
      if (!anchor || !el) return;
      const margin = 8;
      const gap = 4;
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = Math.min(width, vw - 2 * margin);
      const left = Math.max(margin, Math.min(align === "end" ? anchor.right - w : anchor.left, vw - w - margin));
      const below = vh - anchor.bottom - gap - margin;
      const bar = document.querySelector("[data-app-bar]")?.getBoundingClientRect().bottom ?? 0;
      const above = anchor.top - gap - Math.max(margin, bar + margin);
      el.style.width = `${w}px`; // first: the content's height depends on the width
      // the panel's whole content (scrollHeight ignores the max-height set below), at most 70% of the screen
      const need = Math.min(el.scrollHeight, vh * 0.7);
      const stays = side === "up" ? need <= above : side === "down" ? need <= below : false;
      const up = stays ? side === "up" : below < need && above > below;
      side = up ? "up" : "down";
      el.style.left = `${left}px`;
      el.style.top = up ? "" : `${anchor.bottom + gap}px`;
      el.style.bottom = up ? `${vh - anchor.top + gap}px` : "";
      el.style.maxHeight = `${Math.max(120, Math.min(vh * 0.7, up ? above : below))}px`;
    };
    place();
    const ro = new ResizeObserver(place);
    if (content.current) ro.observe(content.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, width, align]);

  return (
    <div ref={ref} className={className ? `relative ${className}` : "relative"}>
      {trigger({ open, toggle: () => setOpen((o) => !o), id })}
      {open ? (
        <div
          ref={panel}
          id={id}
          role={label ? "group" : undefined}
          aria-label={label}
          className="fixed z-50 overflow-auto rounded-xl bg-surface p-1.5 shadow-[var(--shadow-popover)]"
          style={{ width }}
        >
          {/* its own box, so a change of the content's height is seen even while the panel is capped and scrolls */}
          <div ref={content}>{children(close)}</div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Arrow keys for a role="radiogroup" of buttons: ↑/↓/←/→ move the focus to the previous / next radio
 * (wrapping), Home / End to the first / last. Picking stays on Enter / Space / click, because picking navigates.
 * Use as the group's `onKeyDown`.
 */
const RADIO_STEPS: Partial<Record<string, number>> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

export function radioGroupKeys(e: ReactKeyboardEvent<HTMLElement>): void {
  const step = RADIO_STEPS[e.key];
  if (step == null && e.key !== "Home" && e.key !== "End") return;
  const radios = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]:not([disabled])')];
  const i = radios.indexOf(document.activeElement as HTMLElement);
  if (i < 0 || !radios.length) return;
  e.preventDefault();
  const n = radios.length;
  radios[e.key === "Home" ? 0 : e.key === "End" ? n - 1 : (i + (step ?? 0) + n) % n]?.focus();
}

/* ------------------------------------------------------------------ Search */

/**
 * Debounced search box bound to one query param (default `q`). Typing replaces the history entry (one per
 * keystroke would be noise). Named by `label` (default: the placeholder).
 */
export function SearchField({
  value,
  placeholder,
  label,
  param = "q",
  clearLabel = "Clear",
}: {
  value: string;
  placeholder: string;
  label?: string;
  param?: string;
  clearLabel?: string;
}) {
  const { setParams } = useUrlState();
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const last = useRef(value);

  // Keep in sync when the URL changes from elsewhere (tabs, clear all, back button).
  useEffect(() => {
    if (value !== last.current) {
      last.current = value;
      setText(value);
    }
  }, [value]);

  function commit(next: string) {
    clearTimeout(timer.current);
    if (next.trim() === last.current) return;
    last.current = next.trim();
    setParams({ [param]: next.trim() || null }, { replace: true });
  }

  return (
    <label className="relative flex h-8 min-w-0 flex-1 items-center">
      <IconSearch className="pointer-events-none absolute left-2.5 text-faint" />
      <input
        type="search"
        value={text}
        placeholder={placeholder}
        aria-label={label ?? placeholder}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), 400);
        }}
        onKeyDown={(e) => e.key === "Enter" && commit(text)}
        className="h-8 w-full text-ellipsis rounded-lg border border-input-border bg-surface pr-8 pl-8 text-[13px] outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20 [&::-webkit-search-cancel-button]:hidden"
      />
      {text ? (
        <button
          type="button"
          aria-label={clearLabel}
          onClick={() => {
            setText("");
            commit("");
          }}
          className="absolute right-1.5 grid size-5 place-items-center rounded text-faint hover:text-ink"
        >
          <IconX size={14} />
        </button>
      ) : null}
    </label>
  );
}

/* ------------------------------------------------------------------ Filter pill (multi / single select) */

export type FilterOption = { value: string; label: string };

/**
 * Shopify-style filter pill: "Payment status ▾" → checkbox list. Selected values are written
 * as repeated params (?financial=paid&financial=refunded) or a single value when `single`.
 */
export function FilterPill({
  label,
  param,
  options,
  selected,
  single = false,
  clearLabel = "Clear",
}: {
  label: string;
  param: string;
  options: FilterOption[];
  selected: string[];
  single?: boolean;
  clearLabel?: string;
}) {
  const { setParams, pendingSearch } = useUrlState();
  // What the user is looking at: the in-flight URL while a change is still loading (optimistic — the
  // `selected` prop only updates on commit), else the server-parsed selection. Known option values only.
  const shown = pendingSearch
    ? options.filter((o) => pendingSearch.getAll(param).includes(o.value)).map((o) => o.value)
    : selected;
  const active = shown.length > 0;
  const summary = active
    ? `${label}: ${options
        .filter((o) => shown.includes(o.value))
        .map((o) => o.label)
        .join(", ")}`
    : label;

  // Built from `shown`, and setParams starts from the in-flight URL → rapid clicks accumulate.
  function toggle(value: string, close: () => void) {
    if (single) {
      setParams({ [param]: shown[0] === value ? null : value });
      close();
      return;
    }
    const next = shown.includes(value) ? shown.filter((v) => v !== value) : [...shown, value];
    setParams({ [param]: next });
  }

  return (
    <Popover
      // a single-select list is a named radiogroup itself: don't name the panel twice
      label={single ? undefined : label}
      trigger={({ open, toggle: t, id }) => (
        <button
          type="button"
          onClick={t}
          aria-expanded={open}
          aria-controls={id}
          className={`inline-flex h-7 max-w-72 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
            active
              ? "border-transparent bg-surface-selected text-ink ring-1 ring-line-strong"
              : "border-dashed border-line-strong text-subdued hover:bg-surface-hover"
          }`}
        >
          <span className="truncate">{summary}</span>
          <IconChevronDown size={14} className="shrink-0" />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          {/* pick one: a radio group; pick several: toggle buttons (aria-pressed) */}
          <div
            className="flex flex-col"
            role={single ? "radiogroup" : undefined}
            aria-label={single ? label : undefined}
            onKeyDown={single ? radioGroupKeys : undefined}
          >
            {options.map((o) => {
              const on = shown.includes(o.value);
              return (
                <button
                  key={o.value}
                  type="button"
                  role={single ? "radio" : undefined}
                  aria-checked={single ? on : undefined}
                  aria-pressed={single ? undefined : on}
                  onClick={() => toggle(o.value, close)}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover"
                >
                  <span
                    className={`grid size-4 shrink-0 place-items-center border ${single ? "rounded-full" : "rounded"} ${
                      on ? "border-primary bg-primary text-white" : "border-input-border bg-surface"
                    }`}
                  >
                    {on ? <IconCheck size={12} /> : null}
                  </span>
                  {o.label}
                </button>
              );
            })}
          </div>
          {active ? (
            <button
              type="button"
              onClick={() => {
                setParams({ [param]: null });
                close();
              }}
              className="mt-1 border-t border-line px-2 pt-2 pb-1 text-left text-xs font-medium text-accent hover:underline"
            >
              {clearLabel}
            </button>
          ) : null}
        </div>
      )}
    </Popover>
  );
}

/* ------------------------------------------------------------------ Sort menu */

/**
 * "Sort by ▾": a radio group of the options, writing `?<param>=<value>` and replacing the history entry (a re-sort
 * isn't worth a Back step). The button is named "<label>: <current option>", so the name holds its visible text.
 * With `dirParam` + `dirLabels` the sort has a direction too (the home KPI ranking, where the menu is the only sort
 * control on phones and tablets: the column headers are hidden in the card layout). Picking another option drops
 * the direction param, so a new sort starts highest first (absent = "desc"); while an option with a value (not the
 * "" default) is active, a second radio group flips it. Arrow keys move within each group.
 */
export function SortMenu({
  label,
  options,
  value: committed,
  param = "sort",
  dirParam,
  dir: committedDir = "desc",
  dirLabels,
}: {
  label: string;
  options: FilterOption[];
  value: string;
  param?: string;
  /** URL param of the direction: "asc", or absent for "desc". */
  dirParam?: string;
  /** The committed direction. */
  dir?: "asc" | "desc";
  /** Labels of the two directions ("highest first" / "lowest first"); the group is named by the active option. */
  dirLabels?: { asc: string; desc: string };
}) {
  const { setParams, pendingSearch } = useUrlState();
  // Optimistic: show (and build the next change on) the sort that is loading, not the committed one.
  const pending = pendingSearch ? (pendingSearch.get(param) ?? "") : null;
  const value = pending != null && options.some((o) => o.value === pending) ? pending : committed;
  const dir = pendingSearch && dirParam ? (pendingSearch.get(dirParam) === "asc" ? "asc" : "desc") : committedDir;
  const current = options.find((o) => o.value === value);
  const sorted = dirParam && dirLabels && current && value ? { param: dirParam, labels: dirLabels, name: current.label } : null;
  const dirText = sorted ? (dir === "asc" ? sorted.labels.asc : sorted.labels.desc) : null;
  return (
    <Popover
      align="end"
      width={220}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          aria-label={current ? `${label}: ${current.label}${dirText ? `, ${dirText}` : ""}` : label}
          title={label}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
        >
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 4v12M3 13l3 3 3-3M14 16V4M11 7l3-3 3 3" />
          </svg>
          {current?.label ?? label}
          {sorted ? <span aria-hidden>{dir === "asc" ? "↑" : "↓"}</span> : null}
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          <div className="flex flex-col" role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys}>
            <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">
              {label}
            </p>
            {options.map((o) => (
              <button
                key={o.value}
                type="button"
                role="radio"
                aria-checked={o.value === value}
                onClick={() => {
                  // another option: no stale direction from the previous sort
                  if (o.value !== value)
                    setParams(dirParam ? { [param]: o.value, [dirParam]: null } : { [param]: o.value }, { replace: true });
                  close();
                }}
                className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${
                  o.value === value ? "font-semibold" : ""
                }`}
              >
                {o.label}
                {o.value === value ? <IconCheck size={14} /> : null}
              </button>
            ))}
          </div>
          {sorted ? (
            <div
              className="mt-1 flex flex-col gap-0.5 border-t border-line pt-1"
              role="radiogroup"
              aria-label={sorted.name}
              onKeyDown={radioGroupKeys}
            >
              {(["desc", "asc"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={dir === d}
                  onClick={() => {
                    if (d !== dir) setParams({ [param]: value, [sorted.param]: d === "asc" ? "asc" : null }, { replace: true });
                    close();
                  }}
                  className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${
                    dir === d ? "font-semibold" : ""
                  }`}
                >
                  {d === "asc" ? <IconArrowUp size={14} /> : <IconArrowDown size={14} />}
                  <span className="flex-1">{d === "asc" ? sorted.labels.asc : sorted.labels.desc}</span>
                  {dir === d ? <IconCheck size={14} /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </Popover>
  );
}

/* ------------------------------------------------------------------ Clear all */

export function ClearFilters({ params, label }: { params: string[]; label: string }) {
  const { setParams } = useUrlState();
  return (
    <button
      type="button"
      onClick={() => setParams(Object.fromEntries(params.map((p) => [p, null])))}
      className="h-7 px-1 text-xs font-medium text-accent hover:underline"
    >
      {label}
    </button>
  );
}

/* ------------------------------------------------------------------ Link that navigates in a transition */

/** Like <Link> for same-page filter links (tabs, pagination) but keeps old content while loading. */
export function TransitionLink({
  href,
  className,
  children,
  replace = false,
  "aria-current": ariaCurrent,
}: {
  href: string;
  className?: string;
  children: ReactNode;
  replace?: boolean;
  "aria-current"?: "page" | undefined;
}) {
  const { navigate, currentUrl } = useUrlState();
  return (
    <a
      href={href}
      aria-current={ariaCurrent}
      className={className}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        navigate(rebase(href, currentUrl()), { replace });
      }}
    >
      {children}
    </a>
  );
}

/**
 * Server-rendered links (view tabs …) are built from the COMMITTED url. If a filter change is still
 * loading, re-apply only what this link changes on top of the in-flight URL so that change isn't lost.
 * Links that set a page cursor point into the committed result set, so they — like links to other
 * pages — are followed as-is.
 */
function rebase(href: string, inFlight: URL): string {
  const here = new URL(window.location.href);
  if (inFlight.href === here.href) return href; // nothing loading on this page
  const target = new URL(href, here.origin);
  if (target.pathname !== here.pathname) return href;
  const keys = new Set([...target.searchParams.keys(), ...here.searchParams.keys()]);
  const changed = [...keys].filter((k) => {
    const a = target.searchParams.getAll(k);
    const b = here.searchParams.getAll(k);
    return a.length !== b.length || a.some((v, i) => v !== b[i]);
  });
  if (changed.some((k) => PAGINATION_KEYS.includes(k) && target.searchParams.has(k))) return href;
  for (const k of changed) {
    inFlight.searchParams.delete(k);
    target.searchParams.getAll(k).forEach((v) => inFlight.searchParams.append(k, v));
  }
  PAGINATION_KEYS.forEach((k) => inFlight.searchParams.delete(k));
  return inFlight.pathname + inFlight.search;
}
