import "server-only";
import type { Locale } from "@/lib/i18n/config";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/**
 * `<title>` for store-scoped pages: "<page> · <store name>" (the root layout's template appends
 * " · Store Analytics"). Used by generateMetadata, which may await params under Cache Components
 * because every store page already defers to request time (its content streams behind <Suspense>);
 * the metadata then streams with that content and never blocks the static shell.
 *
 * Reuses the request's React.cache'd store context (session check + cached status), so it adds no
 * Shopify call of its own. `page` picks the localized page title; `detail` (e.g. an order name)
 * replaces it when it returns a string.
 */
export async function storeTitle(
  langParam: string,
  storeId: string,
  page: (lang: Locale) => string,
  detail?: (ctx: StoreContext) => Promise<string | null>,
): Promise<string> {
  // Same raw args as the page → one React.cache entry per request (an invalid lang/store 404s here too).
  const ctx = await loadStoreContext(langParam, storeId);
  const head = (detail ? await detail(ctx).catch(() => null) : null) ?? page(ctx.lang);
  return `${head} · ${ctx.name}`;
}
