"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/**
 * On the app's 404 page: a link to the store's orders when the missing URL is under /<lang>/s/<store>/ and <store> is
 * one of the configured stores (`storeIds`, listed by not-found.tsx) — an unknown or removed store's orders would be
 * just another 404. Skipped on that very orders URL. not-found.tsx gets no params, so the store comes from the URL
 * (render inside <Suspense>: usePathname waits for the URL while prerendering).
 */
export function NotFoundStoreLink({
  lang,
  storeIds,
  label,
  className,
}: {
  lang: string;
  storeIds: string[];
  label: string;
  className?: string;
}) {
  const pathname = usePathname() ?? "";
  const store = pathname.match(/^\/(?:en|vi)\/s\/([^/]+)/)?.[1];
  if (!store || !storeIds.includes(store)) return null;
  const href = `/${lang}/s/${store}/orders`;
  if (pathname.replace(/\/+$/, "") === href) return null;
  return (
    <Link href={href} className={className}>
      {label}
    </Link>
  );
}
