/**
 * Single-password session. The cookie value is `<expiresAtMs>.<hmac>` where
 * hmac = HMAC-SHA256(APP_SECRET, "session:<expiresAtMs>"). Uses Web Crypto so it
 * runs in proxy.ts as well as in Server Actions.
 */

export const SESSION_COOKIE = "sa_session";
export const SESSION_MAX_AGE_S = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmac(message: string): Promise<string> {
  const secret = process.env.APP_SECRET;
  if (!secret) throw new Error("APP_SECRET is not set");
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(`session:${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return toHex(await crypto.subtle.sign("HMAC", key, encoder.encode(message)));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function createSessionToken(now: number): Promise<string> {
  const expires = now + SESSION_MAX_AGE_S * 1000;
  return `${expires}.${await hmac(`session:${expires}`)}`;
}

export async function verifySessionToken(token: string | undefined, now: number): Promise<boolean> {
  if (!token) return false;
  const [expiresRaw, sig] = token.split(".");
  const expires = Number(expiresRaw);
  if (!Number.isFinite(expires) || !sig || expires < now) return false;
  return timingSafeEqual(sig, await hmac(`session:${expires}`));
}

/** Constant-time password check (hash both sides first so lengths match). */
export async function checkPassword(candidate: string): Promise<boolean> {
  const expected = process.env.APP_PASSWORD;
  if (!expected) return false;
  const [a, b] = await Promise.all([hmac(`pw:${candidate}`), hmac(`pw:${expected}`)]);
  return timingSafeEqual(a, b);
}

export function authDisabled(): boolean {
  return !process.env.APP_PASSWORD;
}
