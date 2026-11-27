"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Popover } from "@/components/client/filters";
import { IconPlus } from "@/components/ui/icons";

export type MoreFilterItem = {
  /** Stable id (the URL param). */
  key: string;
  label: string;
  /** The URL filters by it: its pill is always shown. */
  active: boolean;
  /** The filter's pill (a FilterPill / TagFilter rendered by the server). */
  pill: ReactNode;
};

/**
 * "+ Thêm bộ lọc": the secondary filters of the orders list (delivery method, return status, sales channel, risk,
 * tags) stay out of the filter bar until they are used, so the bar fits one row on a 1280px screen. An active filter
 * is always a pill; picking one from the menu shows its pill and opens it (focus moves to it).
 * Renders a fragment: every pill is its own item of the parent's flex row.
 *
 * Once shown, a pill stays for the rest of the visit: unticking a filter's last value leaves its open panel where it
 * is instead of pulling it from under the pointer.
 */
export function MoreFilters({ label, items }: { label: string; items: MoreFilterItem[] }) {
  const [kept, setKept] = useState<string[]>(() => items.filter((i) => i.active).map((i) => i.key));
  // A filter that became active since (back button, a pasted link) joins the kept ones — state adjusted during
  // render (React's "storing information from previous renders"), no effect round.
  const newlyActive = items.filter((i) => i.active && !kept.includes(i.key)).map((i) => i.key);
  if (newlyActive.length) setKept([...kept, ...newlyActive]);

  const wrappers = useRef(new Map<string, HTMLElement>());
  const openNext = useRef<string | null>(null);
  // after a pick: open the new pill's panel by its own trigger, so it behaves exactly like a click on it
  useEffect(() => {
    const key = openNext.current;
    if (!key) return;
    openNext.current = null;
    const trigger = wrappers.current.get(key)?.querySelector<HTMLButtonElement>("button");
    trigger?.focus();
    trigger?.click();
  }, [kept]);

  const shown = items.filter((i) => i.active || kept.includes(i.key));
  const hidden = items.filter((i) => !i.active && !kept.includes(i.key));

  return (
    <>
      {shown.map((i) => (
        <div
          key={i.key}
          ref={(el) => {
            if (!el) return;
            wrappers.current.set(i.key, el);
            return () => {
              wrappers.current.delete(i.key);
            };
          }}
        >
          {i.pill}
        </div>
      ))}
      {hidden.length ? (
        <Popover
          label={label}
          width={240}
          trigger={({ open, toggle, id }) => (
            <button
              type="button"
              onClick={toggle}
              aria-expanded={open}
              aria-controls={id}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-line-strong px-2.5 text-xs font-medium whitespace-nowrap text-subdued hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent"
            >
              <IconPlus size={14} className="shrink-0" />
              {label}
            </button>
          )}
        >
          {(close) => (
            <div className="flex flex-col">
              {hidden.map((i) => (
                <button
                  key={i.key}
                  type="button"
                  onClick={() => {
                    close();
                    openNext.current = i.key;
                    setKept((k) => (k.includes(i.key) ? k : [...k, i.key]));
                  }}
                  className="rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover"
                >
                  {i.label}
                </button>
              ))}
            </div>
          )}
        </Popover>
      ) : null}
    </>
  );
}
