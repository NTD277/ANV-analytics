import "server-only";
import { createHash } from "node:crypto";
import { getStore, type StoreConfig } from "@/lib/stores/repository";
import { demoGraphql, isDemoStore } from "./demo";

/**
 * Admin GraphQL client for Dev Dashboard apps (client credentials grant).
 *
 * - Tokens are minted per store with client_id + client_secret, valid 24h (expires_in 86399),
 *   kept in process memory and refreshed 5 minutes early. Concurrent mints are de-duplicated.
 *   The cache key includes the credentials, so new credentials never reuse an old app's token.
 * - Callers pass a `storeId` only — secrets never enter `'use cache'` keys.
 * - THROTTLED (HTTP 200) is retried using the live throttleStatus; 401 re-mints once.
 * - Redirects are never followed (a custom domain answers 301 → bot-check page).
 */

export const API_VERSION = "2026-10";

export type ShopifyErrorCode =
  | "store_not_found"
  | "shop_not_permitted" // app and store not in the same organization
  | "app_not_installed"
  | "application_cannot_be_found" // wrong client id
  | "invalid_client" // wrong secret (best guess; Shopify doesn't document the code)
  | "shop_not_found"
  | "network_or_redirect" // usually: a custom domain was used instead of xxx.myshopify.com
  | "unauthorized"
  | "access_denied" // missing scope
  | "throttled"
  | "max_cost_exceeded"
  | "shop_inactive"
  | "http_error"
  | "graphql_error";

export class ShopifyError extends Error {
  code: ShopifyErrorCode;
  status?: number;
  requestId?: string | null;
  constructor(code: ShopifyErrorCode, message: string, status?: number, requestId?: string | null) {
    super(message);
    this.name = "ShopifyError";
    this.code = code;
    this.status = status;
    this.requestId = requestId;
  }
}

export type GraphqlError = {
  message: string;
  path?: (string | number)[];
  extensions?: { code?: string; [k: string]: unknown };
};

export type GraphqlResult<T> = {
  data: T;
  /** Partial errors (e.g. one field denied by a missing scope). Data for other fields is still present. */
  errors: GraphqlError[];
  cost?: {
    requestedQueryCost?: number;
    actualQueryCost?: number;
    throttleStatus?: { maximumAvailable: number; currentlyAvailable: number; restoreRate: number };
  };
};

/* ------------------------------------------------------------------ tokens */

type CachedToken = { token: string; scopes: string[]; exp: number };
// On globalThis so every server bundle (pages, route handlers, actions) shares one token per store.
// Keyed by tokenKey(store), not by store id alone.
const g = globalThis as typeof globalThis & {
  __shopifyTokens?: Map<string, CachedToken>;
  __shopifyTokenInflight?: Map<string, Promise<CachedToken>>;
};
const tokens = (g.__shopifyTokens ??= new Map<string, CachedToken>());
const inflight = (g.__shopifyTokenInflight ??= new Map<string, Promise<CachedToken>>());

/** Per-request timeouts: a stalled TLS connect to *.myshopify.com was measured at up to 10 s. */
const MINT_TIMEOUTS_MS = [5_000, 15_000];
export const GRAPHQL_TIMEOUT_MS = 25_000;

/**
 * Token cache identity = store id + the credentials the token is minted with. Changing a store's
 * Client ID / secret (Connect page, data/stores.json or env edits while the process keeps running)
 * therefore never returns a token of the previous app. The secret only enters the key as a hash.
 */
function tokenKey(store: StoreConfig): string {
  const secretHash = createHash("sha256").update(store.clientSecret).digest("hex").slice(0, 16);
  return `${store.id}|${store.clientId}|${secretHash}`;
}

/** Drop every cached / in-flight token of a store (credentials saved or removed, Refresh button). */
export function forgetToken(storeId: string): void {
  const prefix = `${storeId}|`;
  for (const k of tokens.keys()) if (k.startsWith(prefix)) tokens.delete(k);
  for (const k of inflight.keys()) if (k.startsWith(prefix)) inflight.delete(k);
}

/** One token request. Does not touch the cache (getToken stores the result). */
async function mintToken(store: StoreConfig): Promise<CachedToken> {
  let res: Response | undefined;
  for (let i = 0; i < MINT_TIMEOUTS_MS.length && !res; i++) {
    try {
      res = await fetch(`https://${store.domain}/admin/oauth/access_token`, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(MINT_TIMEOUTS_MS[i]),
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: new URLSearchParams({
          grant_type: "client_credentials",
          client_id: store.clientId,
          client_secret: store.clientSecret,
        }),
      });
    } catch (e) {
      const cause = String((e as { cause?: unknown }).cause ?? "");
      // Shopify returns the same token within the minute, so retrying a slow mint is safe.
      if (/redirect/i.test(cause) || i === MINT_TIMEOUTS_MS.length - 1) {
        throw new ShopifyError("network_or_redirect", `Token request failed: ${(e as Error).message} ${cause}`.trim());
      }
    }
  }
  if (!res) throw new ShopifyError("network_or_redirect", "Token request failed");
  const json = (await res.json().catch(() => null)) as
    | { access_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string; errors?: string }
    | null;
  if (!res.ok || !json?.access_token) {
    const requestId = res.headers.get("x-request-id");
    if (res.status === 404) throw new ShopifyError("shop_not_found", "No store exists at this myshopify domain.", 404, requestId);
    const raw = `${json?.error ?? ""} ${json?.error_description ?? ""} ${json?.errors ?? ""}`;
    const code: ShopifyErrorCode = raw.includes("shop_not_permitted")
      ? "shop_not_permitted"
      : raw.includes("app_not_installed")
        ? "app_not_installed"
        : raw.includes("application_cannot_be_found")
          ? "application_cannot_be_found"
          : res.status === 401 || raw.includes("invalid_client")
            ? "invalid_client"
            : "http_error";
    throw new ShopifyError(code, (json?.error_description || json?.error || `HTTP ${res.status}`).toString(), res.status, requestId);
  }
  const ttl = typeof json.expires_in === "number" ? json.expires_in : 86399;
  const entry: CachedToken = {
    token: json.access_token,
    scopes: String(json.scope ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    exp: Date.now() + Math.max(60, ttl - 300) * 1000,
  };
  return entry;
}

async function getToken(store: StoreConfig, force = false): Promise<CachedToken> {
  const key = tokenKey(store);
  const cached = tokens.get(key);
  if (!force && cached && Date.now() < cached.exp) return cached;
  if (force) tokens.delete(key);
  let p = inflight.get(key);
  if (!p) {
    const minting: Promise<CachedToken> = mintToken(store)
      .then((entry) => {
        // sweep tokens minted with this store's previous credentials (never read again)
        for (const k of tokens.keys()) if (k !== key && k.startsWith(`${store.id}|`)) tokens.delete(k);
        tokens.set(key, entry);
        return entry;
      })
      .finally(() => {
        if (inflight.get(key) === minting) inflight.delete(key);
      });
    inflight.set(key, minting);
    p = minting;
  }
  return p;
}

/** Mint (or reuse) a token and return the granted scopes. Used by the eligibility probe. */
export async function getGrantedScopes(storeId: string): Promise<string[]> {
  const store = await requireStoreConfig(storeId);
  if (isDemoStore(store)) return demoGraphql.scopes;
  return (await getToken(store)).scopes;
}

/** Test credentials that are NOT saved anywhere (connect page). Returns granted scopes. */
export async function testCredentials(input: { domain: string; clientId: string; clientSecret: string }) {
  const fake: StoreConfig = {
    id: `__test__${input.domain}`,
    domain: input.domain,
    clientId: input.clientId,
    clientSecret: input.clientSecret,
    source: "env",
    createdAt: "",
  };
  return mintToken(fake); // not cached: mintToken never writes to the token map
}

async function requireStoreConfig(storeId: string): Promise<StoreConfig> {
  const store = await getStore(storeId);
  if (!store) throw new ShopifyError("store_not_found", `Store "${storeId}" is not configured.`);
  return store;
}

/* ------------------------------------------------------------------ graphql */

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Run an Admin GraphQL operation. Every operation MUST be named (`query OrdersList(...)`) —
 * the name is used for logging and for the demo store fixtures.
 *
 * Throws ShopifyError for transport/auth failures and when `data` is null.
 * Returns partial `errors` alongside data (missing scopes on optional fields, PCD redaction …).
 */
export async function adminGraphql<T>(
  storeId: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphqlResult<T>> {
  const store = await requireStoreConfig(storeId);
  if (isDemoStore(store)) return demoGraphql.run<T>(query, variables);

  let refreshed = false;
  let networkRetries = 0;
  for (let attempt = 0; attempt < 8; attempt++) {
    const { token } = await getToken(store); // after a 401 the cached token was dropped → re-mint
    let res: Response;
    try {
      res = await fetch(`https://${store.domain}/admin/api/${API_VERSION}/graphql.json`, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json", Accept: "application/json", "X-Shopify-Access-Token": token },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(GRAPHQL_TIMEOUT_MS),
      });
    } catch (e) {
      const cause = String((e as { cause?: unknown }).cause ?? "");
      // transient socket errors (ECONNRESET, ETIMEDOUT …) are retried; a redirect means a wrong domain
      if (!/redirect/i.test(cause) && networkRetries < 2) {
        networkRetries++;
        await sleep(400 * networkRetries);
        continue;
      }
      throw new ShopifyError("network_or_redirect", `GraphQL request failed: ${(e as Error).message} ${cause}`.trim());
    }
    const requestId = res.headers.get("x-request-id");

    if (res.status === 401 && !refreshed) {
      refreshed = true;
      tokens.delete(tokenKey(store));
      continue; // re-mint once (secret rotated / app reinstalled)
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 300);
      const code: ShopifyErrorCode = res.status === 401 ? "unauthorized" : "http_error";
      throw new ShopifyError(code, body || `HTTP ${res.status}`, res.status, requestId);
    }

    const json = (await res.json()) as {
      data?: T | null;
      errors?: GraphqlError[];
      extensions?: { cost?: GraphqlResult<T>["cost"] };
    };
    const errors = json.errors ?? [];
    const cost = json.extensions?.cost;

    if (errors.some((e) => e.extensions?.code === "THROTTLED")) {
      const ts = cost?.throttleStatus;
      const need = cost?.requestedQueryCost ?? 0;
      const wait = ts && ts.restoreRate > 0 ? ((need - ts.currentlyAvailable) / ts.restoreRate) * 1000 : 1000 * 2 ** attempt;
      await sleep(Math.min(10_000, Math.max(1000, wait)));
      continue;
    }

    if (json.data == null) {
      const first = errors[0];
      const ext = first?.extensions?.code;
      const code: ShopifyErrorCode =
        ext === "ACCESS_DENIED"
          ? "access_denied"
          : ext === "MAX_COST_EXCEEDED"
            ? "max_cost_exceeded"
            : ext === "SHOP_INACTIVE"
              ? "shop_inactive"
              : "graphql_error";
      throw new ShopifyError(code, first?.message ?? "Empty GraphQL response", res.status, requestId);
    }

    if (process.env.SHOPIFY_DEBUG_COST === "1" && cost) {
      const op = query.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? "anonymous";
      console.log(`[shopify] ${store.id} ${op} cost=${cost.actualQueryCost}/${cost.requestedQueryCost} avail=${cost.throttleStatus?.currentlyAvailable}`);
    }
    return { data: json.data, errors, cost };
  }
  throw new ShopifyError("throttled", "Shopify API is throttling requests. Try again in a moment.");
}

/**
 * Legacy REST Admin GET (only for data GraphQL doesn't expose, e.g. orders.json `checkout_id`).
 * `pathAndQuery` is relative to /admin/api/<version>/, e.g. "orders.json?ids=1,2&fields=id,checkout_id".
 * REST uses a leaky bucket (40 calls, 2/s on standard plans) → 429 is retried with Retry-After.
 */
export async function adminRest<T>(storeId: string, pathAndQuery: string): Promise<T> {
  const store = await requireStoreConfig(storeId);
  if (isDemoStore(store)) return demoGraphql.rest<T>(pathAndQuery);
  let refreshed = false;
  for (let attempt = 0; attempt < 6; attempt++) {
    const { token } = await getToken(store);
    let res: Response;
    try {
      res = await fetch(`https://${store.domain}/admin/api/${API_VERSION}/${pathAndQuery.replace(/^\//, "")}`, {
        method: "GET",
        redirect: "error",
        cache: "no-store",
        headers: { Accept: "application/json", "X-Shopify-Access-Token": token },
        signal: AbortSignal.timeout(GRAPHQL_TIMEOUT_MS),
      });
    } catch (e) {
      if (attempt < 2) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      throw new ShopifyError("network_or_redirect", `REST request failed: ${(e as Error).message}`);
    }
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      tokens.delete(tokenKey(store));
      continue;
    }
    if (res.status === 429) {
      await sleep(Math.min(10_000, Number(res.headers.get("retry-after") ?? "1") * 1000 || 1000));
      continue;
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 300);
      throw new ShopifyError(res.status === 403 ? "access_denied" : "http_error", body || `HTTP ${res.status}`, res.status, res.headers.get("x-request-id"));
    }
    return (await res.json()) as T;
  }
  throw new ShopifyError("throttled", "Shopify REST API is throttling requests. Try again in a moment.");
}

/**
 * One-off GraphQL call with an explicit token (connect page: credentials that are not saved yet).
 * No retries, no caching. `domain` must already be a normalized xxx.myshopify.com domain.
 */
export async function adminGraphqlWithToken<T>(
  domain: string,
  token: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<GraphqlResult<T>> {
  const res = await fetch(`https://${domain}/admin/api/${API_VERSION}/graphql.json`, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json", Accept: "application/json", "X-Shopify-Access-Token": token },
    body: JSON.stringify({ query, variables }),
  }).catch((e: Error) => {
    throw new ShopifyError("network_or_redirect", e.message);
  });
  if (!res.ok) throw new ShopifyError(res.status === 401 ? "unauthorized" : "http_error", `HTTP ${res.status}`, res.status);
  const json = (await res.json()) as { data?: T | null; errors?: GraphqlError[]; extensions?: { cost?: GraphqlResult<T>["cost"] } };
  if (json.data == null) throw new ShopifyError("graphql_error", json.errors?.[0]?.message ?? "Empty GraphQL response");
  return { data: json.data, errors: json.errors ?? [], cost: json.extensions?.cost };
}

/** True when a partial error denied access to the field at `path[0]` (missing scope / PCD). */
export function deniedField(errors: GraphqlError[], field: string): GraphqlError | undefined {
  return errors.find((e) => e.path?.[0] === field);
}

/** Convert a Shopify GID to its numeric id ("gid://shopify/Order/123" → "123"). */
export function gidToId(gid: string): string {
  return gid.slice(gid.lastIndexOf("/") + 1);
}

export function orderGid(id: string): string {
  return id.startsWith("gid://") ? id : `gid://shopify/Order/${id}`;
}
