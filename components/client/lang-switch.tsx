"use client";

import { locales, type Locale } from "@/lib/i18n/config";
import { useUrlState } from "./url-state";

/**
 * EN | VI segmented toggle in the top bar. Swaps the first path segment and keeps the query string (replacing the
 * history entry: Back shouldn't flip the language). Taller on touch screens (32px buttons instead of 24px).
 */
export function LangSwitch({ current, label }: { current: Locale; label: string }) {
  const { navigate } = useUrlState();

  function choose(lang: Locale) {
    if (lang === current) return;
    // proxy.ts remembers the language (cookie) from the URL prefix
    const { pathname, search } = window.location;
    const parts = pathname.split("/");
    parts[1] = lang;
    navigate(parts.join("/") + search, { replace: true });
  }

  return (
    <div role="group" aria-label={label} className="flex h-7 items-center rounded-lg bg-white/10 p-0.5 pointer-coarse:h-9">
      {locales.map((lang) => (
        <button
          key={lang}
          type="button"
          onClick={() => choose(lang)}
          aria-pressed={lang === current}
          className={`h-6 rounded-md px-2 text-xs font-semibold uppercase transition-colors pointer-coarse:h-8 pointer-coarse:px-2.5 ${
            lang === current ? "bg-white text-nav" : "text-nav-ink hover:bg-white/10"
          }`}
        >
          {lang}
        </button>
      ))}
    </div>
  );
}
