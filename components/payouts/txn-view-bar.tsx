"use client";

import { useId, useState, type ReactNode } from "react";
import { IconFilter } from "@/components/ui/icons";

/**
 * Shopify-style index header: view tabs ("All") on the left, a filter toggle on the right (filter icon only:
 * these lists have no text search, so the toggle mustn't promise one).
 * The filter bar (server-rendered controls passed as children) is shown when toggled, and always
 * re-opened when a filter becomes active.
 */
export function TxnViewBar({
  tabLabel,
  viewsLabel,
  toggleLabel,
  filtersActive,
  children,
}: {
  tabLabel: string;
  viewsLabel: string;
  toggleLabel: string;
  filtersActive: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(filtersActive);
  // Adjust state while rendering when the server says filters are now active (no effect needed).
  const [seenActive, setSeenActive] = useState(filtersActive);
  if (seenActive !== filtersActive) {
    setSeenActive(filtersActive);
    if (filtersActive) setOpen(true);
  }
  const id = useId();
  return (
    <>
      <div className="flex items-center justify-between gap-2 px-2 pt-2 pb-1.5">
        <nav aria-label={viewsLabel} className="flex gap-1 overflow-x-auto">
          <span aria-current="page" className="inline-flex h-7 items-center rounded-lg bg-surface-selected px-3 text-xs font-medium whitespace-nowrap text-ink">
            {tabLabel}
          </span>
        </nav>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-controls={id}
          title={toggleLabel}
          className="inline-flex h-7 items-center rounded-lg bg-surface px-1.5 text-ink shadow-[var(--shadow-button)] hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-accent aria-expanded:bg-surface-selected"
        >
          <IconFilter size={15} />
          <span className="sr-only">{toggleLabel}</span>
        </button>
      </div>
      <div id={id} hidden={!open} className="flex flex-wrap items-center gap-2 border-t border-line p-2">
        {children}
      </div>
    </>
  );
}
