import { useId, type CSSProperties, type ReactNode } from "react";
import { IconInfo } from "./icons";
import { cx } from "./primitives";

/**
 * Popovers that open on tap, click or Enter/Space — for anything a reader needs to see (a definition, a
 * previous-period value, why a number is missing, the absolute time behind "3 minutes ago"). A `title=` tooltip
 * only shows on mouse hover, so phones and keyboards never reach it.
 *
 * Zero JS, so it works in server and client components alike: the HTML Popover API puts the panel in the top
 * layer (never clipped by a scrolling table or an overflow-hidden card; Esc and a tap outside close it; opening one
 * closes the others; the button gets aria-expanded) and CSS anchor positioning places it under its button,
 * flipping above when there is no room. Browsers without anchor positioning show it centred on screen.
 */

export type PopoverAlign = "start" | "end" | "center";

function panelClass(align: PopoverAlign): string {
  return cx(
    // normal-case / tracking / weight reset: the panel inherits from wherever its button sits (an uppercase heading, a bold cell)
    "m-auto w-max max-w-[min(340px,calc(100vw-32px))] rounded-xl bg-surface p-3 text-left text-[13px] leading-5 font-normal tracking-normal normal-case whitespace-normal text-ink shadow-[var(--shadow-popover)]",
    "supports-[position-area:bottom]:[inset:auto] supports-[position-area:bottom]:mt-1 supports-[position-area:bottom]:mb-1",
    // flip-inline too: an align="end" panel opened near the left edge (a phone card layout) flips instead of overflowing
    "[position-try-fallbacks:flip-block,flip-inline,flip-block_flip-inline]",
    // A 16px margin on the panel's far side (away from its button): when the panel doesn't fit and Chrome shifts it
    // back inside the screen, it keeps a gutter instead of touching the edge. flip-inline swaps the margins with it.
    align === "end"
      ? "[position-area:bottom_span-left] supports-[position-area:bottom]:mr-0 supports-[position-area:bottom]:ml-4"
      : align === "start"
        ? "[position-area:bottom_span-right] supports-[position-area:bottom]:ml-0 supports-[position-area:bottom]:mr-4"
        : "[position-area:bottom] supports-[position-area:bottom]:mx-4",
  );
}

/**
 * The shared button + popover pair behind InfoTip and CellPopover (components/payouts/cell-popover.tsx).
 * `id` must be unique on the page and only letters, digits, "-" and "_" (it also names the CSS anchor).
 * `panelAs="span"` keeps the markup valid inside a <p> or a heading; its children must then be phrasing content.
 */
export function AnchoredPopover({
  id,
  label,
  trigger,
  children,
  align = "start",
  buttonClassName,
  panelAs = "div",
  labelInButton = true,
  title,
}: {
  id: string;
  /** Accessible name of the popover; also of the button when `labelInButton` (an icon-only trigger). */
  label: string;
  trigger: ReactNode;
  children: ReactNode;
  /** "start" = the panel's left edge under the button, "end" = its right edge, "center" = centred. */
  align?: PopoverAlign;
  buttonClassName?: string;
  panelAs?: "div" | "span";
  /** Add `label` to the button as screen-reader text (its trigger is an icon, or a value that needs context). */
  labelInButton?: boolean;
  /** Mouse-hover hint on the button (the popover itself is what touch and keyboard users get). */
  title?: string;
}) {
  const anchor = `--${id}`;
  const Panel = panelAs;
  return (
    <>
      <button type="button" popoverTarget={id} title={title} style={{ anchorName: anchor } as CSSProperties} className={buttonClassName}>
        {trigger}
        {labelInButton ? <span className="sr-only">{label}</span> : null}
      </button>
      <Panel id={id} popover="auto" role="dialog" aria-label={label} style={{ positionAnchor: anchor } as CSSProperties} className={panelClass(align)}>
        {children}
      </Panel>
    </>
  );
}

/**
 * A definition / detail popover next to (or on) a piece of text — the replacement for `title=`-only tooltips.
 *
 * - Default trigger: an ⓘ icon button; `label` is then its only name, so make it say what opens
 *   ("Định nghĩa: Doanh số gộp" / "About gross sales"), not just "Info".
 * - `trigger` = visible text (e.g. "Kỳ trước: 1.234 US$", "*", "Cập nhật 3 phút trước"): the text becomes the button
 *   (dotted underline) and names it; `label` then only names the popover.
 * - The popover is a <span>, so an InfoTip may sit inside a <p>, an <h2> or a table cell. Keep `children`
 *   phrasing content (text, <span>, <strong>, <br>) for that reason. Not inside a link (no button in an <a>).
 * - On touch screens the tap area grows to about 40px without changing the layout.
 * - `id` is optional (useId otherwise); pass one only if something else must point at the popover.
 *
 * @example
 * <h2 className="…">{title} <InfoTip label={fmt(t.aboutMetric, { metric: title })}>{definition}</InfoTip></h2>
 * <InfoTip label={t.previousPeriod} trigger={<span className="text-xs text-subdued">{fmt(t.prev, { value })}</span>}>{compareRange}</InfoTip>
 */
export function InfoTip({
  label,
  children,
  trigger,
  id,
  align = "start",
  title,
  className,
}: {
  label: string;
  children: ReactNode;
  trigger?: ReactNode;
  id?: string;
  align?: PopoverAlign;
  title?: string;
  className?: string;
}) {
  const auto = useId();
  const popoverId = id ?? `tip${auto.replace(/[^A-Za-z0-9_-]/g, "")}`;
  const icon = trigger == null;
  return (
    <AnchoredPopover
      id={popoverId}
      label={label}
      align={align}
      panelAs="span"
      labelInButton={icon}
      title={title}
      trigger={icon ? <IconInfo size={14} /> : trigger}
      buttonClassName={cx(
        "relative inline-flex cursor-help items-center rounded-md align-middle focus-visible:outline-2 focus-visible:outline-accent",
        "pointer-coarse:after:absolute pointer-coarse:after:content-['']",
        icon
          ? "size-5 shrink-0 justify-center text-subdued hover:bg-black/5 hover:text-ink pointer-coarse:after:-inset-2.5"
          : "-mx-0.5 px-0.5 text-left underline decoration-dotted underline-offset-[3px] hover:bg-black/5 pointer-coarse:after:-inset-y-2.5",
        className,
      )}
    >
      {children}
    </AnchoredPopover>
  );
}
