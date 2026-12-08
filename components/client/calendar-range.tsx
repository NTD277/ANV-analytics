"use client";

import { useMemo, useState } from "react";
import { IconChevronLeft, IconChevronRight } from "@/components/ui/icons";

/**
 * Two-month calendar range picker (Shopify admin style; phones show only one month): Sunday-first grids,
 * ← → month navigation, click a start day then an end day, highlighted range. Works purely on "YYYY-MM-DD"
 * strings, so the dates are whatever calendar the caller uses (the shop's timezone); days after `max` (and before
 * `min`) are disabled.
 * `ahead`: a calendar of coming days (from `min` = today on): it opens on the range's first month, or `min`'s, on the
 * LEFT, and phones show that left month — instead of a calendar of past days, which ends on the right with today.
 */

export type CalendarRangeValue = { from: string | null; to: string | null };

const pad = (n: number) => String(n).padStart(2, "0");
const ymd = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
/** "YYYY-MM" + n months. */
function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${pad((t % 12) + 1)}`;
}
const utc = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};

export function CalendarRange({
  value,
  onChange,
  max,
  min,
  today,
  ahead = false,
  locale,
  labels,
}: {
  value: CalendarRangeValue;
  onChange: (v: CalendarRangeValue) => void;
  /** Last selectable day (today in the shop timezone). */
  max: string;
  min?: string;
  /** The day marked as today (underlined, aria-current); defaults to `max` (calendars of past days end today). */
  today?: string;
  /** Coming days (see above): the left month leads — it opens there and phones show it. */
  ahead?: boolean;
  /** BCP-47 locale for month / weekday names, e.g. "en-US". */
  locale: string;
  labels: { prev: string; next: string };
}) {
  const maxMonth = max.slice(0, 7);
  const minMonth = min?.slice(0, 7);
  const clamp = (ym: string) => (ym > maxMonth ? maxMonth : minMonth && ym < minMonth ? minMonth : ym);
  // The left month; the right one is left + 1. Past days: it opens with the range's end month on the right (phones
  // show only that one; from sm up a range that started the month before is whole), and the right month stays within
  // the months of `min` … `max`. Coming days (`ahead`): it opens with the range's first month (or `min`'s) on the
  // left, and the left month — the one phones show — stays within them.
  const [left, setLeft] = useState(() =>
    ahead ? clamp((value.from ?? value.to ?? min ?? max).slice(0, 7)) : shiftMonth(clamp((value.to ?? value.from ?? max).slice(0, 7)), -1),
  );
  const [hover, setHover] = useState<string | null>(null);

  const fmt = useMemo(
    () => ({
      month: new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }),
      weekday: new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }),
      full: new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" }),
    }),
    [locale],
  );
  // 2023-01-01 was a Sunday
  const weekdays = useMemo(() => Array.from({ length: 7 }, (_, i) => fmt.weekday.format(utc(`2023-01-0${i + 1}`))), [fmt]);

  const { from, to } = value;
  const end = to ?? (from && hover && hover >= from ? hover : null);

  function pick(day: string) {
    if (!from || to) onChange({ from: day, to: null });
    else if (day < from) onChange({ from: day, to: from });
    else onChange({ from, to: day });
  }

  // both on the month phones show (the right one; the left one for `ahead`)
  const shown = ahead ? left : shiftMonth(left, 1);
  const canNext = shown < maxMonth;
  const canPrev = !minMonth || shown > minMonth;
  const navBtn =
    "grid size-8 place-items-center rounded-lg hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-30";

  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <div className="absolute inset-x-0 top-0 flex justify-between">
        <button type="button" className={navBtn} onClick={() => setLeft(shiftMonth(left, -1))} disabled={!canPrev} aria-label={labels.prev}>
          <IconChevronLeft />
        </button>
        <button type="button" className={navBtn} onClick={() => setLeft(shiftMonth(left, 1))} disabled={!canNext} aria-label={labels.next}>
          <IconChevronRight />
        </button>
      </div>
      <div className="grid gap-6 sm:grid-cols-2">
        {[left, shiftMonth(left, 1)].map((ym, idx) => (
          <Month
            key={ym}
            ym={ym}
            hideOnPhone={idx === (ahead ? 1 : 0)}
            title={fmt.month.format(utc(`${ym}-01`))}
            weekdays={weekdays}
            fullDate={(d) => fmt.full.format(utc(d))}
            from={from}
            end={end}
            max={max}
            min={min}
            today={today ?? max}
            onPick={pick}
            onHover={setHover}
          />
        ))}
      </div>
    </div>
  );
}

function Month({
  ym,
  title,
  weekdays,
  fullDate,
  from,
  end,
  max,
  min,
  today,
  hideOnPhone,
  onPick,
  onHover,
}: {
  ym: string;
  title: string;
  weekdays: string[];
  fullDate: (d: string) => string;
  from: string | null;
  end: string | null;
  max: string;
  min?: string;
  today: string;
  hideOnPhone: boolean;
  onPick: (d: string) => void;
  onHover: (d: string | null) => void;
}) {
  const [y, m] = ym.split("-").map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(); // 0 = Sunday
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const cells: (string | null)[] = [...Array.from({ length: lead }, () => null), ...Array.from({ length: days }, (_, i) => ymd(y, m, i + 1))];
  const lo = from;
  const hi = end ?? from;
  return (
    <div className={hideOnPhone ? "hidden sm:block" : undefined}>
      <p className="mb-2 flex h-8 items-center justify-center text-[13px] font-semibold text-ink" aria-live="polite">
        {title}
      </p>
      <div role="group" aria-label={title} className="grid grid-cols-7 gap-y-0.5 text-center">
        {weekdays.map((w) => (
          <span key={w} aria-hidden className="pb-1 text-xs text-subdued">
            {w}
          </span>
        ))}
        {cells.map((d, i) => {
            if (!d) return <span key={`b${i}`} />;
            const disabled = d > max || (min != null && d < min);
            const isEdge = d === lo || d === hi;
            const inRange = lo != null && hi != null && d > lo && d < hi;
            const leftCap = d === lo && hi != null && hi > lo;
            const rightCap = d === hi && lo != null && hi > lo;
            return (
              <span
                key={d}
                className={[
                  "flex justify-center",
                  inRange ? "bg-surface-selected" : "",
                  leftCap ? "bg-[linear-gradient(to_right,transparent_50%,var(--color-surface-selected)_50%)]" : "",
                  rightCap ? "bg-[linear-gradient(to_left,transparent_50%,var(--color-surface-selected)_50%)]" : "",
                ].join(" ")}
              >
                <button
                  type="button"
                  disabled={disabled}
                  aria-label={fullDate(d)}
                  aria-pressed={isEdge}
                  aria-current={d === today ? "date" : undefined}
                  onClick={() => onPick(d)}
                  onMouseEnter={() => onHover(d)}
                  onFocus={() => onHover(d)}
                  className={[
                    "grid size-8 place-items-center rounded-lg text-[13px] tnum focus-visible:outline-2 focus-visible:outline-accent disabled:text-faint disabled:opacity-50",
                    isEdge ? "bg-primary font-semibold text-white" : inRange ? "text-ink hover:bg-line" : "text-ink hover:bg-surface-hover",
                    d === today && !isEdge ? "underline underline-offset-4" : "",
                  ].join(" ")}
                >
                  {Number(d.slice(8))}
                </button>
              </span>
            );
          })}
      </div>
    </div>
  );
}
