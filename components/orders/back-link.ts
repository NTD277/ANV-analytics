import { ORDER_LIST_PARAMS } from "@/lib/shopify/orders";

/**
 * The orders list state travels to the detail page as `?back=<urlencoded list query>` so the
 * back arrow returns to the same view/filters/page. Only known list keys survive (no open redirect:
 * the path is always rebuilt from the store base).
 */

const KEYS = new Set<string>(ORDER_LIST_PARAMS);
const MAX = 2000;

function clean(source: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const [k, v] of source) if (KEYS.has(k) && v) out.append(k, v.slice(0, 1100));
  return out.toString();
}

/** Current list search params → compact query string ("" when nothing is set). */
export function listQueryString(sp: Record<string, string | string[] | undefined>): string {
  const src = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (v == null) continue;
    for (const x of Array.isArray(v) ? v : [v]) src.append(k, x);
  }
  const qs = clean(src);
  return qs.length > MAX ? "" : qs;
}

/** Detail page link that remembers the list state. */
export function orderHref(base: string, id: string, listQs: string): string {
  return `${base}/orders/${id}${listQs ? `?back=${encodeURIComponent(listQs)}` : ""}`;
}

/** Detail page `?back=` → safe href to the list. */
export function backToListHref(base: string, back: string | string[] | undefined): string {
  const raw = (Array.isArray(back) ? back[0] : back) ?? "";
  const qs = raw && raw.length <= MAX ? clean(new URLSearchParams(raw)) : "";
  return `${base}/orders${qs ? `?${qs}` : ""}`;
}
