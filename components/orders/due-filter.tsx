"use client";

import { Suspense, use, useEffect, useRef, useState } from "react";
import { CalendarRange, type CalendarRangeValue } from "@/components/client/calendar-range";
import { Popover, radioGroupKeys } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { IconChevronDown } from "@/components/ui/icons";
import { formatRangeLabel, isValidYmd } from "@/lib/date-range";
import { formatCalendarDate } from "@/lib/format";
import { intlLocale, type Locale } from "@/lib/i18n/config";

/**
 * "Hạn phản hồi ▾" pill of the orders list: the disputes waiting for a response whose evidence is due on some days —
 * a preset (today, tomorrow, the next 3 / 7 / 14 days) or days picked on the calendar (one day: click it twice, or
 * click it and Apply). Writes `?due=<preset>` or `?due=custom&due_from=&due_to=` (each pick adds a history entry; the
 * page cursor is dropped, like every filter). The server reads the due dates and turns the days into orders
 * (lib/shopify/orders.ts dueOrderIds), so this only edits the URL.
 * `counts` (the store's disputes each preset matches) streams in as a promise read inside the open panel, so the
 * pill is never swapped for another instance when they arrive — an open panel stays open.
 */

/** Preset value → how many of the store's disputes waiting for a response it matches; null when unknown. */
export type DueCounts = Record<string, number> | null;

export type DueFilterProps = {
  label: string;
  /** Committed preset, "custom", or null (no due filter). */
  value: string | null;
  /** Committed custom days ("YYYY-MM-DD", shop-local, inclusive). */
  from: string | null;
  to: string | null;
  presets: { value: string; label: string }[];
  counts?: Promise<DueCounts>;
  /** Shop-local today: the calendar's first day (nothing still waiting is due earlier). */
  today: string;
  /** The calendar's last day. */
  max: string;
  lang: Locale;
  /** What the filter counts, under the options. */
  hint: string;
  /** Screen-reader text of a preset's count: "{count} disputes" / "1 dispute". */
  countLabel: { one: string; other: string };
  labels: { custom: string; apply: string; cancel: string; prevMonth: string; nextMonth: string; pickEnd: string; clear: string };
};

/** Wide enough for the calendar's two months from sm up (one month on phones), like the date range picker. */
const CUSTOM_WIDTH = 576;
const KEYS = ["due", "due_from", "due_to"] as const;
const NONE = { value: null, from: null, to: null } as const;

/**
 * The due filter a URL holds, read like the server reads it (parseOrderFilters): a known preset, or a custom range of
 * two real days (to = from when left out, swapped when reversed). Anything else is no filter — a hand-edited or
 * cut-off link must not reach the date formatting, which throws on "2026-12".
 */
function dueIn(search: URLSearchParams, presets: readonly { value: string }[]): { value: string | null; from: string | null; to: string | null } {
  const value = search.get("due");
  if (value === "custom") {
    const from = search.get("due_from");
    const to = search.get("due_to") ?? from;
    if (!isValidYmd(from) || !isValidYmd(to)) return NONE;
    return from <= to ? { value, from, to } : { value, from: to, to: from };
  }
  return value && presets.some((p) => p.value === value) ? { value, from: null, to: null } : NONE;
}

export function DueDateFilter(props: DueFilterProps) {
  const { setParams, pendingSearch } = useUrlState();
  const [custom, setCustom] = useState(false);
  const { label, presets, lang } = props;

  // Optimistic: the in-flight URL while a change is loading (only its due keys, validated), else the committed filter.
  const shown = pendingSearch ? dueIn(pendingSearch, presets) : { value: props.value, from: props.from, to: props.to };
  const preset = presets.find((p) => p.value === shown.value);
  const picked =
    shown.value === "custom" && isValidYmd(shown.from) && isValidYmd(shown.to)
      ? formatRangeLabel(shown.from, shown.to, lang)
      : (preset?.label ?? null);
  const summary = picked ? `${label}: ${picked}` : label;

  return (
    // the options are a named radiogroup: the panel isn't named a second time (like a single-select FilterPill)
    <Popover
      width={custom ? CUSTOM_WIDTH : 260}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={() => {
            if (!open) setCustom(shown.value === "custom");
            toggle();
          }}
          aria-expanded={open}
          aria-controls={id}
          className={`inline-flex h-7 max-w-72 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
            picked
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
        <DuePanel
          {...props}
          shown={shown}
          active={picked != null}
          custom={custom}
          onCustom={() => setCustom(true)}
          onPick={(updates) => {
            setParams(updates);
            close();
          }}
          onCancel={close}
        />
      )}
    </Popover>
  );
}

/** One preset's count, once `counts` has arrived (inside its own Suspense: the option renders without it meanwhile). */
function PresetCount({ counts, preset, label }: { counts: Promise<DueCounts>; preset: string; label: { one: string; other: string } }) {
  const n = use(counts)?.[preset];
  if (n == null) return null;
  return (
    <span className={`text-xs tnum ${n ? "text-ink" : "text-faint"}`}>
      <span aria-hidden>{n}</span>
      <span className="sr-only">{(n === 1 ? label.one : label.other).replace("{count}", String(n))}</span>
    </span>
  );
}

function DuePanel({
  label,
  presets,
  counts,
  today,
  max,
  lang,
  hint,
  countLabel,
  labels,
  shown,
  active,
  custom,
  onCustom,
  onPick,
  onCancel,
}: DueFilterProps & {
  shown: { value: string | null; from: string | null; to: string | null };
  active: boolean;
  custom: boolean;
  onCustom: () => void;
  onPick: (u: Record<(typeof KEYS)[number], string | null>) => void;
  onCancel: () => void;
}) {
  // starts on the days filtered now, so "Custom" is a tweak of them
  const [picked, setPicked] = useState<CalendarRangeValue>({ from: shown.value === "custom" ? shown.from : null, to: shown.value === "custom" ? shown.to : null });
  const form = useRef<HTMLFormElement>(null);

  // On a phone the panel can be shorter than the options and the calendar: scroll it until Apply shows (as the
  // date range picker does), by the panel's scrollTop so the page under the fixed panel stays put.
  useEffect(() => {
    const el = form.current;
    const box = el?.offsetParent;
    if (!custom || !el || !(box instanceof HTMLElement)) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight + 8;
    if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = Math.min(top, bottom - box.clientHeight);
  }, [custom]);

  const item = (on: boolean) =>
    `flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${on ? "bg-surface-selected font-semibold" : ""}`;
  const readout = picked.from ? (picked.to ? formatRangeLabel(picked.from, picked.to, lang) : `${formatCalendarDate(picked.from, lang)} – …`) : "";

  return (
    <div className="flex flex-col gap-1">
      <div role="radiogroup" aria-label={label} onKeyDown={radioGroupKeys} className={`grid grid-cols-1 gap-0.5 ${custom ? "sm:grid-cols-3" : ""}`}>
        {presets.map((p) => {
          const on = !custom && shown.value === p.value;
          return (
            <button
              key={p.value}
              type="button"
              role="radio"
              aria-checked={on}
              className={item(on)}
              onClick={() => onPick({ due: p.value, due_from: null, due_to: null })}
            >
              <span>{p.label}</span>
              {counts ? (
                <Suspense fallback={null}>
                  <PresetCount counts={counts} preset={p.value} label={countLabel} />
                </Suspense>
              ) : null}
            </button>
          );
        })}
        <button type="button" role="radio" aria-checked={custom} className={item(custom)} onClick={onCustom}>
          {labels.custom}
        </button>
      </div>
      {custom ? (
        <form
          ref={form}
          className="mt-1 flex flex-col gap-2 border-t border-line px-1 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (picked.from) onPick({ due: "custom", due_from: picked.from, due_to: picked.to ?? picked.from });
          }}
        >
          <p className="min-h-5 text-[13px] font-semibold text-ink tnum" aria-live="polite">
            {readout}
            {picked.from && !picked.to ? <span className="ml-2 font-normal text-subdued">{labels.pickEnd}</span> : null}
          </p>
          <CalendarRange
            value={picked}
            onChange={setPicked}
            min={today}
            max={max < today ? today : max}
            today={today}
            ahead
            locale={intlLocale[lang]}
            labels={{ prev: labels.prevMonth, next: labels.nextMonth }}
          />
          <div className="flex justify-end gap-2 pb-1">
            <button
              type="button"
              onClick={onCancel}
              className="h-7 rounded-lg px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
            >
              {labels.cancel}
            </button>
            <button
              type="submit"
              disabled={!picked.from}
              className="h-7 rounded-lg bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50"
            >
              {labels.apply}
            </button>
          </div>
        </form>
      ) : null}
      <p className="px-2 pt-1 text-xs text-subdued">{hint}</p>
      {active ? (
        <button
          type="button"
          onClick={() => onPick({ due: null, due_from: null, due_to: null })}
          className="mt-1 border-t border-line px-2 pt-2 pb-1 text-left text-xs font-medium text-accent hover:underline"
        >
          {labels.clear}
        </button>
      ) : null}
    </div>
  );
}
