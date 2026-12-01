import "server-only";
import { APPLOVIN_REPORT_URL, maskKey } from "@/lib/applovin/client";
import { fmt, type Locale } from "@/lib/i18n/config";
import { connectMessages } from "@/lib/i18n/messages/stores";

/**
 * The Connect page's read-only test of an AppLovin Report Key (user's decision 8, 2026-11-30: a "Report Key AppLovin"
 * field and a key test, like the PayPal section). It makes one GET for the cheapest report there is: yesterday (UTC),
 * columns `day,cost`. Only a valid Report Key gets an answer:
 *   200 `{"code":200,"results":[…]}` → ok, even with an empty list (an account that spent nothing yesterday);
 *   403 `Authentication Failed` (plain text) → a wrong key, or another AppLovin key (Conversion API / Event key);
 *   200 `{"code":429,…}` → a rate limit (SOL/assets/workers.js saw one): the body's `code` is read before the HTTP
 *   status, as lib/applovin/client.ts does.
 *
 * The key travels in AppLovin's query string, so the URL is a secret. The rules of lib/applovin/client.ts apply:
 *  - `api_key` is the LAST parameter, so a truncated URL never reaches it;
 *  - the fetch takes no Next cache option (`next dev` prints the full URL with its cache warning), only
 *    `cache: "no-store"`, and refuses redirects;
 *  - nothing logs the URL, and every text that leaves here is masked (fetch's own errors can quote the URL).
 * It doesn't use appLovinGet, which waits up to 30 s for the report page: a form test gives up after 15 s.
 */

export type AppLovinCheck = { ok: boolean; message: string | null };

/**
 * What a pasted Report Key must look like: one run of visible ASCII. A space or a line break means a bad copy, and
 * would only earn a 403 from AppLovin; the form says so instead, without calling AppLovin.
 */
export const REPORT_KEY_RE = /^[\x21-\x7e]+$/;

const TIMEOUT_MS = 15_000;
const MESSAGE_MAX = 200;

/** AppLovin's message out of an error body: JSON `message` / `error`, else the text itself. */
function messageOf(text: string): string {
  try {
    const j = JSON.parse(text) as { message?: unknown; error?: unknown };
    const m = j?.message ?? j?.error;
    if (typeof m === "string" && m.trim()) return m;
  } catch {
    // plain text ("Authentication Failed", "Invalid webReport Column: …")
  }
  return text;
}

/** Test `key` against AppLovin's Reporting API. Never throws; `message` is localized and masked. */
export async function testAppLovinKey(key: string, lang: Locale): Promise<AppLovinCheck> {
  const t = connectMessages[lang];
  const mask = (s: string) => maskKey(s, key).replace(/\s+/g, " ").trim().slice(0, MESSAGE_MAX);
  const day = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const qs = new URLSearchParams([
    ["report_type", "advertiser"],
    ["format", "json"],
    ["start", day],
    ["end", day],
    ["columns", "day,cost"],
    ["attribution_mode", "click_and_view"],
  ]);
  qs.append("api_key", key); // always last

  let res: Response;
  let text: string;
  try {
    res = await fetch(`${APPLOVIN_REPORT_URL}?${qs.toString()}`, {
      method: "GET",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
    });
    text = await res.text();
  } catch (e) {
    const err = e as (Error & { cause?: { code?: unknown; message?: unknown } }) | undefined;
    const timedOut = err?.name === "TimeoutError" || err?.name === "AbortError";
    const cause = err?.cause?.code ?? err?.cause?.message;
    const reason = timedOut
      ? t.applovinTimeout
      : mask([err?.message, typeof cause === "string" ? cause : null].filter(Boolean).join(" · ") || "fetch failed");
    return { ok: false, message: fmt(t.applovinUnreachable, { message: reason }) };
  }

  let body: { code?: unknown; results?: unknown } | null = null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
  } catch {
    // plain-text errors
  }
  // AppLovin's own status inside a 200 (a 429 has come back this way)
  const bodyCode = body?.code != null ? Number(body.code) : null;
  const status = res.ok && bodyCode && bodyCode !== 200 ? bodyCode : res.status;
  if (status >= 200 && status < 300 && Array.isArray(body?.results)) return { ok: true, message: null };

  const said = mask(messageOf(text));
  const reason = said ? `${status} ${said}` : `HTTP ${status}`;
  if (status === 401 || status === 403) return { ok: false, message: fmt(t.applovinInvalid, { message: reason }) };
  return { ok: false, message: fmt(t.applovinFailed, { message: reason }) };
}
