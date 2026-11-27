import "server-only";
import { demoPaypalOrders } from "@/lib/shopify/demo/payouts";
import type { RawDispute } from "./disputes";
import type { RawBalances, RawSearch, RawTxnDetail } from "./reporting";

/**
 * Fake PayPal account activity for the demo store, derived from the demo PayPal Express Checkout orders:
 * T0006 payments (invoice id = Shopify payment id), T1107 refunds, a dispute hold/release pair,
 * weekly T0400 withdrawals to the bank, and a few open disputes. Never presented as real data.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
const r2 = (n: number) => Math.round(n * 100) / 100;

type Ev = {
  at: number;
  code: string;
  status: string;
  gross: number;
  fee: number;
  invoice: string | null;
  name: string | null;
  item: string | null;
};

let memo: { key: number; events: Ev[]; balance: number; withheld: number } | null = null;

function paypalTime(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "+0000");
}

function txnId(i: number): string {
  const chars = "0123456789ABCDEFGHJKLMNPRSTUVWXY";
  let a = (i + 1) * 2654435761;
  let out = "";
  for (let k = 0; k < 17; k++) {
    a = (Math.imul(a ^ (a >>> 13), 1274126177) + k) | 0;
    out += chars[(a >>> 0) % chars.length];
  }
  return out;
}

function build() {
  const now = Date.now();
  const key = Math.floor(now / (10 * 60_000));
  if (memo?.key === key) return memo;

  const orders = demoPaypalOrders();
  const base: Ev[] = [];
  orders.forEach((o, i) => {
    const pending = i === orders.length - 1 && now - o.captureAt < 12 * HOUR;
    base.push({
      at: o.captureAt + 3000,
      code: "T0006",
      status: pending ? "P" : "S",
      gross: o.amount,
      fee: -r2(o.amount * 0.0349 + 0.49),
      invoice: o.paymentId,
      name: o.buyer,
      item: o.item,
    });
    if (o.refund && o.refund.at <= now) {
      base.push({
        at: o.refund.at + 3000,
        code: "T1107",
        status: "S",
        gross: -o.refund.amount,
        fee: r2(o.refund.amount * 0.0349),
        invoice: o.paymentId,
        name: o.buyer,
        item: o.item,
      });
    }
  });
  const target = now - 40 * DAY;
  const disputed = [...orders].filter((o) => !o.refund).sort((a, b) => Math.abs(a.at - target) - Math.abs(b.at - target))[0];
  let withheld = 0;
  if (disputed) {
    const holdAt = disputed.at + 6 * DAY;
    base.push({ at: holdAt, code: "T1110", status: "S", gross: -disputed.amount, fee: 0, invoice: disputed.paymentId, name: disputed.buyer, item: null });
    if (holdAt + 14 * DAY < now) {
      base.push({ at: holdAt + 14 * DAY, code: "T1111", status: "S", gross: disputed.amount, fee: 0, invoice: disputed.paymentId, name: disputed.buyer, item: null });
    } else withheld = disputed.amount;
  }
  base.sort((a, b) => a.at - b.at);

  // weekly withdrawal of ~80% of the available balance (Mondays 03:00 UTC)
  const events: Ev[] = [];
  let balance = 0;
  const firstDay = Math.floor((base[0]?.at ?? now) / DAY) * DAY;
  let nextMonday = firstDay + ((8 - new Date(firstDay).getUTCDay()) % 7 || 7) * DAY + 3 * HOUR;
  const flush = (until: number) => {
    while (nextMonday <= until && nextMonday <= now) {
      if (balance > 50) {
        const amt = Math.floor((balance * 0.8) / 10) * 10;
        events.push({ at: nextMonday, code: "T0400", status: "S", gross: -amt, fee: 0, invoice: null, name: null, item: null });
        balance = r2(balance - amt);
      }
      nextMonday += 7 * DAY;
    }
  };
  for (const e of base) {
    flush(e.at);
    events.push(e);
    if (e.status === "S") balance = r2(balance + e.gross + e.fee);
  }
  flush(now);

  memo = { key, events, balance, withheld };
  return memo;
}

function toRaw(e: Ev, i: number): RawTxnDetail {
  const currency = "USD";
  return {
    transaction_info: {
      transaction_id: txnId(i),
      transaction_event_code: e.code,
      transaction_initiation_date: paypalTime(e.at),
      transaction_updated_date: paypalTime(e.at),
      transaction_amount: { currency_code: currency, value: e.gross.toFixed(2) },
      ...(e.fee ? { fee_amount: { currency_code: currency, value: e.fee.toFixed(2) } } : {}),
      transaction_status: e.status,
      ...(e.invoice ? { invoice_id: e.invoice } : {}),
    },
    payer_info: e.name ? { payer_name: { alternate_full_name: e.name } } : {},
    cart_info: e.item ? { item_details: [{ item_name: e.item }] } : {},
  };
}

/** Same shape as GET /v1/reporting/transactions for one window + page (ascending by date, like PayPal). */
export function demoPaypalSearch(start: string, end: string, page: number, pageSize: number): RawSearch {
  const { events } = build();
  const lo = Date.parse(start);
  const hi = Date.parse(end);
  const all = events.map((e, i) => ({ e, i })).filter(({ e }) => e.at >= lo && e.at <= hi);
  const totalPages = Math.ceil(all.length / pageSize);
  return {
    transaction_details: all.slice((page - 1) * pageSize, page * pageSize).map(({ e, i }) => toRaw(e, i)),
    page,
    total_pages: totalPages,
    last_refreshed_datetime: paypalTime(Date.now() - 2 * HOUR),
  };
}

let disputesMemo: { key: number; disputes: RawDispute[] } | null = null;

/**
 * Open disputes as GET /v1/customer/disputes/{id} returns them (every state, detail fields included): one the seller
 * must answer in 4 days, a chargeback due tomorrow, one PayPal is reviewing. Their invoice numbers are demo PayPal
 * orders' payment IDs, so they link to those orders.
 */
export function demoPaypalDisputes(): RawDispute[] {
  const now = Date.now();
  const key = Math.floor(now / (10 * 60_000));
  if (disputesMemo?.key === key) return disputesMemo.disputes;
  const orders = demoPaypalOrders().filter((o) => !o.refund && o.captureAt < now - 3 * DAY);
  const pick = (daysAgo: number) => [...orders].sort((a, b) => Math.abs(a.at - (now - daysAgo * DAY)) - Math.abs(b.at - (now - daysAgo * DAY)))[0];
  const iso = (ms: number) => new Date(ms).toISOString();
  const specs = [
    { daysAgo: 12, state: "REQUIRED_ACTION", status: "WAITING_FOR_SELLER_RESPONSE", reason: "MERCHANDISE_OR_SERVICE_NOT_RECEIVED", stage: "INQUIRY", due: 4 * DAY + 5 * HOUR },
    { daysAgo: 20, state: "REQUIRED_ACTION", status: "WAITING_FOR_SELLER_RESPONSE", reason: "UNAUTHORISED", stage: "CHARGEBACK", due: 20 * HOUR },
    { daysAgo: 30, state: "UNDER_PAYPAL_REVIEW", status: "UNDER_REVIEW", reason: "MERCHANDISE_OR_SERVICE_NOT_AS_DESCRIBED", stage: "INQUIRY", due: null },
  ];
  const used = new Set<string>();
  const disputes: RawDispute[] = [];
  specs.forEach((s, i) => {
    const o = pick(s.daysAgo);
    if (!o || used.has(o.paymentId)) return;
    used.add(o.paymentId);
    const amount = { currency_code: "USD", value: o.amount.toFixed(2) };
    disputes.push({
      dispute_id: `PP-D-${String(41_207 + i * 1_311)}`,
      create_time: iso(o.captureAt + 6 * DAY),
      update_time: iso(now - 2 * HOUR),
      reason: s.reason,
      status: s.status,
      dispute_state: s.state,
      dispute_amount: amount,
      dispute_life_cycle_stage: s.stage,
      ...(s.due ? { seller_response_due_date: iso(now + s.due) } : {}),
      disputed_transactions: [{ seller_transaction_id: txnId(900 + i), invoice_number: o.paymentId, gross_amount: amount }],
    });
  });
  disputesMemo = { key, disputes };
  return disputes;
}

/** Same shape as GET /v1/reporting/balances. */
export function demoPaypalBalances(): RawBalances {
  const { balance, withheld } = build();
  const v = (n: number) => ({ currency_code: "USD", value: r2(n).toFixed(2) });
  return {
    balances: [{ currency: "USD", primary: true, total_balance: v(balance + withheld), available_balance: v(balance), withheld_balance: v(withheld) }],
    as_of_time: paypalTime(Date.now()),
    last_refresh_time: paypalTime(Date.now() - 2 * HOUR),
  };
}
