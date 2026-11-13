import type { CSSProperties, ReactNode } from "react";
import { cx } from "@/components/ui/primitives";

/**
 * Zero-JS popover for table cells: the HTML Popover API puts it in the top layer (never clipped by the
 * horizontally scrolling table; Esc / outside click close it; the button gets aria-expanded) and CSS anchor
 * positioning places it under its button. Browsers without anchor positioning show it centered.
 * `id` must be unique on the page and a valid CSS ident tail (letters, digits, "-").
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
  const anchor = `--${id}`;
  return (
    <>
      <button
        type="button"
        popoverTarget={id}
        style={{ anchorName: anchor } as CSSProperties}
        className={cx(
          "-mx-1 inline-flex items-center gap-0.5 rounded-md px-1 hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-accent",
          className,
        )}
      >
        {trigger}
        <span className="sr-only">{label}</span>
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        style={{ positionAnchor: anchor } as CSSProperties}
        className={cx(
          "m-auto w-max max-w-[min(340px,calc(100vw-32px))] rounded-xl bg-surface p-3 text-left text-[13px] leading-5 font-normal whitespace-normal text-ink shadow-[var(--shadow-popover)]",
          "supports-[position-area:bottom]:[inset:auto] supports-[position-area:bottom]:mx-0 supports-[position-area:bottom]:mt-1 supports-[position-area:bottom]:mb-1",
          "[position-try-fallbacks:flip-block]",
          align === "end" ? "[position-area:bottom_span-left]" : "[position-area:bottom_span-right]",
        )}
      >
        {children}
      </div>
    </>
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

export function IconInfo({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} aria-hidden>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 9v4.5M10 6.5v.01" strokeLinecap="round" />
    </svg>
  );
}
