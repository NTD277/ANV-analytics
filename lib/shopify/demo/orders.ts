import type { DemoHandlers } from "./types";

/**
 * Demo fixtures for the orders feature — keyed by GraphQL operation name
 * (OrdersList, OrdersCount, OrderDetail, OpenOrderDisputes, OpenDisputeDeadlines, OrderDisputes, OrderDisputeSearch, StaleUnfulfilled in
 * lib/shopify/orders.ts; StoreAttention in lib/shopify/overview.ts: home's "Cần xử lý" chips and the Analytics
 * dispute-rate tile, counted from these same orders so the chips match the lists they open).
 *
 * ~300 fictional orders over the last ~120 days, generated deterministically:
 *  - order counts per calendar day come from a PRNG seeded with the absolute day number, so an order
 *    keeps its number/content as days pass; statuses evolve with the order's age (fulfilled after a
 *    day or two, delivered after a few more, archived after two weeks …)
 *  - orders "later today" than the current time are hidden until their time comes
 *  - honours first/after/last/before, sortKey/reverse, and the search syntax produced by
 *    buildOrdersSearchQuery (status, financial_status, fulfillment_status, return_status, delivery_method,
 *    source_name, risk_level, chargeback_status, tag/tag_not, created_at ranges, id, test, name, email, sku, gateway,
 *    free text)
 *  - a few card orders get a chargeback (open while recent, won/lost later) and a few paid orders are never
 *    shipped, so the Disputes tab, the dispute badges/card and the stale-unfulfilled banner have something to show
 * All names, emails, addresses and numbers are invented.
 */

const DAY = 86_400_000;
const EPOCH_DAY = Math.floor(Date.UTC(2026, 0, 1) / DAY); // order #1001 starts here
const WINDOW_DAYS = 120;

/* ------------------------------------------------------------------ PRNG */

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
type Rng = () => number;
const pickOne = <T,>(rng: Rng, xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)];
const round2 = (n: number) => Math.round(n * 100) / 100;
const str2 = (n: number) => round2(n).toFixed(2);

/* ------------------------------------------------------------------ catalog + people (fictional) */

const PRODUCTS = [
  { title: "Classic Cotton Tee", variants: ["S / White", "M / White", "L / Black", "XL / Navy"], price: 24, sku: "TEE-CLS" },
  { title: "Everyday Hoodie", variants: ["S / Heather Grey", "M / Heather Grey", "L / Olive"], price: 58, sku: "HD-EVD" },
  { title: "Slim Fit Chinos", variants: ["30", "32", "34", "36"], price: 64, sku: "CH-SLM" },
  { title: "Canvas Tote Bag", variants: [null], price: 22, sku: "BAG-TOTE" },
  { title: "Wool Beanie", variants: ["Charcoal", "Mustard"], price: 18, sku: "BN-WOOL" },
  { title: "Leather Card Holder", variants: ["Tan", "Black"], price: 35, sku: "LTH-CARD" },
  { title: "Running Socks (3 pack)", variants: ["S/M", "L/XL"], price: 16, sku: "SCK-RUN" },
  { title: "Linen Button-Down Shirt", variants: ["S", "M", "L"], price: 72, sku: "SH-LIN" },
  { title: "Denim Jacket", variants: ["M", "L"], price: 98, sku: "JK-DNM" },
  { title: "Ceramic Coffee Mug", variants: [null], price: 14, sku: "MUG-CER" },
  { title: "Polarized Sunglasses", variants: ["Black", "Tortoise"], price: 45, sku: "SUN-POL" },
  { title: "Rain Shell Jacket", variants: ["S", "M", "L"], price: 120, sku: "JK-RAIN" },
] as const;

const FIRST = ["Ava", "Liam", "Mia", "Noah", "Zoe", "Ethan", "Lily", "Lucas", "Chloe", "Mason", "Linh", "Minh", "Hana", "Kai", "Nora", "Owen", "Ruby", "Theo", "Ivy", "Leo"];
const LAST = ["Nguyen", "Carter", "Tran", "Brooks", "Ellis", "Pham", "Hayes", "Le", "Foster", "Reed", "Vo", "Bennett", "Hoang", "Marsh", "Doan", "Quinn"];
const PLACES = [
  { city: "Portland", province: "Oregon", country: "United States", zip: "97201", cur: "USD" },
  { city: "Austin", province: "Texas", country: "United States", zip: "73301", cur: "USD" },
  { city: "Denver", province: "Colorado", country: "United States", zip: "80202", cur: "USD" },
  { city: "Brooklyn", province: "New York", country: "United States", zip: "11201", cur: "USD" },
  { city: "Seattle", province: "Washington", country: "United States", zip: "98101", cur: "USD" },
  { city: "Toronto", province: "Ontario", country: "Canada", zip: "M5V 2T6", cur: "CAD" },
  { city: "Vancouver", province: "British Columbia", country: "Canada", zip: "V6B 1A1", cur: "CAD" },
  { city: "Ho Chi Minh City", province: null, country: "Vietnam", zip: "700000", cur: "USD" },
] as const;
const STREETS = ["Maple Ave", "Example St", "Harbor Rd", "Cedar Ln", "Sample Blvd", "Willow Way", "Lake Dr"];
const TAGS = ["VIP", "wholesale", "gift", "repeat customer", "influencer", "priority", "FB ads"];
const NOTES = ["Please gift wrap this order.", "Leave the parcel at the front door.", "Call before delivery, thanks!", "Birthday present — no invoice in the box please."];
const CARRIERS = ["UPS", "USPS", "FedEx", "DHL Express"];

type DemoCustomer = { id: string; first: string; last: string; email: string; phone: string; place: number; street: string };
const CUSTOMERS: DemoCustomer[] = (() => {
  const rng = mulberry32(424242);
  return Array.from({ length: 72 }, (_, i) => {
    const first = pickOne(rng, FIRST);
    const last = pickOne(rng, LAST);
    return {
      id: String(7300000000 + i * 17),
      first,
      last,
      email: `${first}.${last}${i}@example.com`.toLowerCase(),
      phone: `+1 555-01${String(i).padStart(2, "0")}`,
      place: Math.floor(rng() * PLACES.length),
      street: `${10 + Math.floor(rng() * 980)} ${pickOne(rng, STREETS)}`,
    };
  });
})();

/* ------------------------------------------------------------------ order model */

type Money = { amount: string; currencyCode: string };
type Line = { id: string; product: number; title: string; variantTitle: string | null; sku: string | null; quantity: number; currentQuantity: number; unit: number; discountedUnit: number };

/** Demo product ids: 9001 + the catalog index (the product page's fixture, ProductDetail below). */
const PRODUCT_ID_BASE = 9001;
type Tx = {
  id: string;
  kind: string;
  status: string;
  gateway: string;
  formattedGateway: string;
  test: boolean;
  at: number;
  errorCode: string | null;
  amount: number;
  details: Record<string, unknown> | null;
};
type Ful = { id: string; name: string; status: string; displayStatus: string | null; createdAt: number; deliveredAt: number | null; eta: number | null; qty: number; tracking: { company: string; number: string; url: string }[] };

type DemoOrder = {
  number: number;
  legacyId: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  cancelledAt: number | null;
  cancelReason: string | null;
  closed: boolean;
  closedAt: number | null;
  test: boolean;
  financial: string | null;
  fulfillment: string;
  returnStatus: string;
  sourceName: string;
  channelName: string;
  appName: string;
  customer: DemoCustomer | null;
  email: string | null;
  phone: string | null;
  address: ReturnType<typeof addressOf> | null;
  lines: Line[];
  subtotal: number;
  discount: number;
  discountCodes: string[];
  shipping: number;
  shippingTitle: string | null;
  deliveryMethod: string;
  tax: number;
  total: number;
  currentTotal: number;
  received: number;
  refunded: number;
  outstanding: number;
  presentmentCurrency: string;
  presentmentRate: number;
  gatewayKey: string;
  gatewayName: string;
  transactions: Tx[];
  fulfillments: Ful[];
  tags: string[];
  note: string | null;
  attributes: { key: string; value: string }[];
  risk: string;
  recommendation: string;
  /** DisputeStatus of the order's chargeback, null without one. */
  chargeback: string | null;
};

function addressOf(c: DemoCustomer) {
  const p = PLACES[c.place];
  return {
    name: `${c.first} ${c.last}`,
    company: null as string | null,
    address1: c.street,
    address2: null as string | null,
    city: p.city,
    province: p.province,
    zip: p.zip,
    country: p.country,
    phone: c.phone,
  };
}

function ordersOnDay(epochDay: number): number {
  const rng = mulberry32(epochDay * 7919 + 13);
  const t = Math.min(1, Math.max(0, (epochDay - EPOCH_DAY) / 320)); // slow growth over the year
  const weekday = new Date(epochDay * DAY).getUTCDay();
  const weekend = weekday === 0 || weekday === 6 ? 0.6 : 0;
  return Math.floor(rng() * 2.6 + 0.9 + t * 0.9 + weekend);
}

function buildOrder(number: number, createdAt: number, seed: number, now: number): DemoOrder {
  const rng = mulberry32(seed);
  const age = (now - createdAt) / DAY;

  /* channel + customer */
  const ch = rng();
  const [sourceName, channelName, appName] =
    ch < 0.72
      ? ["web", "Online Store", "Online Store"]
      : ch < 0.84
        ? ["pos", "Point of Sale", "Point of Sale"]
        : ch < 0.93
          ? ["shopify_draft_order", "Draft Orders", "Draft Orders"]
          : ["2329312", "Facebook & Instagram", "Facebook & Instagram"];
  const isPos = sourceName === "pos";
  const customer = isPos && rng() < 0.45 ? null : CUSTOMERS[Math.floor(rng() * CUSTOMERS.length)];
  const test = sourceName === "web" && rng() < 0.025;

  /* lines */
  const lineCount = rng() < 0.62 ? 1 : rng() < 0.75 ? 2 : 3;
  const used = new Set<number>();
  const lines: Line[] = [];
  for (let i = 0; i < lineCount; i++) {
    let pi = Math.floor(rng() * PRODUCTS.length);
    while (used.has(pi)) pi = (pi + 1) % PRODUCTS.length;
    used.add(pi);
    const p = PRODUCTS[pi];
    const variant = pickOne(rng, p.variants);
    const qty = rng() < 0.76 ? 1 : rng() < 0.8 ? 2 : 3;
    lines.push({
      id: `gid://shopify/LineItem/${number * 10 + i}`,
      product: pi,
      title: p.title,
      variantTitle: variant,
      sku: variant ? `${p.sku}-${variant.replace(/[^A-Za-z0-9]+/g, "").toUpperCase().slice(0, 6)}` : p.sku,
      quantity: qty,
      currentQuantity: qty,
      unit: p.price,
      discountedUnit: p.price,
    });
  }
  const subtotal = lines.reduce((s, l) => s + l.unit * l.quantity, 0);

  /* discount */
  let discount = 0;
  const discountCodes: string[] = [];
  if (!isPos && rng() < 0.18) {
    const [code, pct] = pickOne(rng, [["WELCOME10", 0.1], ["SAVE15", 0.15], ["VIP20", 0.2]] as const);
    discountCodes.push(code);
    discount = round2(subtotal * pct);
    for (const l of lines) l.discountedUnit = round2(l.unit * (1 - pct));
  }

  /* delivery */
  let shipping = 0;
  let shippingTitle: string | null = null;
  let deliveryMethod = "shipping";
  if (isPos) {
    deliveryMethod = "retail";
  } else {
    const d = rng();
    if (d < 0.08) {
      deliveryMethod = "pick-up";
      shippingTitle = "Local pickup";
    } else if (d < 0.11) {
      deliveryMethod = "local";
      shippingTitle = "Local delivery";
      shipping = 4;
    } else if (subtotal - discount >= 75) {
      shippingTitle = "Free shipping";
    } else if (d < 0.85) {
      shippingTitle = "Standard Shipping";
      shipping = 5.99;
    } else {
      shippingTitle = "Express Shipping";
      shipping = 14.99;
    }
  }
  const tax = round2((subtotal - discount) * 0.08);
  const total = round2(subtotal - discount + shipping + tax);

  /* payment gateway */
  const g = rng();
  let gatewayKey: string;
  let gatewayName: string;
  if (test) [gatewayKey, gatewayName] = ["bogus", "Bogus Gateway"];
  else if (isPos) [gatewayKey, gatewayName] = g < 0.4 ? ["cash", "Cash"] : ["shopify_payments", "Shopify Payments"];
  else if (sourceName === "shopify_draft_order") [gatewayKey, gatewayName] = g < 0.5 ? ["manual", "Manual"] : ["shopify_payments", "Shopify Payments"];
  else if (g < 0.64) [gatewayKey, gatewayName] = ["shopify_payments", "Shopify Payments"];
  else if (g < 0.86) [gatewayKey, gatewayName] = ["paypal", "PayPal Express Checkout"];
  else [gatewayKey, gatewayName] = ["Cash on Delivery (COD)", "Cash on Delivery (COD)"];

  const place = customer ? PLACES[customer.place] : null;
  const presentmentCurrency = place?.cur === "CAD" && rng() < 0.6 ? "CAD" : "USD";
  const presentmentRate = presentmentCurrency === "CAD" ? 1.37 : 1;

  /* lifecycle */
  const r = {
    cancel: rng(),
    auth: rng(),
    fulfillDelay: 0.25 + rng() * 2.5,
    transit: 1.5 + rng() * 3.5,
    hold: rng(),
    partial: rng(),
    refund: rng(),
    returnR: rng(),
    archive: rng(),
    risk: rng(),
    declinedFirst: rng(),
    deliveryHiccup: rng(),
  };
  const isCard = gatewayKey === "shopify_payments";
  const isCod = gatewayKey === "Cash on Delivery (COD)";
  const isManual = gatewayKey === "manual";
  // their own generator, so every order keeps the content it had before these existed
  const extraRng = mulberry32(seed + 13);
  const extra = { stuck: extraRng(), dispute: extraRng(), stage: extraRng() };

  const txs: Tx[] = [];
  let txSeq = 0;
  const tx = (kind: string, status: string, at: number, amount: number, errorCode: string | null = null) => {
    const details: Record<string, unknown> | null =
      gatewayKey === "paypal"
        ? { __typename: "PaypalWalletPaymentDetails", paymentMethodName: "paypal" }
        : isCard || gatewayKey === "bogus"
          ? {
              __typename: "CardPaymentDetails",
              company: pickOne(mulberry32(seed + 3), ["Visa", "Mastercard", "American Express"]),
              number: `•••• •••• •••• ${String(1000 + (seed % 9000)).slice(-4)}`,
              paymentMethodName: "card",
              wallet: (seed & 3) === 0 ? "SHOPIFY_PAY" : (seed & 3) === 1 ? "APPLE_PAY" : null,
            }
          : null;
    txs.push({
      id: `gid://shopify/OrderTransaction/${number * 100 + txSeq++}`,
      kind,
      status,
      gateway: gatewayKey === "Cash on Delivery (COD)" ? "Cash on Delivery (COD)" : gatewayKey,
      formattedGateway: gatewayName,
      test,
      at,
      errorCode,
      amount,
      details,
    });
  };

  let financial: string | null = "PAID";
  let fulfillment = "UNFULFILLED";
  let returnStatus = "NO_RETURN";
  let cancelledAt: number | null = null;
  let cancelReason: string | null = null;
  let closed = false;
  let closedAt: number | null = null;
  let refunded = 0;
  let received = 0;
  const fulfillments: Ful[] = [];
  const t0 = createdAt + 5_000;

  // payment at checkout
  if ((isCard || gatewayKey === "bogus") && r.declinedFirst < 0.04) tx("SALE", "FAILURE", createdAt + 1_000, total, "CARD_DECLINED");
  const manualCapture = isCard && !isPos && r.auth < 0.12;
  if (isCod || isManual) {
    financial = "PENDING";
  } else if (manualCapture) {
    financial = "AUTHORIZED";
    tx("AUTHORIZATION", "SUCCESS", t0, total);
  } else {
    tx("SALE", "SUCCESS", t0, total);
    received = total;
  }
  if (sourceName === "shopify_draft_order" && isManual && r.auth < 0.15) {
    financial = "PARTIALLY_PAID";
    const deposit = round2(total * 0.5);
    tx("SALE", "SUCCESS", t0, deposit);
    received = deposit;
  }

  const cancelled = age > 0.3 && r.cancel < 0.035;
  if (cancelled) {
    cancelledAt = createdAt + Math.min(age * 0.5, 0.2 + r.fulfillDelay * 0.5) * DAY;
    cancelReason = pickOne(mulberry32(seed + 5), ["CUSTOMER", "CUSTOMER", "INVENTORY", "FRAUD", "DECLINED", "STAFF", "OTHER"]);
    closed = true;
    closedAt = cancelledAt;
    if (financial === "AUTHORIZED") {
      tx("VOID", "SUCCESS", cancelledAt, total);
      financial = "VOIDED";
    } else if (received > 0) {
      tx("REFUND", "SUCCESS", cancelledAt, received);
      refunded = received;
      financial = "REFUNDED";
    } else {
      financial = "VOIDED";
    }
    for (const l of lines) l.currentQuantity = 0;
  } else {
    // authorization expires after 7 days if never captured (only for a few)
    if (financial === "AUTHORIZED" && age > 7 && r.auth < 0.015) financial = "EXPIRED";
    else if (financial === "AUTHORIZED" && age > r.fulfillDelay) {
      tx("CAPTURE", "SUCCESS", createdAt + r.fulfillDelay * DAY, total);
      received = total;
      financial = "PAID";
    }

    const qty = lines.reduce((s, l) => s + l.quantity, 0);
    const carrier = pickOne(mulberry32(seed + 7), CARRIERS);
    const mkTracking = (k: number) => {
      const num = `${carrier === "UPS" ? "1Z" : ""}${String(seed * 7 + k).padStart(12, "0").slice(-12)}`;
      return [{ company: carrier, number: num, url: `https://tracking.example.com/${encodeURIComponent(carrier)}/${num}` }];
    };

    if (financial === "EXPIRED") {
      fulfillment = "UNFULFILLED";
    } else if (isPos) {
      fulfillment = "FULFILLED";
      fulfillments.push({ id: `gid://shopify/Fulfillment/${number * 10}`, name: `#${number}-F1`, status: "SUCCESS", displayStatus: "FULFILLED", createdAt: t0, deliveredAt: null, eta: null, qty, tracking: [] });
    } else if (deliveryMethod === "pick-up") {
      if (age > r.fulfillDelay) {
        fulfillment = "FULFILLED";
        const at = createdAt + r.fulfillDelay * DAY;
        fulfillments.push({ id: `gid://shopify/Fulfillment/${number * 10}`, name: `#${number}-F1`, status: "SUCCESS", displayStatus: age > r.fulfillDelay + 1 ? "PICKED_UP" : "READY_FOR_PICKUP", createdAt: at, deliveredAt: null, eta: null, qty, tracking: [] });
      }
    } else if (r.hold < 0.04 && age < 6) {
      fulfillment = "ON_HOLD";
    } else if (r.hold > 0.985 && age < 4) {
      fulfillment = "SCHEDULED";
    } else if (extra.stuck < 0.03 && deliveryMethod === "shipping" && !test) {
      fulfillment = "UNFULFILLED"; // never shipped: the stale-unfulfilled banner and age chips
    } else if (age > r.fulfillDelay) {
      const shipAt = createdAt + r.fulfillDelay * DAY;
      const sinceShip = age - r.fulfillDelay;
      const status = (since: number, transit: number) =>
        since > transit
          ? r.deliveryHiccup < 0.02
            ? "ATTEMPTED_DELIVERY"
            : "DELIVERED"
          : since > transit - 0.6
            ? "OUT_FOR_DELIVERY"
            : since > 0.4
              ? r.deliveryHiccup > 0.97
                ? "DELAYED"
                : "IN_TRANSIT"
              : since > 0.15
                ? "CONFIRMED"
                : "LABEL_PRINTED";
      const split = lines.length > 1 && r.partial < 0.25;
      if (split) {
        const firstQty = lines[0].quantity;
        const ds1 = status(sinceShip, r.transit);
        fulfillments.push({ id: `gid://shopify/Fulfillment/${number * 10}`, name: `#${number}-F1`, status: "SUCCESS", displayStatus: ds1, createdAt: shipAt, deliveredAt: ds1 === "DELIVERED" ? shipAt + r.transit * DAY : null, eta: shipAt + r.transit * DAY, qty: firstQty, tracking: mkTracking(1) });
        const second = r.fulfillDelay + 1.5;
        if (age > second) {
          const ds2 = status(age - second, r.transit);
          fulfillments.push({ id: `gid://shopify/Fulfillment/${number * 10 + 1}`, name: `#${number}-F2`, status: "SUCCESS", displayStatus: ds2, createdAt: createdAt + second * DAY, deliveredAt: ds2 === "DELIVERED" ? createdAt + (second + r.transit) * DAY : null, eta: createdAt + (second + r.transit) * DAY, qty: qty - firstQty, tracking: mkTracking(2) });
          fulfillment = "FULFILLED";
        } else fulfillment = "PARTIALLY_FULFILLED";
      } else {
        const ds = status(sinceShip, r.transit);
        fulfillments.push({ id: `gid://shopify/Fulfillment/${number * 10}`, name: `#${number}-F1`, status: "SUCCESS", displayStatus: ds, createdAt: shipAt, deliveredAt: ds === "DELIVERED" ? shipAt + r.transit * DAY : null, eta: shipAt + r.transit * DAY, qty, tracking: mkTracking(1) });
        fulfillment = "FULFILLED";
      }
    }

    // COD / manual invoices get paid on delivery / within ~10 days
    const delivered = fulfillments.length > 0 && fulfillments.every((f) => f.displayStatus === "DELIVERED" || f.displayStatus === "FULFILLED" || f.displayStatus === "PICKED_UP");
    if ((isCod && delivered && fulfillment === "FULFILLED") || (isManual && financial === "PENDING" && age > 5 + r.transit * 3)) {
      const at = Math.max(...fulfillments.map((f) => f.deliveredAt ?? f.createdAt), createdAt + 3 * DAY);
      tx("SALE", "SUCCESS", Math.min(at, now - 60_000), total);
      received = total;
      financial = "PAID";
    }

    // returns + refunds after delivery
    const deliveredAt = Math.max(0, ...fulfillments.map((f) => f.deliveredAt ?? 0));
    if (financial === "PAID" && deliveredAt && !test) {
      const daysSince = (now - deliveredAt) / DAY;
      if (r.refund < 0.045 && daysSince > 4) {
        returnStatus = "RETURNED";
        tx("REFUND", "SUCCESS", deliveredAt + 4 * DAY, received);
        refunded = received;
        financial = "REFUNDED";
        for (const l of lines) l.currentQuantity = 0;
      } else if (r.refund < 0.1 && daysSince > 3) {
        const l = lines[lines.length - 1];
        const amt = round2(l.discountedUnit * 1.08);
        returnStatus = r.returnR < 0.6 ? "RETURNED" : "NO_RETURN";
        tx("REFUND", "SUCCESS", deliveredAt + 3 * DAY, amt);
        refunded = amt;
        financial = "PARTIALLY_REFUNDED";
        l.currentQuantity = Math.max(0, l.currentQuantity - 1);
      } else if (r.refund < 0.14 && daysSince > 1) {
        returnStatus = daysSince > 6 ? "INSPECTION_COMPLETE" : daysSince > 3 ? "IN_PROGRESS" : "RETURN_REQUESTED";
      }
    }

    // auto-archive fulfilled + paid orders after two weeks
    if (fulfillment === "FULFILLED" && (financial === "PAID" || financial === "REFUNDED" || financial === "PARTIALLY_REFUNDED") && age > 14 && r.archive < 0.7) {
      closed = true;
      closedAt = createdAt + 14 * DAY;
    }
  }

  // chargebacks: open (needs response / under review) for the first weeks, decided after that
  let chargeback: string | null = null;
  if (!cancelled && isCard && !test && received > 0 && age > 5 && extra.dispute < 0.06) {
    chargeback = age < 40 ? (extra.stage < 0.6 ? "NEEDS_RESPONSE" : "UNDER_REVIEW") : extra.stage < 0.4 ? "WON" : extra.stage < 0.85 ? "LOST" : "ACCEPTED";
  }

  const risk = r.risk < 0.84 ? "LOW" : r.risk < 0.94 ? "MEDIUM" : r.risk < 0.975 ? "HIGH" : "PENDING";
  const recommendation = risk === "LOW" ? "ACCEPT" : risk === "MEDIUM" ? "INVESTIGATE" : risk === "HIGH" ? "CANCEL" : "NONE";

  const tagRng = mulberry32(seed + 11);
  const tags = tagRng() < 0.24 ? [pickOne(tagRng, TAGS)] : [];
  if (tagRng() < 0.06) tags.push(pickOne(tagRng, TAGS));
  if (sourceName === "2329312") tags.push("FB ads");

  const events = [createdAt, cancelledAt ?? 0, closedAt ?? 0, ...txs.map((t) => t.at), ...fulfillments.map((f) => f.deliveredAt ?? f.createdAt)];
  const currentTotal = Math.max(0, round2(total - refunded));

  return {
    number,
    legacyId: String(5_500_000_000 + number * 7),
    name: `#${number}`,
    createdAt,
    updatedAt: Math.min(now, Math.max(...events)),
    cancelledAt,
    cancelReason,
    closed,
    closedAt,
    test,
    financial,
    fulfillment,
    returnStatus,
    sourceName,
    channelName,
    appName,
    customer,
    email: customer?.email ?? null,
    phone: customer && rng() < 0.4 ? customer.phone : null,
    address: customer ? addressOf(customer) : null,
    lines,
    subtotal: round2(subtotal),
    discount,
    discountCodes,
    shipping,
    shippingTitle,
    deliveryMethod,
    tax,
    total,
    currentTotal,
    received: round2(received),
    refunded: round2(refunded),
    outstanding: cancelled ? 0 : Math.max(0, round2(total - received)),
    presentmentCurrency,
    presentmentRate,
    gatewayKey,
    gatewayName,
    transactions: txs,
    fulfillments,
    tags: [...new Set(tags)],
    note: tagRng() < 0.08 ? pickOne(tagRng, NOTES) : null,
    attributes: tagRng() < 0.05 ? [{ key: "Gift message", value: "Happy birthday! Enjoy." }] : [],
    risk,
    recommendation,
    chargeback,
  };
}

/* ------------------------------------------------------------------ dataset (memoized per minute) */

let memo: { key: number; orders: DemoOrder[] } | null = null;

function dataset(now = Date.now()): DemoOrder[] {
  const key = Math.floor(now / 60_000);
  if (memo?.key === key) return memo.orders;
  const today = Math.floor(now / DAY);
  const windowStart = today - WINDOW_DAYS;
  let number = 1000;
  const out: DemoOrder[] = [];
  for (let d = EPOCH_DAY; d <= today; d++) {
    const n = ordersOnDay(d);
    if (d < windowStart) {
      number += n;
      continue;
    }
    const rng = mulberry32(d * 104729 + 7);
    const times = Array.from({ length: n }, () => d * DAY + Math.floor(rng() * DAY)).sort((a, b) => a - b);
    times.forEach((t, i) => {
      number += 1;
      if (t <= now) out.push(buildOrder(number, t, d * 1000 + i + 17, now));
    });
  }
  memo = { key, orders: out };
  return out;
}

/* ------------------------------------------------------------------ search syntax */

type Term = { neg: boolean; field: string | null; cmp: string; values: string[] };

function unescape(v: string): string {
  return v.replace(/\\(.)/g, "$1");
}

function parseSearch(q: string): Term[] {
  const terms: Term[] = [];
  // `(id:A OR id:B …)` (orderIdGroup: the response-due filter) → one id term matching any of them
  q = q.replace(/\(\s*(id:\d+(?:\s+OR\s+id:\d+)*)\s*\)/g, (_, group: string) => `id:${group.match(/\d+/g)!.join(",")}`);
  const re = /(-?)(?:([a-z_.]+):(<=|>=|<|>)?)?(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|(\S+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    const [, neg, field, cmp, dq, sq, bare] = m;
    const raw = dq != null ? unescape(dq) : sq != null ? unescape(sq) : bare ?? "";
    if (!field && (raw === "AND" || raw === "OR")) continue;
    if (!field && raw === "NOT") continue;
    const isList = field && dq == null && sq == null;
    terms.push({ neg: neg === "-", field: field ?? null, cmp: cmp ?? "", values: isList ? raw.split(",") : [raw] });
  }
  return terms;
}

const UNPAID = ["PENDING", "AUTHORIZED", "PARTIALLY_PAID", "EXPIRED"];
const FULFILLMENT_MAP: Record<string, string[]> = {
  unshipped: ["UNFULFILLED", "ON_HOLD", "SCHEDULED"],
  unfulfilled: ["UNFULFILLED", "PARTIALLY_FULFILLED", "ON_HOLD", "SCHEDULED"],
  partial: ["PARTIALLY_FULFILLED"],
  shipped: ["FULFILLED"],
  fulfilled: ["FULFILLED"],
  scheduled: ["SCHEDULED"],
  on_hold: ["ON_HOLD"],
  request_declined: ["REQUEST_DECLINED"],
};

function compare(a: number, cmp: string, b: number): boolean {
  switch (cmp) {
    case "<":
      return a < b;
    case "<=":
      return a <= b;
    case ">":
      return a > b;
    case ">=":
      return a >= b;
    default:
      return a === b;
  }
}

function haystack(o: DemoOrder): string {
  return [
    o.name,
    String(o.number),
    o.customer ? `${o.customer.first} ${o.customer.last}` : "",
    o.email ?? "",
    ...o.lines.flatMap((l) => [l.title, l.variantTitle ?? "", l.sku ?? ""]),
    ...o.tags,
    o.address?.country ?? "",
    o.address?.city ?? "",
  ]
    .join(" ")
    .toLowerCase();
}

function matchTerm(o: DemoOrder, t: Term): boolean | null {
  const vals = t.values.map((v) => v.toLowerCase());
  const any = (pred: (v: string) => boolean) => vals.some(pred);
  switch (t.field) {
    case null: {
      const v = vals[0].replace(/^#/, "");
      return v ? haystack(o).includes(v) : true;
    }
    case "status":
      return any((v) =>
        v === "open" ? !o.closed && !o.cancelledAt : v === "closed" ? o.closed : v === "cancelled" ? o.cancelledAt != null : v === "not_closed" ? !o.closed : v === "any",
      );
    case "financial_status":
      return any((v) => (v === "unpaid" ? UNPAID.includes(o.financial ?? "") : (o.financial ?? "").toLowerCase() === v));
    case "fulfillment_status":
      return any((v) => (FULFILLMENT_MAP[v] ?? []).includes(o.fulfillment));
    case "return_status":
      return any((v) => o.returnStatus.toLowerCase() === v);
    case "delivery_method":
      return any((v) => o.deliveryMethod === v);
    case "source_name":
    case "channel":
      return any((v) => o.sourceName.toLowerCase() === v);
    case "risk_level":
      return any((v) => o.risk.toLowerCase() === v);
    case "chargeback_status":
      return any((v) => (o.chargeback ?? "").toLowerCase() === v);
    case "tag":
      return any((v) => o.tags.some((tag) => tag.toLowerCase() === v));
    case "tag_not":
      return !any((v) => o.tags.some((tag) => tag.toLowerCase() === v));
    case "test":
      return o.test === (vals[0] === "true");
    case "name":
      return any((v) => o.name.toLowerCase() === v || o.name.slice(1) === v);
    case "email":
      return any((v) => (o.email ?? "") === v);
    case "sku":
      return any((v) => o.lines.some((l) => (l.sku ?? "").toLowerCase() === v));
    case "gateway":
      return any((v) => o.gatewayKey.toLowerCase() === v || o.gatewayName.toLowerCase().includes(v));
    case "discount_code":
      return any((v) => o.discountCodes.some((c) => c.toLowerCase() === v));
    case "customer_id":
      return any((v) => o.customer?.id === v);
    case "id":
      // a list (`id:A,B`, from an id group) matches any of its ids
      return t.cmp ? compare(Number(o.legacyId), t.cmp, Number(vals[0])) : vals.includes(o.legacyId);
    case "current_total_price":
      return compare(o.currentTotal, t.cmp, Number(vals[0]));
    case "created_at":
    case "processed_at":
    case "updated_at": {
      const at = t.field === "updated_at" ? o.updatedAt : o.createdAt;
      const bound = Date.parse(t.values[0]);
      if (!Number.isFinite(bound)) return false;
      return compare(at, t.cmp || ">=", bound);
    }
    default:
      return null; // unknown field → term ignored (Shopify drops it)
  }
}

function filterOrders(orders: DemoOrder[], query: unknown): DemoOrder[] {
  if (typeof query !== "string" || !query.trim()) return orders;
  const terms = parseSearch(query);
  return orders.filter((o) =>
    terms.every((t) => {
      const res = matchTerm(o, t);
      if (res == null) return true;
      return t.neg ? !res : res;
    }),
  );
}

/** Compare optional strings with empty values last (ICU sorts symbols like "~" before letters). */
function byText(a: string | null | undefined, b: string | null | undefined): number {
  if (!a || !b) return a ? -1 : b ? 1 : 0;
  return a.localeCompare(b);
}
const customerName = (o: DemoOrder) => (o.customer ? `${o.customer.first} ${o.customer.last}` : null);

const SORTERS: Record<string, (a: DemoOrder, b: DemoOrder) => number> = {
  CREATED_AT: (a, b) => a.createdAt - b.createdAt,
  PROCESSED_AT: (a, b) => a.createdAt - b.createdAt,
  UPDATED_AT: (a, b) => a.updatedAt - b.updatedAt,
  ORDER_NUMBER: (a, b) => a.number - b.number,
  ID: (a, b) => a.number - b.number,
  CUSTOMER_NAME: (a, b) => byText(customerName(a), customerName(b)),
  CURRENT_TOTAL_PRICE: (a, b) => a.currentTotal - b.currentTotal,
  TOTAL_PRICE: (a, b) => a.total - b.total,
  TOTAL_ITEMS_QUANTITY: (a, b) => a.lines.reduce((s, l) => s + l.currentQuantity, 0) - b.lines.reduce((s, l) => s + l.currentQuantity, 0),
  FINANCIAL_STATUS: (a, b) => (a.financial ?? "").localeCompare(b.financial ?? ""),
  FULFILLMENT_STATUS: (a, b) => a.fulfillment.localeCompare(b.fulfillment),
  DESTINATION: (a, b) => byText(a.address?.country, b.address?.country) || byText(a.address?.city, b.address?.city),
  RELEVANCE: (a, b) => b.number - a.number,
};

function sortOrders(orders: DemoOrder[], sortKey: unknown, reverse: unknown): DemoOrder[] {
  const cmp = SORTERS[typeof sortKey === "string" ? sortKey : "PROCESSED_AT"] ?? SORTERS.PROCESSED_AT;
  const sorted = [...orders].sort((a, b) => cmp(a, b) || a.number - b.number);
  return reverse === true ? sorted.reverse() : sorted;
}

const encodeCursor = (o: DemoOrder) => Buffer.from(`demo:${o.number}`).toString("base64url");
function decodeCursor(c: unknown): number | null {
  if (typeof c !== "string") return null;
  const m = /^demo:(\d+)$/.exec(Buffer.from(c, "base64url").toString());
  return m ? Number(m[1]) : null;
}

/* ------------------------------------------------------------------ response shapes */

const iso = (ms: number | null) => (ms == null ? null : new Date(ms).toISOString());
const bag = (n: number): { shopMoney: Money } => ({ shopMoney: { amount: str2(n), currencyCode: "USD" } });
const pbag = (n: number, o: DemoOrder) => ({
  shopMoney: { amount: str2(n), currencyCode: "USD" },
  presentmentMoney: { amount: str2(n * o.presentmentRate), currencyCode: o.presentmentCurrency },
});

function listNode(o: DemoOrder, withCustomer: boolean) {
  const node: Record<string, unknown> = {
    id: `gid://shopify/Order/${o.legacyId}`,
    legacyResourceId: o.legacyId,
    name: o.name,
    createdAt: iso(o.createdAt),
    cancelledAt: iso(o.cancelledAt),
    closed: o.closed,
    test: o.test,
    displayFinancialStatus: o.financial,
    displayFulfillmentStatus: o.fulfillment,
    returnStatus: o.returnStatus,
    currentTotalPriceSet: bag(o.currentTotal),
    currentSubtotalLineItemsQuantity: o.lines.reduce((s, l) => s + l.currentQuantity, 0),
    tags: o.tags,
    sourceName: o.sourceName,
    attribution: { displayName: o.channelName },
    shippingLine: o.shippingTitle ? { title: o.shippingTitle } : null,
    fulfillments: o.fulfillments.slice(0, 3).map((f) => ({ displayStatus: f.displayStatus })),
  };
  if (withCustomer) node.customer = o.customer ? { displayName: `${o.customer.first} ${o.customer.last}` } : null;
  return node;
}

function detailNode(o: DemoOrder, all: DemoOrder[], withCustomer: boolean) {
  const node: Record<string, unknown> = {
    id: `gid://shopify/Order/${o.legacyId}`,
    legacyResourceId: o.legacyId,
    name: o.name,
    createdAt: iso(o.createdAt),
    processedAt: iso(o.createdAt),
    cancelledAt: iso(o.cancelledAt),
    cancelReason: o.cancelReason,
    closed: o.closed,
    closedAt: iso(o.closedAt),
    test: o.test,
    note: o.note,
    tags: o.tags,
    email: o.email,
    phone: o.phone,
    presentmentCurrencyCode: o.presentmentCurrency,
    taxesIncluded: false,
    displayFinancialStatus: o.financial,
    displayFulfillmentStatus: o.fulfillment,
    returnStatus: o.returnStatus,
    sourceName: o.sourceName,
    app: { name: o.appName },
    attribution: { displayName: o.channelName },
    shippingAddress: o.deliveryMethod === "shipping" || o.deliveryMethod === "local" ? o.address : null,
    billingAddress: o.address,
    customAttributes: o.attributes,
    paymentGatewayNames: [o.gatewayKey],
    discountCodes: o.discountCodes,
    shippingLine: o.shippingTitle ? { title: o.shippingTitle } : null,
    currentSubtotalLineItemsQuantity: o.lines.reduce((s, l) => s + l.currentQuantity, 0),
    currentSubtotalPriceSet: bag(o.lines.reduce((s, l) => s + l.discountedUnit * l.currentQuantity, 0)),
    currentTotalDiscountsSet: bag(o.currentTotal === 0 ? 0 : o.discount),
    currentShippingPriceSet: bag(o.currentTotal === 0 ? 0 : o.shipping),
    currentTotalTaxSet: bag(o.currentTotal === 0 ? 0 : o.tax),
    currentTotalDutiesSet: null,
    currentTotalAdditionalFeesSet: null,
    currentTotalPriceSet: pbag(o.currentTotal, o),
    totalReceivedSet: bag(o.received),
    totalRefundedSet: bag(o.refunded),
    netPaymentSet: bag(o.received - o.refunded),
    totalOutstandingSet: bag(o.outstanding),
    lineItems: {
      pageInfo: { hasNextPage: false },
      nodes: o.lines.map((l) => ({
        id: l.id,
        name: l.variantTitle ? `${l.title} - ${l.variantTitle}` : l.title,
        title: l.title,
        variantTitle: l.variantTitle,
        sku: l.sku,
        quantity: l.quantity,
        currentQuantity: l.currentQuantity,
        image: null,
        product: { legacyResourceId: String(PRODUCT_ID_BASE + l.product) },
        originalUnitPriceSet: bag(l.unit),
        discountedUnitPriceAfterAllDiscountsSet: bag(l.discountedUnit),
        discountedTotalSet: bag(l.discountedUnit * l.quantity),
      })),
    },
    transactions: o.transactions.map((t) => ({
      id: t.id,
      kind: t.kind,
      status: t.status,
      gateway: t.gateway,
      formattedGateway: t.formattedGateway,
      test: t.test,
      processedAt: iso(t.at),
      createdAt: iso(t.at),
      errorCode: t.errorCode,
      amountSet: pbag(t.amount, o),
      paymentDetails: t.details,
    })),
    fulfillments: o.fulfillments.map((f) => ({
      id: f.id,
      name: f.name,
      status: f.status,
      displayStatus: f.displayStatus,
      createdAt: iso(f.createdAt),
      deliveredAt: iso(f.deliveredAt),
      estimatedDeliveryAt: f.deliveredAt ? null : iso(f.eta),
      totalQuantity: f.qty,
      trackingInfo: f.tracking,
    })),
    risk: {
      recommendation: o.recommendation,
      assessments: o.risk === "PENDING" ? [] : [{ riskLevel: o.risk, provider: { title: "Shopify" } }],
    },
  };
  if (withCustomer) {
    node.customer = o.customer
      ? {
          id: `gid://shopify/Customer/${o.customer.id}`,
          displayName: `${o.customer.first} ${o.customer.last}`,
          numberOfOrders: String(all.filter((x) => x.customer?.id === o.customer!.id).length),
          defaultEmailAddress: { emailAddress: o.customer.email },
          defaultPhoneNumber: { phoneNumber: o.customer.phone },
        }
      : null;
  }
  return node;
}

/* ------------------------------------------------------------------ handlers */

/** `ordersCount(query:, limit: null)` of a search: Shopify caps the count at 10 000 (AT_LEAST above). */
function ordersCount(all: DemoOrder[], query: unknown): { count: number; precision: "EXACT" | "AT_LEAST" } {
  const n = filterOrders(all, query).length;
  const limit = 10_000;
  return { count: Math.min(n, limit), precision: n > limit ? "AT_LEAST" : "EXACT" };
}

export const ordersHandlers: DemoHandlers = {
  OrdersList: (v) => {
    const orders = sortOrders(filterOrders(dataset(), v.query), v.sortKey, v.reverse);
    const indexOf = (c: unknown) => {
      const n = decodeCursor(c);
      return n == null ? -1 : orders.findIndex((o) => o.number === n);
    };
    let start: number;
    let end: number;
    if (typeof v.last === "number") {
      const bi = indexOf(v.before);
      end = bi >= 0 ? bi : orders.length;
      start = Math.max(0, end - v.last);
    } else {
      const size = typeof v.first === "number" ? v.first : 50;
      const ai = indexOf(v.after);
      start = ai >= 0 ? ai + 1 : 0;
      end = Math.min(orders.length, start + size);
    }
    const page = orders.slice(start, end);
    return {
      orders: {
        pageInfo: {
          hasNextPage: end < orders.length,
          hasPreviousPage: start > 0,
          startCursor: page[0] ? encodeCursor(page[0]) : null,
          endCursor: page.length ? encodeCursor(page[page.length - 1]) : null,
        },
        nodes: page.map((o) => listNode(o, v.withCustomer !== false)),
      },
    };
  },
  OrdersCount: (v) => ({ ordersCount: ordersCount(dataset(), v.query) }),
  ProductDetail: (v) => {
    const id = typeof v.id === "string" ? Number(v.id.slice(v.id.lastIndexOf("/") + 1)) : NaN;
    const p = PRODUCTS[id - PRODUCT_ID_BASE];
    if (!p) return { product: null };
    const variants = p.variants.map((name, i) => ({
      id: `gid://shopify/ProductVariant/${id * 100 + i}`,
      legacyResourceId: String(id * 100 + i),
      title: name ?? "Default Title",
      sku: name ? `${p.sku}-${name.replace(/[^A-Za-z0-9]+/g, "").toUpperCase().slice(0, 6)}` : p.sku,
      barcode: null,
      price: str2(p.price),
      compareAtPrice: null,
      inventoryQuantity: (id * 7 + i * 13) % 40,
      availableForSale: true,
      selectedOptions: name ? [{ name: "Option", value: name }] : [{ name: "Title", value: "Default Title" }],
      image: null,
      inventoryItem: { tracked: true },
    }));
    return {
      product: {
        id: `gid://shopify/Product/${id}`,
        legacyResourceId: String(id),
        title: p.title,
        handle: p.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""),
        status: "ACTIVE",
        vendor: "Demo Store",
        productType: null,
        tags: [],
        createdAt: "2025-01-15T10:00:00Z",
        updatedAt: "2026-10-01T10:00:00Z",
        publishedAt: "2025-01-15T10:00:00Z",
        descriptionHtml: `<p>${p.title} — a fictional product of the demo store.</p>`,
        onlineStoreUrl: null,
        totalInventory: variants.reduce((a, x) => a + x.inventoryQuantity, 0),
        tracksInventory: true,
        hasOnlyDefaultVariant: p.variants.length === 1 && p.variants[0] === null,
        category: null,
        priceRangeV2: { minVariantPrice: { amount: str2(p.price), currencyCode: "USD" }, maxVariantPrice: { amount: str2(p.price), currencyCode: "USD" } },
        options: p.variants[0] === null ? [{ name: "Title", optionValues: [{ name: "Default Title" }] }] : [{ name: "Option", optionValues: p.variants.map((x) => ({ name: x })) }],
        media: { nodes: [] },
        collections: { nodes: [] },
        seo: { title: null, description: null },
        variantsCount: { count: variants.length },
        variants: { nodes: variants },
      },
    };
  },
  OrderDetail: (v) => {
    const id = typeof v.id === "string" ? v.id.slice(v.id.lastIndexOf("/") + 1) : "";
    const all = dataset();
    const o = all.find((x) => x.legacyId === id);
    return { order: o ? detailNode(o, all, v.withCustomer !== false) : null };
  },
  /** Every matching order's id, newest first (listOrderIds: the due sort), paged by `after`. */
  OrderIds: (v) => {
    const orders = sortOrders(filterOrders(dataset(), v.query), "ID", true);
    const n = decodeCursor(v.after);
    const start = n == null ? 0 : orders.findIndex((o) => o.number === n) + 1;
    const size = typeof v.first === "number" ? v.first : 250;
    const page = orders.slice(start, start + size);
    return {
      orders: {
        pageInfo: { hasNextPage: start + size < orders.length, endCursor: page.length ? encodeCursor(page[page.length - 1]) : null },
        nodes: page.map((o) => ({ legacyResourceId: o.legacyId })),
      },
    };
  },
  /** Ids of the orders with an open dispute, one search per status (getOpenDisputes). */
  OpenOrderDisputes: (v) => {
    const first = typeof v.first === "number" ? v.first : 50;
    const all = dataset();
    const page = (query: unknown) => {
      const found = filterOrders(all, query);
      return { pageInfo: { hasNextPage: found.length > first }, nodes: found.slice(0, first).map((o) => ({ legacyResourceId: o.legacyId })) };
    };
    return { needsResponse: page(v.needsResponse), underReview: page(v.underReview) };
  },
  /**
   * One status of the disputes API with each evidence due date (getOpenDisputes with read_shopify_payments_disputes):
   * the orders with that open chargeback, due 20–27 days after the order (a fictional rule), at 23:00 UTC like the
   * real stores' — and not before today + 0–2 days, so today / tomorrow can have some. One page.
   */
  OpenDisputeDeadlines: (v) => {
    const status = typeof v.query === "string" ? (/^status:(\w+)$/.exec(v.query)?.[1] ?? "").toUpperCase() : "";
    const today = Math.floor(Date.now() / DAY);
    const nodes = dataset()
      .filter((o) => o.chargeback != null && o.chargeback === status)
      .map((o) => {
        const day = Math.max(Math.floor(o.createdAt / DAY) + 20 + (o.number % 8), today + (o.number % 3));
        return { evidenceDueBy: new Date(day * DAY + 23 * 3_600_000).toISOString(), order: { legacyResourceId: o.legacyId } };
      });
    return { disputes: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } };
  },
  /** `Order.disputes` (asked with read_shopify_payments_disputes, which the demo store lists). */
  OrderDisputes: (v) => {
    const id = typeof v.id === "string" ? v.id.slice(v.id.lastIndexOf("/") + 1) : "";
    const o = dataset().find((x) => x.legacyId === id);
    return { order: o ? { disputes: o.chargeback ? [{ status: o.chargeback, initiatedAs: "CHARGEBACK" }] : [] } : null };
  },
  /** One `id:<id> chargeback_status:<s>` search per alias (getOrderDisputes without the disputes scope). */
  OrderDisputeSearch: (v) => {
    const all = dataset();
    return Object.fromEntries(
      Object.entries(v).map(([alias, query]) => [alias, { nodes: filterOrders(all, query).slice(0, 1).map((o) => ({ id: `gid://shopify/Order/${o.legacyId}` })) }]),
    );
  },
  /** Count + oldest of the paid orders waiting too long for fulfillment (getStaleUnfulfilled). */
  StaleUnfulfilled: (v) => {
    const found = sortOrders(filterOrders(dataset(), v.query), "CREATED_AT", false);
    return {
      ordersCount: { count: found.length, precision: "EXACT" },
      orders: { nodes: found.slice(0, 1).map((o) => ({ createdAt: iso(o.createdAt) })) },
    };
  },
  /**
   * Home's "Cần xử lý" counts and the dispute rate (getStoreAttention, also read by the Analytics tile): each alias
   * counts the orders its search matches, exactly as OrdersCount / StaleUnfulfilled do for the lists the chips open.
   */
  StoreAttention: (v) => {
    const all = dataset();
    const oldestStale = sortOrders(filterOrders(all, v.stale), "CREATED_AT", false)[0];
    return {
      disputes: ordersCount(all, v.disputes),
      stale: ordersCount(all, v.stale),
      disputed: ordersCount(all, v.disputed),
      recent: ordersCount(all, v.recent),
      oldestStale: { nodes: oldestStale ? [{ createdAt: iso(oldestStale.createdAt) }] : [] },
    };
  },
};
