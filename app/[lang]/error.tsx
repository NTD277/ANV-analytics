"use client";

import Link from "next/link";
import { useEffect, useSyncExternalStore } from "react";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";

const noSubscribe = () => () => {};

/**
 * Boundary for everything under the [lang] root layout, including the (app) layout — whose own
 * (app)/error.tsx can't catch errors thrown by that layout (top bar). Errors in the root layout itself
 * go to app/global-error.tsx.
 */
export default function LangError({ error, retry }: { error: unknown; retry: () => void }) {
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
    <main className="mx-auto max-w-xl px-4 py-16 text-center">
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
        <Link href={`/${lang}`} className="h-8 rounded-lg px-3 leading-8 font-medium text-subdued hover:bg-surface-hover">
          {t.allStores}
        </Link>
      </div>
    </main>
  );
}
