import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { addDays, zonedDayStartISO } from "@/lib/date-range";
import { isDemoStore } from "@/lib/shopify/demo";
import { cacheFailure, settle, type DataResult } from "@/lib/shopify/result";
import { getEnvPaypalAccount, getStore, type PayPalCredentials } from "@/lib/stores/repository";
import { paypalGet, PaypalError } from "./client";
import { demoPaypalBalances, demoPaypalSearch } from "./demo";
import { eventGroup, type EventGroup } from "./events";
import { HOLD_CODE, holdSchedule, RELEASE_CODE, type HoldEvent, type HoldSchedule } from "./holds";

/**
 * PayPal Reporting API (Transaction Search + Balances), cached per store (or PayPal account id) + date range.
 * Credentials are read from the store config INSIDE the cache scope; only `storeId`, dates and the
 * timezone are cache-key arguments. Demo store → fixtures, PayPal is never called.
 *
 * Cache tags: `store:<id>` / `paypal:<id>` (the account's own: a store page's Refresh expires them, app/actions.ts),
 * PAYPAL_ACCOUNTS_TAG on what the PayPal account page shows for every account at once, and paypalCredsTag on what
 * neither Refresh of a store expires (saving credentials on Connect does).
 */

/**
 * The PayPal account page's cards over every account (balances, money on hold, open disputes): expired by that
 * page's Refresh only — a Refresh on one store's page re-reads that store's account, not all of them.
 */
export const PAYPAL_ACCOUNTS_TAG = "paypal:balances";

/**
 * On what a store page's Refresh keeps (the hold schedule) but new credentials make stale: saving or removing a store
 * on Connect expires it for the store and its PayPal account's lead (connect/actions.ts) — no Refresh does.
 */
export function paypalCredsTag(sourceId: string): string {
  return `paypal-creds:${sourceId}`;
}

/** Other names of UTC: the same search windows, so they share one cache entry (Etc/UTC on a store, UTC on the account page). */
const UTC_ALIASES = new Set([
  "UTC",
  "Etc/UTC",
  "Etc/UCT",
  "UCT",
  "Etc/Universal",
  "Universal",
  "Etc/Zulu",
  "Zulu",
  "GMT",
  "Etc/GMT",
  "Etc/GMT0",
  "Etc/GMT+0",
  "Etc/GMT-0",
  "GMT0",
  "GMT+0",
  "GMT-0",
  "Greenwich",
  "Etc/Greenwich",
]);

/** A time zone as a cache-key argument: every UTC alias → "UTC". */
export function paypalZone(tz: string): string {
  return UTC_ALIASES.has(tz) ? "UTC" : tz;
}

export type PaypalTxn = {
  id: string;
  date: string; // ISO
  code: string;
  group: EventGroup;
  status: string; // S | P | D | V
  gross: number;
  fee: number;
  net: number;
  currency: string;
  invoiceId: string | null;
  /** Counterparty display name only — emails are never kept. */
  name: string | null;
  item: string | null;
  /**
   * The account's available balance in `currency` right after this transaction (PayPal's `available_balance`;
   * the previous row's balance + this net, holds included — checked 2026-11-16). Null when PayPal sends none.
   */
  balance: number | null;
  /** The transaction this one refers to (PayPal's paypal_reference_id): a reserve hold / release → its payment. */
  ref?: string | null;
};

export type PaypalBalance = { currency: string; primary: boolean; total: number; available: number; withheld: number };

/* ------------------------------------------------------------------ raw API shapes */

type RawMoney = { currency_code?: string; value?: string };

export type RawTxnDetail = {
  transaction_info?: {
    transaction_id?: string;
    transaction_event_code?: string;
    transaction_initiation_date?: string;
    transaction_updated_date?: string;
    transaction_amount?: RawMoney;
    fee_amount?: RawMoney;
    available_balance?: RawMoney;
    paypal_reference_id?: string;
    transaction_status?: string;
    invoice_id?: string;
    custom_field?: string;
  };
  payer_info?: {
    payer_name?: { given_name?: string; surname?: string; alternate_full_name?: string };
    email_address?: string;
  };
  cart_info?: { item_details?: { item_name?: string }[] };
};

export type RawSearch = {
  transaction_details?: RawTxnDetail[];
  total_pages?: number;
  page?: number;
  last_refreshed_datetime?: string;
};

export type RawBalances = {
  balances?: {
    currency?: string;
    primary?: boolean;
    total_balance?: RawMoney;
    available_balance?: RawMoney;
    withheld_balance?: RawMoney;
  }[];
  as_of_time?: string;
  last_refresh_time?: string;
};

const amount = (m: RawMoney | undefined) => {
  const n = Number(m?.value ?? 0);
  return Number.isFinite(n) ? n : 0;
};

/** PayPal returns "2026-11-01T10:20:30+0000"; normalise the offset and convert to ISO UTC. */
export function normalizePaypalDate(s: string | undefined): string {
  if (!s) return "";
  const ms = Date.parse(s.replace(/([+-]\d{2})(\d{2})$/, "$1:$2"));
  return Number.isFinite(ms) ? new Date(ms).toISOString() : s;
}

function toTxn(d: RawTxnDetail): PaypalTxn | null {
  const t = d.transaction_info;
  if (!t?.transaction_id) return null;
  const gross = amount(t.transaction_amount);
  const fee = amount(t.fee_amount); // signed from the merchant's point of view (negative = charged)
  const pn = d.payer_info?.payer_name;
  const name = pn?.alternate_full_name?.trim() || [pn?.given_name, pn?.surname].filter(Boolean).join(" ").trim() || null;
  return {
    id: t.transaction_id,
    date: normalizePaypalDate(t.transaction_initiation_date),
    code: t.transaction_event_code ?? "",
    group: eventGroup(t.transaction_event_code),
    status: t.transaction_status ?? "",
    gross,
    fee,
    net: Math.round((gross + fee) * 100) / 100,
    currency: t.transaction_amount?.currency_code ?? "",
    invoiceId: t.invoice_id?.trim() || t.custom_field?.trim() || null,
    name,
    item: d.cart_info?.item_details?.[0]?.item_name ?? null,
    balance: t.available_balance?.value != null && t.available_balance.value !== "" ? amount(t.available_balance) : null,
    ref: t.paypal_reference_id?.trim() || null,
  };
}

/** A failed PayPal read as a DataResult (PaypalError keeps its code; its detail never holds a secret). */
export function paypalFailure(e: unknown): { ok: false; error: { code: string; message: string } } {
  if (e instanceof PaypalError) return { ok: false, error: { code: e.code, message: e.detail } };
  return { ok: false, error: { code: "generic", message: (e as Error)?.message ?? String(e) } };
}

/**
 * `sourceId`: a store id, or a PayPal account configured on its own ("pp.<key>", PAYPAL_ACCOUNT_<KEY>_*).
 * Call it inside the cache scope only: credentials must never become a cache-key argument.
 */
export async function paypalCredentials(sourceId: string): Promise<{ demo: boolean; creds: PayPalCredentials }> {
  const account = getEnvPaypalAccount(sourceId);
  if (account) return { demo: false, creds: account.paypal };
  const store = await getStore(sourceId);
  if (!store?.paypal) throw new PaypalError("not_configured", "No PayPal credentials for this store");
  return { demo: isDemoStore(store), creds: store.paypal };
}

/* ------------------------------------------------------------------ transactions */

export const MAX_PAYPAL_ROWS = 5000;
const WINDOW_DAYS = 30; // PayPal allows ≤ 31 days per request; 30 keeps DST days safe
const PAGE_SIZE = 500;
/** PayPal's search data trails real time by up to ~3 h; a window starting within this of "now" may be refused. */
const REFRESH_LAG_MS = 6 * 3600_000;

const isoSeconds = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");

/** Split [from, to] (shop-local calendar days) into ≤30-day windows with RFC 3339 bounds (seconds, Z). */
export function searchWindows(from: string, to: string, tz: string, nowMs: number): { start: string; end: string }[] {
  const out: { start: string; end: string }[] = [];
  for (let d = from; d <= to; d = addDays(d, WINDOW_DAYS)) {
    const lastDay = addDays(d, WINDOW_DAYS - 1) < to ? addDays(d, WINDOW_DAYS - 1) : to;
    const startMs = Date.parse(zonedDayStartISO(d, tz));
    if (startMs > nowMs) break;
    const endMs = Math.min(Date.parse(zonedDayStartISO(addDays(lastDay, 1), tz)) - 1000, nowMs - 60_000);
    if (endMs <= startMs) continue;
    out.push({ start: isoSeconds(startMs), end: isoSeconds(endMs) });
  }
  return out;
}

export type PaypalActivity = { rows: PaypalTxn[]; truncated: boolean; lastRefreshed: string | null };

/** The demo fixtures, filtered like PayPal's transaction_type would. */
function demoSearch(start: string, end: string, page: number, eventCode?: string): RawSearch {
  const res = demoPaypalSearch(start, end, page, PAGE_SIZE);
  if (!eventCode) return res;
  return { ...res, transaction_details: (res.transaction_details ?? []).filter((d) => d.transaction_info?.transaction_event_code === eventCode) };
}

export type PaypalFetchOptions = {
  /** "Now" for the window ends (PayPal rejects end dates in the future). */
  nowMs: number;
  /** Stop after this many rows and report `truncated` (newest rows are kept). */
  maxRows: number;
  /** Epoch ms: no new page is requested after it → PaypalError("too_large"). */
  deadline?: number;
  /** Only this event code (PayPal's transaction_type filter, e.g. "T2103"); the payer / cart details are skipped. */
  eventCode?: string;
};

/**
 * Uncached core of the Transaction Search: every balance-affecting PayPal transaction in [from, to] (shop-local
 * dates), newest first, de-duplicated by transaction id. Throws PaypalError. The page goes through the cached
 * `getPaypalTransactions`; exports call this directly (fresh data, a higher row cap and a deadline).
 */
export async function fetchPaypalTransactions(
  storeId: string,
  from: string,
  to: string,
  tz: string,
  opts: PaypalFetchOptions,
): Promise<PaypalActivity> {
  const { demo, creds } = await paypalCredentials(storeId);
  const windows = searchWindows(from, to, tz, opts.nowMs);
  const raw: RawTxnDetail[] = [];
  const state: { truncated: boolean; lastRefreshed: string | null } = { truncated: false, lastRefreshed: null };

  // up to 3 windows in flight; pages within a window are sequential
  const queue = [...windows];
  const worker = async () => {
    for (let w = queue.shift(); w; w = queue.shift()) {
      for (let page = 1; ; page++) {
        if (raw.length >= opts.maxRows) {
          state.truncated = true;
          return;
        }
        if (opts.deadline && Date.now() > opts.deadline) {
          throw new PaypalError("too_large", "Reading from PayPal took too long for this date range");
        }
        let res: RawSearch;
        try {
          res = demo
            ? demoSearch(w.start, w.end, page, opts.eventCode)
            : await paypalGet<RawSearch>(storeId, creds, "/v1/reporting/transactions", {
                start_date: w.start,
                end_date: w.end,
                transaction_type: opts.eventCode,
                fields: opts.eventCode ? "transaction_info" : "transaction_info,payer_info,cart_info",
                page_size: PAGE_SIZE,
                page,
              });
        } catch (e) {
          // PayPal refuses a start date later than its last refresh (up to ~3 h behind, 400 "data for the given
          // start date is not available"): a window that starts in the last hours has nothing searchable yet.
          if (page === 1 && e instanceof PaypalError && e.code === "invalid_range" && Date.parse(w.start) > opts.nowMs - REFRESH_LAG_MS) break;
          throw e;
        }
        raw.push(...(res.transaction_details ?? []));
        if (res.last_refreshed_datetime && (!state.lastRefreshed || res.last_refreshed_datetime > state.lastRefreshed)) {
          state.lastRefreshed = res.last_refreshed_datetime;
        }
        if (!res.total_pages || page >= res.total_pages) break;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, windows.length) }, worker));

  const seen = new Set<string>();
  // PayPal lists a window oldest first; transactions of the same second keep that order (reversed, like the rest),
  // so each row's balance follows from the row below it
  const rows = raw
    .map((d, i) => ({ txn: toTxn(d), i }))
    .filter((x): x is { txn: PaypalTxn; i: number } => x.txn !== null && !seen.has(x.txn.id) && Boolean(seen.add(x.txn.id)))
    .sort((a, b) => b.txn.date.localeCompare(a.txn.date) || b.i - a.i)
    .map((x) => x.txn);
  return {
    rows: rows.slice(0, opts.maxRows),
    truncated: state.truncated || rows.length > opts.maxRows,
    lastRefreshed: state.lastRefreshed ? normalizePaypalDate(state.lastRefreshed) : null,
  };
}

/** A cached Transaction Search: the activity and when it was read (`fetchedAt`, epoch ms — "Updated 3 minutes ago"). */
export type CachedPaypalActivity = PaypalActivity & { fetchedAt: number };

/**
 * Every balance-affecting PayPal transaction in [from, to] (shop-local dates), newest first, capped at MAX_PAYPAL_ROWS.
 * `tz` is normalised first (paypalZone), so a store on Etc/UTC and the account page (UTC) share one read.
 */
export function getPaypalTransactions(storeId: string, from: string, to: string, tz: string): Promise<DataResult<CachedPaypalActivity>> {
  return cachedPaypalTransactions(storeId, from, to, paypalZone(tz));
}

async function cachedPaypalTransactions(storeId: string, from: string, to: string, tz: string): Promise<DataResult<CachedPaypalActivity>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<CachedPaypalActivity>;
  try {
    const nowMs = Date.now();
    result = { ok: true, data: { ...(await fetchPaypalTransactions(storeId, from, to, tz, { nowMs, maxRows: MAX_PAYPAL_ROWS })), fetchedAt: nowMs } };
  } catch (e) {
    result = paypalFailure(e);
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ money on hold */

/** How far back reserve holds and their releases are read: covers reserve periods up to ~100 days. */
export const HOLD_LOOKBACK_DAYS = 120;

/**
 * How long a hold schedule is kept: it is an estimate at day granularity over 120 days of PayPal data that itself
 * trails real time by up to ~3 h, and a cold read is the slowest part of the PayPal account page (2 event codes ×
 * 4 windows per account). That page's Refresh (PAYPAL_ACCOUNTS_TAG) re-reads it at once.
 */
const HOLD_SCHEDULE_LIFE = { stale: 900, revalidate: 3 * 3600, expire: 24 * 3600 };

/**
 * When the account's money on hold should come back, as far as PayPal's data tells: its reserve holds (T2103) and
 * releases (T2104) of the last HOLD_LOOKBACK_DAYS, read with the event-code filter (small result sets), turned into
 * an estimated release day per open hold (holds.ts). Only the PayPal account page shows it: tagged
 * PAYPAL_ACCOUNTS_TAG (that page's Refresh), not `store:` / `paypal:`, so a Refresh on a store's page doesn't throw it
 * away — and paypalCredsTag, so new credentials saved on Connect don't keep the previous account's schedule.
 */
export async function getPaypalHoldSchedule(storeId: string): Promise<DataResult<HoldSchedule & { lastRefreshed: string | null }>> {
  "use cache";
  cacheTag(PAYPAL_ACCOUNTS_TAG, paypalCredsTag(storeId));
  let result: DataResult<HoldSchedule & { lastRefreshed: string | null }>;
  const started = Date.now();
  try {
    const to = new Date(started).toISOString().slice(0, 10);
    const from = addDays(to, -HOLD_LOOKBACK_DAYS);
    const read = (eventCode: string) => fetchPaypalTransactions(storeId, from, to, "UTC", { nowMs: started, maxRows: 50_000, eventCode });
    const [holds, releases] = await Promise.all([read(HOLD_CODE), read(RELEASE_CODE)]);
    const events = (rows: PaypalTxn[]): HoldEvent[] => rows.map((r) => ({ ref: r.ref ?? null, at: r.date, amount: r.gross, currency: r.currency }));
    const lastRefreshed = [holds.lastRefreshed, releases.lastRefreshed].filter((x): x is string => Boolean(x)).sort()[0] ?? null;
    result = { ok: true, data: { ...holdSchedule(events(holds.rows), events(releases.rows)), lastRefreshed } };
    // how long a cold read takes, to tune the page's pool and this lifetime on measurements (ids and counts only)
    console.info(`[paypal] hold schedule ${storeId}: ${holds.rows.length} holds, ${releases.rows.length} releases in ${Date.now() - started} ms`);
  } catch (e) {
    result = paypalFailure(e);
    console.info(`[paypal] hold schedule ${storeId}: failed (${result.error.code}) after ${Date.now() - started} ms`);
  }
  if (result.ok) cacheLife(HOLD_SCHEDULE_LIFE);
  else cacheFailure(result.error.code);
  return result;
}

/* ------------------------------------------------------------------ balances */

/**
 * The account's balance per currency, as of PayPal's last refresh (`asOf`: it trails real time by up to a few
 * hours, like the Transaction Search). Tagged PAYPAL_ACCOUNTS_TAG too: the PayPal account page lists every account's.
 */
export async function getPaypalBalances(storeId: string): Promise<DataResult<{ balances: PaypalBalance[]; asOf: string | null }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`, PAYPAL_ACCOUNTS_TAG);
  let result: DataResult<{ balances: PaypalBalance[]; asOf: string | null }>;
  try {
    const { demo, creds } = await paypalCredentials(storeId);
    const res = demo ? demoPaypalBalances() : await paypalGet<RawBalances>(storeId, creds, "/v1/reporting/balances", {});
    const balances = (res.balances ?? [])
      .map((b) => ({
        currency: b.currency ?? b.total_balance?.currency_code ?? "",
        primary: Boolean(b.primary),
        total: amount(b.total_balance),
        available: amount(b.available_balance),
        withheld: amount(b.withheld_balance),
      }))
      .sort((a, b) => Number(b.primary) - Number(a.primary) || a.currency.localeCompare(b.currency));
    const asOf = res.last_refresh_time ?? res.as_of_time;
    result = { ok: true, data: { balances, asOf: asOf ? normalizePaypalDate(asOf) : null } };
  } catch (e) {
    result = paypalFailure(e);
  }
  return settle(result, "shopifyReport");
}
