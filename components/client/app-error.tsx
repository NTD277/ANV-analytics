"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";

const noSubscribe = () => () => {};

/** The URL decides the language: "en" during SSR / hydration, then the real value. */
export function useUrlLocale(): Locale {
  return useSyncExternalStore<Locale>(
    noSubscribe,
    () => (/^\/vi(\/|$)/.test(window.location.pathname) ? "vi" : "en"),
    () => "en",
  );
}

/**
 * Body of the error boundaries (app/[lang]/error.tsx, app/[lang]/(app)/error.tsx, app/global-error.tsx).
 * `retry()` re-fetches and re-renders the failed segment (reset() would only re-render it, so a transient server
 * error would just throw again). Shows the digest as "Mã lỗi" (never the raw message: production hides it anyway)
 * and a way back to all stores. `landmark`: render a <main> — false inside the (app) layout, which has its own.
 */
export function AppErrorView({
  error,
  retry,
  landmark = true,
  homeLink = true,
}: {
  error: unknown;
  retry: () => void;
  landmark?: boolean;
  homeLink?: boolean;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const lang = useUrlLocale();
  const t = common[lang];
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;
  const Root = landmark ? "main" : "div";

  return (
    <Root className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="text-lg font-bold">{t.appErrorTitle}</h1>
      <p className="mt-1 text-subdued">{t.appErrorHint}</p>
      {digest ? <p className="mt-1 text-xs text-subdued">{fmt(t.appErrorRef, { digest })}</p> : null}
      <div className="mt-4 flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => retry()}
          className="h-8 rounded-lg bg-surface px-3 font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
        >
          {t.errorRetry}
        </button>
        {homeLink ? (
          <Link href={`/${lang}`} className="h-8 rounded-lg px-3 leading-8 font-medium text-subdued hover:bg-surface-hover">
            {t.allStores}
          </Link>
        ) : null}
      </div>
    </Root>
  );
}
