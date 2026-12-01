"use client";

import { useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Popover } from "@/components/client/filters";
import { IconCheck, IconChevronDown, IconX } from "@/components/ui/icons";
import { cx } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";
import type { ApplovinFiltersMessages } from "@/lib/i18n/messages/applovin-filters";

/**
 * The "Filter by" value controls of the AppLovin report's Customize filters card (filter-card.tsx):
 *  - ValuePicker — "is" / "is not": a popover multi-select with a search box, its options loaded from the values
 *    route the first time it opens (the card owns the loading, so a list survives the draft being reset);
 *  - ContainsInput — "contains": free texts as chips (Enter, a comma or leaving the field adds one; AppLovin ORs them).
 * Both only change the card's DRAFT; nothing navigates until ▶ Run. Labels arrive as props (no i18n runtime on the
 * client) and every value text was formatted on the server (filter-labels.ts), so nothing here depends on the
 * browser's ICU.
 */

export type ValueOption = { value: string; label: string };

/** A row's options: loading, loaded, or failed (`session`: the login expired — reloading the page fixes it). */
export type ValuesState = { status: "loading" } | { status: "ok"; values: ValueOption[] } | { status: "error"; message: string; session?: boolean };

/** = MAX_VALUES of lib/applovin/params.ts: the URL parser keeps a filter's first 50 values. */
export const MAX_FILTER_VALUES = 50;

/** Options rendered at once; a longer list (hundreds of creative sets) is narrowed with the search box. */
const MAX_SHOWN = 200;

/** Lists longer than this get a search box (Goal type, Day target … have one or two values). */
const SEARCH_FROM = 8;

/** Case- and accent-insensitive text for the search ("viet" finds "Việt Nam"). */
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/* ------------------------------------------------------------------ is / is not */

export function ValuePicker({
  rowLabel,
  selected,
  onChange,
  state,
  onOpen,
  onRetry,
  labelOf,
  windowNote,
  missingNote,
  emptyNote,
  t,
}: {
  /** The row's name ("Campaign"): names the trigger, the popover and its search box. */
  rowLabel: string;
  selected: string[];
  onChange: (values: string[]) => void;
  /** undefined = not requested yet. */
  state: ValuesState | undefined;
  /** The popover is opening: load the options if they aren't loaded (the card ignores repeats). */
  onOpen: () => void;
  onRetry: () => void;
  /** A value's text (known labels, then the loaded options, then a fallback). */
  labelOf: (value: string) => string;
  /** Where the options come from ("Values with AppLovin data in the last 89 days"); null = none (hours). */
  windowNote: string | null;
  /** Under a picked value the loaded list doesn't have ("no data in the last 89 days"); null = never said (hours). */
  missingNote: string | null;
  /** The text when the loaded list is empty. */
  emptyNote: string;
  t: ApplovinFiltersMessages;
}) {
  const [query, setQuery] = useState("");
  // the search box takes the focus on a mouse / trackpad only: on a phone it would pop the keyboard over the list
  const [focusSearch, setFocusSearch] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const name = fmt(t.valuesFor, { row: rowLabel });
  const summary = selected.map(labelOf).join(", ");
  const full = selected.length >= MAX_FILTER_VALUES;

  function toggle(value: string) {
    if (selected.includes(value)) onChange(selected.filter((v) => v !== value));
    else if (!full) onChange([...selected, value]);
  }

  /** ↑/↓/Home/End between the options (and ↑ from the first back to the search box). */
  function listKeys(e: ReactKeyboardEvent<HTMLElement>) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && e.key !== "Home" && e.key !== "End") return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>("button[aria-pressed]:not([disabled])")];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    if (e.key === "ArrowUp" && i === 0 && searchRef.current) {
      searchRef.current.focus();
      return;
    }
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1 : i + (e.key === "ArrowDown" ? 1 : -1);
    items[Math.max(0, Math.min(items.length - 1, next))]?.focus();
  }

  return (
    <div className="min-w-[min(12rem,100%)] flex-1">
      <Popover
        width={340}
        label={name}
        trigger={({ open, toggle: flip, id }) => (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={id}
            aria-label={`${name}: ${summary || t.anyValue}`}
            onClick={() => {
              if (!open) {
                setQuery("");
                setFocusSearch(window.matchMedia("(pointer: fine)").matches);
                onOpen();
              }
              flip();
            }}
            className={cx(
              "flex h-8 w-full min-w-0 items-center gap-1.5 rounded-lg border bg-surface px-2.5 text-left text-[13px] hover:bg-surface-hover",
              "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent pointer-coarse:h-10",
              selected.length ? "border-line-strong" : "border-input-border/60",
            )}
          >
            <span className={cx("min-w-0 flex-1 truncate", !summary && "text-faint")}>{summary || t.anyValue}</span>
            {selected.length > 1 ? (
              <span aria-hidden className="tnum rounded bg-surface-selected px-1.5 text-xs leading-5 font-medium text-ink">
                {selected.length}
              </span>
            ) : null}
            <IconChevronDown size={14} className="shrink-0 text-subdued" />
          </button>
        )}
      >
        {(close) => {
          if (!state || state.status === "loading") {
            return (
              <p role="status" className="px-2 py-3 text-[13px] text-subdued">
                {t.loadingValues}
              </p>
            );
          }
          if (state.status === "error") {
            return (
              <div role="alert" className="flex flex-col items-start gap-2 p-2 text-[13px] text-ink">
                <p className="break-words">{state.message}</p>
                <button
                  type="button"
                  onClick={() => (state.session ? window.location.reload() : onRetry())}
                  className="h-8 rounded-lg bg-surface px-3 text-[13px] font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover pointer-coarse:h-10"
                >
                  {state.session ? t.reload : t.retry}
                </button>
              </div>
            );
          }

          // selected values AppLovin has no data for any more (a paused campaign, an old saved report) stay listed,
          // first, so they can still be unticked
          const known = new Set(state.values.map((o) => o.value));
          const missing = selected.filter((v) => !known.has(v)).map((v) => ({ value: v, label: labelOf(v), missing: true }));
          const all = [...missing, ...state.values.map((o) => ({ ...o, missing: false }))];
          const q = fold(query.trim());
          const matches = q ? all.filter((o) => fold(o.label).includes(q) || o.value.toLowerCase().startsWith(q)) : all;
          const shown = matches.slice(0, MAX_SHOWN);
          const withSearch = all.length > SEARCH_FROM;

          return (
            <div className="flex flex-col gap-1">
              {withSearch ? (
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  // fine pointers only (focusSearch); Escape / Done give the focus back to the trigger (Popover)
                  autoFocus={focusSearch}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown") {
                      e.preventDefault();
                      e.currentTarget.parentElement?.querySelector<HTMLElement>("button[aria-pressed]:not([disabled])")?.focus();
                    } else if (e.key === "Enter") {
                      // Enter picks the first match: type "vin", Enter
                      e.preventDefault();
                      if (q && shown[0]) toggle(shown[0].value);
                    }
                  }}
                  placeholder={t.searchPlaceholder}
                  aria-label={fmt(t.searchLabel, { row: rowLabel })}
                  autoComplete="off"
                  spellCheck={false}
                  className="h-8 w-full rounded-lg border border-input-border bg-surface px-2 text-[13px] outline-none placeholder:text-faint focus:border-accent focus:ring-2 focus:ring-accent/20 pointer-coarse:h-10 [&::-webkit-search-cancel-button]:hidden"
                />
              ) : null}

              {shown.length ? (
                <div role="group" aria-label={name} onKeyDown={listKeys} className="flex max-h-64 flex-col overflow-y-auto">
                  {shown.map((o) => {
                    const on = selected.includes(o.value);
                    return (
                      <button
                        key={o.value}
                        type="button"
                        aria-pressed={on}
                        disabled={!on && full}
                        onClick={() => toggle(o.value)}
                        className="flex shrink-0 items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-50 pointer-coarse:min-h-10 pointer-coarse:items-center"
                      >
                        <span
                          className={cx(
                            "mt-0.5 grid size-4 shrink-0 place-items-center rounded border pointer-coarse:mt-0",
                            on ? "border-primary bg-primary text-white" : "border-input-border bg-surface",
                          )}
                        >
                          {on ? <IconCheck size={12} /> : null}
                        </span>
                        <span className="min-w-0 flex-1 break-words">
                          {o.label}
                          {o.missing && missingNote ? <span className="block text-xs text-subdued">{missingNote}</span> : null}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="px-2 py-3 text-[13px] text-subdued">{q ? fmt(t.noMatches, { query: query.trim() }) : emptyNote}</p>
              )}

              {matches.length > shown.length ? (
                <p className="px-2 text-xs text-subdued">{fmt(t.moreValues, { shown: shown.length, total: matches.length })}</p>
              ) : null}
              {full ? <p className="px-2 text-xs text-subdued">{fmt(t.maxValues, { max: MAX_FILTER_VALUES })}</p> : null}

              <div className="mt-0.5 flex items-center justify-between gap-2 border-t border-line px-1 pt-1.5">
                {selected.length ? (
                  <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-subdued">
                    <span className="tnum">{fmt(t.selectedCount, { count: selected.length })}</span>
                    <button type="button" onClick={() => onChange([])} className="font-medium text-accent hover:underline pointer-coarse:min-h-10">
                      {t.clearSelection}
                    </button>
                  </span>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={close}
                  className="h-7 shrink-0 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover pointer-coarse:h-10"
                >
                  {t.done}
                </button>
              </div>
              {windowNote ? <p className="px-1 pb-0.5 text-xs text-subdued">{windowNote}</p> : null}
            </div>
          );
        }}
      </Popover>
    </div>
  );
}

/* ------------------------------------------------------------------ contains */

/**
 * "contains": the texts a name may contain, as chips in a field. Enter, a comma or leaving the field adds the typed
 * text (so a text typed just before ▶ Run isn't lost: the field blurs before the click); Backspace in the empty field
 * removes the last chip. A comma separates texts everywhere in this URL, so "a,b" becomes two chips. AppLovin's
 * `filter_ilike_` is case-insensitive: "Anker" and "anker" are one chip.
 */
export function ContainsInput({
  rowLabel,
  values,
  onChange,
  t,
}: {
  rowLabel: string;
  values: string[];
  onChange: (values: string[]) => void;
  t: ApplovinFiltersMessages;
}) {
  const [text, setText] = useState("");
  const hintId = useId();

  function commit(raw: string) {
    setText("");
    const next = [...values];
    for (const part of raw.split(",")) {
      // the URL parser's rules (lib/applovin/params.ts): no control characters, at most 100 characters
      const v = part.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 100);
      if (v && next.length < MAX_FILTER_VALUES && !next.some((x) => x.toLowerCase() === v.toLowerCase())) next.push(v);
    }
    if (next.length !== values.length) onChange(next);
  }

  return (
    <div
      className={cx(
        "flex min-h-8 min-w-[min(12rem,100%)] flex-1 flex-wrap items-center gap-1 rounded-lg border bg-surface px-1.5 py-[3px] pointer-coarse:min-h-10",
        "focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20",
        values.length ? "border-line-strong" : "border-input-border/60",
      )}
    >
      {values.map((v) => (
        <Chip key={v} label={v} removeLabel={fmt(t.removeValue, { value: v })} onRemove={() => onChange(values.filter((x) => x !== v))} />
      ))}
      <input
        value={text}
        onChange={(e) => {
          const next = e.target.value;
          if (next.includes(",")) commit(next); // a pasted "a, b" or a typed comma
          else setText(next);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit(text);
          } else if (e.key === "Backspace" && !text && values.length) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={() => text.trim() && commit(text)}
        placeholder={values.length ? undefined : t.containsPlaceholder}
        aria-label={fmt(t.containsFor, { row: rowLabel })}
        aria-describedby={hintId}
        disabled={values.length >= MAX_FILTER_VALUES}
        maxLength={100}
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        className="h-6 min-w-24 flex-1 bg-transparent px-1 text-[13px] outline-none placeholder:text-faint pointer-coarse:h-8"
      />
      <span id={hintId} className="sr-only">
        {t.containsHint}
      </span>
    </div>
  );
}

function Chip({ label, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: () => void }) {
  return (
    <span className="inline-flex max-w-full items-center gap-0.5 rounded-md bg-surface-selected py-0.5 pr-0.5 pl-2 text-xs text-ink">
      <span className="truncate">{label}</span>
      <button
        type="button"
        aria-label={removeLabel}
        onClick={onRemove}
        // the 20px button gets a ~40px touch area without growing the chip
        className="relative grid size-5 shrink-0 place-items-center rounded text-subdued hover:bg-black/10 hover:text-ink focus-visible:outline-2 focus-visible:outline-accent pointer-coarse:after:absolute pointer-coarse:after:-inset-2.5 pointer-coarse:after:content-['']"
      >
        <IconX size={12} />
      </button>
    </span>
  );
}
