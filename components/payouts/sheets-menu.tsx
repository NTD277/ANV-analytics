"use client";

import { createContext, use, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Popover } from "@/components/client/filters";
import { IconChevronDown } from "@/components/ui/icons";
import { buttonClass } from "@/components/ui/primitives";

/**
 * "Sheets ⌄" on phones (and a tablet with the sidebar open): the page header's two Google Sheets exports — "Xuất ra
 * Sheets" and "Xuất tất cả cửa hàng" (or "… tài khoản") — behind one labelled button with a text menu, so the header
 * stays one readable row (⟳ · Sheets ⌄ · Xuất file) instead of two look-alike icons whose names only exist as
 * tooltips (never shown on touch). Wider headers keep the two buttons as they are.
 *
 * Wrap the export buttons (and their Suspense fallback) in it. SheetButton / AllStoresButton register themselves
 * (useSheetsMenuItem) and hide below the breakpoint; a menu item opens the same dialog as its button. Same breakpoint
 * as iconOnlyBelowSm: the Page header's content width (@max-2xl/page), else the viewport (< sm).
 */

/** Menu order: this store's / account's export first, then the all-stores one. */
export type SheetsMenuKey = "sheet" | "all";
const ORDER: readonly SheetsMenuKey[] = ["sheet", "all"];

/** A trigger inside a SheetsMenu: hidden where the menu shows. */
export const hiddenInSheetsMenu = "max-sm:hidden @max-2xl/page:hidden";
const menuOnly = "hidden max-sm:block @max-2xl/page:block";

type Item = { owner: string; label: string; disabled: boolean; select: () => void };
type Api = { set: (key: SheetsMenuKey, owner: string, item: Item | null) => void };

const MenuCtx = createContext<Api | null>(null);

export function SheetsMenu({
  label,
  menuLabel,
  children,
}: {
  /** The button's visible text ("Sheets"). */
  label: string;
  /** Name and heading of the menu ("Xuất ra Google Sheets"). */
  menuLabel: string;
  children: ReactNode;
}) {
  const [items, setItems] = useState<Partial<Record<SheetsMenuKey, Item>>>({});
  const api = useMemo<Api>(
    () => ({
      set: (key, owner, item) =>
        setItems((prev) => {
          if (item) return { ...prev, [key]: item };
          // a trigger that unmounts only removes its own entry (a Suspense fallback's button may go after the real one came)
          if (prev[key]?.owner !== owner) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        }),
    }),
    [],
  );
  const trigger = useRef<HTMLButtonElement>(null);
  const shown = ORDER.flatMap((k) => items[k] ?? []);
  return (
    <MenuCtx value={api}>
      <div className={menuOnly}>
        <Popover
          label={menuLabel}
          align="end"
          width={240}
          trigger={({ open, toggle, id }) => (
            <button ref={trigger} type="button" onClick={toggle} aria-expanded={open} aria-controls={id} className={buttonClass("secondary")}>
              {label}
              <IconChevronDown size={14} />
            </button>
          )}
        >
          {(close) => (
            <div className="flex flex-col">
              <p aria-hidden className="px-2 pt-1 pb-1.5 text-xs font-medium text-subdued">
                {menuLabel}
              </p>
              {shown.map((item) => (
                <button
                  key={item.owner}
                  type="button"
                  disabled={item.disabled}
                  onClick={() => {
                    close();
                    // the dialog gives the focus back to the element focused when it opened: the menu button
                    trigger.current?.focus();
                    item.select();
                  }}
                  className="rounded-lg px-2 py-2 text-left text-[13px] hover:bg-surface-hover disabled:text-faint disabled:hover:bg-transparent"
                >
                  {item.label}
                </button>
              ))}
            </div>
          )}
        </Popover>
      </div>
      {children}
    </MenuCtx>
  );
}

/**
 * Lists a Sheets export trigger in the surrounding SheetsMenu. Returns true inside one: the trigger then adds
 * `hiddenInSheetsMenu`. `onSelect` = the trigger's own click handler (a disabled fallback button has none).
 * A layout effect, so a Suspense boundary that hides its content and shows the fallback again swaps the entries too.
 */
export function useSheetsMenuItem(key: SheetsMenuKey, label: string, onSelect: (() => void) | undefined, disabled: boolean): boolean {
  const api = use(MenuCtx);
  const owner = useId();
  const latest = useRef(onSelect);
  useLayoutEffect(() => {
    latest.current = onSelect;
  });
  const inert = disabled || !onSelect;
  useLayoutEffect(() => {
    if (!api) return;
    api.set(key, owner, { owner, label, disabled: inert, select: () => latest.current?.() });
    return () => api.set(key, owner, null);
  }, [api, key, owner, label, inert]);
  return api != null;
}
