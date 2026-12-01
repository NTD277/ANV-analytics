"use client";

import { useEffect, useRef, useState } from "react";
import { IconCheck } from "@/components/ui/icons";
import { buttonClass, cx } from "@/components/ui/primitives";

/** Fallback for origins without the async Clipboard API (e.g. a VPS served over plain HTTP). */
function legacyCopy(text: string): void {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(ta);
  if (!ok) throw new Error("copy failed");
}

/**
 * Put `text` on the clipboard: the async Clipboard API where the page may use it (HTTPS, localhost), else — or when
 * it refuses (no permission, document not focused) — the legacy execCommand path. Rejects when both fail, so the
 * caller can say so ("copy it from the address bar"). Client-only (event handlers): it reads `navigator` / `document`.
 * Used by CopyButton and by buttons that compute their text at click time (the AppLovin report's Share copies
 * `window.location.href`, which a server component can't pass as a prop).
 */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // fall through to the legacy path
    }
  }
  legacyCopy(text);
}

export function CopyButton({
  text,
  label,
  copiedLabel,
  failedLabel,
  className,
}: {
  text: string;
  label: string;
  copiedLabel: string;
  failedLabel: string;
  className?: string;
}) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  async function copy() {
    try {
      await copyText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState("idle"), 2500);
  }

  return (
    <span className="inline-flex items-center gap-2">
      {state === "failed" ? (
        <span role="alert" className="text-xs text-negative">
          {failedLabel}
        </span>
      ) : null}
      <button type="button" onClick={copy} className={cx(buttonClass("secondary", "sm"), className)}>
        {state === "copied" ? <IconCheck size={14} /> : null}
        <span aria-live="polite">{state === "copied" ? copiedLabel : label}</span>
      </button>
    </span>
  );
}
