"use client";

import { useSyncExternalStore } from "react";
import { InfoTip } from "@/components/ui/info-tip";
import { formatDateTime, formatRelativeTime, formatTimeZone } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";

/**
 * "Cập nhật 3 phút trước" / "Updated 3 minutes ago" for a data timestamp (when a cache entry was filled, a balance
 * was read …), ticking while the page stays open. A tap, click or hover shows the absolute time and its zone
 * ("26 thg 11, 2026, 08:42 · UTC").
 *
 * The clock is read only in the browser after hydration (useSyncExternalStore's server snapshot is null): the
 * server and the first client render show the absolute time, so there is no hydration mismatch and no `Date.now()`
 * during prerendering (cacheComponents). `at` must come from the data, never from the server's clock at render.
 *
 * @example <UpdatedAt at={lastRefreshed} lang={ctx.lang} timeZone={ctx.timeZone} />
 */

const TICK_MS = 15_000;

function subscribe(onChange: () => void): () => void {
  const timer = window.setInterval(onChange, TICK_MS);
  // background tabs throttle timers: catch up as soon as the tab is visible again
  const onVisible = () => document.visibilityState === "visible" && onChange();
  document.addEventListener("visibilitychange", onVisible);
  return () => {
    window.clearInterval(timer);
    document.removeEventListener("visibilitychange", onVisible);
  };
}

/** Stable between ticks (a snapshot must not change on every call). */
const tick = () => Math.floor(Date.now() / TICK_MS);
const serverTick = () => null;

export function UpdatedAt({
  at,
  lang,
  timeZone,
  template,
  className,
}: {
  /** ISO timestamp or epoch milliseconds of the data. */
  at: string | number;
  lang: Locale;
  /** Zone of the absolute time in the popover: the store's (ctx.timeZone), or "UTC" for PayPal account data. */
  timeZone: string;
  /** Text around the time, with "{time}"; default common.updatedAt ("Cập nhật {time}"). */
  template?: string;
  className?: string;
}) {
  const t = common[lang];
  const now = useSyncExternalStore(subscribe, tick, serverTick);
  const ms = new Date(at).getTime();
  if (!Number.isFinite(ms)) return null;
  const iso = new Date(ms).toISOString();
  const absolute = `${formatDateTime(iso, timeZone, lang)} · ${formatTimeZone(timeZone, lang, at)}`;
  const time = now == null ? formatDateTime(iso, timeZone, lang) : formatRelativeTime(at, lang, now * TICK_MS);
  // suppressHydrationWarning: Node's and the browser's ICU may word a date slightly differently ("lúc" / ",");
  // the hover title is only set after hydration for the same reason.
  return (
    <InfoTip
      label={t.updatedAtLabel}
      title={now == null ? undefined : absolute}
      className={className}
      trigger={
        <time dateTime={iso} suppressHydrationWarning>
          {fmt(template ?? t.updatedAt, { time })}
        </time>
      }
    >
      <span suppressHydrationWarning>{absolute}</span>
    </InfoTip>
  );
}
