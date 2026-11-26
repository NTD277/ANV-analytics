"use client";

import { useState } from "react";
import { IconCalendar, IconChevronDown } from "@/components/ui/icons";
import { Popover } from "./filters";
import { useUrlState } from "./url-state";

/**
 * Shopify-style date range button + popover (preset list, custom start/end, optional comparison).
 * Server passes the resolved state and all labels (no i18n runtime on the client).
 *
 * Writes: ?range=<preset> | ?range=custom&from=&to=   and   ?compare=<preset>
 * `allowAll` adds an "All time" option (range param removed) — used by list pages where no date filter is the default.
 */

export type DateRangePickerProps = {
  /** Current preset or "custom"; null = no date filter ("All time"). */
  value: string | null;
  from: string | null;
  to: string | null;
  today: string;
  /** Button text, e.g. "Last 30 days" or "Nov 1 – Nov 7, 2026". */
  label: string;
  presets: { value: string; label: string }[];
  labels: { custom: string; start: string; end: string; apply: string; cancel: string; allTime?: string; compareTo?: string };
  allowAll?: boolean;
  comparison?: { value: string; label: string; options: { value: string; label: string }[] };
};

export function DateRangePicker(props: DateRangePickerProps) {
  const { setParams } = useUrlState();
  const { labels, comparison } = props;
  // A fragment, not a wrapper: both buttons are items of the caller's flex-wrap row (a filter bar or the Page
  // actions), so a short neighbour ("Daily ▾", Refresh) shares a line with the date instead of always wrapping.
  return (
    <>
      <Popover
        width={320}
        trigger={({ open, toggle, id }) => (
          <button
            type="button"
            onClick={toggle}
            aria-expanded={open}
            aria-controls={id}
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
              <div className="flex flex-col">
                {labels.compareTo ? <p className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">{labels.compareTo}</p> : null}
                {comparison.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="menuitemradio"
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
  presets,
  labels,
  allowAll,
  onPick,
  onCancel,
}: DateRangePickerProps & {
  onPick: (u: Record<string, string | null>) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState(from ?? today);
  const [end, setEnd] = useState(to ?? today);
  const [custom, setCustom] = useState(value === "custom");

  const item = (active: boolean) =>
    `rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${active ? "bg-surface-selected font-semibold" : ""}`;

  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-2 gap-0.5">
        {allowAll ? (
          <button type="button" className={item(value == null)} onClick={() => onPick({ range: null, from: null, to: null })}>
            {labels.allTime}
          </button>
        ) : null}
        {presets.map((p) => (
          <button
            key={p.value}
            type="button"
            className={item(!custom && value === p.value)}
            onClick={() => onPick({ range: p.value, from: null, to: null })}
          >
            {p.label}
          </button>
        ))}
        <button type="button" className={item(custom)} onClick={() => setCustom(true)}>
          {labels.custom}
        </button>
      </div>
      {custom ? (
        <form
          className="mt-1 flex flex-col gap-2 border-t border-line px-1 pt-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (start && end) onPick({ range: "custom", from: start <= end ? start : end, to: start <= end ? end : start });
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-xs text-subdued">
              {labels.start}
              <input
                type="date"
                value={start}
                max={today}
                onChange={(e) => setStart(e.target.value)}
                className="h-8 rounded-lg border border-line-strong px-2 text-[13px] text-ink"
                required
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-subdued">
              {labels.end}
              <input
                type="date"
                value={end}
                max={today}
                onChange={(e) => setEnd(e.target.value)}
                className="h-8 rounded-lg border border-line-strong px-2 text-[13px] text-ink"
                required
              />
            </label>
          </div>
          <div className="flex justify-end gap-2 pb-1">
            <button
              type="button"
              onClick={onCancel}
              className="h-7 rounded-lg px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
            >
              {labels.cancel}
            </button>
            <button type="submit" className="h-7 rounded-lg bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary-hover">
              {labels.apply}
            </button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
