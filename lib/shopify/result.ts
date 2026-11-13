import "server-only";
import { cacheLife } from "next/cache";
import { ShopifyError } from "./client";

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
 * Set the cache lifetime according to the outcome (must run inside the 'use cache' scope).
 * `degraded` = data is usable but partly missing (an optional enrichment failed) → cache it briefly too.
 */
export function settle<T>(
  result: DataResult<T>,
  profile: "shopifyLive" | "shopifyReport" | "shopifyMeta",
  degraded = false,
): DataResult<T> {
  // cacheLife has one overload per profile literal → call it with literals.
  if (!result.ok || degraded) cacheLife("shopifyError");
  else if (profile === "shopifyLive") cacheLife("shopifyLive");
  else if (profile === "shopifyMeta") cacheLife("shopifyMeta");
  else cacheLife("shopifyReport");
  return result;
}
