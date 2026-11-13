import "server-only";
import type { PayPalCredentials } from "@/lib/stores/repository";

/**
 * Minimal PayPal REST client (server-only).
 *  - OAuth2 client_credentials token kept in process memory until shortly before it expires
 *    (never inside a 'use cache' key — callers pass a storeId and credentials are looked up server-side).
 *  - Live host api-m.paypal.com, sandbox api-m.sandbox.paypal.com.
 *  - 401 → re-mint once; 429 → one short retry; everything else → PaypalError with a stable `code`.
 */

export type PaypalErrorCode =
  | "not_configured"
  | "unauthorized" // bad client id / secret, or live vs sandbox mix-up
  | "forbidden" // app lacks "Transaction search" (403 NOT_AUTHORIZED)
  | "invalid_range" // 400/422 on the date window
  | "too_large" // RESULTSET_TOO_LARGE
  | "rate_limited"
  | "network"
  | "server"
  | "generic";

export class PaypalError extends Error {
  code: PaypalErrorCode;
  status?: number;
  detail: string;
  constructor(code: PaypalErrorCode, detail: string, status?: number) {
    super(`PayPal ${code}: ${detail}`);
    this.name = "PaypalError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

export function paypalHost(sandbox: boolean): string {
  return sandbox ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
}

type CachedToken = { token: string; exp: number };
const tokens = new Map<string, CachedToken>();
const inflight = new Map<string, Promise<CachedToken>>();

/** Token cache key: store + client id + environment (a rotated client id mints a new token). */
const tokenKey = (storeId: string, c: PayPalCredentials) => `${storeId}|${c.clientId}|${c.sandbox ? "sb" : "live"}`;

const TIMEOUT_MS = 25_000;

async function mint(c: PayPalCredentials): Promise<CachedToken> {
  let res: Response;
  try {
    res = await fetch(`${paypalHost(c.sandbox)}/v1/oauth2/token`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: "grant_type=client_credentials",
    });
  } catch (e) {
    throw new PaypalError("network", (e as Error).message);
  }
  const json = (await res.json().catch(() => null)) as
    | { access_token?: string; expires_in?: number; error?: string; error_description?: string }
    | null;
  if (!res.ok || !json?.access_token) {
    const detail = `${res.status} ${json?.error ?? ""} ${json?.error_description ?? ""}`.trim();
    if (res.status === 401 || res.status === 400 || json?.error === "invalid_client") throw new PaypalError("unauthorized", detail, res.status);
    if (res.status === 429) throw new PaypalError("rate_limited", detail, 429);
    if (res.status >= 500) throw new PaypalError("server", detail, res.status);
    throw new PaypalError("generic", detail, res.status);
  }
  const ttl = typeof json.expires_in === "number" ? json.expires_in : 3600;
  return { token: json.access_token, exp: Date.now() + Math.max(60, ttl - 300) * 1000 };
}

async function getToken(storeId: string, c: PayPalCredentials, force = false): Promise<string> {
  const key = tokenKey(storeId, c);
  const cached = tokens.get(key);
  if (!force && cached && Date.now() < cached.exp) return cached.token;
  if (force) tokens.delete(key);
  let p = inflight.get(key);
  if (!p) {
    p = mint(c)
      .then((t) => {
        tokens.set(key, t);
        return t;
      })
      .finally(() => inflight.delete(key));
    inflight.set(key, p);
  }
  return (await p).token;
}

type PaypalErrorBody = {
  name?: string;
  message?: string;
  error?: string;
  error_description?: string;
  details?: { issue?: string; description?: string; field?: string }[];
};

function toError(status: number, body: PaypalErrorBody | null): PaypalError {
  const name = body?.name ?? body?.error ?? "";
  const issue = body?.details?.map((d) => d.issue || d.description).filter(Boolean).join(", ") ?? "";
  const detail = [String(status), name, body?.message ?? body?.error_description ?? "", issue].filter(Boolean).join(" · ").slice(0, 240);
  const text = `${name} ${body?.message ?? ""} ${issue}`.toUpperCase();
  if (status === 401) return new PaypalError("unauthorized", detail, status);
  if (status === 403) return new PaypalError("forbidden", detail, status);
  if (status === 429) return new PaypalError("rate_limited", detail, status);
  if (text.includes("RESULTSET_TOO_LARGE") || text.includes("RESULT SET")) return new PaypalError("too_large", detail, status);
  if (status === 400 || status === 422) return new PaypalError("invalid_range", detail, status);
  if (status >= 500) return new PaypalError("server", detail, status);
  return new PaypalError("generic", detail, status);
}

/** GET a PayPal REST resource as JSON. */
export async function paypalGet<T>(
  storeId: string,
  creds: PayPalCredentials,
  path: string,
  params: Record<string, string | number | undefined>,
): Promise<T> {
  const url = new URL(path, paypalHost(creds.sandbox));
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") url.searchParams.set(k, String(v));

  let refreshed = false;
  let retried = false;
  for (;;) {
    const token = await getToken(storeId, creds);
    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "Content-Type": "application/json" },
      });
    } catch (e) {
      throw new PaypalError("network", (e as Error).message);
    }
    if (res.status === 401 && !refreshed) {
      refreshed = true;
      tokens.delete(tokenKey(storeId, creds));
      continue;
    }
    if (res.status === 429 && !retried) {
      retried = true;
      await new Promise((r) => setTimeout(r, 2000));
      continue;
    }
    if (!res.ok) throw toError(res.status, (await res.json().catch(() => null)) as PaypalErrorBody | null);
    return (await res.json()) as T;
  }
}
