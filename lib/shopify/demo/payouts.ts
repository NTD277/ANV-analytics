import type { DemoHandlers } from "./types";

/**
 * Demo fixtures for Shopify Payments (payouts, balance transactions) and PayPal-gateway orders —
 * keyed by GraphQL operation name. Fake, deterministic data (fixed seed, dates relative to today).
 *
 * Shared numbering with the orders demo (documented contract):
 *   demo order n (1 = oldest, ~330 over the last 100 days)  →  id 820000000000 + n, name "#" + (1000 + n)
 * ~15% of orders are paid with PayPal Express Checkout (gateway "paypal"), the rest with Shopify Payments.
 * lib/paypal/demo.ts builds the PayPal account activity from the same PayPal orders (invoice id = payment id).
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;
export const DEMO_ORDER_ID_BASE = 820_000_000_000;
const TXN_ID_BASE = 940_000_000;
const PAYOUT_ID_BASE = 71_000_000;
const CHECKOUT_BASE = 31_000_000_000;
const ORDER_TXN_BASE = 5_000_000_000;
const DAYS = 100;
/** Demo shop timezone is Asia/Ho_Chi_Minh (UTC+7, no DST). */
const TZ_OFFSET_MS = 7 * HOUR;
const CURRENCY = "USD";

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => ({ amount: r2(n).toFixed(2), currencyCode: CURRENCY });
const iso = (ms: number) => new Date(ms).toISOString();

const BUYERS = [
  "Alex Carter",
  "Jordan Lee",
  "Sam Rivera",
  "Taylor Morgan",
  "Chris Bennett",
  "Jamie Brooks",
  "Morgan Hayes",
  "Riley Parker",
  "Casey Quinn",
  "Drew Ellis",
  "Avery Collins",
  "Quinn Foster",
];
const ITEMS = ["Linen Shirt", "Canvas Tote", "Wool Beanie", "Leather Wallet", "Cotton Tee", "Denim Jacket", "Running Socks (3 pack)", "Silk Scarf"];

/* ------------------------------------------------------------------ world */

export type DemoOrder = {
  n: number;
  id: number;
  name: string;
  at: number;
  gateway: "shopify_payments" | "paypal";
  amount: number;
  paymentId: string;
  /** PayPal only: authorize at checkout, capture 2h later. */
  authThenCapture: boolean;
  captureAt: number;
  refund: { at: number; amount: number } | null;
  buyer: string;
  item: string;
};

type PayoutStatus = "SCHEDULED" | "PAID" | "FAILED" | "CANCELED";

type Txn = {
  id: number;
  type: string;
  test: boolean;
  at: number;
  sourceType: string | null;
  adjustmentReason: string | null;
  amount: number;
  fee: number;
  net: number;
  orderN: number | null;
  payout: number | null; // index into payouts
};

type Summary = {
  chargesGross: number;
  chargesFee: number;
  refundsGross: number;
  refundsFee: number;
  adjustmentsGross: number;
  adjustmentsFee: number;
  reservedGross: number;
  retriedGross: number;
};

type Payout = { id: number; at: number; status: PayoutStatus; net: number; summary: Summary };

type World = {
  now: number;
  orders: DemoOrder[];
  /** Newest first. */
  txns: Txn[];
  /** Newest first (index stable via id lookups). */
  payouts: Payout[];
  balance: number;
};

let memo: { key: number; world: World } | null = null;

function world(): World {
  const now = Date.now();
  const key = Math.floor(now / (10 * 60_000)); // rebuild every 10 minutes so "today" moves forward
  if (memo?.key === key) return memo.world;
  memo = { key, world: build(now) };
  return memo.world;
}

function build(now: number): World {
  const rand = mulberry32(0x5eed2026);
  const today = Math.floor(now / DAY) * DAY;

  /* orders */
  const orders: DemoOrder[] = [];
  let n = 0;
  for (let d = DAYS; d >= 0; d--) {
    const dayStart = today - d * DAY;
    const weekday = new Date(dayStart).getUTCDay();
    const base = weekday === 0 || weekday === 6 ? 2.6 : 3.5;
    const count = Math.max(0, Math.round(base + (rand() - 0.5) * 3));
    const draws = Array.from({ length: count }, () => ({
      at: dayStart + Math.floor((1 + rand() * 15) * HOUR),
      paypal: rand() < 0.15,
      amount: r2(24 + rand() * 160),
      auth: rand() < 0.3,
      refundRoll: rand(),
      refundDays: 1 + rand() * 5,
      partial: rand() < 0.5,
      buyer: BUYERS[Math.floor(rand() * BUYERS.length)],
      item: ITEMS[Math.floor(rand() * ITEMS.length)],
    })).sort((a, b) => a.at - b.at);
    for (const x of draws) {
      if (x.at > now - 10 * 60_000) continue;
      n++;
      const gateway = x.paypal ? "paypal" : "shopify_payments";
      const captureAt = x.paypal && x.auth ? x.at + 2 * HOUR : x.at;
      const refundAt = x.at + x.refundDays * DAY;
      const refund =
        x.refundRoll < (x.paypal ? 0.08 : 0.06) && refundAt < now
          ? { at: Math.floor(refundAt), amount: x.partial ? r2(x.amount / 2) : x.amount }
          : null;
      orders.push({
        n,
        id: DEMO_ORDER_ID_BASE + n,
        name: `#${1000 + n}`,
        at: x.at,
        gateway,
        amount: x.amount,
        paymentId: `c${CHECKOUT_BASE + n * 7}.1`,
        authThenCapture: x.paypal && x.auth && captureAt < now,
        captureAt: captureAt < now ? captureAt : x.at,
        refund,
        buyer: x.buyer,
        item: x.item,
      });
    }
  }

  /* Shopify Payments balance transactions (chronological, ids assigned later) */
  type Draft = Omit<Txn, "id">;
  const drafts: Draft[] = [];
  const sp = orders.filter((o) => o.gateway === "shopify_payments");
  for (const o of sp) {
    const fee = r2(o.amount * 0.029 + 0.3);
    drafts.push({ type: "CHARGE", test: false, at: o.at + 4000, sourceType: "CHARGE", adjustmentReason: null, amount: o.amount, fee, net: r2(o.amount - fee), orderN: o.n, payout: null });
    if (o.refund) {
      drafts.push({ type: "REFUND", test: false, at: o.refund.at, sourceType: "REFUND", adjustmentReason: null, amount: -o.refund.amount, fee: 0, net: -o.refund.amount, orderN: o.n, payout: null });
    }
  }
  // one chargeback ~62 days ago (won 24 days later)
  const disputed = sp.filter((o) => !o.refund).sort((a, b) => Math.abs(a.at - (today - 62 * DAY)) - Math.abs(b.at - (today - 62 * DAY)))[0];
  if (disputed) {
    const w = disputed.at + 9 * DAY;
    drafts.push({ type: "DISPUTE_WITHDRAWAL", test: false, at: w, sourceType: "DISPUTE", adjustmentReason: null, amount: -disputed.amount, fee: 15, net: r2(-disputed.amount - 15), orderN: disputed.n, payout: null });
    if (w + 24 * DAY < now) {
      drafts.push({ type: "DISPUTE_REVERSAL", test: false, at: w + 24 * DAY, sourceType: "DISPUTE", adjustmentReason: null, amount: disputed.amount, fee: -15, net: r2(disputed.amount + 15), orderN: disputed.n, payout: null });
    }
  }
  for (const [daysAgo, amount] of [
    [80, -4.5],
    [52, 12],
    [24, -2.25],
    [6, 3.1],
  ] as const) {
    drafts.push({ type: "ADJUSTMENT", test: false, at: today - daysAgo * DAY + 5 * HOUR, sourceType: "ADJUSTMENT", adjustmentReason: "fee_correction", amount, fee: 0, net: amount, orderN: null, payout: null });
  }
  drafts.push({ type: "RESERVED_FUNDS", test: false, at: today - 47 * DAY + 3 * HOUR, sourceType: "SYSTEM_ADJUSTMENT", adjustmentReason: null, amount: -250, fee: 0, net: -250, orderN: null, payout: null });
  drafts.push({ type: "RESERVED_FUNDS_REVERSAL", test: false, at: today - 16 * DAY + 3 * HOUR, sourceType: "SYSTEM_ADJUSTMENT", adjustmentReason: null, amount: 250, fee: 0, net: 250, orderN: null, payout: null });
  // Still held: one reserve already in a payout and one not paid out yet ("Shopify is holding ≈ 138.40" on Payouts).
  drafts.push({ type: "RESERVED_FUNDS", test: false, at: today - 9 * DAY + 3 * HOUR, sourceType: "SYSTEM_ADJUSTMENT", adjustmentReason: null, amount: -120, fee: 0, net: -120, orderN: null, payout: null });
  drafts.push({ type: "RESERVED_FUNDS", test: false, at: now - 2 * HOUR, sourceType: "SYSTEM_ADJUSTMENT", adjustmentReason: null, amount: -18.4, fee: 0, net: -18.4, orderN: null, payout: null });
  // Dispute prevention fee: like on Shopify, no payout summary field covers it (the payout detail's "Other" line).
  const preventionOrder = sp.find((o) => o.at > today - 21 * DAY);
  if (preventionOrder) {
    drafts.push({ type: "ADJUSTMENT", test: false, at: preventionOrder.at + 3 * DAY, sourceType: "ADJUSTMENT", adjustmentReason: "dispute_prevention_fee", amount: -15, fee: 0, net: -15, orderN: preventionOrder.n, payout: null });
  }
  const testOrder = sp.find((o) => o.at > today - 3 * DAY);
  if (testOrder) {
    drafts.push({ type: "CHARGE", test: true, at: testOrder.at + 60_000, sourceType: "CHARGE", adjustmentReason: null, amount: 1, fee: 0.33, net: 0.67, orderN: null, payout: null });
  }
  drafts.sort((a, b) => a.at - b.at);

  /* payouts on business days (≈2–3 a week), funds available 2 days after processing */
  const payouts: Payout[] = [];
  const failedTarget = today - 50 * DAY;
  let failedIdx = -1;
  let retry = 0;
  for (let d = DAYS - 2; d >= 0; d--) {
    const dayStart = today - d * DAY;
    const weekday = new Date(dayStart).getUTCDay();
    const skip = rand() < 0.42 && d > 1; // the latest business day always has a (scheduled) payout
    if (weekday === 0 || weekday === 6 || skip) continue;
    const at = dayStart + 2 * HOUR;
    if (at > now) continue;
    const cutoff = dayStart - 2 * DAY;
    const included = drafts.filter((t) => t.payout == null && !t.test && t.at < cutoff);
    const sum = r2(included.reduce((s, t) => s + t.net, 0)) + retry;
    if (included.length === 0 || sum <= 0) continue;
    const idx = payouts.length;
    const summary: Summary = { chargesGross: 0, chargesFee: 0, refundsGross: 0, refundsFee: 0, adjustmentsGross: 0, adjustmentsFee: 0, reservedGross: 0, retriedGross: retry };
    for (const t of included) {
      t.payout = idx;
      if (t.type === "CHARGE") {
        summary.chargesGross += t.amount;
        summary.chargesFee += t.fee;
      } else if (t.type === "REFUND") {
        summary.refundsGross += t.amount;
        summary.refundsFee += t.fee;
      } else if (t.type.startsWith("RESERVED_FUNDS")) summary.reservedGross += t.amount;
      else if (t.adjustmentReason === "dispute_prevention_fee") continue; // in the payout's net, in no summary field
      else {
        summary.adjustmentsGross += t.amount;
        summary.adjustmentsFee += t.fee;
      }
    }
    retry = 0;
    let status: PayoutStatus = dayStart >= today - DAY ? "SCHEDULED" : "PAID";
    if (failedIdx < 0 && Math.abs(dayStart - failedTarget) <= 2 * DAY && status === "PAID") {
      status = "FAILED";
      failedIdx = idx;
      retry = r2(sum);
    }
    payouts.push({ id: PAYOUT_ID_BASE + idx + 1, at, status, net: r2(sum), summary });
  }
  payouts.forEach((p, idx) => {
    drafts.push({ type: "TRANSFER", test: false, at: p.at, sourceType: "TRANSFER", adjustmentReason: null, amount: -p.net, fee: 0, net: -p.net, orderN: null, payout: idx });
    if (p.status === "FAILED") {
      drafts.push({ type: "TRANSFER_FAILURE", test: false, at: p.at + 2 * DAY, sourceType: "TRANSFER", adjustmentReason: null, amount: p.net, fee: 0, net: p.net, orderN: null, payout: idx });
    }
  });
  drafts.sort((a, b) => a.at - b.at);
  const txns: Txn[] = drafts.map((t, i) => ({ ...t, id: TXN_ID_BASE + i + 1 })).reverse();
  const balance = r2(
    drafts.filter((t) => t.payout == null && !t.test && t.sourceType !== "TRANSFER").reduce((s, t) => s + t.net, 0) + retry,
  );

  return { now, orders, txns, payouts: [...payouts].reverse(), balance };
}

/** PayPal Express Checkout orders (oldest first) — consumed by lib/paypal/demo.ts. */
export function demoPaypalOrders(): DemoOrder[] {
  return world().orders.filter((o) => o.gateway === "paypal");
}

/* ------------------------------------------------------------------ query helpers */

type Term = { field: string; op: string; value: string };

/** Parses `field:value`, `field:>='value'`, `(a:x OR a:y)` style Shopify search strings. */
function terms(query: unknown): Term[] {
  if (typeof query !== "string") return [];
  const out: Term[] = [];
  const re = /(\w+):(>=|<=|>|<)?(?:'([^']*)'|([^\s()]+))/g;
  for (let m = re.exec(query); m; m = re.exec(query)) out.push({ field: m[1], op: m[2] ?? "", value: m[3] ?? m[4] ?? "" });
  return out;
}

function values(ts: Term[], field: string): string[] {
  return ts.filter((t) => t.field === field && !t.op).map((t) => t.value.toLowerCase());
}

/** [lo, hi) bounds in ms for a time field (inclusive `<=` on a date means end of that day). */
function bounds(ts: Term[], field: string): [number, number] {
  let lo = -Infinity;
  let hi = Infinity;
  for (const t of ts.filter((x) => x.field === field)) {
    const isDate = /^\d{4}-\d{2}-\d{2}$/.test(t.value);
    const ms = Date.parse(isDate ? `${t.value}T00:00:00Z` : t.value);
    if (!Number.isFinite(ms)) continue;
    if (t.op === ">=") lo = Math.max(lo, ms);
    else if (t.op === ">") lo = Math.max(lo, ms + (isDate ? DAY : 1));
    else if (t.op === "<") hi = Math.min(hi, ms);
    else if (t.op === "<=") hi = Math.min(hi, ms + (isDate ? DAY : 1));
  }
  return [lo, hi];
}

const enc = (i: number) => Buffer.from(`demo:${i}`).toString("base64url");
const dec = (c: unknown) => {
  if (typeof c !== "string") return null;
  const m = Buffer.from(c, "base64url").toString().match(/^demo:(\d+)$/);
  return m ? Number(m[1]) : null;
};

function paginate<T>(items: T[], v: Record<string, unknown>) {
  const first = typeof v.first === "number" ? v.first : null;
  const last = typeof v.last === "number" ? v.last : null;
  const after = dec(v.after);
  const before = dec(v.before);
  const start = after != null ? after + 1 : 0;
  const end = before != null ? before : items.length;
  let a: number;
  let b: number;
  if (last != null && first == null) {
    b = end;
    a = Math.max(start, end - last);
  } else {
    a = start;
    b = Math.min(end, start + (first ?? 50));
  }
  const nodes = items.slice(a, Math.max(a, b));
  return {
    nodes,
    pageInfo: {
      hasNextPage: a + nodes.length < items.length,
      hasPreviousPage: a > 0,
      startCursor: nodes.length ? enc(a) : null,
      endCursor: nodes.length ? enc(a + nodes.length - 1) : null,
    },
  };
}

/* ------------------------------------------------------------------ node builders */

function payoutNode(p: Payout, withSummary: boolean) {
  const node: Record<string, unknown> = {
    id: `gid://shopify/ShopifyPaymentsPayout/${p.id}`,
    legacyResourceId: String(p.id),
    issuedAt: iso(p.at),
    status: p.status,
    transactionType: "DEPOSIT",
    net: money(p.net),
  };
  if (withSummary) {
    const s = p.summary;
    node.externalTraceId = p.status === "PAID" ? `DEMO${String(p.id).slice(-6)}TRACE` : null;
    node.summary = {
      chargesGross: money(s.chargesGross),
      chargesFee: money(s.chargesFee),
      refundsFeeGross: money(s.refundsGross),
      refundsFee: money(s.refundsFee),
      adjustmentsGross: money(s.adjustmentsGross),
      adjustmentsFee: money(s.adjustmentsFee),
      reservedFundsGross: money(s.reservedGross),
      reservedFundsFee: money(0),
      retriedPayoutsGross: money(s.retriedGross),
      retriedPayoutsFee: money(0),
      advanceGross: money(0),
      advanceFees: money(0),
      usdcRebateCreditAmount: money(0),
    };
  }
  return node;
}

function payoutIndexById(w: World): Map<number, Payout> {
  return new Map(w.payouts.map((p) => [p.id, p]));
}

/** Payout of a transaction (payouts array is newest-first; Txn.payout indexes the chronological build order). */
const payoutOf = (w: World, t: Txn): Payout | null => (t.payout != null ? w.payouts[w.payouts.length - 1 - t.payout] : null);

const addYmd = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const isWeekend = (ymd: string) => [0, 6].includes(new Date(`${ymd}T00:00:00Z`).getUTCDay());

/** Funds become available 2 days after processing (same rule the payout builder uses). */
const availableOn = (t: Txn) => localYmd(t.at + 2 * DAY);

/** Actual payout day, or the estimated one for pending rows: next business day after availability (never before tomorrow). */
function payoutDay(w: World, t: Txn): string | null {
  const p = payoutOf(w, t);
  if (p) return localYmd(p.at);
  if (t.test) return null;
  const tomorrow = addYmd(localYmd(w.now), 1);
  let d = addYmd(availableOn(t), 1);
  if (d < tomorrow) d = tomorrow;
  while (isWeekend(d)) d = addYmd(d, 1);
  return d;
}

/** `field:YYYY-MM-DD` / `field:>=…` / `field:<=…` terms on a calendar-day field. */
function ymdMatches(ts: Term[], field: string, day: string | null): boolean {
  const own = ts.filter((x) => x.field === field);
  if (!own.length) return true;
  if (!day) return false;
  return own.every((x) => {
    const v = x.value.slice(0, 10);
    if (x.op === "") return day === v;
    if (x.op === ">=") return day >= v;
    if (x.op === ">") return day > v;
    if (x.op === "<=") return day <= v;
    return day < v;
  });
}

/** OrderTransaction id behind a balance transaction (orders demo numbering: base + n*10 + 1 sale, + 3 refund). */
function orderTxnIdOf(t: Txn): number | null {
  // adjustments (dispute prevention fee) name the order but no order transaction, as on Shopify
  if (t.orderN == null || t.type === "ADJUSTMENT") return null;
  return ORDER_TXN_BASE + t.orderN * 10 + (t.type === "REFUND" ? 3 : 1);
}

function txnNode(w: World, t: Txn) {
  const p = payoutOf(w, t);
  const otx = orderTxnIdOf(t);
  return {
    sourceOrderTransactionId: otx != null ? String(otx) : null,
    id: `gid://shopify/ShopifyPaymentsBalanceTransaction/${t.id}`,
    type: t.type,
    test: t.test,
    transactionDate: iso(t.at),
    sourceType: t.sourceType,
    adjustmentReason: t.adjustmentReason,
    amount: money(t.amount),
    fee: money(t.fee),
    net: money(t.net),
    associatedOrder: t.orderN != null ? { id: `gid://shopify/Order/${DEMO_ORDER_ID_BASE + t.orderN}`, name: `#${1000 + t.orderN}` } : null,
    associatedPayout: p ? { id: `gid://shopify/ShopifyPaymentsPayout/${p.id}`, status: p.status } : { id: null, status: "PENDING" },
  };
}

function orderTransactions(o: DemoOrder, now: number) {
  const base = ORDER_TXN_BASE + o.n * 10;
  const amt = (n: number) => ({ shopMoney: money(n) });
  const gateway = o.gateway;
  const formattedGateway = gateway === "paypal" ? "PayPal Express Checkout" : "Shopify Payments";
  const list: Record<string, unknown>[] = [];
  const tx = (k: number, kind: string, at: number, amount: number, paymentId: string) =>
    list.push({
      id: `gid://shopify/OrderTransaction/${base + k}`,
      kind,
      status: "SUCCESS",
      test: false,
      processedAt: iso(at),
      gateway,
      formattedGateway,
      paymentId,
      amountSet: amt(amount),
    });
  if (o.authThenCapture) {
    tx(1, "AUTHORIZATION", o.at, o.amount, o.paymentId);
    tx(2, "CAPTURE", o.captureAt, o.amount, o.paymentId);
  } else {
    tx(1, "SALE", o.at, o.amount, o.paymentId);
  }
  if (o.refund && o.refund.at <= now) tx(3, "REFUND", o.refund.at, o.refund.amount, o.paymentId.replace(/\.1$/, ".2"));
  return list;
}

function orderNode(o: DemoOrder, now: number, full: boolean) {
  const node: Record<string, unknown> = {
    id: `gid://shopify/Order/${o.id}`,
    legacyResourceId: String(o.id),
    name: o.name,
  };
  const txns = orderTransactions(o, now);
  if (full) {
    node.processedAt = iso(o.at);
    node.test = false;
    node.transactions = txns;
  } else {
    node.transactions = txns.map((t) => ({ paymentId: t.paymentId }));
  }
  return node;
}

const localYmd = (ms: number) => new Date(ms + TZ_OFFSET_MS).toISOString().slice(0, 10);

/** Balance transactions matching a Shopify search string (newest first). */
function filterTxns(w: World, v: Record<string, unknown>): Txn[] {
  const ts = terms(v.query);
  const transfer = values(ts, "payments_transfer_id")[0];
  const types = values(ts, "transaction_type");
  // "scheduled" also matches in-transit rows on the real API
  const pstat = values(ts, "payout_status").map((s) => (s === "in_transit" ? "scheduled" : s));
  const [lo, hi] = bounds(ts, "processed_at");
  const hide = v.hideTransfers === true;
  return w.txns.filter((t) => {
    const p = payoutOf(w, t);
    if (hide && t.sourceType === "TRANSFER") return false;
    if (transfer && String(p?.id ?? "") !== transfer) return false;
    if (types.length && !types.includes(t.type.toLowerCase())) return false;
    if (pstat.length && !pstat.includes((p?.status ?? "PENDING").toLowerCase())) return false;
    if (!(t.at >= lo && t.at < hi)) return false;
    if (!ymdMatches(ts, "payout_date", payoutDay(w, t))) return false;
    if (!ymdMatches(ts, "available_on", availableOn(t))) return false;
    return true;
  });
}

const BRANDS = [
  { company: "Visa", fill: "#1a1f71", label: "VISA" },
  { company: "Mastercard", fill: "#eb001b", label: "MC" },
  { company: "American Express", fill: "#2e77bc", label: "AMEX" },
  { company: "Visa", fill: "#1a1f71", label: "VISA" },
] as const;

/** Small inline card badge (the demo store never loads Shopify's CDN). */
function brandIcon(i: number): string {
  const b = BRANDS[i % BRANDS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="38" height="24" viewBox="0 0 38 24"><rect width="38" height="24" rx="3" fill="#fff"/><text x="19" y="16" font-family="Arial,sans-serif" font-size="9" font-weight="700" text-anchor="middle" fill="${b.fill}">${b.label}</text></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

const EUR_RATE = 1.0842; // 1 EUR = 1.0842 USD

/** OrderTransaction node (card, presentment money, fees) for the orders-demo id scheme. */
function orderTxnNode(w: World, id: number) {
  const n = Math.floor((id - ORDER_TXN_BASE) / 10);
  const k = (id - ORDER_TXN_BASE) % 10;
  const o = w.orders[n - 1];
  if (!o || o.n !== n || o.gateway !== "shopify_payments" || (k !== 1 && k !== 3)) return null;
  const refund = k === 3;
  const usd = refund ? o.refund?.amount ?? 0 : o.amount;
  const eur = n % 5 === 0;
  const rate = eur ? EUR_RATE : 1;
  const fee = r2(o.amount * 0.029 + 0.3);
  const presentmentCurrency = eur ? "EUR" : CURRENCY;
  const b = BRANDS[n % BRANDS.length];
  return {
    id: `gid://shopify/OrderTransaction/${id}`,
    kind: refund ? "REFUND" : "SALE",
    gateway: "shopify_payments",
    device: n % 11 === 0 ? { id: "gid://shopify/PointOfSaleDevice/1" } : null,
    paymentIcon: { url: brandIcon(n), altText: b.company },
    paymentDetails: { __typename: "CardPaymentDetails", company: b.company, wallet: n % 3 === 0 ? "SHOPIFY_PAY" : null, paymentMethodName: "card" },
    amountSet: { presentmentMoney: { amount: r2(usd / rate).toFixed(2), currencyCode: presentmentCurrency } },
    settlementCurrency: CURRENCY,
    settlementCurrencyRate: eur ? String(EUR_RATE) : "1.0",
    fees: refund
      ? []
      : [
          {
            type: "processing_fee",
            amount: { amount: r2(fee / rate).toFixed(2), currencyCode: presentmentCurrency },
            rate: "0.029",
            rateName: "domestic_card_not_present",
            flatFee: { amount: "0.3", currencyCode: CURRENCY },
            taxAmount: { amount: "0.0" },
          },
        ],
  };
}

function orderTxnNodes(v: Record<string, unknown>) {
  const w = world();
  const ids = Array.isArray(v.ids) ? (v.ids as string[]) : [];
  return { nodes: ids.map((gid) => orderTxnNode(w, Number(gid.slice(gid.lastIndexOf("/") + 1)))) };
}

/* ------------------------------------------------------------------ handlers */

export const payoutsHandlers: DemoHandlers = {
  PaymentsAccount: () => {
    const w = world();
    return {
      shopifyPaymentsAccount: {
        activated: true,
        defaultCurrency: CURRENCY,
        balance: [money(w.balance)],
      },
    };
  },

  PayoutsList: (v) => {
    const w = world();
    const ts = terms(v.query);
    const statuses = values(ts, "status");
    const [lo, hi] = bounds(ts, "issued_at");
    const list = w.payouts.filter((p) => (!statuses.length || statuses.includes(p.status.toLowerCase())) && p.at >= lo && p.at < hi);
    const page = paginate(list, v);
    return {
      shopifyPaymentsAccount: {
        payouts: { pageInfo: page.pageInfo, nodes: page.nodes.map((p) => payoutNode(p, false)) },
      },
    };
  },

  PayoutDetail: (v) => {
    const w = world();
    const id = Number(values(terms(v.query), "id")[0]);
    const p = payoutIndexById(w).get(id);
    return { shopifyPaymentsAccount: { payouts: { nodes: p ? [payoutNode(p, true)] : [] } } };
  },

  /** Every payout, newest first, with its reserve (lib/shopify/payouts.ts getPayoutLedger). */
  PayoutLedger: (v) => {
    const w = world();
    const page = paginate(w.payouts, v);
    return {
      shopifyPaymentsAccount: {
        payouts: {
          pageInfo: { hasNextPage: page.pageInfo.hasNextPage, endCursor: page.pageInfo.endCursor },
          nodes: page.nodes.map((p) => payoutNode(p, true)),
        },
      },
    };
  },

  /** Amounts of the reserve rows not in a payout yet. */
  PendingReserveTxns: (v) => {
    const w = world();
    const page = paginate(filterTxns(w, v), { first: 250, after: v.after });
    return {
      shopifyPaymentsAccount: {
        balanceTransactions: {
          pageInfo: { hasNextPage: page.pageInfo.hasNextPage, endCursor: page.pageInfo.endCursor },
          nodes: page.nodes.map((t) => ({ amount: money(t.amount) })),
        },
      },
    };
  },

  /** Balance transactions page: sortKey PROCESSED_AT, `reverse: true` = newest first (API default is oldest first). */
  BalanceTransactions: (v) => {
    const w = world();
    const list = filterTxns(w, v);
    const page = paginate(v.reverse === true ? list : [...list].reverse(), v);
    return {
      shopifyPaymentsAccount: {
        balanceTransactions: { pageInfo: page.pageInfo, nodes: page.nodes.map((t) => txnNode(w, t)) },
      },
    };
  },

  /** The rows ticked on Order transactions, by id (the "selected" export: fetchTxnsByIds); unknown ids → null. */
  BalanceTransactionNodes: (v) => {
    const w = world();
    const byId = new Map(w.txns.map((t) => [String(t.id), t]));
    const ids = Array.isArray(v.ids) ? (v.ids as string[]) : [];
    return {
      nodes: ids.map((gid) => {
        const t = byId.get(String(gid).slice(String(gid).lastIndexOf("/") + 1));
        return t ? txnNode(w, t) : null;
      }),
    };
  },

  /** Id-only search used for payout_date / available_on lookups (transfers included). */
  BalanceTransactionIds: (v) => {
    const w = world();
    const page = paginate(filterTxns(w, v), { first: 250, after: v.after });
    return {
      shopifyPaymentsAccount: {
        balanceTransactions: {
          pageInfo: { hasNextPage: page.pageInfo.hasNextPage, endCursor: page.pageInfo.endCursor },
          nodes: page.nodes.map((t) => ({ id: `gid://shopify/ShopifyPaymentsBalanceTransaction/${t.id}` })),
        },
      },
    };
  },

  PayoutSchedule: () => ({
    shopifyPaymentsAccount: { payoutSchedule: { interval: "DAILY", weeklyAnchor: null, monthlyAnchor: null } },
  }),

  PayoutNodes: (v) => {
    const byId = payoutIndexById(world());
    const ids = Array.isArray(v.ids) ? (v.ids as string[]) : [];
    return {
      nodes: ids.map((gid) => {
        const p = byId.get(Number(gid.slice(gid.lastIndexOf("/") + 1)));
        return p ? { id: gid, legacyResourceId: String(p.id), issuedAt: iso(p.at), status: p.status } : null;
      }),
    };
  },

  OrderTransactionNodes: (v) => orderTxnNodes(v),
  /** Export variant without fees (extra fields are simply ignored by the caller). */
  OrderTransactionNodesLite: (v) => orderTxnNodes(v),
  OrderCardIcons: (v) => {
    const ids = Array.isArray(v.ids) ? (v.ids as string[]) : [];
    return {
      nodes: ids.map((gid) => {
        const n = Number(gid.slice(gid.lastIndexOf("/") + 1));
        const b = BRANDS[n % BRANDS.length];
        return {
          id: gid,
          transactions: [
            { kind: "SALE", status: "SUCCESS", paymentIcon: { url: brandIcon(n), altText: b.company }, paymentDetails: { __typename: "CardPaymentDetails", company: b.company } },
          ],
        };
      }),
    };
  },

  PaypalOrderTransactions: (v) => {
    const w = world();
    const ts = terms(v.query);
    const [ulo] = bounds(ts, "updated_at");
    const [, phi] = bounds(ts, "processed_at");
    const list = w.orders
      .filter((o) => o.gateway === "paypal")
      .filter((o) => Math.max(o.at, o.captureAt, o.refund?.at ?? 0) >= ulo && o.at < phi)
      .sort((a, b) => b.at - a.at);
    const page = paginate(list, v);
    return { orders: { pageInfo: page.pageInfo, nodes: page.nodes.map((o) => orderNode(o, w.now, true)) } };
  },

  OrdersByPaymentIds: (v) => {
    const w = world();
    const ids = new Set(terms(v.query).filter((t) => t.field === "payment_id").map((t) => t.value));
    const nodes = w.orders.filter((o) => ids.has(o.paymentId)).slice(0, 50).map((o) => orderNode(o, w.now, false));
    return { orders: { nodes } };
  },

  PaypalPaymentTotals: (v) => {
    const w = world();
    const q = typeof v.q === "string" ? v.q : "";
    const m = q.match(/SINCE (\S+) UNTIL (\S+)/);
    const todayYmd = localYmd(w.now);
    const resolve = (s: string | undefined) => (!s || s === "today" || s === "now" ? todayYmd : s);
    const from = resolve(m?.[1]);
    const to = resolve(m?.[2]);
    let gross = 0;
    let refunds = 0;
    let count = 0;
    for (const o of w.orders) {
      if (o.gateway !== "paypal") continue;
      const paidDay = localYmd(o.captureAt);
      if (paidDay >= from && paidDay <= to) {
        gross += o.amount;
        count++;
      }
      if (o.refund && o.refund.at <= w.now) {
        const day = localYmd(o.refund.at);
        if (day >= from && day <= to) {
          refunds -= o.refund.amount;
          count++;
        }
      }
    }
    const empty = count === 0;
    return {
      shopifyqlQuery: {
        parseErrors: [],
        tableData: empty
          ? { columns: [], rows: [] }
          : {
              columns: [
                { name: "payment_gateway", dataType: "STRING" },
                { name: "gross_payments", dataType: "MONEY" },
                { name: "refunded_payments", dataType: "MONEY" },
                { name: "net_payments", dataType: "MONEY" },
                { name: "transactions", dataType: "INTEGER" },
              ],
              rows: [
                {
                  payment_gateway: "PayPal Express Checkout",
                  gross_payments: r2(gross).toFixed(2),
                  refunded_payments: r2(refunds).toFixed(2),
                  net_payments: r2(gross + refunds).toFixed(2),
                  transactions: String(count),
                },
              ],
            },
      },
    };
  },
};

/** Demo REST fixtures (key = path without query, e.g. "orders.json"). */
export const payoutsRestHandlers: Record<string, (query: URLSearchParams) => unknown> = {
  /** orders.json?ids=…&fields=id,checkout_id — checkout ids for the export's "Checkout" column. */
  "orders.json": (q) => {
    const w = world();
    const ids = (q.get("ids") ?? "").split(",").map(Number).filter(Number.isFinite);
    const orders = ids
      .map((id) => w.orders[id - DEMO_ORDER_ID_BASE - 1])
      .filter((o): o is DemoOrder => Boolean(o))
      .map((o) => ({ id: o.id, checkout_id: CHECKOUT_BASE + o.n * 7 }));
    return { orders };
  },
};
