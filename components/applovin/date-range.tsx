"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarRange, type CalendarRangeValue } from "@/components/client/calendar-range";
import { Popover, radioGroupKeys } from "@/components/client/filters";
import { useUrlState } from "@/components/client/url-state";
import { InfoTip } from "@/components/ui/info-tip";
import { IconCalendar, IconChevronDown } from "@/components/ui/icons";
import { cx } from "@/components/ui/primitives";
import { intlLocale, type Locale } from "@/lib/i18n/config";

/**
 * The AppLovin report's date control, worded like AppLovin's dashboard: a "UTC" chip, then
 * "Today: 2026-11-30 - 2026-11-30" (ISO dates, the preset's name first) with a calendar icon. A popover lists
 * AppLovin's presets (lib/applovin/params.ts APPLOVIN_PRESETS, in its order) and a custom range on the app's
 * two-month calendar.
 *
 * Why not the shared DateRangePicker: AppLovin keeps only the last 89 days (start ≥ today − 88, UTC), so the calendar
 * gets a `min` as well as a `max` — days AppLovin would refuse can't be picked — and the label and the read-out are
 * AppLovin's ISO dates instead of the app's localized "Nov 1 – Nov 7". Every date is a UTC calendar date: the server
 * passes `today` (UTC), `min`, and the resolved `from` / `to`, so nothing here reads a clock (no hydration mismatch).
 *
 * Writes (a history entry each, page reset): ?range=<preset> (the default preset removes it) or
 * ?range=custom&from=&to=. A range reaching further back than an hourly report allows is shortened by the page's
 * parser (and the page says so), not here: grouping by hour is a Customize filters choice that may come later.
 */

export type AppLovinDateRangeLabels = {
  custom: string;
  dateRange: string;
  apply: string;
  cancel: string;
  prevMonth: string;
  nextMonth: string;
  pickEnd: string;
  utc: string;
  utcHint: string;
};

export type AppLovinDateRangeProps = {
  /** The current preset, or "custom". */
  value: string;
  /** The report's dates (after the lookback clamp), "YYYY-MM-DD", UTC. */
  from: string;
  to: string;
  /** Today in UTC: the calendar's last day. */
  today: string;
  /** AppLovin's oldest start (today − 88): the calendar's first day. */
  min: string;
  /** The button's text, e.g. "Today: 2026-11-30 - 2026-11-30". */
  label: string;
  /** The calendar's month and weekday names. */
  lang: Locale;
  presets: { value: string; label: string }[];
  /** The preset a URL without `range` means (written as no param). */
  defaultPreset: string;
  labels: AppLovinDateRangeLabels;
};

/** Wide enough for the calendar's two months from sm up (one month, full width, on phones). */
const CUSTOM_WIDTH = 576;

export function AppLovinDateRange(props: AppLovinDateRangeProps) {
  const { navigate, currentUrl } = useUrlState();
  const { labels } = props;
  // like the results toolbar (report-toolbar.tsx useApply): the URL being loaded, back to page 1, commas kept literal
  // ("group=date,campaign") — the report's one canonical URL (lib/applovin/params.ts appLovinSearch)
  const apply = (updates: Record<string, string | null>) => {
    const url = currentUrl();
    for (const [key, value] of Object.entries(updates)) {
      url.searchParams.delete(key);
      if (value) url.searchParams.set(key, value);
    }
    url.searchParams.delete("p");
    navigate(url.pathname + url.search.replace(/%2C/gi, ","));
  };
  // lifted out of the panel so the popover can widen for the calendar; reset to the current value on every open
  const [custom, setCustom] = useState(false);
  return (
    <div className="inline-flex h-8 max-w-full min-w-0 items-center rounded-lg bg-surface shadow-[var(--shadow-button)]">
      {/* the UTC chip explains itself on tap / click (a title= tooltip never reaches phones or keyboards) */}
      <span className="flex h-full items-center border-r border-line pr-1.5 pl-2">
        <InfoTip label={labels.utc} trigger={<span className="text-[11px] font-semibold tracking-wide text-subdued">{labels.utc}</span>}>
          {labels.utcHint}
        </InfoTip>
      </span>
      <Popover
        width={custom ? CUSTOM_WIDTH : 320}
        // the label truncates instead of pushing Refresh onto a line of its own (phones)
        className="min-w-0"
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={() => {
              if (!open) setCustom(props.value === "custom");
              toggle();
            }}
            aria-expanded={open}
            aria-controls={id}
            aria-label={`${labels.dateRange} (${labels.utc}): ${props.label}`}
            className="inline-flex h-8 max-w-full min-w-0 items-center gap-1.5 rounded-r-lg px-2.5 text-xs font-medium tnum hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
          >
            <span className="truncate">{props.label}</span>
            <IconCalendar size={14} className="shrink-0" />
            <IconChevronDown size={14} className="-ml-1 shrink-0 text-subdued" />
          </button>
        )}
      >
        {(close) => (
          <RangePanel
            {...props}
            custom={custom}
            onCustom={() => setCustom(true)}
            onPick={(updates) => {
              apply(updates);
              close();
            }}
            onCancel={close}
          />
        )}
      </Popover>
    </div>
  );
}

function RangePanel({
  value,
  from,
  to,
  today,
  min,
  lang,
  presets,
  defaultPreset,
  labels,
  custom,
  onCustom,
  onPick,
  onCancel,
}: AppLovinDateRangeProps & {
  custom: boolean;
  onCustom: () => void;
  onPick: (u: Record<string, string | null>) => void;
  onCancel: () => void;
}) {
  // starts on the range shown now (a preset's resolved dates too), so "Custom" is a tweak of it
  const [picked, setPicked] = useState<CalendarRangeValue>({ from, to });
  const form = useRef<HTMLFormElement>(null);

  // "Custom" adds the calendar under the presets: on a phone the panel can be shorter than both, so scroll it until
  // the calendar and Apply show (the shared DateRangePicker does the same). Sets the panel's scrollTop rather than
  // calling scrollIntoView, which may scroll the page under the fixed panel too.
  useEffect(() => {
    const el = form.current;
    const box = el?.offsetParent;
    if (!custom || !el || !(box instanceof HTMLElement)) return;
    const top = el.offsetTop;
    const bottom = top + el.offsetHeight + 8;
    if (bottom > box.scrollTop + box.clientHeight) box.scrollTop = Math.min(top, bottom - box.clientHeight);
  }, [custom]);

  const item = (active: boolean) =>
    cx("rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover pointer-coarse:min-h-11", active && "bg-surface-selected font-semibold");
  // ISO, like the button and AppLovin's own picker
  const readout = picked.from ? `${picked.from} - ${picked.to ?? "…"}` : "";

  return (
    <div className="flex flex-col gap-1">
      <div role="radiogroup" aria-label={labels.dateRange} onKeyDown={radioGroupKeys} className={cx("grid grid-cols-2 gap-0.5", custom && "sm:grid-cols-4")}>
        {presets.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={!custom && value === p.value}
            className={item(!custom && value === p.value)}
            onClick={() => onPick({ range: p.value === defaultPreset ? null : p.value, from: null, to: null })}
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
            min={min}
            max={today}
            locale={intlLocale[lang]}
            labels={{ prev: labels.prevMonth, next: labels.nextMonth }}
          />
          <div className="flex justify-end gap-2 pb-1">
            <button
              type="button"
              onClick={onCancel}
              className="h-7 rounded-lg px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover pointer-coarse:h-10"
            >
              {labels.cancel}
            </button>
            <button
              type="submit"
              disabled={!picked.from}
              className="h-7 rounded-lg bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary-hover disabled:opacity-50 pointer-coarse:h-10"
            >
              {labels.apply}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
