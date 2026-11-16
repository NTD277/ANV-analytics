import "server-only";
import { cacheTag } from "next/cache";
import { addDays, zonedDayStartISO } from "@/lib/date-range";
import { isDemoStore } from "@/lib/shopify/demo";
import { settle, type DataResult } from "@/lib/shopify/result";
import { getStore, type PayPalCredentials } from "@/lib/stores/repository";
import { paypalGet, PaypalError } from "./client";
import { demoPaypalBalances, demoPaypalSearch } from "./demo";
import { eventGroup, type EventGroup } from "./events";

/**
 * PayPal Reporting API (Transaction Search + Balances), cached per store + date range.
 * Credentials are read from the store config INSIDE the cache scope; only `storeId`, dates and the
 * timezone are cache-key arguments. Demo store → fixtures, PayPal is never called.
 */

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
  };
}

function toFailure(e: unknown): { ok: false; error: { code: string; message: string } } {
  if (e instanceof PaypalError) return { ok: false, error: { code: e.code, message: e.detail } };
  return { ok: false, error: { code: "generic", message: (e as Error)?.message ?? String(e) } };
}

async function credentials(storeId: string): Promise<{ demo: boolean; creds: PayPalCredentials }> {
  const store = await getStore(storeId);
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

export type PaypalFetchOptions = {
  /** "Now" for the window ends (PayPal rejects end dates in the future). */
  nowMs: number;
  /** Stop after this many rows and report `truncated` (newest rows are kept). */
  maxRows: number;
  /** Epoch ms: no new page is requested after it → PaypalError("too_large"). */
  deadline?: number;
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
  const { demo, creds } = await credentials(storeId);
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
            ? demoPaypalSearch(w.start, w.end, page, PAGE_SIZE)
            : await paypalGet<RawSearch>(storeId, creds, "/v1/reporting/transactions", {
                start_date: w.start,
                end_date: w.end,
                fields: "transaction_info,payer_info,cart_info",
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
  const rows = raw
    .map(toTxn)
    .filter((r): r is PaypalTxn => r !== null && !seen.has(r.id) && Boolean(seen.add(r.id)))
    .sort((a, b) => b.date.localeCompare(a.date));
  return {
    rows: rows.slice(0, opts.maxRows),
    truncated: state.truncated || rows.length > opts.maxRows,
    lastRefreshed: state.lastRefreshed ? normalizePaypalDate(state.lastRefreshed) : null,
  };
}

/** Every balance-affecting PayPal transaction in [from, to] (shop-local dates), newest first, capped at MAX_PAYPAL_ROWS. */
export async function getPaypalTransactions(storeId: string, from: string, to: string, tz: string): Promise<DataResult<PaypalActivity>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<PaypalActivity>;
  try {
    result = { ok: true, data: await fetchPaypalTransactions(storeId, from, to, tz, { nowMs: Date.now(), maxRows: MAX_PAYPAL_ROWS }) };
  } catch (e) {
    result = toFailure(e);
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ balances */

export async function getPaypalBalances(storeId: string): Promise<DataResult<{ balances: PaypalBalance[]; asOf: string | null }>> {
  "use cache";
  cacheTag(`store:${storeId}`, `paypal:${storeId}`);
  let result: DataResult<{ balances: PaypalBalance[]; asOf: string | null }>;
  try {
    const { demo, creds } = await credentials(storeId);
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
    result = toFailure(e);
  }
  return settle(result, "shopifyReport");
}
