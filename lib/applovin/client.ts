import "server-only";
import { createHash } from "node:crypto";

/**
 * Minimal client of AppLovin's Web Reporting API (server-only, GET only — the Report Key can't change anything):
 *   GET https://r.applovin.com/webReport?report_type=advertiser&format=json&start=…&end=…&columns=…
 *       &attribution_mode=click_and_view|click&day_column=event_day|day[&filter_…][&not_zero=1]&api_key=<Report Key>
 *
 * The key travels IN THE QUERY STRING, so the URL itself is a secret:
 *  - `api_key` is the LAST parameter: a truncated URL (Next's dev fetch log cuts the search) never reaches it;
 *  - the fetch takes no Next cache option (`next: { revalidate }` makes `next dev` print the full URL with its cache
 *    warning) — only `cache: "no-store"`; `redirect: "error"` so the key never follows a redirect;
 *  - every message that leaves this module is masked (`split(key).join("***")`, encoded forms too): fetch's own
 *    TypeErrors can quote the URL;
 *  - nothing here logs the URL; callers get an AppLovinError with a stable code and a masked detail.
 *
 * Answers (probed live 2026-11-30, ~800 calls):
 *  - 200 `{"code":200,"results":[{…}],"count":N}`, every value a string;
 *  - 400 plain text (`Invalid webReport Column: x`, `Start date is too far in the past`) or JSON
 *    (`{"status":400,"message":"Hourly reporting is not available for reports older than 30 days"}`);
 *  - 403 `Authentication Failed` (wrong or missing key); 500 JSON `{"status":500,"message":…}`;
 *  - a rate limit can come back as HTTP 200 with `{"code":429,…}` (SOL/assets/workers.js saw it): `code` is read first.
 * No 429 was seen at one call per 2.5 s, and AppLovin documents no limit: calls are queued per key (one in flight, at
 * least MIN_SPACING_MS apart) and a 429 is retried once after RETRY_429_MS. Latency is 0.2–1.5 s with outliers up to
 * 20 s, hence the 30 s timeout.
 */

export const APPLOVIN_REPORT_URL = "https://r.applovin.com/webReport";

export type AppLovinErrorCode =
  | "not_configured" // no Report Key for this store
  | "unauthorized" // 401 / 403 "Authentication Failed": wrong key (or not a Report Key)
  | "invalid_request" // 400 / 422: a column, filter or date AppLovin refuses (its message is the detail)
  | "rate_limited" // 429, as a status or as `code` in a 200 body, after one retry
  | "timeout" // no answer within TIMEOUT_MS
  | "network" // DNS, TLS, connection reset, refused redirect
  | "server" // 5xx
  | "generic"; // anything else (an unreadable body …)

export class AppLovinError extends Error {
  code: AppLovinErrorCode;
  status?: number;
  /** Masked, short: safe to show and to cache. */
  detail: string;
  constructor(code: AppLovinErrorCode, detail: string, status?: number) {
    super(`AppLovin ${code}: ${detail}`);
    this.name = "AppLovinError";
    this.code = code;
    this.status = status;
    this.detail = detail;
  }
}

const TIMEOUT_MS = 30_000;
/** Gap between two calls with the same key (per server process). */
const MIN_SPACING_MS = 1_000;
const RETRY_429_MS = 3_000;
const DETAIL_MAX = 240;

/** Every form of the key a message could contain, masked. */
export function maskKey(text: string, key: string): string {
  if (!key) return text;
  let out = text;
  for (const form of new Set([key, encodeURIComponent(key), encodeURIComponent(encodeURIComponent(key))])) {
    if (form) out = out.split(form).join("***");
  }
  return out;
}

/* ------------------------------------------------------------------ per-key queue */

type Lane = { tail: Promise<void>; last: number };
const lanes = new Map<string, Lane>();

/** The key's lane id: a hash, so not even process memory keeps a second copy of the key as a map key. */
const laneId = (key: string) => createHash("sha256").update(key).digest("hex").slice(0, 16);

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Run `fn` when the key's previous call is done and MIN_SPACING_MS has passed since it started. */
async function inLane<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const id = laneId(key);
  let lane = lanes.get(id);
  if (!lane) {
    lane = { tail: Promise.resolve(), last: 0 };
    lanes.set(id, lane);
  }
  const own = lane;
  const prev = own.tail;
  let release!: () => void;
  own.tail = new Promise<void>((r) => (release = r));
  try {
    await prev;
    const wait = own.last + MIN_SPACING_MS - Date.now();
    if (wait > 0) await sleep(wait);
    own.last = Date.now();
    return await fn();
  } finally {
    release();
  }
}

/* ------------------------------------------------------------------ the request */

/** AppLovin's message out of an error body: JSON `message` / `error`, else the text itself (one line, trimmed). */
function messageOf(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: unknown; error?: unknown; msg?: unknown };
    const m = j?.message ?? j?.error ?? j?.msg;
    if (typeof m === "string" && m.trim()) return m.trim();
  } catch {
    // plain text
  }
  return text.replace(/\s+/g, " ").trim();
}

function errorFor(status: number, message: string): AppLovinError {
  const detail = message ? `${status} ${message}` : String(status);
  if (status === 401 || status === 403) return new AppLovinError("unauthorized", detail, status);
  if (status === 429) return new AppLovinError("rate_limited", detail, status);
  if (status === 400 || status === 404 || status === 422) return new AppLovinError("invalid_request", message || detail, status);
  if (status >= 500) return new AppLovinError("server", detail, status);
  return new AppLovinError("generic", detail, status);
}

type Body = { code?: unknown; results?: unknown; message?: unknown };

/**
 * GET `webReport` and return its rows (values are strings). `params` are added in order after `report_type` and
 * `format`; `api_key` always goes last. Filter values must already be percent-encoded once (AppLovin URL-decodes them
 * twice; report.ts's encodeFilterValue does it). Throws AppLovinError only — with a masked detail.
 */
export async function appLovinGet(key: string, params: readonly (readonly [string, string])[]): Promise<Record<string, string>[]> {
  if (!key) throw new AppLovinError("not_configured", "No AppLovin Report Key for this store");
  const qs = new URLSearchParams([["report_type", "advertiser"], ["format", "json"]]);
  for (const [k, v] of params) if (k !== "api_key") qs.append(k, v);
  qs.append("api_key", key);
  const url = `${APPLOVIN_REPORT_URL}?${qs.toString()}`;
  const mask = (s: string) => maskKey(s, key).slice(0, DETAIL_MAX);

  return inLane(key, async () => {
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      let text: string;
      try {
        res = await fetch(url, {
          method: "GET",
          cache: "no-store",
          redirect: "error",
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: { Accept: "application/json" },
        });
        text = await res.text();
      } catch (e) {
        const err = e as Error;
        if (err?.name === "TimeoutError" || err?.name === "AbortError") {
          throw new AppLovinError("timeout", `No answer within ${TIMEOUT_MS / 1000} s`);
        }
        const cause = (err as { cause?: { code?: string; message?: string } })?.cause;
        throw new AppLovinError("network", mask([err?.message, cause?.code ?? cause?.message].filter(Boolean).join(" · ") || "fetch failed"));
      }

      let body: Body | null = null;
      try {
        body = JSON.parse(text) as Body;
      } catch {
        // plain-text errors (400 "Invalid webReport Column: …", 403 "Authentication Failed")
      }
      // AppLovin's own status inside a 200 (a 429 has come back this way)
      const bodyCode = body && typeof body === "object" && !Array.isArray(body) && body.code != null ? Number(body.code) : null;
      const status = res.ok && bodyCode && bodyCode !== 200 ? bodyCode : res.status;

      if (status === 429 && attempt === 0) {
        await sleep(RETRY_429_MS);
        continue;
      }
      if (status < 200 || status >= 300) throw errorFor(status, mask(messageOf(text)));
      const rows = Array.isArray(body) ? body : body?.results;
      if (!Array.isArray(rows)) throw new AppLovinError("generic", mask(`Unexpected answer: ${text.slice(0, 120)}`), res.status);
      return rows as Record<string, string>[];
    }
  });
}
