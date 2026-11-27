import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  /**
   * Cache lifetimes for Shopify data (seconds). `stale` = client router reuse.
   * With the built-in in-memory handler (`next start`, and per instance on Vercel) an entry is
   * dropped once `revalidate` passes and the next request blocks on Shopify; only `next dev` or a
   * custom cacheHandler serves stale data until `expire`. So `revalidate` is the real maximum age
   * in production: pick the oldest data you accept, not a background-refresh point.
   * `expire` still matters for prerendering: under 300 s the entry is always a dynamic hole.
   * The Refresh button calls updateTag(`store:<id>`) to bypass these on demand.
   */
  cacheLife: {
    // store status / scopes / shop info — rarely changes (Refresh / saving a store re-probes it)
    shopifyMeta: { stale: 300, revalidate: 3600, expire: 7200 },
    // order lists & details, "today" KPIs — near-live
    shopifyLive: { stale: 60, revalidate: 60, expire: 600 },
    // analytics, payouts, balance transactions
    shopifyReport: { stale: 300, revalidate: 900, expire: 3600 },
    // transient failures (timeout, 5xx, unknown GraphQL error) are cached briefly so a broken store doesn't hammer Shopify
    shopifyError: { stale: 30, revalidate: 30, expire: 60 },
    // THROTTLED after every retry: Shopify's bucket refills within seconds, so the next reload / "Try again" fetches
    // again. expire = revalidate: no stale window (next dev would otherwise serve the same error once more).
    shopifyThrottled: { stale: 5, revalidate: 5, expire: 5 },
    // failures that don't fix themselves (frozen / locked store, app removed, wrong credentials or domain, missing
    // scope): re-probing them every 30 s only wastes calls. Refresh and saving the store on Connect re-probe at once.
    shopifyErrorPermanent: { stale: 300, revalidate: 300, expire: 600 },
  },
  poweredByHeader: false,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
