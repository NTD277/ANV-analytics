/**
 * Shopify failure codes and what each one means for the UI and for caching. No server-only imports on purpose:
 * server pages, the home table and client components all apply the same rules.
 *
 * DataError codes also include ones from other sources (ShopifyQL "shopifyql_denied", PayPal's PaypalErrorCode,
 * "invalid_range" …); a code missing from these lists is treated as a transient, unknown failure.
 */

export type ShopifyErrorCode =
  | "store_not_found"
  | "shop_not_permitted" // app and store not in the same organization
  | "app_not_installed"
  | "application_cannot_be_found" // wrong client id
  | "invalid_client" // wrong secret (best guess; Shopify doesn't document the code)
  | "shop_not_found"
  // a custom domain instead of xxx.myshopify.com: it answered with a redirect, or (custom hosts only) doesn't resolve
  | "network_or_redirect"
  | "shop_redirected" // a redirect although the domain already is xxx.myshopify.com: store closed or renamed
  // no answer in time / connection reset / DNS lookup failed for *.myshopify.com (wildcard DNS: a resolver or
  // network blip, not a wrong domain), after retries
  | "network_timeout"
  | "unauthorized"
  | "access_denied" // missing scope
  | "shop_forbidden" // HTTP 403 on the Admin API: store locked / flagged, or the app is blocked
  | "throttled"
  | "max_cost_exceeded"
  | "shop_inactive" // HTTP 402 / 423, "Unavailable Shop", SHOP_INACTIVE: frozen, paused or closed store
  | "http_error"
  | "graphql_error";

/** Store eligibility codes: every Shopify failure plus the probe's own "read_orders not granted". */
export type StoreFailureCode = ShopifyErrorCode | "missing_read_orders";

/**
 * Credential, domain, install and scope problems: the Connect page (re-test credentials, setup guide, scopes) is
 * where they get fixed, so only these get a "How to fix →" link to it.
 */
const FIXED_ON_CONNECT = new Set<string>([
  "store_not_found",
  "shop_not_permitted",
  "app_not_installed",
  "application_cannot_be_found",
  "invalid_client",
  "shop_not_found",
  "network_or_redirect",
  "shop_redirected", // renamed store → new DOMAIN
  "unauthorized",
  "access_denied",
  "missing_read_orders",
  "shopifyql_denied",
]);

/** The store itself is blocked: only its owner can fix it, in the store's Shopify admin. */
const FIXED_IN_SHOPIFY_ADMIN = new Set<string>(["shop_inactive", "shop_forbidden"]);

/**
 * Failures that won't go away by waiting: everything above, a query over Shopify's cost limit, a rejected date
 * range, PayPal's configuration / permission errors (lib/paypal/client.ts PaypalErrorCode), and AppLovin's
 * (lib/applovin/client.ts AppLovinErrorCode): no Report Key ("not_configured"), a request AppLovin refuses — an unknown
 * column, a start beyond its lookback ("invalid_request"). A wrong Report Key is "unauthorized" (fixed on Connect, or
 * in the SHOPIFY_STORE_<KEY>_REPORTING_KEY env var); AppLovin's "rate_limited", "timeout", "network", "server" and
 * "generic" are transient.
 */
const PERMANENT = new Set<string>([
  ...FIXED_ON_CONNECT,
  ...FIXED_IN_SHOPIFY_ADMIN,
  "max_cost_exceeded",
  "invalid_range",
  "not_configured",
  "forbidden",
  "too_large",
  "invalid_request",
]);

/** Rate limits (Shopify "throttled", PayPal's and AppLovin's "rate_limited"): retried after a few seconds. */
const RATE_LIMITED = new Set<string>(["throttled", "rate_limited"]);

/** How long a throttled failure stays cached (= next.config.ts shopifyThrottled.revalidate): a retry sooner gets it again. */
export const THROTTLED_RETRY_MS = 5_000;

/**
 * How a failure is cached (lib/shopify/result.ts cacheFailure → next.config.ts profiles):
 *   "throttled" → shopifyThrottled (5 s), "permanent" → shopifyErrorPermanent (5 min), "transient" → shopifyError (30 s).
 */
export function failureCacheKind(code: string): "throttled" | "permanent" | "transient" {
  if (RATE_LIMITED.has(code)) return "throttled";
  return PERMANENT.has(code) ? "permanent" : "transient";
}

/**
 * What to offer under a failure message:
 *   "connect" – link to /<lang>/connect?domain=… (credentials, domain, install, scopes)
 *   "admin"   – link to https://<domain>/admin (frozen / locked store: the owner has to act there)
 *   "retry"   – a Refresh / Try again button (timeouts, rate limits, 5xx, unknown errors)
 *   "none"    – nothing helps from here (e.g. a query over Shopify's cost limit, a PayPal permission)
 */
export type FailureRemedy = "connect" | "admin" | "retry" | "none";

export function failureRemedy(code: string): FailureRemedy {
  if (FIXED_ON_CONNECT.has(code)) return "connect";
  if (FIXED_IN_SHOPIFY_ADMIN.has(code)) return "admin";
  return PERMANENT.has(code) ? "none" : "retry";
}

/** True when the Connect page can fix this failure (show "How to fix →" there only then). */
export function fixableOnConnectPage(code: string): boolean {
  return failureRemedy(code) === "connect";
}

/** True when trying again later can succeed (show a Refresh / Try again button). */
export function isRetryableFailure(code: string): boolean {
  return failureRemedy(code) === "retry";
}
