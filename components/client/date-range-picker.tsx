"use client";

import { useEffect, useRef, useState } from "react";
import { IconCalendar, IconChevronDown } from "@/components/ui/icons";
import { formatRangeLabel } from "@/lib/date-range";
import { formatCalendarDate } from "@/lib/format";
import { intlLocale, type Locale } from "@/lib/i18n/config";
import { CalendarRange, type CalendarRangeValue } from "./calendar-range";
import { Popover, radioGroupKeys } from "./filters";
import { useUrlState } from "./url-state";

/**
 * Shopify-style date range button + popover (preset list, a custom range on a calendar, optional comparison).
 * Server passes the resolved state and all labels (no i18n runtime on the client).
 *
 * Writes: ?range=<preset> | ?range=custom&from=&to=   and   ?compare=<preset>   (each pick adds a history entry)
 * `allowAll` adds an "All time" option (range param removed) — used by list pages where no date filter is the default.
 * The custom range uses the same localized two-month calendar as the Export dialog (CalendarRange), not native
 * date inputs, whose format follows the browser's language (11/03 vs 03/11) instead of the page's.
 */

export type DateRangePickerProps = {
  /** Current preset or "custom"; null = no date filter ("All time"). */
  value: string | null;
  from: string | null;
  to: string | null;
  today: string;
  /** Button text, e.g. "Last 30 days" or "Nov 1 – Nov 7, 2026". */
  label: string;
  /** UI language: the calendar's month / weekday names and the read-out of the picked range. */
  lang: Locale;
  presets: { value: string; label: string }[];
  labels: {
    custom: string;
    dateRange: string;
    apply: string;
    cancel: string;
    prevMonth: string;
    nextMonth: string;
    pickEnd: string;
    allTime?: string;
    compareTo?: string;
  };
  allowAll?: boolean;
  comparison?: { value: string; label: string; options: { value: string; label: string }[] };
};

/** Wide enough for the calendar's two months from sm up (one month, full width, on phones). */
const CUSTOM_WIDTH = 576;

export function DateRangePicker(props: DateRangePickerProps) {
  const { setParams } = useUrlState();
  const { labels, comparison } = props;
  // Lifted out of the panel so the popover can widen for the calendar; reset to the current value on every open.
  const [custom, setCustom] = useState(false);
  // A fragment, not a wrapper: both buttons are items of the caller's flex-wrap row (a filter bar or the Page
  // actions), so a short neighbour ("Daily ▾", Refresh) shares a line with the date instead of always wrapping.
  return (
    <>
      <Popover
        width={custom ? CUSTOM_WIDTH : 320}
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={() => {
              if (!open) setCustom(props.value === "custom");
              toggle();
            }}
            aria-expanded={open}
            aria-controls={id}
            aria-label={`${labels.dateRange}: ${props.label}`}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
          >
            <IconCalendar size={14} />
            {props.label}
          </button>
        )}
      >
        {(close) => (
          <RangePanel
            {...props}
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

      {comparison ? (
        // phones: the long "Compare to: …" button goes last, so the date and the short controls share the first line
        <div className="max-sm:order-last">
          <Popover
            width={280}
            trigger={({ open, toggle, id }) => (
              <button
                type="button"
                onClick={toggle}
                aria-expanded={open}
                aria-controls={id}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
              >
                {comparison.label}
                <IconChevronDown size={14} />
              </button>
            )}
          >
            {(close) => (
              <div className="flex flex-col" role="radiogroup" aria-label={labels.compareTo} onKeyDown={radioGroupKeys}>
                {labels.compareTo ? (
                  <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">
                    {labels.compareTo}
                  </p>
                ) : null}
                {comparison.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="radio"
                    aria-checked={o.value === comparison.value}
                    onClick={() => {
                      setParams({ compare: o.value }, { resetPage: false });
                      close();
                    }}
                    className={`rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${
                      o.value === comparison.value ? "bg-surface-selected font-semibold" : ""
                    }`}
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            )}
          </Popover>
        </div>
      ) : null}
    </>
  );
}

function RangePanel({
  value,
  from,
  to,
  today,
  lang,
  presets,
  labels,
  allowAll,
  custom,
  onCustom,
  onPick,
  onCancel,
}: DateRangePickerProps & {
  custom: boolean;
  onCustom: () => void;
  onPick: (u: Record<string, string | null>) => void;
  onCancel: () => void;
}) {
  // starts on the range shown now (a preset's resolved dates too), so "Custom" is a tweak of it
  const [picked, setPicked] = useState<CalendarRangeValue>({ from, to });
  const form = useRef<HTMLFormElement>(null);

  // "Custom" adds the calendar under the presets: on a phone the panel can be shorter than both, so scroll it
  // until the calendar and Apply show (or the calendar's top, if even that doesn't fit). Runs after the Popover
  // has placed the panel for its new content. Sets the panel's scrollTop rather than calling scrollIntoView,
  // which may scroll the page under the fixed panel too.
  useEffect(() => {
    const el = form.current;
    const box = el?.offsetParent; // the Popover's panel: position fixed, it scrolls
    if (!custom || !el || !(box instanceof HTMLElement)) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight + 8; // and a little of the panel's padding
    if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = Math.min(top, bottom - box.clientHeight);
  }, [custom]);

  const item = (active: boolean) =>
    `rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${active ? "bg-surface-selected font-semibold" : ""}`;
  const readout = picked.from
    ? picked.to
      ? formatRangeLabel(picked.from, picked.to, lang)
      : `${formatCalendarDate(picked.from, lang)} – …`
    : "";

  return (
    <div className="flex flex-col gap-1">
      <div
        role="radiogroup"
        aria-label={labels.dateRange}
        onKeyDown={radioGroupKeys}
        className={`grid grid-cols-2 gap-0.5 ${custom ? "sm:grid-cols-4" : ""}`}
      >
        {allowAll ? (
          <button
            type="button"
            role="radio"
            aria-checked={!custom && value == null}
            className={item(!custom && value == null)}
            onClick={() => onPick({ range: null, from: null, to: null })}
          >
            {labels.allTime}
          </button>
        ) : null}
        {presets.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={!custom && value === p.value}
            className={item(!custom && value === p.value)}
            onClick={() => onPick({ range: p.value, from: null, to: null })}
          >
            {p.label}
          </button>
        ))}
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
            if (picked.from) onPick({ range: "custom", from: picked.from, to: picked.to ?? picked.from });
          }}
        >
          <p className="min-h-5 text-[13px] font-semibold text-ink tnum" aria-live="polite">
            {readout}
            {picked.from && !picked.to ? <span className="ml-2 font-normal text-subdued">{labels.pickEnd}</span> : null}
          </p>
          <CalendarRange
            value={picked}
            onChange={setPicked}
            max={today}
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
    </div>
  );
}
