"use client";

import { useState } from "react";
import { IconChevronDown } from "@/components/ui/icons";
import { useUrlState } from "@/components/client/url-state";

/**
 * Small "Daily ▾" select bound to ?granularity=. The automatic value for the range removes the param.
 * Render with `key={value}` so local state resets when the server sends a new value.
 */
export function GranularitySelect({
  value,
  autoValue,
  options,
  label,
}: {
  value: string;
  autoValue: string;
  options: { value: string; label: string }[];
  label: string;
}) {
  const { setParams } = useUrlState();
  const [current, setCurrent] = useState(value);
  if (options.length < 2) return null;
  return (
    <label className="relative inline-flex h-8 items-center rounded-lg bg-surface text-xs font-medium shadow-[var(--shadow-button)] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-accent hover:bg-surface-hover">
      <span className="sr-only">{label}</span>
      <select
        value={current}
        onChange={(e) => {
          const next = e.target.value;
          setCurrent(next);
          // replace: a regrouping of the same range is not worth a Back step (setParams pushes by default)
          setParams({ granularity: next === autoValue ? null : next }, { resetPage: false, replace: true });
        }}
        className="h-8 cursor-pointer appearance-none rounded-lg bg-transparent pr-7 pl-2.5 outline-none"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <IconChevronDown size={14} className="pointer-events-none absolute right-2" />
    </label>
  );
}
