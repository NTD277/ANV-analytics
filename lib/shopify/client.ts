import "server-only";
import { createHash } from "node:crypto";
import { getStore, type StoreConfig } from "@/lib/stores/repository";
import { demoGraphql, isDemoStore } from "./demo";
import type { ShopifyErrorCode } from "./error-codes";

/**
 * Admin GraphQL client for Dev Dashboard apps (client credentials grant).
 *
 * - Tokens are minted per store with client_id + client_secret, valid 24h (expires_in 86399),
 *   kept in process memory and refreshed 5 minutes early. Concurrent mints are de-duplicated.
 *   The cache key includes the credentials, so new credentials never reuse an old app's token.
 * - Callers pass a `storeId` only — secrets never enter `'use cache'` keys.
 * - THROTTLED (HTTP 200) is retried using the live throttleStatus; 401 re-mints once.
 * - Redirects are never followed (a custom domain answers 301 → bot-check page).
 * - Failures are classified (error-codes.ts): a frozen / locked store, a redirect and a timeout each get their own
 *   code, so the UI explains them correctly. Messages never carry a raw response body.
 */

export const API_VERSION = "2026-10";

export type { ShopifyErrorCode } from "./error-codes";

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

/* ------------------------------------------------------------------ failures */

/**
 * A fetch that threw. A redirect (we never follow them) is a DOMAIN problem: permanent, fixed on the Connect page —
 * except a redirect from a domain that already is xxx.myshopify.com, which means the store was closed or renamed.
 * A failed DNS lookup (ENOTFOUND / EAI_AGAIN) is a domain problem only for a custom host: *.myshopify.com has
 * wildcard DNS (every name resolves, a store that doesn't exist answers 404), so there it means the resolver or the
 * network failed for a moment. That, and anything else (timeout, connection reset …), is transient:
 * "Shopify didn't respond in time", retried and cached briefly.
 */
function networkFailure(e: unknown, domain: string, what: string): ShopifyError {
  const cause = String((e as { cause?: unknown }).cause ?? "");
  const detail = `${what} failed: ${(e as Error)?.message ?? String(e)} ${cause}`.trim();
  const myshopify = /\.myshopify\.com$/i.test(domain);
  if (/redirect/i.test(cause)) return new ShopifyError(myshopify ? "shop_redirected" : "network_or_redirect", detail);
  if (/ENOTFOUND|EAI_AGAIN/.test(cause) && !myshopify) return new ShopifyError("network_or_redirect", detail);
  return new ShopifyError("network_timeout", detail);
}

/**
 * A redirect answers the same every time: not worth another attempt. Everything else is retried — timeouts, resets
 * and DNS failures (store domains are always *.myshopify.com, see networkFailure).
 */
function isDomainFailure(e: unknown): boolean {
  return /redirect/i.test(String((e as { cause?: unknown }).cause ?? ""));
}

/**
 * Shopify's own short error text from a JSON body: {"errors":"…"}, {"errors":[{"message":"…"}]}, {"error":"…"}.
 * Null for HTML pages and anything else — the raw body never reaches the UI.
 */
function shopifyErrorText(body: string): string | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const pick = (v: unknown, depth = 0): string | null => {
    if (typeof v === "string") return v;
    if (depth > 2 || v == null || typeof v !== "object") return null;
    if (Array.isArray(v)) return pick((v[0] as { message?: unknown } | undefined)?.message ?? v[0], depth + 1);
    return pick(Object.values(v)[0], depth + 1);
  };
  const j = (json ?? {}) as { errors?: unknown; error_description?: unknown; error?: unknown };
  const text = (pick(j.errors) ?? pick(j.error_description) ?? pick(j.error))?.replace(/\s+/g, " ").trim();
  return text ? text.slice(0, 120) : null;
}

/**
 * A non-OK Admin API response. 402 (frozen: unpaid bill), 423 (locked) and "Unavailable Shop" = an inactive store;
 * 403 = Shopify refuses the store as a whole (locked / flagged, or the app is blocked). The message is
 * "HTTP <status>" plus, at most, Shopify's short error text.
 */
function httpFailure(status: number, body: string, requestId?: string | null): ShopifyError {
  const text = shopifyErrorText(body);
  const message = text ? `HTTP ${status}: ${text}` : `HTTP ${status}`;
  if (status === 402 || status === 423 || /unavailable shop/i.test(body)) {
    return new ShopifyError("shop_inactive", message, status, requestId);
  }
  if (status === 401) return new ShopifyError("unauthorized", message, status, requestId);
  if (status === 403) return new ShopifyError("shop_forbidden", message, status, requestId);
  return new ShopifyError("http_error", message, status, requestId);
}

/** Operation name for logs ("query OrdersList(…)" → "OrdersList"). */
function opName(query: string): string {
  return query.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? "anonymous";
}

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
      // Shopify returns the same token within the minute, so retrying a slow mint is safe.
      if (isDomainFailure(e) || i === MINT_TIMEOUTS_MS.length - 1) throw networkFailure(e, store.domain, "Token request");
    }
  }
  if (!res) throw new ShopifyError("network_timeout", "Token request failed");
  const body = await res.text().catch(() => "");
  let json: { access_token?: string; scope?: string; expires_in?: number; error?: string; error_description?: string; errors?: string } | null;
  try {
    json = JSON.parse(body);
  } catch {
    json = null;
  }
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
            : res.status === 402 || res.status === 423 || /unavailable shop/i.test(body)
              ? "shop_inactive"
              : res.status === 403
                ? "shop_forbidden"
                : "http_error";
    const text = typeof json?.error_description === "string" ? json.error_description : typeof json?.error === "string" ? json.error : null;
    throw new ShopifyError(code, text?.slice(0, 200) || shopifyErrorText(body) || `HTTP ${res.status}`, res.status, requestId);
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
      // transient socket / DNS errors (ECONNRESET, ETIMEDOUT, ENOTFOUND …) are retried; a redirect means a wrong domain
      if (!isDomainFailure(e) && networkRetries < 2) {
        networkRetries++;
        await sleep(400 * networkRetries);
        continue;
      }
      throw networkFailure(e, store.domain, "GraphQL request");
    }
    const requestId = res.headers.get("x-request-id");

    if (res.status === 401 && !refreshed) {
      refreshed = true;
      tokens.delete(tokenKey(store));
      continue; // re-mint once (secret rotated / app reinstalled)
    }
    if (!res.ok) throw httpFailure(res.status, await res.text().catch(() => ""), requestId);

    const json = (await res.json().catch(() => {
      // e.g. an HTML maintenance page with status 200; the parser's message would quote the body
      throw new ShopifyError("http_error", `HTTP ${res.status}: not a JSON response`, res.status, requestId);
    })) as {
      data?: T | null;
      errors?: GraphqlError[];
      extensions?: { cost?: GraphqlResult<T>["cost"] };
    };
    const errors = json.errors ?? [];
    const cost = json.extensions?.cost;

    if (errors.some((e) => e.extensions?.code === "THROTTLED")) {
      const ts = cost?.throttleStatus;
      const need = cost?.requestedQueryCost ?? 0;
      const base = ts && ts.restoreRate > 0 ? ((need - ts.currentlyAvailable) / ts.restoreRate) * 1000 : 1000 * 2 ** attempt;
      // ±20 % jitter: requests of one page throttled together must not all wake up (and collide) at the same moment
      const wait = Math.round(Math.min(10_000, Math.max(1000, base * (0.8 + Math.random() * 0.4))));
      // one line per stall, so slow cards can be told apart from slow ShopifyQL (no token, no query text)
      console.warn(
        `[shopify] ${store.id} ${opName(query)} throttled, waiting ${wait} ms ` +
          `(attempt ${attempt + 1}/8, cost ${need}, available ${ts?.currentlyAvailable ?? "?"}/${ts?.maximumAvailable ?? "?"})`,
      );
      await sleep(wait);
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
      console.log(`[shopify] ${store.id} ${opName(query)} cost=${cost.actualQueryCost}/${cost.requestedQueryCost} avail=${cost.throttleStatus?.currentlyAvailable}`);
    }
    return { data: json.data, errors, cost };
  }
  console.warn(`[shopify] ${store.id} ${opName(query)} still throttled after 8 attempts, giving up`);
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
      if (!isDomainFailure(e) && attempt < 2) {
        await sleep(400 * (attempt + 1));
        continue;
      }
      throw networkFailure(e, store.domain, "REST request");
    }
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      tokens.delete(tokenKey(store));
      continue;
    }
    if (res.status === 429) {
      const wait = Math.min(10_000, Number(res.headers.get("retry-after") ?? "1") * 1000 || 1000);
      console.warn(`[shopify] ${store.id} REST ${pathAndQuery.split("?")[0]} throttled, waiting ${wait} ms (attempt ${attempt + 1}/6)`);
      await sleep(wait);
      continue;
    }
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      const requestId = res.headers.get("x-request-id");
      // REST answers 403 for a missing scope (GraphQL reports that as ACCESS_DENIED inside a 200)
      if (res.status === 403 && !/unavailable shop/i.test(body)) {
        throw new ShopifyError("access_denied", shopifyErrorText(body) ?? "HTTP 403", 403, requestId);
      }
      throw httpFailure(res.status, body, requestId);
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
  }).catch((e: unknown) => {
    throw networkFailure(e, domain, "GraphQL request");
  });
  if (!res.ok) throw httpFailure(res.status, await res.text().catch(() => ""), res.headers.get("x-request-id"));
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
