"use client";

import { IconCheck, IconChevronDown } from "@/components/ui/icons";
import { Popover } from "./filters";
import { useUrlState } from "./url-state";

/**
 * "Month ▾" filter pill: picks one whole calendar month. It is a shortcut for the date range —
 * it writes ?range=custom&from=YYYY-MM-01&to=YYYY-MM-<last day> — so everything that follows the date
 * range (the list, "Clear all", Export "items matching your search", Export to Sheets) follows the month.
 * The current month's range runs to its last day in the URL; the server caps it at today.
 * `selected` comes from the server's resolved range, so "Last month" / "Month to date" light it up too.
 */

export type MonthOption = { value: string; label: string; from: string; to: string };

const RANGE_KEYS = ["range", "from", "to"];
const rangeKey = (s: URLSearchParams) => RANGE_KEYS.map((k) => s.get(k) ?? "").join("|");

/** The option an in-flight URL selects: range=custom with exactly that month's first and last day. */
function monthIn(search: URLSearchParams, options: MonthOption[]): string | null {
  if (search.get("range") !== "custom") return null;
  const from = search.get("from");
  const to = search.get("to");
  return options.find((o) => o.from === from && o.to === to)?.value ?? null;
}

export function MonthFilter({
  label,
  options,
  selected,
  clearLabel,
}: {
  label: string;
  /** Newest first. */
  options: MonthOption[];
  /** "YYYY-MM" of the committed range, or null. */
  selected: string | null;
  clearLabel: string;
}) {
  const { setParams, pendingSearch } = useUrlState();
  // Optimistic while a change of the date range is loading (another filter loading keeps the selection).
  const rangeChanging = pendingSearch != null && rangeKey(pendingSearch) !== rangeKey(new URLSearchParams(window.location.search));
  const shown = rangeChanging ? monthIn(pendingSearch, options) : selected;
  const current = options.find((o) => o.value === shown);

  const years: { year: string; months: MonthOption[] }[] = [];
  for (const o of options) {
    const year = o.value.slice(0, 4);
    const group = years.at(-1);
    if (group?.year === year) group.months.push(o);
    else years.push({ year, months: [o] });
  }

  return (
    <Popover
      width={220}
      label={label}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          aria-label={current ? `${label}: ${current.label}` : label}
          className={`inline-flex h-7 max-w-72 items-center gap-1 rounded-lg border px-2.5 text-xs font-medium whitespace-nowrap ${
            current
              ? "border-transparent bg-surface-selected text-ink ring-1 ring-line-strong"
              : "border-dashed border-line-strong text-subdued hover:bg-surface-hover"
          }`}
        >
          <span className="truncate">{current ? current.label : label}</span>
          <IconChevronDown size={14} className="shrink-0" />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          {years.map((g) => (
            <div key={g.year} role="group" aria-label={g.year} className="flex flex-col">
              <p className="px-2 pt-1.5 pb-1 text-xs font-medium text-subdued" aria-hidden>
                {g.year}
              </p>
              {g.months.map((o) => {
                const on = o.value === shown;
                return (
                  <button
                    key={o.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => {
                      if (!on) setParams({ range: "custom", from: o.from, to: o.to });
                      close();
                    }}
                    className={`flex items-center justify-between rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover ${on ? "font-semibold" : ""}`}
                  >
                    {o.label}
                    {on ? <IconCheck size={14} /> : null}
                  </button>
                );
              })}
            </div>
          ))}
          {current ? (
            <button
              type="button"
              onClick={() => {
                setParams({ range: null, from: null, to: null });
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
