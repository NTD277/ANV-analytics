"use client";

import { useEffect, useRef, useState } from "react";
import { copyText } from "@/components/stores/copy-button";
import { IconCheck } from "@/components/ui/icons";
import { buttonClass, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";

/**
 * "Share" on the AppLovin report (user's decision 4, 2026-11-30): copies the link of the report on screen. The URL
 * holds every choice (dates, mode, attribution, grouping, filters, columns, sort, page size: lib/applovin/params.ts),
 * so the link IS the report; whoever opens it still has to log in to the app (proxy.ts → /login?next=…).
 *
 * The URL is read at click time — `window.location.href`, which a server component can't pass as a prop and which
 * already includes a change made a moment ago (a sort, Run). "Link copied" / "Đã copy link" replaces the label for
 * 2.5 s (announced: aria-live); a browser refusing both clipboard paths gets a short alert instead.
 * Icon-only on narrow screens (iconOnlyBelowSm: inside a `@container/page` row it follows that row's width).
 */
export function ShareButton({
  label,
  copiedLabel,
  failedLabel,
  hint,
}: {
  label: string;
  copiedLabel: string;
  failedLabel: string;
  /** Mouse-hover hint: what the link contains and that the recipient must log in. */
  hint: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function share() {
    let next: "copied" | "failed" = "copied";
    try {
      await copyText(window.location.href);
    } catch {
      next = "failed";
    }
    setState(next);
    clearTimeout(timer.current);
    // the failure note says what to do instead: leave it up long enough to read
    timer.current = setTimeout(() => setState("idle"), next === "failed" ? 6000 : 2500);
  }

  return (
    <span className="inline-flex items-center gap-2">
      {state === "failed" ? (
        <span role="alert" className="max-w-64 text-xs text-negative">
          {failedLabel}
        </span>
      ) : null}
      <button type="button" onClick={share} title={hint} className={cx(buttonClass("secondary"), iconOnlyBelowSm)}>
        {state === "copied" ? <IconCheck size={16} /> : <IconLink />}
        <span className={labelBelowSm} aria-live="polite">
          {state === "copied" ? copiedLabel : label}
        </span>
      </button>
    </span>
  );
}

/** A chain link (the app's icon set has none; same 20×20 grid and stroke as components/ui/icons.tsx). */
function IconLink() {
  return (
    <svg width={16} height={16} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M8.5 11.5a3 3 0 0 0 4.2 0l2.6-2.6a3 3 0 0 0-4.2-4.2l-1 1" />
      <path d="M11.5 8.5a3 3 0 0 0-4.2 0l-2.6 2.6a3 3 0 0 0 4.2 4.2l1-1" />
    </svg>
  );
}
