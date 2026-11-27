import "server-only";
import { notFound } from "next/navigation";
import { cache } from "react";
import { requireSession } from "@/lib/auth/require";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { getStoreStatus, type StoreStatus } from "@/lib/shopify/status";
import { getStore, toPublicStore, type PublicStore } from "@/lib/stores/repository";

export type StoreContext = {
  lang: Locale;
  storeId: string;
  store: PublicStore;
  status: StoreStatus;
  /** Display name: Shopify shop name → configured label → domain. */
  name: string;
  /** URL prefix for this store's pages, e.g. "/en/s/my-shop". */
  base: string;
  /** Shop timezone / currency (fallbacks when the status probe failed). */
  timeZone: string;
  currency: string;
};

/**
 * Validates the session, the language and the store id, and loads the (cached) eligibility status.
 * Reads cookies → call it inside a <Suspense> boundary (never at the top level of a page/layout).
 * Deduplicated per request with React.cache.
 * A store id that isn't configured (old bookmark, removed store) → notFound(): the app's 404 page
 * (app/[lang]/(app)/not-found.tsx), inside the app layout, with a link back to all stores.
 */
export const loadStoreContext = cache(async (langParam: string, storeId: string): Promise<StoreContext> => {
  if (!isLocale(langParam)) notFound();
  const lang = langParam;
  await requireSession(lang);
  const config = await getStore(storeId);
  if (!config) notFound();
  const status = await getStoreStatus(storeId);
  const store = toPublicStore(config);
  return {
    lang,
    storeId,
    store,
    status,
    name: status.shop?.name ?? store.label ?? store.domain,
    base: `/${lang}/s/${storeId}`,
    timeZone: status.shop?.ianaTimezone ?? "UTC",
    currency: status.shop?.currencyCode ?? "USD",
  };
});

/** Validate lang + session for pages that are not store-scoped. */
export const loadAppContext = cache(async (langParam: string): Promise<{ lang: Locale }> => {
  if (!isLocale(langParam)) notFound();
  await requireSession(langParam);
  return { lang: langParam };
});
