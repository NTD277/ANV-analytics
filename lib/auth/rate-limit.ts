import "server-only";

/**
 * Best-effort brute-force guard for the login Server Action.
 *
 * - Per client IP: 5 failed attempts, then a lockout of 30 s that doubles with every further failure
 *   (capped at 15 min).
 * - Global: 30 failed attempts across all IPs (rotating or forged IPs), then the same doubling lockout
 *   for every new login (sessions that are already logged in are unaffected).
 * - A counter resets after one hour without failures; a successful login clears its IP's counter.
 * - Each attempt is counted *before* the password is checked, synchronously, so a burst of parallel
 *   requests cannot all get through before the first failure is recorded.
 *
 * Limits: the counters live in this server instance's memory (no shared KV/Redis here). They reset on
 * restart/deploy, and on Vercel every instance keeps its own, so an attacker spread over many instances
 * gets more tries. Always use a long random APP_PASSWORD; on Vercel also add a Firewall rate-limit rule
 * (see README).
 */

const IP_FREE_FAILURES = 5;
const GLOBAL_FREE_FAILURES = 30;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;
/** Longer than MAX_LOCK_MS, so sitting out a lockout does not hand out a fresh set of free attempts. */
const QUIET_RESET_MS = 60 * 60_000;
/** Bounds memory when IPs are forged/rotated; the global counter still sees every failure. */
const MAX_TRACKED_IPS = 5_000;

type Counter = { fails: number; last: number; until: number };

type LimiterState = { ips: Map<string, Counter>; global: Counter };

// On globalThis so every server bundle (actions are compiled per page) shares one limiter per process.
const g = globalThis as typeof globalThis & { __loginLimiter?: LimiterState };
const state = (g.__loginLimiter ??= { ips: new Map(), global: { fails: 0, last: 0, until: 0 } });

function resetIfQuiet(c: Counter, now: number): void {
  if (c.fails > 0 && now >= c.until && now - c.last > QUIET_RESET_MS) {
    c.fails = 0;
    c.until = 0;
  }
}

function recordFailure(c: Counter, now: number, free: number): void {
  c.fails++;
  c.last = now;
  if (c.fails >= free) c.until = now + Math.min(MAX_LOCK_MS, BASE_LOCK_MS * 2 ** (c.fails - free));
}

function pruneIps(now: number): void {
  if (state.ips.size <= MAX_TRACKED_IPS) return;
  for (const [ip, c] of state.ips) {
    resetIfQuiet(c, now);
    if (c.fails === 0) state.ips.delete(ip);
  }
  // still too many (forged IPs): drop the least recently updated ones (Map keeps insertion order)
  for (const ip of state.ips.keys()) {
    if (state.ips.size <= MAX_TRACKED_IPS) break;
    state.ips.delete(ip);
  }
}

export type LoginGate =
  | { ok: true; /** Report the password check result (once). */ finish: (success: boolean) => void }
  | { ok: false; retryAfterS: number };

/**
 * Reserve one login attempt for `ip` (either password counts as one attempt). Synchronous on purpose (nothing can interleave between the
 * lockout check and the reservation). Returns `{ ok: false }` while the IP or the instance is locked.
 */
export function beginLoginAttempt(ip: string, now = Date.now()): LoginGate {
  const { global } = state;
  resetIfQuiet(global, now);
  let counter = state.ips.get(ip);
  if (counter) resetIfQuiet(counter, now);

  const lockedUntil = Math.max(global.until, counter?.until ?? 0);
  if (lockedUntil > now) return { ok: false, retryAfterS: Math.ceil((lockedUntil - now) / 1000) };

  counter ??= { fails: 0, last: 0, until: 0 };
  state.ips.delete(ip); // re-insert → most recently updated last
  state.ips.set(ip, counter);
  recordFailure(counter, now, IP_FREE_FAILURES);
  recordFailure(global, now, GLOBAL_FREE_FAILURES);
  pruneIps(now);

  let finished = false;
  return {
    ok: true,
    finish(success) {
      if (finished) return;
      finished = true;
      if (!success) return; // already counted as a failure
      state.ips.delete(ip);
      global.fails = Math.max(0, global.fails - 1);
      if (global.fails < GLOBAL_FREE_FAILURES) global.until = 0;
    },
  };
}

/**
 * Client IP for rate limiting. Prefers the LAST x-forwarded-for entry (the one added by the nearest
 * proxy: Vercel overwrites the header, nginx `proxy_add_x_forwarded_for` appends the real peer), then
 * x-real-ip. Without a trusted proxy in front these headers can be forged; the global counter covers that.
 */
export function clientIp(h: Headers): string {
  const forwarded = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const ip = forwarded[forwarded.length - 1] || h.get("x-real-ip")?.trim() || "unknown";
  return ip.slice(0, 64);
}
