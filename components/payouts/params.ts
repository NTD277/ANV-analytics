import { hrefWith } from "@/components/ui/nav";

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

export function pageHrefs(
  pathname: string,
  sp: SP,
  pageInfo: { hasNextPage: boolean; hasPreviousPage: boolean; startCursor: string | null; endCursor: string | null },
  extra: Record<string, string | null> = {},
): { prevHref: string | null; nextHref: string | null } {
  return {
    prevHref:
      pageInfo.hasPreviousPage && pageInfo.startCursor
        ? hrefWith(pathname, sp, { ...extra, before: pageInfo.startCursor, after: null })
        : null,
    nextHref:
      pageInfo.hasNextPage && pageInfo.endCursor ? hrefWith(pathname, sp, { ...extra, after: pageInfo.endCursor, before: null }) : null,
  };
}

/** Positive integer page number (1-based) from `?page=`. */
export function pageNumber(v: string | string[] | undefined): number {
  const n = Number(one(v));
  return Number.isInteger(n) && n >= 1 && n <= 10_000 ? n : 1;
}
