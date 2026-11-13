"use client";

import { useEffect, useSyncExternalStore } from "react";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import "./globals.css";

const noSubscribe = () => () => {};

/**
 * Last-resort boundary: replaces the root [lang] layout when that layout itself fails.
 * Must render its own <html>/<body> and import the global styles (it doesn't get the root layout's).
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  // the URL decides the language; "en" during SSR/hydration, then the real value
  const lang = useSyncExternalStore<Locale>(
    noSubscribe,
    () => (/^\/vi(\/|$)/.test(window.location.pathname) ? "vi" : "en"),
    () => "en",
  );
  const t = common[lang];
  const digest = error instanceof Error ? (error as Error & { digest?: string }).digest : undefined;

  return (
    <html lang={lang}>
      <body className="min-h-dvh">
        <title>{t.appErrorTitle}</title>
        <main className="mx-auto max-w-xl px-4 py-16 text-center">
          <h1 className="text-lg font-bold">{t.appErrorTitle}</h1>
          <p className="mt-1 text-subdued">{t.appErrorHint}</p>
          {digest ? <p className="mt-1 text-xs text-subdued">{fmt(t.appErrorRef, { digest })}</p> : null}
          <button
            type="button"
            onClick={() => retry()}
            className="mt-4 h-8 rounded-lg bg-surface px-3 font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover"
          >
            {t.errorRetry}
          </button>
        </main>
      </body>
    </html>
  );
}
