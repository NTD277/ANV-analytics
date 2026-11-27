import { cursorPageHrefs, PAGE_INDEX_PARAM, type CursorPageInfo } from "@/components/ui/nav";

/** Search-param helpers shared by the payouts / transactions / PayPal pages (server side). */

export type SP = Record<string, string | string[] | undefined>;

export function one(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Repeated (?a=x&a=y) or comma-separated values, whitelisted case-insensitively, deduped, in `allowed` order. */
export function pickMany<T extends string>(v: string | string[] | undefined, allowed: readonly T[]): T[] {
  const raw = (Array.isArray(v) ? v : v ? [v] : []).flatMap((x) => x.split(",")).map((x) => x.trim().toLowerCase());
  return allowed.filter((a) => raw.includes(a.toLowerCase()));
}

const CURSOR = /^[A-Za-z0-9+/=_-]{1,512}$/;

/** `after` wins over `before` when both are present; anything that doesn't look like a cursor is dropped. */
export function cursors(sp: SP): { after: string | null; before: string | null } {
  const after = one(sp.after);
  const before = one(sp.before);
  if (after && CURSOR.test(after)) return { after, before: null };
  if (before && CURSOR.test(before)) return { after: null, before };
  return { after: null, before: null };
}

/**
 * Previous / next links that carry the page number (`p`), plus the current page number for `pageRangeLabel`
 * (see cursorPageHrefs in components/ui/nav.tsx: "previous" from page 2 is the plain list URL).
 */
export function pageHrefs(
  pathname: string,
  sp: SP,
  pageInfo: CursorPageInfo,
  extra: Record<string, string | null> = {},
): { prevHref: string | null; nextHref: string | null; page: number | null } {
  return cursorPageHrefs(pathname, sp, pageInfo, extra);
}

/** Positive integer page number (1-based) from `?page=`. */
export function pageNumber(v: string | string[] | undefined): number {
  const n = Number(one(v));
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}

/* ------------------------------------------------------------------ payout detail ← list ("?back=") */

/**
 * A payout detail page is opened from the Payouts list or from Order transactions; its back arrow returns to that
 * list with its filters and page, like the orders list → order → back chain (components/orders/back-link.ts).
 * The list state travels as `?back=<list>?<query>` ("payouts?status=paid&range=last_30_days",
 * "transactions?type=charge&p=2"). Only the list's own keys survive and the path is always rebuilt from the store
 * base, so `back` can't point anywhere else.
 */
type PayoutsList = "payouts" | "transactions";

const BACK_KEYS: Record<PayoutsList, ReadonlySet<string>> = {
  payouts: new Set(["status", "range", "from", "to", "after", "before", PAGE_INDEX_PARAM]),
  transactions: new Set(["type", "payout_status", "range", "from", "to", "dir", "after", "before", PAGE_INDEX_PARAM]),
};
const BACK_MAX = 2000;

function cleanQuery(list: PayoutsList, source: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const [k, v] of source) if (BACK_KEYS[list].has(k) && v) out.append(k, v.slice(0, 1100));
  const qs = out.toString();
  return qs.length > BACK_MAX ? "" : qs;
}

/** `?back=` value for the payout links of a list page, from its current search params. */
export function payoutBack(list: PayoutsList, sp: SP): string {
  const src = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v == null) continue;
    for (const x of Array.isArray(v) ? v : [v]) src.append(k, x);
  }
  const qs = cleanQuery(list, src);
  return qs ? `${list}?${qs}` : list === "payouts" ? "" : list;
}

/** Payout detail link that remembers the list it came from (`back` from payoutBack). */
export function payoutHref(base: string, id: string, back = ""): string {
  return `${base}/payouts/${id}${back ? `?back=${encodeURIComponent(back)}` : ""}`;
}

/** Payout detail `?back=` → safe href to that list (the Payouts list when missing or not recognised). */
export function payoutBackHref(base: string, back: string | string[] | undefined): string {
  const given = one(back) ?? "";
  const raw = given.length <= BACK_MAX + 20 ? given : ""; // longer than payoutBack ever writes: ignore
  const q = raw.indexOf("?");
  const head = q < 0 ? raw : raw.slice(0, q);
  const qs = q < 0 ? "" : raw.slice(q + 1);
  const list: PayoutsList = head === "transactions" ? "transactions" : "payouts";
  const path = list === "transactions" ? `${base}/payouts/transactions` : `${base}/payouts`;
  const clean = head === "transactions" || head === "payouts" ? cleanQuery(list, new URLSearchParams(qs)) : "";
  return clean ? `${path}?${clean}` : path;
}
