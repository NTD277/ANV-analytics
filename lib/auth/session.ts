/**
 * Single-password session. The cookie value is `<expiresAtMs>.<hmac>` where
 * hmac = HMAC-SHA256(sessionKey, "session:<expiresAtMs>") and
 * sessionKey = "session:" + APP_SECRET + ":" + SHA-256(APP_PASSWORD) + ":" + SESSION_VERSION.
 *
 * Because the key depends on the password and on SESSION_VERSION, changing APP_PASSWORD or bumping
 * SESSION_VERSION (and redeploying) invalidates every cookie issued before — that is how you log
 * everyone out. APP_SECRET alone also encrypts data/stores.json (lib/crypto.ts), so prefer those two.
 *
 * Fails closed: with a missing or weak APP_PASSWORD / APP_SECRET, no cookie verifies and no login
 * succeeds. Uses Web Crypto so it runs in proxy.ts as well as in Server Actions.
 */

export const SESSION_COOKIE = "sa_session";
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days

/** Minimum lengths; anything shorter disables login and every session check. */
export const MIN_PASSWORD_LENGTH = 12;
export const MIN_SECRET_LENGTH = 32;

export type AuthConfigProblem = "missing" | "weak";

/** null = usable; "missing" = a variable is unset; "weak" = too short to resist online guessing. */
export function authConfigProblem(): AuthConfigProblem | null {
  const password = process.env.APP_PASSWORD ?? "";
  const secret = process.env.APP_SECRET ?? "";
  if (!password || !secret) return "missing";
  if (password.length < MIN_PASSWORD_LENGTH || secret.length < MIN_SECRET_LENGTH) return "weak";
  return null;
}

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

/**
 * HMAC with a purpose-specific key. Throws on a missing/weak config, so even a caller that skips
 * `authConfigProblem()` can never sign or verify with a short, guessable APP_SECRET.
 */
async function hmac(purpose: "session" | "pw", message: string): Promise<string> {
  const problem = authConfigProblem();
  if (problem) {
    throw new Error(
      `Login is disabled: APP_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters and APP_SECRET at least ${MIN_SECRET_LENGTH} (${problem}).`,
    );
  }
  const secret = process.env.APP_SECRET as string;
  const material =
    purpose === "session"
      ? `session:${secret}:${await sha256Hex(process.env.APP_PASSWORD as string)}:${process.env.SESSION_VERSION?.trim() || "1"}`
      : `pw:${secret}`;
  const key = await crypto.subtle.importKey("raw", encoder.encode(material), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** Throws when the config is missing/weak — check `authConfigProblem()` first. */
export async function createSessionToken(now: number): Promise<string> {
  const expires = now + SESSION_MAX_AGE_S * 1000;
  return `${expires}.${await hmac("session", `session:${expires}`)}`;
}

/** Never throws: a missing/weak config simply means no session is valid (proxy.ts → /login). */
export async function verifySessionToken(token: string | undefined, now: number): Promise<boolean> {
  if (!token || authConfigProblem()) return false;
  const [expiresRaw, sig] = token.split(".");
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || !sig || expires < now) return false;
  return timingSafeEqual(sig, await hmac("session", `session:${expires}`));
}

/** Constant-time password check (HMAC both sides first so lengths match). False on a missing/weak config. */
export async function checkPassword(candidate: string): Promise<boolean> {
  if (authConfigProblem()) return false;
  const expected = process.env.APP_PASSWORD as string;
  const [a, b] = await Promise.all([hmac("pw", `pw:${candidate}`), hmac("pw", `pw:${expected}`)]);
  return timingSafeEqual(a, b);
}
