"use client";

import { AppErrorView, useUrlLocale } from "@/components/client/app-error";
import { common } from "@/lib/i18n/messages/common";
import "./globals.css";

/**
 * Last-resort boundary: replaces the root [lang] layout when that layout itself fails.
 * Must render its own <html>/<body> and import the global styles (it doesn't get the root layout's).
 * No "All stores" link: it would render the same failing root layout; Try again re-fetches it.
 */
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const lang = useUrlLocale();
  return (
    <html lang={lang}>
      <body className="min-h-dvh">
        <title>{common[lang].appErrorTitle}</title>
        <AppErrorView error={error} retry={retry} homeLink={false} />
      </body>
    </html>
  );
}
