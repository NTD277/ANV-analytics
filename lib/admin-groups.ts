/**
 * Stores grouped by the login email of the store owner's Shopify account, configured per store
 * (SHOPIFY_STORE_<KEY>_LOGIN_EMAIL; see lib/stores/repository.ts). Shopify only lets apps read it
 * (shop.accountOwner, read_users) on Plus / Advanced stores, so it isn't fetched from Shopify.
 * Used by the home "Stores" table, the store switcher and the "Export all stores" dialog.
 * Groups are sorted by email, stores without one come last; store order is kept within a group.
 */

export type AdminGroup<T> = { email: string | null; items: T[] };

export function groupByAdmin<T>(items: readonly T[], emailOf: (item: T) => string | null | undefined): AdminGroup<T>[] {
  const groups = new Map<string, AdminGroup<T>>();
  for (const item of items) {
    const email = emailOf(item)?.trim() || null;
    const key = email?.toLowerCase() ?? "";
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { email, items: [item] });
  }
  return [...groups]
    .sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)))
    .map(([, group]) => group);
}

/** Headers are only worth showing once at least one store's login email is known. */
export function hasAdminEmails(groups: AdminGroup<unknown>[]): boolean {
  return groups.some((g) => g.email !== null);
}

/** Max length of an email address (RFC 5321 path limit). */
export const EMAIL_MAX = 254;

/**
 * Trimmed email (the Shopify login email, the PayPal account email), or null when empty or not shaped like
 * an email (one "@", a dot in the domain, no spaces).
 */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v || v.length > EMAIL_MAX) return null;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? v : null;
}
