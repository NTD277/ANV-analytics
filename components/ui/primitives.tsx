import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { IconAlert, IconChevronLeft } from "./icons";

/* ------------------------------------------------------------------ helpers */

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

/**
 * The UI language of an app path ("/vi/s/…" → "vi"; anything else → "en"). Lets shared components label
 * themselves from the links they are given, without every caller passing `lang`.
 */
export function localeOfHref(href: string): Locale {
  const segment = href.split(/[/?#]/)[1];
  return isLocale(segment) ? segment : "en";
}

/* ------------------------------------------------------------------ Page */

/**
 * Page header (back chevron, title, subtitle, actions) above the page's cards.
 *
 * The header row is the `page` container (`@container/page`): header actions go icon-only by the width of the
 * content column, not the viewport (see `iconOnlyBelowSm`), so a tablet with the sidebar open gets one row too.
 * The back chevron is named in the page's language (taken from `backHref`, or `backLabel`).
 */
export function Page({
  title,
  subtitle,
  backHref,
  backLabel,
  actions,
  children,
  wide = false,
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  backHref?: string;
  /** Accessible name of the back chevron; default common.back in the language of `backHref`. */
  backLabel?: string;
  actions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cx("mx-auto w-full px-4 py-5 sm:px-6", wide ? "max-w-[1400px]" : "max-w-[1200px]")}>
      {/*
        items-start: the back chevron and the actions line up with the title line, not with the middle of a
        title + subtitle block. The title group's width is the title's own width (flex-auto, the subtitle doesn't
        count), so the actions sit beside a title that fits and move below a long one instead of truncating it.
        @container/page: this row spans the content column; its width decides when actions drop their labels.
      */}
      <div className="@container/page mb-4 flex flex-wrap items-start gap-3">
        <div className="flex min-w-0 flex-auto items-start gap-2">
          {backHref ? (
            <Link
              href={backHref}
              // size-7 = the h1's leading-7: centred on the title line
              className="grid size-7 shrink-0 place-items-center rounded-lg text-subdued hover:bg-black/5"
              aria-label={backLabel ?? common[localeOfHref(backHref)].back}
            >
              <IconChevronLeft />
            </Link>
          ) : null}
          <div className="min-w-0 flex-auto">
            <h1 className="truncate text-xl leading-7 font-bold text-ink">{title}</h1>
            {/* w-0 min-w-full: a long subtitle wraps inside the title's column instead of widening it */}
            {subtitle ? <div className="w-0 min-w-full text-subdued">{subtitle}</div> : null}
          </div>
        </div>
        {/* -mt-0.5: the 32px buttons are centred on the 28px title line */}
        {actions ? <div className="-mt-0.5 flex max-w-full flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ Card */

export function Card({
  title,
  action,
  children,
  padded = true,
  className,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  padded?: boolean;
  className?: string;
}) {
  return (
    <section className={cx("overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]", className)}>
      {title || action ? (
        <header className="flex items-center justify-between gap-2 px-4 pt-4">
          {title ? <h2 className="text-[13px] leading-5 font-semibold text-ink">{title}</h2> : <span />}
          {action}
        </header>
      ) : null}
      <div className={padded ? "p-4" : undefined}>{children}</div>
    </section>
  );
}

/* ------------------------------------------------------------------ Badge */

export type BadgeTone = "neutral" | "success" | "info" | "attention" | "warning" | "critical";
export type BadgeProgress = "complete" | "partial" | "incomplete";

const toneClass: Record<BadgeTone, string> = {
  neutral: "bg-badge-neutral text-badge-neutral-ink",
  success: "bg-badge-success text-badge-success-ink",
  info: "bg-badge-info text-badge-info-ink",
  attention: "bg-badge-attention text-badge-attention-ink",
  warning: "bg-badge-warning text-badge-warning-ink",
  critical: "bg-badge-critical text-badge-critical-ink",
};

function ProgressDot({ progress }: { progress: BadgeProgress }) {
  return (
    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden className="shrink-0">
      <circle cx="5" cy="5" r="3.6" fill="none" stroke="currentColor" strokeWidth="1.4" />
      {progress === "complete" ? <circle cx="5" cy="5" r="3.6" fill="currentColor" /> : null}
      {progress === "partial" ? <path d="M5 1.4a3.6 3.6 0 0 1 0 7.2Z" fill="currentColor" /> : null}
    </svg>
  );
}

export function Badge({
  tone = "neutral",
  progress,
  children,
}: {
  tone?: BadgeTone;
  progress?: BadgeProgress;
  children: ReactNode;
}) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs leading-4 font-medium whitespace-nowrap",
        toneClass[tone],
      )}
    >
      {progress ? <ProgressDot progress={progress} /> : null}
      {children}
    </span>
  );
}

/* ------------------------------------------------------------------ Buttons */

export type ButtonVariant = "secondary" | "primary" | "plain" | "tertiary" | "critical";

export function buttonClass(variant: ButtonVariant = "secondary", size: "sm" | "md" = "md"): string {
  const sizing = size === "sm" ? "h-7 px-2 text-xs" : "h-8 px-3 text-[13px]";
  const look: Record<ButtonVariant, string> = {
    secondary: "bg-surface text-ink shadow-[var(--shadow-button)] hover:bg-surface-hover",
    primary: "bg-primary text-white shadow-[0_-1px_0_1px_rgba(0,0,0,0.8)_inset,0_0_0_1px_#303030_inset,0_0.5px_0_1.5px_rgba(255,255,255,0.25)_inset] hover:bg-primary-hover",
    critical: "bg-[#c70a24] text-white hover:bg-[#a30a1e]",
    plain: "text-accent hover:underline px-0 h-auto",
    tertiary: "text-ink hover:bg-black/5",
  };
  return cx(
    "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors",
    "focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:opacity-50 disabled:pointer-events-none",
    variant === "plain" ? "" : sizing,
    look[variant],
  );
}

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ComponentProps<"button"> & { variant?: ButtonVariant; size?: "sm" | "md" }) {
  return <button className={cx(buttonClass(variant, size), className)} {...rest} />;
}

/**
 * A header/toolbar button that shows only its icon when room is short, so a page's actions fit one row:
 * add `iconOnlyBelowSm` to the button, wrap its label in `<span className={labelBelowSm}>` (screen readers still
 * read it) and give the button `title={label}` for the tooltip.
 * Inside a Page header the rule follows the content column: icon-only below 42rem (`@max-2xl/page`), which covers
 * phones and a tablet with the 240px sidebar open. Anywhere else it falls back to the viewport (< sm).
 */
export const iconOnlyBelowSm = "max-sm:w-8 max-sm:px-0 @max-2xl/page:w-8 @max-2xl/page:px-0";
export const labelBelowSm = "max-sm:sr-only @max-2xl/page:sr-only";

export function LinkButton({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ComponentProps<typeof Link> & { variant?: ButtonVariant; size?: "sm" | "md" }) {
  return <Link className={cx(buttonClass(variant, size), className)} {...rest} />;
}

/* ------------------------------------------------------------------ Table */

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // relative: absolutely positioned bits inside cells (sr-only labels) are clipped by this scroller
    // instead of widening the whole page on phones
    <div className="relative overflow-x-auto">
      <table className={cx("w-full border-collapse text-left text-[13px]", className)}>{children}</table>
    </div>
  );
}

export function Th({
  children,
  align = "left",
  className,
}: {
  children?: ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={cx(
        "h-9 border-b border-line bg-surface-muted px-3 text-xs font-medium whitespace-nowrap text-subdued first:pl-4 last:pr-4",
        align === "right" && "text-right",
        align === "center" && "text-center",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  align = "left",
  className,
  colSpan,
  wrap = false,
}: {
  children?: ReactNode;
  align?: "left" | "right" | "center";
  className?: string;
  colSpan?: number;
  /**
   * Let the text wrap. Cells are nowrap by default, and a `whitespace-normal` in `className` can't override that
   * (same specificity; Tailwind emits `whitespace-nowrap` after `whitespace-normal`).
   */
  wrap?: boolean;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cx(
        "h-10 border-b border-line px-3 py-1.5 first:pl-4 last:pr-4",
        !wrap && "whitespace-nowrap",
        align === "right" && "tnum text-right",
        align === "center" && "text-center",
        className,
      )}
    >
      {children}
    </td>
  );
}

/** A table row that is entirely clickable (uses a stretched link in the first cell). */
export const rowClass = "group relative hover:bg-surface-hover [&:last-child>td]:border-b-0";
export const stretchedLink = "after:absolute after:inset-0 after:content-['']";

/* ------------------------------------------------------------------ States */

export function EmptyState({ title, hint, action }: { title: ReactNode; hint?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1 px-6 py-14 text-center">
      <p className="text-sm font-semibold text-ink">{title}</p>
      {hint ? <p className="max-w-md text-subdued">{hint}</p> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}

export function Banner({
  tone = "critical",
  title,
  children,
}: {
  tone?: "critical" | "warning" | "info" | "success";
  title: ReactNode;
  children?: ReactNode;
}) {
  const tones = {
    critical: "bg-[#fee9e8] border-[#fdb5b5] text-[#8e0b21]",
    warning: "bg-[#fff1e3] border-[#ffd6a4] text-[#5e4200]",
    info: "bg-[#eaf4ff] border-[#a8d3ff] text-[#00527c]",
    success: "bg-[#e3fced] border-[#a7f0c4] text-[#014b40]",
  } as const;
  return (
    <div role={tone === "critical" ? "alert" : "status"} className={cx("flex gap-2 rounded-xl border px-3 py-2.5", tones[tone])}>
      <IconAlert className="mt-0.5 shrink-0" />
      <div className="min-w-0">
        <p className="font-semibold">{title}</p>
        {children ? <div className="mt-0.5 break-words text-ink">{children}</div> : null}
      </div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx("skeleton h-3", className)} />;
}

export function SkeletonTable({ rows = 10, cols = 6 }: { rows?: number; cols?: number }) {
  return (
    <div aria-busy="true" aria-live="polite">
      <div className="flex h-9 items-center gap-6 border-b border-line bg-surface-muted px-4">
        {Array.from({ length: cols }, (_, i) => (
          <Skeleton key={i} className="h-2.5 w-16" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-10 items-center gap-6 border-b border-line px-4 last:border-b-0">
          {Array.from({ length: cols }, (_, c) => (
            <Skeleton key={c} className={cx("h-3", c === 0 ? "w-14" : c % 2 ? "w-24" : "w-16")} />
          ))}
        </div>
      ))}
    </div>
  );
}

export function SkeletonCard({ height = 280, title = true }: { height?: number; title?: boolean }) {
  return (
    <Card>
      {title ? <Skeleton className="mb-4 h-3.5 w-36" /> : null}
      <div className="skeleton" style={{ height }} />
    </Card>
  );
}
