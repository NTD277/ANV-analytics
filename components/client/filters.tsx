"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { IconCheck, IconChevronDown, IconSearch, IconX } from "@/components/ui/icons";
import { PAGINATION_KEYS, useUrlState } from "./url-state";

/* ------------------------------------------------------------------ Popover */

export function Popover({
  trigger,
  children,
  align = "start",
  width = 240,
}: {
  trigger: (props: { open: boolean; toggle: () => void; id: string }) => ReactNode;
  children: (close: () => void) => ReactNode;
  align?: "start" | "end";
  width?: number;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // The panel is position:fixed, anchored to the trigger, so an overflow-hidden ancestor (a Card around a
  // short list) can't clip it. It stays inside the viewport horizontally (phones) and opens upwards when
  // there is more room above. Placed before paint, and again on scroll / resize.
  useLayoutEffect(() => {
    if (!open) return;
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
      const above = anchor.top - gap - margin;
      const up = below < 200 && above > below;
      el.style.width = `${w}px`;
      el.style.left = `${left}px`;
      el.style.top = up ? "" : `${anchor.bottom + gap}px`;
      el.style.bottom = up ? `${vh - anchor.top + gap}px` : "";
      el.style.maxHeight = `${Math.max(120, Math.min(vh * 0.7, up ? above : below))}px`;
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, width, align]);

  return (
    <div ref={ref} className="relative">
      {trigger({ open, toggle: () => setOpen((o) => !o), id })}
      {open ? (
        <div
          ref={panel}
          id={id}
          role="dialog"
          className="fixed z-50 overflow-auto rounded-xl bg-surface p-1.5 shadow-[var(--shadow-popover)]"
          style={{ width }}
        >
          {children(() => setOpen(false))}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ Search */

/** Debounced search box bound to one query param (default `q`). */
export function SearchField({
  value,
  placeholder,
  param = "q",
  clearLabel = "Clear",
}: {
  value: string;
  placeholder: string;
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
    setParams({ [param]: next.trim() || null });
  }

  return (
    <label className="relative flex h-8 min-w-0 flex-1 items-center">
      <IconSearch className="pointer-events-none absolute left-2.5 text-faint" />
      <input
        type="search"
        value={text}
        placeholder={placeholder}
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), 400);
        }}
        onKeyDown={(e) => e.key === "Enter" && commit(text)}
        className="h-8 w-full rounded-lg border border-line-strong bg-surface pr-8 pl-8 text-[13px] outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20 [&::-webkit-search-cancel-button]:hidden"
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
          {options.map((o) => {
            const on = shown.includes(o.value);
            return (
              <button
                key={o.value}
                type="button"
                role={single ? "menuitemradio" : "menuitemcheckbox"}
                aria-checked={on}
                onClick={() => toggle(o.value, close)}
                className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover"
              >
                <span
                  className={`grid size-4 shrink-0 place-items-center border ${single ? "rounded-full" : "rounded"} ${
                    on ? "border-primary bg-primary text-white" : "border-line-strong bg-surface"
                  }`}
                >
                  {on ? <IconCheck size={12} /> : null}
                </span>
                {o.label}
              </button>
            );
          })}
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

export function SortMenu({
  label,
  options,
  value: committed,
  param = "sort",
}: {
  label: string;
  options: FilterOption[];
  value: string;
  param?: string;
}) {
  const { setParams, pendingSearch } = useUrlState();
  // Optimistic: show the value that is loading, not the committed one.
  const pending = pendingSearch?.get(param);
  const value = pending != null && options.some((o) => o.value === pending) ? pending : committed;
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
          aria-label={label}
          title={label}
          className="inline-flex h-8 items-center gap-1 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
        >
          <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden>
            <path d="M6 4v12M3 13l3 3 3-3M14 16V4M11 7l3-3 3 3" />
          </svg>
          {options.find((o) => o.value === value)?.label ?? label}
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          <p className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">{label}</p>
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="menuitemradio"
              aria-checked={o.value === value}
              onClick={() => {
                setParams({ [param]: o.value });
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
