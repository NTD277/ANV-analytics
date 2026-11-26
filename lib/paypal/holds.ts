/**
 * Money on hold in a PayPal account: when it should come back. Pure (no I/O) — reporting.ts reads the records.
 *
 * PayPal's API gives no release date. What it does give (checked 2026-11-18 on the user's accounts): each payment
 * under a rolling reserve gets a "Reserve hold" (T2103, negative) that refers to the payment (paypal_reference_id),
 * and later a "Reserve released" (T2104, same amount, same reference). Per account the delay is very regular — 59–60
 * days on two accounts, 44–45 on another; a few releases come early (refunds / disputes). So an open hold's release
 * is ESTIMATED as its time + the account's usual delay (the median of its past ones, early ones left out).
 * A hold that refers to no payment (a fixed / minimum reserve — e.g. 34,000 USD held since 2024 on one account) has
 * no date, and neither has the part of the Balances API's "withheld" that no open hold explains: both are "undated".
 */

export const HOLD_CODE = "T2103";
export const RELEASE_CODE = "T2104";

/** A reserve hold (amount < 0) or release (amount > 0). `at` = ISO time. */
export type HoldEvent = { ref: string | null; at: string; amount: number; currency: string };

export type HoldSchedule = {
  /** The account's usual hold → release delay in ms (median of past ones); null = too few releases to tell. */
  periodMs: number | null;
  /** How many past releases the period comes from. */
  samples: number;
  /** Open holds by estimated release day (UTC "YYYY-MM-DD"), per currency, oldest day first. */
  days: { day: string; currency: string; amount: number }[];
  /** Open holds that can't be dated (no payment reference, or no period yet), per currency. */
  undated: { currency: string; amount: number }[];
};

/** Fewer past releases than this → no estimate. */
const MIN_SAMPLES = 5;
/** Releases sooner than this follow a refund or dispute, not the reserve period. */
const MIN_PERIOD_MS = 7 * 86_400_000;

const cents = (n: number) => Math.round(n * 100) / 100 || 0;
const ms = (iso: string) => Date.parse(iso);
const utcDay = (t: number) => new Date(t).toISOString().slice(0, 10);

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Pairs every hold with its release (same payment, currency and amount, not before it); the rest are open. */
export function holdSchedule(holds: HoldEvent[], releases: HoldEvent[]): HoldSchedule {
  const pending = new Map<string, HoldEvent[]>();
  for (const r of [...releases].filter((x) => x.amount > 0 && x.ref).sort((a, b) => ms(a.at) - ms(b.at))) {
    const list = pending.get(r.ref!) ?? [];
    list.push(r);
    pending.set(r.ref!, list);
  }
  const delays: number[] = [];
  const open: HoldEvent[] = [];
  const undated = new Map<string, number>();
  for (const h of [...holds].filter((x) => x.amount < 0).sort((a, b) => ms(a.at) - ms(b.at))) {
    if (!h.ref) {
      undated.set(h.currency, (undated.get(h.currency) ?? 0) - h.amount);
      continue;
    }
    const list = pending.get(h.ref) ?? [];
    const i = list.findIndex((r) => r.currency === h.currency && Math.abs(r.amount + h.amount) < 0.005 && ms(r.at) >= ms(h.at));
    if (i >= 0) {
      delays.push(ms(list[i].at) - ms(h.at));
      list.splice(i, 1);
    } else open.push(h);
  }
  const usual = delays.filter((d) => d >= MIN_PERIOD_MS);
  const periodMs = usual.length >= MIN_SAMPLES ? median(usual) : null;
  const byDay = new Map<string, { day: string; currency: string; amount: number }>();
  for (const h of open) {
    if (periodMs === null) {
      undated.set(h.currency, (undated.get(h.currency) ?? 0) - h.amount);
      continue;
    }
    const day = utcDay(ms(h.at) + periodMs);
    const k = `${day}|${h.currency}`;
    const cur = byDay.get(k) ?? { day, currency: h.currency, amount: 0 };
    cur.amount -= h.amount;
    byDay.set(k, cur);
  }
  return {
    periodMs,
    samples: usual.length,
    days: [...byDay.values()]
      .map((d) => ({ ...d, amount: cents(d.amount) }))
      .sort((a, b) => a.day.localeCompare(b.day) || a.currency.localeCompare(b.currency)),
    undated: [...undated.entries()].map(([currency, amount]) => ({ currency, amount: cents(amount) })).filter((x) => x.amount > 0),
  };
}

export type HoldBuckets = {
  currency: string;
  /** On hold now (the Balances API's withheld). */
  held: number;
  /** Estimated to come back within 7 days (overdue ones included), in 8–30 days, later. */
  next7: number;
  next30: number;
  later: number;
  /** No date: fixed reserves, holds without a period yet, and whatever no open hold explains. */
  undated: number;
  /** The last estimated release day (UTC), null when nothing is dated. */
  lastDay: string | null;
};

const addDaysUtc = (day: string, n: number) => utcDay(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000);

/** Splits each currency's held amount by when it should come back, `today` = the UTC day. */
export function holdBuckets(schedule: Pick<HoldSchedule, "days">, withheld: { currency: string; amount: number }[], today: string): HoldBuckets[] {
  const in7 = addDaysUtc(today, 7);
  const in30 = addDaysUtc(today, 30);
  const currencies = [...new Set([...withheld.filter((w) => w.amount > 0).map((w) => w.currency), ...schedule.days.map((d) => d.currency)])];
  return currencies.map((currency) => {
    const days = schedule.days.filter((d) => d.currency === currency);
    const sum = (pick: (day: string) => boolean) => cents(days.filter((d) => pick(d.day)).reduce((a, d) => a + d.amount, 0));
    const next7 = sum((d) => d <= in7);
    const next30 = sum((d) => d > in7 && d <= in30);
    const later = sum((d) => d > in30);
    const held = cents(withheld.find((w) => w.currency === currency)?.amount ?? 0);
    return {
      currency,
      held,
      next7,
      next30,
      later,
      // the rest of what PayPal holds; the dated part can exceed it slightly (the two APIs refresh at different times)
      undated: Math.max(0, cents(held - next7 - next30 - later)),
      lastDay: days.length ? days[days.length - 1].day : null,
    };
  });
}
