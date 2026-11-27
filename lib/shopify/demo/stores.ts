import type { DemoHandlers } from "./types";

/**
 * Demo fixtures for the stores feature — keyed by GraphQL operation name.
 *
 * StoreOrdersCount (home page fallback when ShopifyQL is unavailable): deterministic order counts for
 * any created_at window. Each hour gets 0–2 orders from a seeded hash (≈3.4 orders/day ≈ 300 per
 * 90 days), with a daytime bump, so counts are stable across reloads and add up across ranges.
 *
 * StoreAttention (home "Cần xử lý" chips) lives in ./orders.ts: it counts the demo orders themselves, so the chips
 * match the order lists they link to.
 */

const HOUR = 3_600_000;

/** 32-bit integer hash → [0, 1). */
function hash01(n: number): number {
  let x = (n | 0) ^ 0x9e3779b9;
  x = Math.imul(x ^ (x >>> 16), 0x85ebca6b);
  x = Math.imul(x ^ (x >>> 13), 0xc2b2ae35);
  x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function ordersInHour(hourIndex: number): number {
  const hourOfDay = ((hourIndex % 24) + 24 + 7) % 24; // shop-local hour (UTC+7)
  const daytime = hourOfDay >= 8 && hourOfDay <= 23 ? 1.35 : 0.45;
  const r = hash01(hourIndex);
  const p = 0.12 * daytime;
  return r < p * 0.15 ? 2 : r < p ? 1 : 0;
}

/** Parse `created_at:>='…' created_at:<'…'` from an order search query. */
function bounds(query: string): { from: number; to: number } | null {
  const from = query.match(/created_at:>=\s*'([^']+)'/)?.[1];
  const to = query.match(/created_at:<\s*'([^']+)'/)?.[1];
  const a = from ? Date.parse(from) : NaN;
  const b = to ? Date.parse(to) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) ? { from: a, to: b } : null;
}

function countOrders(query: unknown): { count: number; precision: "EXACT" | "AT_LEAST" } {
  const b = typeof query === "string" ? bounds(query) : null;
  if (!b || b.to <= b.from) return { count: 0, precision: "EXACT" };
  const end = Math.min(b.to, Date.now()); // no orders in the future
  let count = 0;
  // Orders are placed at the start of their hour; at most ~3 years of hours are scanned.
  const first = Math.ceil(b.from / HOUR);
  const last = Math.min(Math.ceil(end / HOUR), first + 24 * 366 * 3);
  for (let h = first; h < last; h++) count += ordersInHour(h);
  return { count, precision: "EXACT" };
}

export const storesHandlers: DemoHandlers = {
  StoreOrdersCount: (variables) => {
    const out: Record<string, unknown> = { current: countOrders(variables.current) };
    if (variables.withPrevious) out.previous = countOrders(variables.previous);
    return out;
  },
};
