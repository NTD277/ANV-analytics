import "server-only";
import { cacheLife } from "next/cache";
import { ShopifyError } from "./client";
import { failureCacheKind } from "./error-codes";

/**
 * Shared result type for cached data functions. Failures are RETURNED (not thrown): an Error thrown
 * out of a 'use cache' scope loses its .code and its message is hidden in production builds.
 */

export type DataError = { code: string; message: string };
export type DataResult<T> = { ok: true; data: T } | { ok: false; error: DataError };


export function toDataError(e: unknown): DataError {
  if (e instanceof ShopifyError) return { code: e.code, message: e.message };
  const err = e as { code?: unknown; message?: unknown };
  return {
    code: typeof err?.code === "string" ? err.code : "http_error",
    message: typeof err?.message === "string" ? err.message : String(e),
  };
}

/**
 * Cache lifetime of a failure, by its code (must run inside the 'use cache' scope):
 *   throttled / rate limited → "shopifyThrottled" (5 s): the next reload or "Try again" asks Shopify again;
 *   permanent (frozen store, wrong credentials or domain, missing scope …) → "shopifyErrorPermanent" (5 min);
 *   anything else (timeout, 5xx, unknown) → "shopifyError" (30 s).
 * Use it wherever a cached function picks its own cacheLife for a failure, instead of cacheLife("shopifyError").
 * Several calls in one scope (one per failed part) are fine: Next keeps the shortest lifetime.
 */
export function cacheFailure(code: string): void {
  // cacheLife has one overload per profile literal → call it with literals.
  const kind = failureCacheKind(code);
  if (kind === "throttled") cacheLife("shopifyThrottled");
  else if (kind === "permanent") cacheLife("shopifyErrorPermanent");
  else cacheLife("shopifyError");
}

/**
 * Set the cache lifetime according to the outcome (must run inside the 'use cache' scope).
 * `degraded` = data is usable but partly missing (an optional enrichment failed) → cache it briefly too.
 */
export function settle<T>(
  result: DataResult<T>,
  profile: "shopifyLive" | "shopifyReport" | "shopifyMeta",
  degraded = false,
): DataResult<T> {
  if (!result.ok) cacheFailure(result.error.code);
  else if (degraded) cacheLife("shopifyError");
  else if (profile === "shopifyLive") cacheLife("shopifyLive");
  else if (profile === "shopifyMeta") cacheLife("shopifyMeta");
  else cacheLife("shopifyReport");
  return result;
}
