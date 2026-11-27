"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";

/**
 * The scrolling bar of ViewTabs (components/ui/nav.tsx). On a phone the tabs overflow sideways, so a late tab
 * ("Tranh chấp", opened from a home dispute chip) would be active but off-screen: the active tab (the link with
 * aria-current="page") is scrolled into view when the bar mounts and when another tab becomes active. Sets the
 * bar's scrollLeft rather than calling scrollIntoView, which could also scroll the page vertically. Where the
 * tabs fit (desktop) nothing moves.
 */
export function ViewTabsNav({
  label,
  active,
  className,
  children,
}: {
  label: string;
  /** Index of the active tab: the bar scrolls again only when it changes, not on every filter change. */
  active: number;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const nav = ref.current;
    const tab = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !tab || nav.scrollWidth <= nav.clientWidth) return;
    const bar = nav.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const pad = 8; // the bar's own side padding (px-2), so the tab doesn't touch the edge
    if (box.left < bar.left + pad) nav.scrollLeft -= bar.left + pad - box.left;
    else if (box.right > bar.right - pad) nav.scrollLeft += box.right - (bar.right - pad);
  }, [active]);

  return (
    <nav ref={ref} className={className} aria-label={label}>
      {children}
    </nav>
  );
}
