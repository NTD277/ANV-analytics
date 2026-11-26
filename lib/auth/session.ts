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
async function hmac(purpose: "session" | "pw" | "superadmin", message: string): Promise<string> {
  const problem = authConfigProblem();
  if (problem) {
    throw new Error(
      `Login is disabled: APP_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters and APP_SECRET at least ${MIN_SECRET_LENGTH} (${problem}).`,
    );
  }
  const superProblem = purpose === "superadmin" ? superadminConfigProblem() : null;
  if (superProblem) throw new Error(`The super admin area is locked: APP_PASSWORD_SUPERADMIN is ${superProblem}.`);
  const secret = process.env.APP_SECRET as string;
  const version = process.env.SESSION_VERSION?.trim() || "1";
  const material =
    purpose === "session"
      ? `session:${secret}:${await sha256Hex(process.env.APP_PASSWORD as string)}:${version}`
      : purpose === "superadmin"
        ? `superadmin:${secret}:${await sha256Hex(process.env.APP_PASSWORD_SUPERADMIN as string)}:${version}`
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

/* ------------------------------------------------------------------ super admin (user's request, 2026-11-26) */

/**
 * The PayPal account section (every account's balance, the money on hold, all of an account's transactions and their
 * exports) is for the super admin only, and hidden from everyone else. The login box takes either password: APP_PASSWORD
 * logs in a normal user, APP_PASSWORD_SUPERADMIN logs in AND sets the `sa_superadmin` cookie, signed like the session
 * cookie but with a key from APP_SECRET + SHA-256(APP_PASSWORD_SUPERADMIN) + SESSION_VERSION: changing that password (or
 * bumping SESSION_VERSION) and redeploying turns every super admin browser back into a normal one.
 *
 * Fails closed: unset, shorter than MIN_PASSWORD_LENGTH or equal to APP_PASSWORD → no cookie verifies and nobody sees
 * the section. The login session is checked separately (proxy.ts, requireSession).
 */

export const SUPERADMIN_COOKIE = "sa_superadmin";
/** As long as the login it came with (logging out ends both). */
export const SUPERADMIN_MAX_AGE_S = SESSION_MAX_AGE_S;

export type SuperadminConfigProblem = AuthConfigProblem | "same";

/** null = usable. Also needs the login config (APP_SECRET signs the cookie). */
export function superadminConfigProblem(): SuperadminConfigProblem | null {
  const login = authConfigProblem();
  if (login) return login;
  const password = process.env.APP_PASSWORD_SUPERADMIN ?? "";
  if (!password) return "missing";
  if (password.length < MIN_PASSWORD_LENGTH) return "weak";
  if (password === process.env.APP_PASSWORD) return "same";
  return null;
}

/** Throws when the config is unusable — check `superadminConfigProblem()` first. */
export async function createSuperadminToken(now: number): Promise<string> {
  const expires = now + SUPERADMIN_MAX_AGE_S * 1000;
  return `${expires}.${await hmac("superadmin", `superadmin:${expires}`)}`;
}

/** Never throws: an unusable config simply means the super admin area stays locked. */
export async function verifySuperadminToken(token: string | undefined, now: number): Promise<boolean> {
  if (!token || superadminConfigProblem()) return false;
  const [expiresRaw, sig] = token.split(".");
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || !sig || expires < now) return false;
  return timingSafeEqual(sig, await hmac("superadmin", `superadmin:${expires}`));
}

/** Constant-time check of the super admin password. False on an unusable config. */
export async function checkSuperadminPassword(candidate: string): Promise<boolean> {
  if (superadminConfigProblem()) return false;
  const expected = process.env.APP_PASSWORD_SUPERADMIN as string;
  const [a, b] = await Promise.all([hmac("pw", `superadmin-pw:${candidate}`), hmac("pw", `superadmin-pw:${expected}`)]);
  return timingSafeEqual(a, b);
}
