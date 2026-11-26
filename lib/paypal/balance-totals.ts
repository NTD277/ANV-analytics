import type { PaypalBalance } from "./reporting";

/**
 * PayPal balances across accounts (the PayPal account page's "Balances of all PayPal accounts"). Pure: no I/O.
 * Amounts are summed per currency, never converted — PayPal holds each currency separately.
 */

/** The currencies worth a line: the account's primary one, and any it holds (or has on hold) money in. */
export function shownBalances(balances: PaypalBalance[]): PaypalBalance[] {
  return balances.filter((b) => b.primary || b.total !== 0 || b.available !== 0 || b.withheld !== 0);
}

export type BalanceTotal = { currency: string; available: number; withheld: number; total: number };

const cents = (n: number) => Math.round(n * 100) / 100 || 0;

/**
 * Each currency's sum over the accounts' balances (rounded to cents). Currencies that are some account's primary
 * one come first, then the others, each by code; a currency summing to zero everywhere is left out unless primary.
 */
export function sumBalances(accounts: PaypalBalance[][]): BalanceTotal[] {
  const map = new Map<string, BalanceTotal & { primary: boolean }>();
  for (const balances of accounts) {
    for (const b of balances) {
      const cur = map.get(b.currency) ?? { currency: b.currency, available: 0, withheld: 0, total: 0, primary: false };
      cur.available += b.available;
      cur.withheld += b.withheld;
      cur.total += b.total;
      cur.primary ||= b.primary;
      map.set(b.currency, cur);
    }
  }
  return [...map.values()]
    .map((x) => ({ ...x, available: cents(x.available), withheld: cents(x.withheld), total: cents(x.total) }))
    .filter((x) => x.primary || x.total !== 0 || x.available !== 0 || x.withheld !== 0)
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.currency.localeCompare(b.currency))
    .map(({ currency, available, withheld, total }) => ({ currency, available, withheld, total }));
}

/** The oldest of the accounts' "as of" times (ISO), so the note never claims fresher data than some row has. */
export function oldestAsOf(times: (string | null)[]): string | null {
  const known = times.filter((x): x is string => Boolean(x)).sort();
  return known[0] ?? null;
}
