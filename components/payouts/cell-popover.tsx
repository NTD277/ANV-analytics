import type { ReactNode } from "react";
import { IconInfo as Info } from "@/components/ui/icons";
import { AnchoredPopover } from "@/components/ui/info-tip";
import { cx } from "@/components/ui/primitives";

/**
 * Zero-JS popover for table cells: the HTML Popover API puts it in the top layer (never clipped by the
 * horizontally scrolling table; Esc / outside click close it; the button gets aria-expanded) and CSS anchor
 * positioning places it under its button. Browsers without anchor positioning show it centered.
 * `id` must be unique on the page and a valid CSS ident tail (letters, digits, "-").
 * Same mechanism as InfoTip (components/ui/info-tip.tsx), which is the one to use for definitions next to text.
 */
export function CellPopover({
  id,
  label,
  trigger,
  children,
  align = "end",
  className,
}: {
  id: string;
  /** Accessible name of the button and the popover. */
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  /** "end" = popover's right edge under the button (right-aligned cells), "start" = left edge. */
  align?: "start" | "end";
  className?: string;
}) {
  return (
    <AnchoredPopover
      id={id}
      label={label}
      trigger={trigger}
      align={align}
      buttonClassName={cx(
        "-mx-1 inline-flex items-center gap-0.5 rounded-md px-1 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent",
        className,
      )}
    >
      {children}
    </AnchoredPopover>
  );
}

/** Label / value line inside a popover. */
export function PopoverLine({ label, value, hint, strong = false }: { label: ReactNode; value: ReactNode; hint?: ReactNode; strong?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-6 py-1">
      <div className="min-w-0">
        <p className={strong ? "font-semibold" : undefined}>{label}</p>
        {hint ? <p className="text-xs text-subdued">{hint}</p> : null}
      </div>
      <p className={cx("shrink-0 text-right tnum", strong && "font-semibold")}>{value}</p>
    </div>
  );
}

/** The ⓘ icon at 14px (now in components/ui/icons.tsx; kept here for existing imports). */
export function IconInfo({ size = 14 }: { size?: number }) {
  return <Info size={size} />;
}
