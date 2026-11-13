/**
 * Demo ShopifyQL engine — answers `shopifyqlQuery` for the DEMO store only (Shopify is never contacted).
 *
 * It parses a useful subset of ShopifyQL and aggregates deterministic synthetic records
 * (sessions → checkouts → orders → returns / fulfillments) generated per shop-local day from a seeded PRNG,
 * so every card, KPI and breakdown is internally consistent (sum of groups = total, ratios recomputed).
 *
 * Supported: FROM (sales, sessions, fulfillments, payments, fees; multi-fact), SHOW (AS aliases),
 * WHERE (=, !=, IN, NOT IN, IS [NOT] NULL, STARTS/ENDS WITH, CONTAINS; AND/OR), GROUP BY [TOP n],
 * TIMESERIES, SINCE/UNTIL/DURING (dates, datetimes, today/yesterday/now, -Nd/-Nw/…, startOf*()/endOf*(),
 * named ranges, bfcmYYYY), COMPARE TO (relative, named, absolute, functions, lists, TARGETS),
 * WITH TOTALS / PERCENT_CHANGE / CUMULATIVE_VALUES / *_ATTRIBUTION, HAVING, ORDER BY, LIMIT/OFFSET.
 *
 * Output mirrors the live 2026-10 API (validated 2026-11-13): generated column names and order,
 * display names, dynamicColumnMetadata, string values (PERCENT = fraction, percent_change = percent units),
 * HOUR/MINUTE timestamps as UTC instants, DAY/WEEK/MONTH as shop-local dates, TOP-N remainder row with
 * rowMetadata.topNRemainderColumnNames, empty GROUP BY → columns [] / rows [], parse errors with tableData null.
 * All data is synthetic.
 */

/* ------------------------------------------------------------------ public types */

type ColumnMeta = { type: string; aggregatedBy: string[]; comparisonReference: string | null; originalColumnName: string };
export type DemoQlColumn = {
  name: string;
  dataType: string;
  displayName: string;
  shortDisplayName: string | null;
  subType: string | null;
  columnOrigin: "REQUESTED" | "GENERATED";
  dynamicColumnMetadata: ColumnMeta | null;
};
export type DemoQlRowMetadata = {
  rawResourceIds: string[][];
  topNRemainderColumnNames: string[];
  nullCellTranslations: { columnName: string; displayText: string }[];
};
export type DemoQlResponse = {
  parseErrors: string[];
  parseWarnings: string[];
  analyticsTargets: never[];
  tableData: { columns: DemoQlColumn[]; rows: Record<string, string | null>[]; rowMetadata: DemoQlRowMetadata[] } | null;
};

class QlError extends Error {}

/** Run one ShopifyQL query against the demo dataset. `nowMs` is injectable for tests. */
export function demoShopifyql(query: string, nowMs: number = Date.now()): DemoQlResponse {
  try {
    return execute(query, nowMs);
  } catch (e) {
    if (e instanceof QlError) return { parseErrors: [e.message], parseWarnings: [], analyticsTargets: [], tableData: null };
    throw e;
  }
}

/* ------------------------------------------------------------------ time (shop timezone Asia/Ho_Chi_Minh, UTC+7, no DST) */

const OFF = 420 * 60_000;
const SEC = 1000;
const MIN = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const localDay = (t: number) => Math.floor((t + OFF) / DAY);
const dayStartUtc = (d: number) => d * DAY - OFF;
const ymdOfDay = (d: number) => new Date(d * DAY).toISOString().slice(0, 10);
const dayOfYmd = (s: string) => Math.floor(Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / DAY);
const fromLocal = (y: number, m: number, d: number, h = 0, mi = 0, s = 0) => Date.UTC(y, m, d, h, mi, s) - OFF;

function lparts(t: number) {
  const x = new Date(t + OFF);
  return {
    y: x.getUTCFullYear(),
    m: x.getUTCMonth(),
    d: x.getUTCDate(),
    h: x.getUTCHours(),
    mi: x.getUTCMinutes(),
    s: x.getUTCSeconds(),
    dow: (x.getUTCDay() + 6) % 7, // 0 = Monday
  };
}

function addMonths(t: number, n: number): number {
  const p = lparts(t);
  const last = new Date(Date.UTC(p.y, p.m + n + 1, 0)).getUTCDate();
  return fromLocal(p.y, p.m + n, Math.min(p.d, last), p.h, p.mi, p.s) + (t % SEC);
}

type Unit = "second" | "minute" | "hour" | "day" | "week" | "month" | "quarter" | "year";
type TsUnit = Unit | "hour_of_day" | "day_of_week" | "week_of_year" | "month_of_year";
const UNITS: readonly Unit[] = ["second", "minute", "hour", "day", "week", "month", "quarter", "year"];
const TS_UNITS: readonly TsUnit[] = [...UNITS, "hour_of_day", "day_of_week", "week_of_year", "month_of_year"];
const TS_TYPES: Record<TsUnit, string> = {
  second: "SECOND_TIMESTAMP",
  minute: "MINUTE_TIMESTAMP",
  hour: "HOUR_TIMESTAMP",
  day: "DAY_TIMESTAMP",
  week: "WEEK_TIMESTAMP",
  month: "MONTH_TIMESTAMP",
  quarter: "QUARTER_TIMESTAMP",
  year: "YEAR_TIMESTAMP",
  hour_of_day: "HOUR_OF_DAY",
  day_of_week: "DAY_OF_WEEK",
  week_of_year: "WEEK_OF_YEAR",
  month_of_year: "MONTH_OF_YEAR",
};
const isTsUnit = (s: string): s is TsUnit => (TS_UNITS as readonly string[]).includes(s);

function startOf(u: Unit, t: number): number {
  switch (u) {
    case "second":
      return Math.floor(t / SEC) * SEC;
    case "minute":
      return Math.floor(t / MIN) * MIN;
    case "hour":
      return Math.floor((t + OFF) / HOUR) * HOUR - OFF;
    case "day":
      return dayStartUtc(localDay(t));
    case "week": {
      const p = lparts(t);
      return fromLocal(p.y, p.m, p.d - p.dow);
    }
    case "month": {
      const p = lparts(t);
      return fromLocal(p.y, p.m, 1);
    }
    case "quarter": {
      const p = lparts(t);
      return fromLocal(p.y, p.m - (p.m % 3), 1);
    }
    case "year":
      return fromLocal(lparts(t).y, 0, 1);
  }
}

/** Start of the next bucket (`t` must be a bucket start). */
function nextOf(u: Unit, t: number, dir = 1): number {
  switch (u) {
    case "second":
      return t + dir * SEC;
    case "minute":
      return t + dir * MIN;
    case "hour":
      return t + dir * HOUR;
    case "day":
      return t + dir * DAY;
    case "week":
      return t + dir * 7 * DAY;
    case "month":
      return addMonths(t, dir);
    case "quarter":
      return addMonths(t, 3 * dir);
    case "year":
      return addMonths(t, 12 * dir);
  }
}

const isoInstant = (t: number) => new Date(t).toISOString().replace(/\.\d{3}Z$/, "Z");

function weekOfYear(t: number): number {
  const p = lparts(t);
  const jan1 = fromLocal(p.y, 0, 1);
  return Math.floor((localDay(t) - localDay(jan1) + lparts(jan1).dow) / 7) + 1;
}

function bucketKey(u: TsUnit, t: number): string {
  switch (u) {
    case "second":
    case "minute":
    case "hour":
      return isoInstant(startOf(u, t));
    case "day":
    case "week":
    case "month":
    case "quarter":
    case "year":
      return ymdOfDay(localDay(startOf(u, t)));
    case "hour_of_day":
      return String(lparts(t).h);
    case "day_of_week":
      return String(lparts(t).dow);
    case "month_of_year":
      return String(lparts(t).m + 1);
    case "week_of_year":
      return String(weekOfYear(t));
  }
}

const MAX_BUCKETS = 5000;

function bucketList(u: TsUnit, start: number, end: number): string[] {
  const seq = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => String(from + i));
  if (u === "hour_of_day") return seq(0, 23);
  if (u === "day_of_week") return seq(0, 6);
  if (u === "month_of_year") return seq(1, 12);
  if (u === "week_of_year") return seq(1, 53);
  const out: string[] = [];
  for (let b = startOf(u, start); b < end && out.length < MAX_BUCKETS; b = nextOf(u, b)) out.push(bucketKey(u, b));
  return out;
}

/* ------------------------------------------------------------------ date expressions */

type Range = { start: number; end: number };

function parseOffset(expr: string, now: number): number | null {
  const m = /^([-+]?)(\d+)(min|s|h|d|w|m|q|y)$/.exec(expr.trim().toLowerCase());
  if (!m) return null;
  const n = (m[1] === "-" ? -1 : 1) * Number(m[2]);
  const today = dayStartUtc(localDay(now));
  switch (m[3]) {
    case "s":
      return now + n * SEC;
    case "min":
      return now + n * MIN;
    case "h":
      return now + n * HOUR;
    case "d":
      return today + n * DAY;
    case "w":
      return today + n * 7 * DAY;
    case "m":
      return addMonths(today, n);
    case "q":
      return addMonths(today, 3 * n);
    default:
      return addMonths(today, 12 * n);
  }
}

/** Resolve a SINCE (inclusive start) or UNTIL (exclusive end) operand to an instant. */
function resolvePoint(expr: string, kind: "since" | "until", now: number): number | null {
  const e = expr.trim();
  const today = dayStartUtc(localDay(now));
  let m: RegExpExecArray | null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(e)) {
    const d = dayOfYmd(e);
    return kind === "since" ? dayStartUtc(d) : dayStartUtc(d + 1);
  }
  if ((m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(e))) {
    const t = fromLocal(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
    return kind === "since" ? t : t + SEC;
  }
  const lower = e.toLowerCase();
  if (lower === "today") return kind === "since" ? today : today + DAY;
  if (lower === "yesterday") return kind === "since" ? today - DAY : today;
  if (lower === "now") return now;
  const off = parseOffset(lower, now);
  if (off != null) return off;
  if ((m = /^(start|end)of(minute|hour|day|week|month|quarter|year)\(\s*([-+]?\d+\s*(?:min|s|h|d|w|m|q|y))?\s*\)$/i.exec(e))) {
    const base = m[3] ? parseOffset(m[3].replace(/\s+/g, ""), now) : now;
    if (base == null) return null;
    const u = m[2].toLowerCase() as Unit;
    const s = startOf(u, base);
    return m[1].toLowerCase() === "start" ? s : nextOf(u, s);
  }
  return null;
}

function thanksgivingDay(year: number): number {
  const nov1 = Date.UTC(year, 10, 1) / DAY;
  const dow = (new Date(nov1 * DAY).getUTCDay() + 6) % 7;
  return nov1 + ((3 - dow + 7) % 7) + 21; // 4th Thursday
}

function namedRange(name: string, now: number): Range | null {
  const n = name.trim().toLowerCase();
  const period = (u: Unit, back: number): Range => {
    let s = startOf(u, now);
    for (let i = 0; i < back; i++) s = nextOf(u, s, -1);
    return { start: s, end: nextOf(u, s) };
  };
  switch (n) {
    case "today":
      return period("day", 0);
    case "yesterday":
      return period("day", 1);
    case "this_week":
      return period("week", 0);
    case "last_week":
      return period("week", 1);
    case "this_month":
      return period("month", 0);
    case "last_month":
      return period("month", 1);
    case "this_quarter":
      return period("quarter", 0);
    case "last_quarter":
      return period("quarter", 1);
    case "this_year":
      return period("year", 0);
    case "last_year":
      return period("year", 1);
    case "this_weekend":
    case "last_weekend": {
      const w = startOf("week", now) - (n === "last_weekend" ? 7 * DAY : 0);
      return { start: w + 5 * DAY, end: w + 7 * DAY };
    }
  }
  const bf = /^bfcm(\d{4})$/.exec(n);
  if (bf) {
    const d = thanksgivingDay(+bf[1]) + 1;
    return { start: dayStartUtc(d), end: dayStartUtc(d + 4) };
  }
  return null;
}

const RELATIVE_REFS = [
  "previous_period",
  "previous_year",
  "previous_year_match_day_of_week",
  "previous_quarter",
  "previous_month",
  "previous_week",
  "previous_day",
  "previous_hour",
  "previous_minute",
  "previous_second",
] as const;

function shiftRange(r: Range, ref: string): Range {
  const by = (ms: number): Range => ({ start: r.start - ms, end: r.end - ms });
  const months = (n: number): Range => ({ start: addMonths(r.start, -n), end: addMonths(r.end, -n) });
  switch (ref) {
    case "previous_period": {
      if (r.start === startOf("day", r.start) && r.end > r.start) {
        const days = localDay(r.end - 1) - localDay(r.start) + 1;
        return by(days * DAY);
      }
      return by(r.end - r.start);
    }
    case "previous_year":
      return months(12);
    case "previous_year_match_day_of_week":
      return by(364 * DAY);
    case "previous_quarter":
      return months(3);
    case "previous_month":
      return months(1);
    case "previous_week":
      return by(7 * DAY);
    case "previous_day":
      return by(DAY);
    case "previous_hour":
      return by(HOUR);
    case "previous_minute":
      return by(MIN);
    default:
      return by(SEC);
  }
}

/* ------------------------------------------------------------------ synthetic store catalogue */

type Weighted = { w: number };
function cumulative<T extends Weighted>(items: readonly T[], weight: (x: T) => number = (x) => x.w): number[] {
  let acc = 0;
  return items.map((x) => (acc += weight(x)));
}
function pick(r: () => number, cum: number[]): number {
  const x = r() * cum[cum.length - 1];
  let i = 0;
  while (i < cum.length - 1 && cum[i] <= x) i++;
  return i;
}
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hash32(n: number): number {
  let h = (n ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}
const round2 = (n: number) => Math.round(n * 100) / 100;

const PRODUCTS = [
  { title: "Classic Cotton Tee", handle: "classic-cotton-tee", type: "T-Shirts", price: 24, w: 16, season: 0, variants: ["S", "M", "L", "XL"] },
  { title: "Everyday Hoodie", handle: "everyday-hoodie", type: "Hoodies", price: 68, w: 11, season: 1, variants: ["S", "M", "L", "XL"] },
  { title: "Merino Crew Socks (3-pack)", handle: "merino-crew-socks", type: "Accessories", price: 22, w: 10, season: 0, variants: ["S/M", "L/XL"] },
  { title: "Relaxed Chino Pants", handle: "relaxed-chino-pants", type: "Pants", price: 64, w: 9, season: 0, variants: ["30", "32", "34", "36"] },
  { title: "Linen Button-Down Shirt", handle: "linen-button-down-shirt", type: "Shirts", price: 58, w: 8, season: -1, variants: ["S", "M", "L"] },
  { title: "Canvas Tote Bag", handle: "canvas-tote-bag", type: "Bags", price: 28, w: 7, season: 0, variants: ["Natural", "Black"] },
  { title: "Knit Beanie", handle: "knit-beanie", type: "Accessories", price: 26, w: 6, season: 1, variants: ["Charcoal", "Rust", "Navy"] },
  { title: "Performance Running Shorts", handle: "performance-running-shorts", type: "Shorts", price: 42, w: 6, season: -1, variants: ["S", "M", "L"] },
  { title: "Waterproof Field Jacket", handle: "waterproof-field-jacket", type: "Outerwear", price: 165, w: 5, season: 1, variants: ["M", "L", "XL"] },
  { title: "Wool Blend Overshirt", handle: "wool-blend-overshirt", type: "Outerwear", price: 118, w: 5, season: 1, variants: ["S", "M", "L"] },
  { title: "Organic Denim Jacket", handle: "organic-denim-jacket", type: "Outerwear", price: 128, w: 4, season: 0, variants: ["S", "M", "L"] },
  { title: "Leather Belt", handle: "leather-belt", type: "Accessories", price: 45, w: 5, season: 0, variants: ["32", "34", "36"] },
  { title: "Silk Scarf", handle: "silk-scarf", type: "Accessories", price: 54, w: 3, season: 0, variants: ["Default Title"] },
  { title: "Gift Card", handle: "gift-card", type: "Gift Cards", price: 50, w: 2, season: 0, variants: ["$50"] },
] as const;
const VENDOR = "Demo Apparel Co.";

/** Per calendar month, product weights with seasonality (outerwear up in winter, shorts/linen down). */
const PRODUCT_CUM_BY_MONTH: number[][] = Array.from({ length: 12 }, (_, m) => {
  const winter = m >= 9 || m <= 1;
  return cumulative(PRODUCTS, (p) => p.w * (p.season === 1 ? (winter ? 1.9 : 0.6) : p.season === -1 ? (winter ? 0.35 : 1.5) : 1));
});

const COUNTRIES = [
  { name: "United States", code: "US", w: 36, tax: 0.07, regions: [["California", "Los Angeles"], ["New York", "New York"], ["Texas", "Austin"], ["Washington", "Seattle"], ["Florida", "Miami"]] },
  { name: "Vietnam", code: "VN", w: 20, tax: 0.08, regions: [["Ho Chi Minh City", "Ho Chi Minh City"], ["Hanoi", "Hanoi"], ["Da Nang", "Da Nang"]] },
  { name: "Canada", code: "CA", w: 9, tax: 0.13, regions: [["Ontario", "Toronto"], ["British Columbia", "Vancouver"], ["Quebec", "Montreal"]] },
  { name: "United Kingdom", code: "GB", w: 8, tax: 0.2, regions: [["England", "London"], ["Scotland", "Edinburgh"]] },
  { name: "Australia", code: "AU", w: 7, tax: 0.1, regions: [["New South Wales", "Sydney"], ["Victoria", "Melbourne"]] },
  { name: "Germany", code: "DE", w: 5, tax: 0.19, regions: [["Berlin", "Berlin"], ["Bavaria", "Munich"]] },
  { name: "Singapore", code: "SG", w: 5, tax: 0.09, regions: [["Singapore", "Singapore"]] },
  { name: "Japan", code: "JP", w: 4, tax: 0.1, regions: [["Tokyo", "Tokyo"], ["Osaka", "Osaka"]] },
  { name: "France", code: "FR", w: 3, tax: 0.2, regions: [["Île-de-France", "Paris"]] },
  { name: "Netherlands", code: "NL", w: 2, tax: 0.21, regions: [["North Holland", "Amsterdam"]] },
  { name: "India", code: "IN", w: 1, tax: 0, regions: [["Maharashtra", "Mumbai"]] },
] as const;
const COUNTRY_CUM = cumulative(COUNTRIES);
const VN = 1;

const DEVICES = [
  { name: "mobile", w: 64, conv: 0.82 },
  { name: "desktop", w: 33, conv: 1.45 },
  { name: "tablet", w: 3, conv: 1 },
] as const;
const DEVICE_CUM = cumulative(DEVICES);

/** Session / order referrers. Live values are lowercase for referrer_source, referrer_name, traffic_type. */
const REFERRERS = [
  { src: "direct", name: null, tt: "direct", mkt: null, w: 34, conv: 1.2 },
  { src: "search", name: "google", tt: "organic", mkt: "Google", w: 22, conv: 1.05 },
  { src: "search", name: "google", tt: "paid", mkt: "Google", w: 4, conv: 1.3 },
  { src: "search", name: "bing", tt: "organic", mkt: "Microsoft", w: 2.5, conv: 1 },
  { src: "search", name: "duckduckgo", tt: "organic", mkt: null, w: 1, conv: 1 },
  { src: "social", name: "instagram", tt: "organic", mkt: "Meta", w: 8, conv: 0.65 },
  { src: "social", name: "facebook", tt: "organic", mkt: "Meta", w: 7, conv: 0.6 },
  { src: "social", name: "facebook", tt: "paid", mkt: "Meta", w: 3, conv: 0.85 },
  { src: "social", name: "tiktok", tt: "organic", mkt: "TikTok", w: 5, conv: 0.45 },
  { src: "social", name: "pinterest", tt: "organic", mkt: "Pinterest", w: 2, conv: 0.7 },
  { src: "social", name: "youtube", tt: "organic", mkt: "Google", w: 1, conv: 0.5 },
  { src: "email", name: "shopify email", tt: "organic", mkt: "Shopify Email", w: 4, conv: 2.2 },
  { src: "unknown", name: null, tt: "unknown", mkt: null, w: 4, conv: 0.7 },
  { src: "unknown", name: "shopify", tt: "unknown", mkt: null, w: 1, conv: 0.7 },
] as const;
const REFERRER_CUM = cumulative(REFERRERS);
const REF_DIRECT = 0;
const REF_UNKNOWN = 12;
const REF_INSTAGRAM = 5;
const REF_FACEBOOK = 6;

const LANDINGS: { path: string; type: string; w: number; conv: number }[] = [
  { path: "/", type: "Homepage", w: 30, conv: 1 },
  { path: "/collections/all", type: "Collection", w: 8, conv: 1.1 },
  { path: "/collections/new-arrivals", type: "Collection", w: 7, conv: 1.15 },
  { path: "/collections/sale", type: "Collection", w: 5, conv: 1.3 },
  ...PRODUCTS.filter((p) => p.type !== "Gift Cards").map((p) => ({ path: `/products/${p.handle}`, type: "Product", w: p.w * 0.38, conv: 1.2 })),
  { path: "/pages/size-guide", type: "Custom Page", w: 2, conv: 0.8 },
  { path: "/pages/about-us", type: "Custom Page", w: 2, conv: 0.5 },
];
const LANDING_CUM = cumulative(LANDINGS);

const CHANNELS = ["Online Store", "Shop", "Facebook & Instagram", "Point of Sale", "Draft Orders"] as const;
const OTHER_CHANNEL_CUM = cumulative([{ w: 40 }, { w: 25 }, { w: 22 }, { w: 13 }]);
const CH_SHOP = 1;
const CH_SOCIAL = 2;
const CH_POS = 3;

const PAYMENTS = [
  { method: "Card", gateway: "Shopify Payments", sp: true, w: 68 },
  { method: "PayPal", gateway: "PayPal Express Checkout", sp: false, w: 18 },
  { method: "Klarna", gateway: "Shopify Payments", sp: true, w: 6 },
  { method: "Gift Card", gateway: "Gift Card", sp: false, w: 4 },
  { method: "Cash", gateway: "Cash", sp: false, w: 0 },
] as const;
const PAYMENT_CUM = cumulative(PAYMENTS);
const PM_CASH = 4;

const CODES = [
  { code: "WELCOME10", rate: 0.1, w: 5 },
  { code: "FALL15", rate: 0.15, w: 3 },
  { code: "VIP20", rate: 0.2, w: 1 },
  { code: "BFCM25", rate: 0.25, w: 0 },
] as const;
const CODE_CUM = cumulative(CODES);
const CODE_BFCM = 3;

const HOUR_CUM = cumulative(
  [0.6, 0.4, 0.3, 0.25, 0.25, 0.35, 0.6, 1, 1.4, 1.7, 1.8, 1.7, 1.6, 1.6, 1.5, 1.5, 1.5, 1.6, 1.8, 2.1, 2.3, 2.2, 1.7, 1.1].map((w) => ({ w })),
);
const MONTH_F = [0.84, 0.82, 0.92, 0.95, 1, 0.97, 0.94, 0.97, 1, 1.06, 1.24, 1.32];
const DOW_F = [0.95, 0.97, 1, 1.02, 1.06, 1.18, 1.12];
const OPEN_DAY = dayOfYmd("2024-01-01");
const ANCHOR_DAY = dayOfYmd("2026-01-01");

function isBfcm(d: number): boolean {
  const y = new Date(d * DAY).getUTCFullYear();
  const bf = thanksgivingDay(y) + 1;
  return d >= bf && d < bf + 4;
}

function dayVolume(d: number): number {
  if (d < OPEN_DAY) return 0;
  const x = new Date(d * DAY);
  const dow = (x.getUTCDay() + 6) % 7;
  const trend = Math.max(0.35, 1 + 0.28 * ((d - ANCHOR_DAY) / 365));
  let v = 118 * trend * MONTH_F[x.getUTCMonth()] * DOW_F[dow];
  if (isBfcm(d)) v *= 2.1;
  if (hash32(d * 31 + 7) % 23 === 0) v *= 1.55; // occasional campaign spike
  return v;
}

/* ------------------------------------------------------------------ records */

type SaleRow = {
  t: number;
  order: number | null; // null for return (reversal) rows
  cust: number;
  isNew: boolean;
  ch: number;
  prod: number;
  variant: number;
  ctry: number;
  reg: number;
  ref: number;
  code: number;
  pm: number;
  li: number;
  gross: number;
  disc: number;
  rev: number;
  ship: number;
  duty: number;
  fee: number;
  tax: number;
  qty: number;
  retQty: number;
  cogs: number;
};
type SessRow = {
  t: number;
  dev: number;
  ctry: number;
  reg: number;
  ref: number;
  lp: number;
  bot: boolean;
  cart: number;
  chk: number;
  done: number;
  vis: number;
  pv: number;
  dur: number;
};
type FulRow = { t: number; kind: 0 | 1 | 2; order: number; ch: number; ctry: number; hours: number };
type DayData = { sessions: SessRow[]; sales: SaleRow[]; ful: FulRow[] };

function poisson(r: () => number, lambda: number): number {
  const L = Math.exp(-lambda);
  let k = 0;
  let p = 1;
  do {
    k++;
    p *= r();
  } while (p > L && k < 200);
  return k - 1;
}

function makeOrder(r: () => number, d: number, seq: number, t: number, ch: number, ctry: number, reg: number, ref: number, out: DayData) {
  const order = d * 1000 + seq;
  const isNew = r() < 0.66;
  const cust = isNew ? 5_000_000 + order : 1 + Math.floor(r() * 700);
  const bfcm = isBfcm(d);
  const code = r() < (bfcm ? 0.6 : 0.22) ? (bfcm ? CODE_BFCM : pick(r, CODE_CUM)) : -1;
  const rate = code >= 0 ? CODES[code].rate : 0;
  const pm = ch === CH_POS ? (r() < 0.7 ? 0 : PM_CASH) : pick(r, PAYMENT_CUM);
  const lines = r() < 0.64 ? 1 : r() < 0.75 ? 2 : 3;
  const month = new Date(d * DAY).getUTCMonth();
  const chosen: number[] = [];
  for (let i = 0; i < lines * 3 && chosen.length < lines; i++) {
    const p = pick(r, PRODUCT_CUM_BY_MONTH[month]);
    if (!chosen.includes(p)) chosen.push(p);
  }
  const country = COUNTRIES[ctry];
  const intl = country.code !== "US" && country.code !== "VN";
  const items = chosen.map((prod) => {
    const qty = r() < 0.86 ? 1 : r() < 0.8 ? 2 : 3;
    const gross = PRODUCTS[prod].price * qty;
    return { prod, qty, gross, disc: -round2(gross * rate), variant: Math.floor(r() * PRODUCTS[prod].variants.length) };
  });
  const subtotal = items.reduce((s, x) => s + x.gross + x.disc, 0);
  const ship = ch === CH_POS || ch === 4 ? 0 : subtotal >= 75 ? 0 : 6.95;
  const duty = intl && r() < 0.35 ? round2(subtotal * 0.06) : 0;
  const fee = intl && r() < 0.15 ? 1.5 : 0;
  items.forEach((it, li) => {
    const lineNet = it.gross + it.disc;
    const lineTax = round2(lineNet * country.tax);
    const row: SaleRow = {
      t,
      order,
      cust,
      isNew,
      ch,
      prod: it.prod,
      variant: it.variant,
      ctry,
      reg,
      ref,
      code,
      pm,
      li,
      gross: it.gross,
      disc: it.disc,
      rev: 0,
      ship: li === 0 ? ship : 0,
      duty: li === 0 ? duty : 0,
      fee: li === 0 ? fee : 0,
      tax: lineTax + (li === 0 ? round2(ship * country.tax) : 0),
      qty: it.qty,
      retQty: 0,
      cogs: round2(PRODUCTS[it.prod].price * 0.42 * it.qty),
    };
    out.sales.push(row);
    if (PRODUCTS[it.prod].type !== "Gift Cards" && r() < 0.065) {
      out.sales.push({
        ...row,
        t: t + (5 + Math.floor(r() * 20)) * DAY + Math.floor(r() * 8) * HOUR,
        order: null,
        li: -1,
        gross: 0,
        disc: 0,
        rev: -lineNet,
        ship: 0,
        duty: 0,
        fee: 0,
        tax: -lineTax,
        qty: 0,
        retQty: it.qty,
        cogs: -row.cogs,
      });
    }
  });
  const tf = ch === CH_POS ? t : t + (3 + Math.floor(r() * 40)) * HOUR + Math.floor(r() * HOUR);
  out.ful.push({ t: tf, kind: 0, order, ch, ctry, hours: (tf - t) / HOUR });
  if (ch !== CH_POS) {
    const ts = tf + (2 + Math.floor(r() * 18)) * HOUR;
    const td = ts + (2 + Math.floor(r() * 5)) * DAY + Math.floor(r() * 10) * HOUR;
    out.ful.push({ t: ts, kind: 1, order, ch, ctry, hours: (ts - t) / HOUR });
    out.ful.push({ t: td, kind: 2, order, ch, ctry, hours: (td - t) / HOUR });
  }
}

function generateDay(d: number): DayData {
  const out: DayData = { sessions: [], sales: [], ful: [] };
  const vol = dayVolume(d);
  if (vol <= 0) return out;
  const r = mulberry32(hash32(d));
  const start = dayStartUtc(d);
  const bfcm = isBfcm(d);
  const humans = Math.round(vol * (0.85 + r() * 0.3));
  let seq = 0;
  for (let i = 0; i < humans; i++) {
    const t = start + pick(r, HOUR_CUM) * HOUR + Math.floor(r() * HOUR);
    const dev = pick(r, DEVICE_CUM);
    const ctry = pick(r, COUNTRY_CUM);
    const reg = Math.floor(r() * COUNTRIES[ctry].regions.length);
    const ref = pick(r, REFERRER_CUM);
    const lp = pick(r, LANDING_CUM);
    const p = 0.057 * DEVICES[dev].conv * REFERRERS[ref].conv * LANDINGS[lp].conv * (bfcm ? 1.35 : 1);
    const cart = r() < p ? 1 : 0;
    const chk = cart && r() < 0.53 ? 1 : 0;
    const done = chk && r() < 0.6 ? 1 : 0;
    const pv = cart ? 3 + Math.floor(r() * 8) : 1 + Math.floor(r() * r() * 6);
    out.sessions.push({
      t,
      dev,
      ctry,
      reg,
      ref,
      lp,
      bot: false,
      cart,
      chk,
      done,
      vis: r() < 0.72 ? d * 10_000 + i : 1_000_000 + Math.floor(r() * 4000),
      pv,
      dur: pv * (20 + Math.floor(r() * 70)),
    });
    if (done) makeOrder(r, d, seq++, Math.min(t + (2 + Math.floor(r() * 14)) * MIN, start + DAY - MIN), 0, ctry, reg, ref, out);
  }
  const bots = Math.round(humans * (0.35 + r() * 0.2));
  for (let i = 0; i < bots; i++) {
    const ctry = pick(r, COUNTRY_CUM);
    out.sessions.push({
      t: start + Math.floor(r() * DAY),
      dev: r() < 0.85 ? 1 : 0,
      ctry,
      reg: Math.floor(r() * COUNTRIES[ctry].regions.length),
      ref: r() < 0.7 ? REF_DIRECT : REF_UNKNOWN,
      lp: r() < 0.6 ? 0 : pick(r, LANDING_CUM),
      bot: true,
      cart: 0,
      chk: 0,
      done: 0,
      vis: 3_000_000 + d * 1000 + i,
      pv: 1,
      dur: 0,
    });
  }
  const extra = poisson(r, (vol / 118) * 0.45 * (bfcm ? 1.6 : 1));
  for (let i = 0; i < extra; i++) {
    const ch = 1 + pick(r, OTHER_CHANNEL_CUM);
    const t = start + pick(r, HOUR_CUM) * HOUR + Math.floor(r() * HOUR);
    const ctry = ch === CH_POS ? VN : pick(r, COUNTRY_CUM);
    const reg = ch === CH_POS ? 0 : Math.floor(r() * COUNTRIES[ctry].regions.length);
    const ref = ch === CH_SOCIAL ? (r() < 0.55 ? REF_INSTAGRAM : REF_FACEBOOK) : ch === CH_SHOP ? REF_UNKNOWN : REF_DIRECT;
    makeOrder(r, d, seq++, t, ch, ctry, reg, ref, out);
  }
  return out;
}

const dayCache = new Map<number, DayData>();
function dayData(d: number): DayData {
  const hit = dayCache.get(d);
  if (hit) {
    dayCache.delete(d);
    dayCache.set(d, hit);
    return hit;
  }
  const v = generateDay(d);
  dayCache.set(d, v);
  if (dayCache.size > 500) dayCache.delete(dayCache.keys().next().value as number);
  return v;
}

/* ------------------------------------------------------------------ schemas, dimensions, metrics */

type Row = SaleRow | SessRow | FulRow;
type Family = "sales" | "sessions" | "fulfillments";

/** Numeric accumulator fields and distinct-count sets. */
const NF = {
  gross: 0, disc: 1, rev: 2, ship: 3, duty: 4, fee: 5, tax: 6, qty: 7, retQty: 8, cogs: 9,
  payGross: 10, payRefund: 11, refundTx: 12, spFees: 13, fxFees: 14,
  sess: 15, cart: 16, chk: 17, done: 18, pv: 19, bounce: 20, dur: 21,
  hFul: 22, hDel: 23, hShip: 24, fastDel: 25,
} as const;
const NS = { orders: 0, ordersNew: 1, ordersRet: 2, cust: 3, custNew: 4, custRet: 5, vis: 6, ful: 7, shipped: 8, del: 9 } as const;
type Acc = { n: Float64Array; s: Set<number>[] };
const newAcc = (): Acc => ({ n: new Float64Array(26), s: Array.from({ length: 10 }, () => new Set<number>()) });
function mergeAcc(into: Acc, from: Acc) {
  for (let i = 0; i < into.n.length; i++) into.n[i] += from.n[i];
  from.s.forEach((set, i) => set.forEach((v) => into.s[i].add(v)));
}

function addSale(a: Acc, r: SaleRow) {
  const n = a.n;
  n[NF.gross] += r.gross;
  n[NF.disc] += r.disc;
  n[NF.rev] += r.rev;
  n[NF.ship] += r.ship;
  n[NF.duty] += r.duty;
  n[NF.fee] += r.fee;
  n[NF.tax] += r.tax;
  n[NF.qty] += r.qty;
  n[NF.retQty] += r.retQty;
  n[NF.cogs] += r.cogs;
  const amount = r.gross + r.disc + r.rev + r.ship + r.duty + r.fee + r.tax;
  const pay = PAYMENTS[r.pm];
  if (r.order != null) {
    n[NF.payGross] += amount;
    a.s[NS.orders].add(r.order);
    a.s[NS.cust].add(r.cust);
    if (r.isNew) {
      a.s[NS.ordersNew].add(r.order);
      a.s[NS.custNew].add(r.cust);
    } else {
      a.s[NS.ordersRet].add(r.order);
      a.s[NS.custRet].add(r.cust);
    }
    if (pay.sp) {
      n[NF.spFees] += amount * 0.029 + (r.li === 0 ? 0.3 : 0);
      if (COUNTRIES[r.ctry].code !== "US" && COUNTRIES[r.ctry].code !== "VN") n[NF.fxFees] += amount * 0.015;
    }
  } else {
    n[NF.payRefund] += amount;
    n[NF.refundTx] += 1;
  }
}
function addSession(a: Acc, r: SessRow) {
  const n = a.n;
  n[NF.sess] += 1;
  n[NF.cart] += r.cart;
  n[NF.chk] += r.chk;
  n[NF.done] += r.done;
  n[NF.pv] += r.pv;
  n[NF.bounce] += r.pv === 1 ? 1 : 0;
  n[NF.dur] += r.dur;
  a.s[NS.vis].add(r.vis);
}
function addFulfillment(a: Acc, r: FulRow) {
  if (r.kind === 0) {
    a.s[NS.ful].add(r.order);
    a.n[NF.hFul] += r.hours;
  } else if (r.kind === 1) {
    a.s[NS.shipped].add(r.order);
    a.n[NF.hShip] += r.hours;
  } else {
    a.s[NS.del].add(r.order);
    a.n[NF.hDel] += r.hours;
    if (r.hours <= 5 * 24) a.n[NF.fastDel] += 1;
  }
}

type DimFn = (r: Row) => string | null;
const saleDim = (f: (r: SaleRow) => string | null): DimFn => (r) => f(r as SaleRow);
const sessDim = (f: (r: SessRow) => string | null): DimFn => (r) => f(r as SessRow);
const fulDim = (f: (r: FulRow) => string | null): DimFn => (r) => f(r as FulRow);

const SALES_DIMS: Record<string, DimFn> = {
  sales_channel: saleDim((r) => CHANNELS[r.ch]),
  product_title: saleDim((r) => PRODUCTS[r.prod].title),
  product_type: saleDim((r) => PRODUCTS[r.prod].type),
  product_vendor: saleDim(() => VENDOR),
  product_variant_title: saleDim((r) => PRODUCTS[r.prod].variants[r.variant]),
  billing_country: saleDim((r) => COUNTRIES[r.ctry].name),
  shipping_country: saleDim((r) => (r.ch === CH_POS ? null : COUNTRIES[r.ctry].name)),
  shipping_region: saleDim((r) => (r.ch === CH_POS ? null : COUNTRIES[r.ctry].regions[r.reg][0])),
  shipping_city: saleDim((r) => (r.ch === CH_POS ? null : COUNTRIES[r.ctry].regions[r.reg][1])),
  order_referrer_source: saleDim((r) => REFERRERS[r.ref].src),
  order_referrer_name: saleDim((r) => REFERRERS[r.ref].name),
  referring_channel: saleDim((r) => REFERRERS[r.ref].src),
  traffic_type: saleDim((r) => REFERRERS[r.ref].tt),
  marketing_channel: saleDim((r) => REFERRERS[r.ref].mkt),
  new_or_returning_customer: saleDim((r) => (r.isNew ? "New" : "Returning")),
  discount_code: saleDim((r) => (r.code >= 0 ? CODES[r.code].code : null)),
  payment_method: saleDim((r) => PAYMENTS[r.pm].method),
};
const PAYMENT_DIMS: Record<string, DimFn> = {
  sales_channel: SALES_DIMS.sales_channel,
  payment_method: SALES_DIMS.payment_method,
  payment_gateway: saleDim((r) => PAYMENTS[r.pm].gateway),
  transaction_kind: saleDim((r) => (r.order == null ? "refund" : "sale")),
  billing_country: SALES_DIMS.billing_country,
};
const SESSION_DIMS: Record<string, DimFn> = {
  session_device_type: sessDim((r) => DEVICES[r.dev].name),
  session_country: sessDim((r) => COUNTRIES[r.ctry].name),
  session_country_code: sessDim((r) => COUNTRIES[r.ctry].code),
  session_region: sessDim((r) => COUNTRIES[r.ctry].regions[r.reg][0]),
  session_city: sessDim((r) => COUNTRIES[r.ctry].regions[r.reg][1]),
  referrer_source: sessDim((r) => REFERRERS[r.ref].src),
  referrer_name: sessDim((r) => REFERRERS[r.ref].name),
  referring_channel: sessDim((r) => REFERRERS[r.ref].src),
  traffic_type: sessDim((r) => REFERRERS[r.ref].tt),
  marketing_channel: sessDim((r) => REFERRERS[r.ref].mkt),
  landing_page_path: sessDim((r) => LANDINGS[r.lp].path),
  landing_page_type: sessDim((r) => LANDINGS[r.lp].type),
  human_or_bot_session: sessDim((r) => (r.bot ? "bot" : "human")),
};
const FUL_DIMS: Record<string, DimFn> = {
  sales_channel: fulDim((r) => CHANNELS[r.ch]),
  shipping_country: fulDim((r) => COUNTRIES[r.ctry].name),
};

type MetricDef = { type: string; display: string; get: (a: Acc) => number | null };
const div = (a: number, b: number) => (b === 0 ? null : a / b);
const nv = (a: Acc, f: number) => a.n[f];
const sv = (a: Acc, f: number) => a.s[f].size;
const netSales = (a: Acc) => nv(a, NF.gross) + nv(a, NF.disc) + nv(a, NF.rev);
const totalSales = (a: Acc) => netSales(a) + nv(a, NF.ship) + nv(a, NF.duty) + nv(a, NF.fee) + nv(a, NF.tax);

const SALES_METRICS: Record<string, MetricDef> = {
  gross_sales: { type: "MONEY", display: "Gross sales", get: (a) => nv(a, NF.gross) },
  discounts: { type: "MONEY", display: "Discounts", get: (a) => nv(a, NF.disc) },
  sales_reversals: { type: "MONEY", display: "Sales reversals", get: (a) => nv(a, NF.rev) },
  returns: { type: "MONEY", display: "Returns", get: (a) => nv(a, NF.rev) },
  net_sales: { type: "MONEY", display: "Net sales", get: netSales },
  shipping_charges: { type: "MONEY", display: "Shipping charges", get: (a) => nv(a, NF.ship) },
  duties: { type: "MONEY", display: "Duties", get: (a) => nv(a, NF.duty) },
  additional_fees: { type: "MONEY", display: "Additional fees", get: (a) => nv(a, NF.fee) },
  taxes: { type: "MONEY", display: "Taxes", get: (a) => nv(a, NF.tax) },
  total_sales: { type: "MONEY", display: "Total sales", get: totalSales },
  average_order_value: { type: "MONEY", display: "Average order value", get: (a) => div(nv(a, NF.gross) + nv(a, NF.disc), sv(a, NS.orders)) },
  cost_of_goods_sold: { type: "MONEY", display: "Cost of goods sold", get: (a) => nv(a, NF.cogs) },
  gross_profit: { type: "MONEY", display: "Gross profit", get: (a) => netSales(a) - nv(a, NF.cogs) },
  gross_margin: { type: "PERCENT", display: "Gross margin", get: (a) => div(netSales(a) - nv(a, NF.cogs), netSales(a)) },
  orders: { type: "INTEGER", display: "Orders", get: (a) => sv(a, NS.orders) },
  orders_first_time: { type: "INTEGER", display: "Orders first time", get: (a) => sv(a, NS.ordersNew) },
  orders_returning: { type: "INTEGER", display: "Orders returning", get: (a) => sv(a, NS.ordersRet) },
  quantity_ordered: { type: "INTEGER", display: "Quantity ordered", get: (a) => nv(a, NF.qty) },
  quantity_returned: { type: "INTEGER", display: "Quantity returned", get: (a) => nv(a, NF.retQty) },
  reversed_quantity: { type: "INTEGER", display: "Reversed quantity", get: (a) => nv(a, NF.retQty) },
  net_items_sold: { type: "INTEGER", display: "Net items sold", get: (a) => nv(a, NF.qty) - nv(a, NF.retQty) },
  quantity_ordered_per_order: { type: "INTEGER", display: "Quantity ordered per order", get: (a) => div(nv(a, NF.qty), sv(a, NS.orders)) },
  returned_quantity_rate: { type: "PERCENT", display: "Returned quantity rate", get: (a) => div(nv(a, NF.retQty), nv(a, NF.qty)) },
  customers: { type: "INTEGER", display: "Customers", get: (a) => sv(a, NS.cust) },
  new_customers: { type: "INTEGER", display: "New customers", get: (a) => sv(a, NS.custNew) },
  returning_customers: { type: "INTEGER", display: "Returning customers", get: (a) => sv(a, NS.custRet) },
  returning_customer_rate: { type: "PERCENT", display: "Returning customer rate", get: (a) => div(sv(a, NS.custRet), sv(a, NS.cust)) },
};
const PAYMENT_METRICS: Record<string, MetricDef> = {
  gross_payments: { type: "MONEY", display: "Gross payments", get: (a) => nv(a, NF.payGross) },
  refunded_payments: { type: "MONEY", display: "Refunded payments", get: (a) => nv(a, NF.payRefund) },
  net_payments: { type: "MONEY", display: "Net payments", get: (a) => nv(a, NF.payGross) + nv(a, NF.payRefund) },
  transactions: { type: "INTEGER", display: "Transactions", get: (a) => sv(a, NS.orders) + nv(a, NF.refundTx) },
  orders_with_transactions: { type: "INTEGER", display: "Orders with transactions", get: (a) => sv(a, NS.orders) },
};
const FEE_METRICS: Record<string, MetricDef> = {
  shopify_payments_processing_fees: { type: "MONEY", display: "Shopify Payments processing fees", get: (a) => nv(a, NF.spFees) },
  foreign_exchange_fees: { type: "MONEY", display: "Foreign exchange fees", get: (a) => nv(a, NF.fxFees) },
  managed_markets_fees: { type: "MONEY", display: "Managed Markets fees", get: () => 0 },
  international_fees: { type: "MONEY", display: "International fees", get: (a) => nv(a, NF.fxFees) },
};
const SESSION_METRICS: Record<string, MetricDef> = {
  sessions: { type: "INTEGER", display: "Sessions", get: (a) => nv(a, NF.sess) },
  online_store_visitors: { type: "INTEGER", display: "Online store visitors", get: (a) => sv(a, NS.vis) },
  sessions_with_cart_additions: { type: "INTEGER", display: "Sessions with cart additions", get: (a) => nv(a, NF.cart) },
  sessions_that_reached_checkout: { type: "INTEGER", display: "Sessions that reached checkout", get: (a) => nv(a, NF.chk) },
  sessions_that_completed_checkout: { type: "INTEGER", display: "Sessions that completed checkout", get: (a) => nv(a, NF.done) },
  conversion_rate: { type: "PERCENT", display: "Conversion rate", get: (a) => div(nv(a, NF.done), nv(a, NF.sess)) },
  added_to_cart_rate: { type: "PERCENT", display: "Added to cart rate", get: (a) => div(nv(a, NF.cart), nv(a, NF.sess)) },
  reached_checkout_rate: { type: "PERCENT", display: "Reached checkout rate", get: (a) => div(nv(a, NF.chk), nv(a, NF.sess)) },
  completed_checkout_rate: { type: "PERCENT", display: "Completed checkout rate", get: (a) => div(nv(a, NF.done), nv(a, NF.sess)) },
  checkout_conversion_rate: { type: "PERCENT", display: "Checkout conversion rate", get: (a) => div(nv(a, NF.done), nv(a, NF.chk)) },
  bounce_rate: { type: "PERCENT", display: "Bounce rate", get: (a) => div(nv(a, NF.bounce), nv(a, NF.sess)) },
  pageviews: { type: "INTEGER", display: "Pageviews", get: (a) => nv(a, NF.pv) },
  average_session_duration: { type: "SECOND_DURATION", display: "Average session duration", get: (a) => div(nv(a, NF.dur), nv(a, NF.sess)) },
};
const FUL_METRICS: Record<string, MetricDef> = {
  orders_fulfilled: { type: "INTEGER", display: "Orders fulfilled", get: (a) => sv(a, NS.ful) },
  orders_shipped: { type: "INTEGER", display: "Orders shipped", get: (a) => sv(a, NS.shipped) },
  orders_delivered: { type: "INTEGER", display: "Orders delivered", get: (a) => sv(a, NS.del) },
  orders_delivered_fast_rate: { type: "PERCENT", display: "Orders delivered fast rate", get: (a) => div(nv(a, NF.fastDel), sv(a, NS.del)) },
  median_hours_order_to_fulfillment: { type: "HOUR_DURATION", display: "Median hours order to fulfillment", get: (a) => div(nv(a, NF.hFul), sv(a, NS.ful)) },
  median_hours_order_to_shipping: { type: "HOUR_DURATION", display: "Median hours order to shipping", get: (a) => div(nv(a, NF.hShip), sv(a, NS.shipped)) },
  median_hours_order_to_delivery: { type: "HOUR_DURATION", display: "Median hours order to delivery", get: (a) => div(nv(a, NF.hDel), sv(a, NS.del)) },
};

type SchemaDef = { family: Family; metrics: Record<string, MetricDef>; dims: Record<string, DimFn>; add: (a: Acc, r: Row) => void };
const SCHEMAS: Record<string, SchemaDef> = {
  sales: { family: "sales", metrics: SALES_METRICS, dims: SALES_DIMS, add: (a, r) => addSale(a, r as SaleRow) },
  payments: { family: "sales", metrics: PAYMENT_METRICS, dims: PAYMENT_DIMS, add: (a, r) => addSale(a, r as SaleRow) },
  fees: { family: "sales", metrics: FEE_METRICS, dims: PAYMENT_DIMS, add: (a, r) => addSale(a, r as SaleRow) },
  sessions: { family: "sessions", metrics: SESSION_METRICS, dims: SESSION_DIMS, add: (a, r) => addSession(a, r as SessRow) },
  fulfillments: { family: "fulfillments", metrics: FUL_METRICS, dims: FUL_DIMS, add: (a, r) => addFulfillment(a, r as FulRow) },
};

/** Records of one family whose timestamp falls in [start, min(end, now)]. */
function recordsFor(family: Family, range: Range, now: number): Row[] {
  const end = Math.min(range.end, now + 1);
  if (end <= range.start) return [];
  const lookback = family === "sales" ? 26 : family === "fulfillments" ? 10 : 0;
  const firstDay = Math.max(OPEN_DAY, localDay(range.start) - lookback);
  const lastDay = Math.min(localDay(end - 1), localDay(now));
  const out: Row[] = [];
  for (let d = firstDay; d <= lastDay; d++) {
    const data = dayData(d);
    const list: Row[] = family === "sales" ? data.sales : family === "sessions" ? data.sessions : data.ful;
    for (const r of list) if (r.t >= range.start && r.t < end && r.t <= now) out.push(r);
  }
  return out;
}

/* ------------------------------------------------------------------ parsing */

const KW = /\b(FROM|SHOW|WHERE|GROUP\s+BY|TIMESERIES|WITH|HAVING|SINCE|UNTIL|DURING|COMPARE\s+TO|ORDER\s+BY|LIMIT|OFFSET|VISUALIZE)\b/gi;

function maskStrings(q: string): { masked: string; lits: string[] } {
  const lits: string[] = [];
  const masked = q.replace(/'((?:\\.|[^'\\])*)'/g, (_m, body: string) => {
    lits.push(body.replace(/\\(.)/g, "$1"));
    return `\u0001${lits.length - 1}\u0001`;
  });
  return { masked, lits };
}

function splitTop(text: string, sep: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  const tokens = text.split(/(\(|\))/);
  for (const tok of tokens) {
    if (tok === "(") depth++;
    if (tok === ")") depth--;
    if (depth === 0 && tok !== "(" && tok !== ")") {
      const parts = tok.split(sep);
      cur += parts[0];
      for (let i = 1; i < parts.length; i++) {
        out.push(cur);
        cur = parts[i];
      }
    } else cur += tok;
  }
  out.push(cur);
  return out.map((s) => s.trim()).filter(Boolean);
}

type Clauses = Map<string, string[]>;

function splitClauses(masked: string): Clauses {
  const found: { kw: string; idx: number; end: number }[] = [];
  for (const m of masked.matchAll(KW)) {
    const kw = m[1].toUpperCase().replace(/\s+/g, " ");
    const idx = m.index ?? 0;
    if (kw === "WITH" && /\b(STARTS|ENDS)\s*$/i.test(masked.slice(0, idx))) continue;
    if (kw === "UNTIL" && found.length && found[found.length - 1].kw === "COMPARE TO") continue;
    if (kw === "OFFSET" && !(found.length && found[found.length - 1].kw === "LIMIT")) continue;
    found.push({ kw, idx, end: idx + m[0].length });
  }
  if (!found.length || masked.slice(0, found[0].idx).trim()) throw new QlError("Syntax Error: Query must start with FROM");
  const clauses: Clauses = new Map();
  found.forEach((f, i) => {
    const text = masked.slice(f.end, i + 1 < found.length ? found[i + 1].idx : masked.length).trim();
    clauses.set(f.kw, [...(clauses.get(f.kw) ?? []), text]);
  });
  return clauses;
}

type Cond = { dim: string; test: (v: string | null) => boolean };

function parseWhere(text: string, lits: string[]): Cond[][] {
  const lit = (tok: string): string => {
    const m = /^\u0001(\d+)\u0001$/.exec(tok.trim());
    if (!m) throw new QlError(`Syntax Error: Expected a string literal near '${tok.trim()}'`);
    return lits[+m[1]];
  };
  const lc = (s: string | null) => (s == null ? null : s.toLowerCase());
  return splitTop(text, /\s+OR\s+/i).map((group) => {
    let g = group.trim();
    while (g.startsWith("(") && g.endsWith(")")) g = g.slice(1, -1).trim();
    return splitTop(g, /\s+AND\s+/i).map((raw): Cond => {
      let c = raw.trim();
      while (c.startsWith("(") && c.endsWith(")")) c = c.slice(1, -1).trim();
      let m: RegExpExecArray | null;
      if ((m = /^(\w+)\s*(=|!=|<>)\s*(\S+)$/.exec(c))) {
        const want = lit(m[3]).toLowerCase();
        const neg = m[2] !== "=";
        return { dim: m[1], test: (v) => (neg ? lc(v) !== want : lc(v) === want) };
      }
      if ((m = /^(\w+)\s+(NOT\s+)?IN\s*\((.*)\)$/i.exec(c))) {
        const set = m[3].split(",").map((x) => lit(x).toLowerCase());
        const neg = Boolean(m[2]);
        return { dim: m[1], test: (v) => (neg ? !set.includes(lc(v) ?? "\u0000") : set.includes(lc(v) ?? "\u0000")) };
      }
      if ((m = /^(\w+)\s+IS\s+(NOT\s+)?NULL$/i.exec(c))) {
        const neg = Boolean(m[2]);
        return { dim: m[1], test: (v) => (neg ? v != null : v == null) };
      }
      if ((m = /^(\w+)\s+(NOT\s+)?(STARTS\s+WITH|ENDS\s+WITH|CONTAINS)\s+(\S+)$/i.exec(c))) {
        const want = lit(m[4]).toLowerCase();
        const neg = Boolean(m[2]);
        const op = m[3].toUpperCase().replace(/\s+/g, " ");
        const f = (v: string) => (op === "STARTS WITH" ? v.startsWith(want) : op === "ENDS WITH" ? v.endsWith(want) : v.includes(want));
        return { dim: m[1], test: (v) => (neg ? v == null || !f(v.toLowerCase()) : v != null && f(v.toLowerCase())) };
      }
      const id = /^(\w+)/.exec(c);
      return { dim: id?.[1] ?? "", test: () => true }; // unsupported operator → no filtering (demo)
    });
  });
}

type Having = { col: string; op: string; value: number };
function parseHaving(text: string): Having[] {
  return splitTop(text, /\s+AND\s+/i).map((c) => {
    const m = /^(\w+)\s*(>=|<=|!=|<>|=|>|<)\s*(-?[\d.]+)$/.exec(c.trim());
    if (!m) throw new QlError(`Syntax Error: Unsupported HAVING condition '${c.trim()}'`);
    return { col: m[1], op: m[2], value: Number(m[3]) };
  });
}

const sentence = (snake: string) => {
  const s = snake.replace(/_/g, " ");
  return s.charAt(0).toUpperCase() + s.slice(1);
};

/* ------------------------------------------------------------------ value formatting (strings like the live API) */

function fmtValue(v: number | null, type: string): string | null {
  if (v == null || !Number.isFinite(v)) return null;
  switch (type) {
    case "INTEGER":
      return Number.isInteger(v) ? String(v) : String(Math.round(v * 100) / 100);
    case "MONEY":
      return String(Math.round(v * 100) / 100 || 0);
    case "PERCENT": {
      const x = Math.round(v * 1e6) / 1e6;
      return Number.isInteger(x) ? x.toFixed(1) : String(x);
    }
    default: {
      const x = Math.round(v * 100) / 100;
      return String(x || 0);
    }
  }
}
function fmtPct(cur: number | null, prev: number | null): string | null {
  if (cur == null || prev == null || prev === 0 || !Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  const x = ((cur - prev) / prev) * 100;
  return Number.isInteger(x) ? x.toFixed(1) : String(x);
}

/* ------------------------------------------------------------------ execution */

type OutMetric = { out: string; base: string; def: MetricDef; schema: string };
type Comparison = { ref: string; reference: string; range: Range };
type GroupState = { bucket: number; dims: (string | null)[]; other: boolean; cur: Record<string, Acc>; cmp: Record<string, Acc>[] };

const SESSIONS_MIGRATION_DAY = dayOfYmd("2026-09-21");
const MIGRATION_WARNING =
  "Sessions Migration Calculation Changed: Beginning September 21, 2026, results from the sessions and searches datasets may shift because sessions and its derived metrics will be calculated differently.";
const OTHER = "\u0000other";

function execute(query: string, now: number): DemoQlResponse {
  const { masked, lits } = maskStrings(query.trim());
  const clauses = splitClauses(masked);
  const one = (kw: string) => clauses.get(kw)?.[0];
  const warnings: string[] = [];

  /* FROM */
  const fromText = one("FROM");
  if (!fromText) throw new QlError("Syntax Error: Query must start with FROM");
  if (/^ORGANIZATION\b/i.test(fromText)) {
    throw new QlError("Organization permissions are required: You don't have permissions to use the ORGANIZATION keyword.");
  }
  const schemas = fromText.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const s of schemas) if (!SCHEMAS[s]) throw new QlError(`Table Not Found: Table '${s}' not found`);

  /* WITH */
  const withs = clauses.get("WITH") ?? [];
  if (withs.length > 1) throw new QlError("Multiple WITH clauses are not supported");
  const mods = (withs[0] ?? "").split(",").map((m) => m.trim().toUpperCase()).filter(Boolean);
  const withTotals = mods.includes("TOTALS");
  const withPct = mods.includes("PERCENT_CHANGE");
  const withCumulative = mods.includes("CUMULATIVE_VALUES");
  const models = mods.filter((m) => m.endsWith("_ATTRIBUTION")).map((m) => m.replace(/_ATTRIBUTION$/, "").toLowerCase());

  /* GROUP BY / TIMESERIES */
  let ts: TsUnit | null = null;
  const tsText = one("TIMESERIES");
  if (tsText) {
    const u = tsText.trim().toLowerCase();
    if (!isTsUnit(u)) throw new QlError(`Invalid Timeseries: '${tsText.trim()}' is not a valid time dimension`);
    ts = u;
  }
  let top: number | null = null;
  let dims: string[] = [];
  const groupText = one("GROUP BY");
  if (groupText) {
    let g = groupText;
    const tm = /^TOP\s+(\d+)\s+([\s\S]*)$/i.exec(g);
    if (tm) {
      top = Number(tm[1]);
      g = tm[2];
    }
    dims = g.split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  }
  const validDim = (d: string) => {
    if (isTsUnit(d)) return;
    const inSchemas = schemas.filter((s) => SCHEMAS[s].dims[d]);
    if (!inSchemas.length) throw new QlError(`Column Not Found: Column '${d}' not found`);
    if (inSchemas.length < schemas.length) throw new QlError(`Invalid Query Column: '${d}' is not valid for the query`);
  };
  dims.forEach(validDim);
  if (ts && dims.includes(ts)) dims = dims.filter((d) => d !== ts);

  /* SHOW */
  const showText = one("SHOW");
  if (!showText) throw new QlError("Missing column");
  const metrics: OutMetric[] = [];
  for (const item of splitTop(showText, /,/)) {
    const m = /^(\w+)(?:\s+AS\s+(\w+))?$/i.exec(item.trim());
    if (!m) throw new QlError(item.trim() === "*" ? "Missing column" : `Syntax Error: Unsupported SHOW expression '${item.trim()}'`);
    const name = m[1].toLowerCase();
    if (dims.includes(name) || name === ts) continue;
    const schema = schemas.find((s) => SCHEMAS[s].metrics[name]);
    if (!schema) throw new QlError(`Column Not Found: Column '${name}' not found`);
    if (name === "returns") warnings.push("Deprecated Field With Replacement: 'returns' is deprecated, use 'sales_reversals' instead");
    metrics.push({ out: m[2] ?? name, base: name, def: SCHEMAS[schema].metrics[name], schema });
  }
  if (!metrics.length) throw new QlError("Missing column");

  /* attribution renames sales metrics: {metric}__{model} replaces {metric} */
  let outMetrics = metrics;
  if (models.length) {
    const attributable = (m: OutMetric) => SCHEMAS[m.schema].family === "sales";
    if (!metrics.some(attributable)) throw new QlError("Attribution Metric Required: Attribution models require at least one sales metric");
    outMetrics = metrics.flatMap((m) => (attributable(m) ? models.map((model) => ({ ...m, out: `${m.out}__${model}` })) : [m]));
  }

  /* WHERE */
  const whereText = one("WHERE");
  const where = whereText ? parseWhere(whereText, lits) : [];
  where.flat().forEach((c) => c.dim && validDim(c.dim));

  /* dates */
  const sinceText = one("SINCE");
  const untilText = one("UNTIL");
  const duringText = one("DURING");
  let range: Range;
  if (duringText) {
    const r = namedRange(duringText, now);
    if (!r) throw new QlError(`Invalid Date Range: '${duringText.trim()}' is not a valid named range`);
    range = r;
  } else {
    const defaultStart =
      ts === "hour" ? startOf("hour", now) - 24 * HOUR : ts === "month" ? addMonths(startOf("month", now), -3) : startOf("day", now) - 30 * DAY;
    const s = sinceText ? resolvePoint(sinceText, "since", now) : defaultStart;
    const e = untilText ? resolvePoint(untilText, "until", now) : now;
    if (s == null) throw new QlError(`Invalid Date: '${sinceText}' is not a valid SINCE value`);
    if (e == null) throw new QlError(`Invalid Date: '${untilText}' is not a valid UNTIL value`);
    range = { start: s, end: e };
  }

  /* COMPARE TO */
  const comps: Comparison[] = [];
  const compareText = one("COMPARE TO");
  if (compareText) {
    for (const item of splitTop(compareText, /,/)) {
      const lower = item.trim().toLowerCase();
      if (lower === "targets") {
        if (!ts) throw new QlError("Targets Requires Timeseries");
        continue;
      }
      if ((RELATIVE_REFS as readonly string[]).includes(lower)) {
        comps.push({ ref: lower, reference: lower, range: shiftRange(range, lower) });
        continue;
      }
      const named = namedRange(lower, now);
      if (named) {
        comps.push({ ref: lower, reference: lower, range: named });
        continue;
      }
      const [a, b] = item.split(/\s+UNTIL\s+/i);
      const s = resolvePoint(a, "since", now);
      if (s == null) throw new QlError(`Invalid Comparison: '${item.trim()}' is not a valid comparison`);
      const e = b ? resolvePoint(b, "until", now) : s + (range.end - range.start);
      if (e == null) throw new QlError(`Invalid Comparison: '${item.trim()}' is not a valid comparison`);
      const raw = a.trim();
      const ref = /^\d{4}-\d{2}-\d{2}/.test(raw)
        ? raw.slice(0, 10).replace(/-/g, "")
        : raw.replace(/\s+/g, "").replace(/\(-/, "_sub_").replace(/\(\+?/, "_add_").replace(/\)$/, "");
      comps.push({ ref, reference: raw, range: { start: s, end: e } });
    }
    if (comps.length && /\btargets\b/i.test(compareText)) throw new QlError("Targets Not Allowed With Comparison Period");
  }

  if (schemas.includes("sessions")) {
    // Live behaviour: warned when the queried periods (current ∪ comparisons) straddle 2026-09-21,
    // e.g. Nov 2026 vs previous_year, or a range/comparison that contains the day. Not when all dates are on one side.
    const all = [range, ...comps.map((c) => c.range)];
    const first = Math.min(...all.map((r) => localDay(r.start)));
    const last = Math.max(...all.map((r) => localDay(Math.max(r.start, r.end - 1))));
    if (first < SESSIONS_MIGRATION_DAY && last >= SESSIONS_MIGRATION_DAY) warnings.push(MIGRATION_WARNING);
  }

  /* ORDER BY / LIMIT / HAVING */
  const orderText = one("ORDER BY");
  const order = orderText
    ? orderText.split(",").map((o) => {
        const m = /^(\w+)(?:\s+(ASC|DESC))?$/i.exec(o.trim());
        if (!m) throw new QlError(`Syntax Error: Invalid ORDER BY '${o.trim()}'`);
        return { col: m[1], desc: (m[2] ?? "ASC").toUpperCase() === "DESC" };
      })
    : [];
  const limitText = one("LIMIT");
  const limit = limitText ? Number(/^\d+/.exec(limitText.trim())?.[0] ?? NaN) : null;
  if (limitText && !Number.isFinite(limit)) throw new QlError("Syntax Error: LIMIT must be a number");
  const offset = Number(/^\d+/.exec(one("OFFSET")?.trim() ?? "")?.[0] ?? 0);
  const having = one("HAVING") ? parseHaving(one("HAVING") as string) : [];
  for (const h of having) {
    if (!outMetrics.some((m) => m.out === h.col)) throw new QlError(`Metric Not Selected: HAVING field '${h.col}' not found in SHOW`);
  }

  /* ------------ aggregation */
  const curBuckets = ts ? bucketList(ts, range.start, range.end) : [];
  const cmpBuckets = comps.map((c) => (ts ? bucketList(ts, c.range.start, c.range.end) : []));
  const usedSchemas = [...new Set(outMetrics.map((m) => m.schema))];

  // per schema: filtered records for current + comparisons
  const passes = (schema: string, r: Row) => {
    if (!where.length) return true;
    const dimsOf = SCHEMAS[schema].dims;
    return where.some((group) => group.every((c) => !dimsOf[c.dim] || c.test(dimsOf[c.dim](r))));
  };
  const recs = (schema: string, r: Range) => recordsFor(SCHEMAS[schema].family, r, now).filter((x) => passes(schema, x));
  const curRecs = Object.fromEntries(usedSchemas.map((s) => [s, recs(s, range)])) as Record<string, Row[]>;
  const cmpRecs = comps.map((c) => Object.fromEntries(usedSchemas.map((s) => [s, recs(s, c.range)])) as Record<string, Row[]>);

  const dimValue = (schema: string, d: string, r: Row): string | null =>
    isTsUnit(d) ? bucketKey(d, r.t) : (SCHEMAS[schema].dims[d]?.(r) ?? null);

  // TOP N: rank first-dimension values by the ORDER BY metric (or first metric) over the current period
  let topKeep: Set<string | null> | null = null;
  if (top != null && dims.length) {
    const rankBy = outMetrics.find((m) => m.out === order[0]?.col) ?? outMetrics[0];
    const byValue = new Map<string | null, Acc>();
    for (const r of curRecs[rankBy.schema]) {
      const v = dimValue(rankBy.schema, dims[0], r);
      let a = byValue.get(v);
      if (!a) byValue.set(v, (a = newAcc()));
      SCHEMAS[rankBy.schema].add(a, r);
    }
    const ranked = [...byValue.entries()].sort((x, y) => (rankBy.def.get(y[1]) ?? -Infinity) - (rankBy.def.get(x[1]) ?? -Infinity));
    topKeep = new Set(ranked.slice(0, top).map(([k]) => k));
  }

  const groups = new Map<string, GroupState>();
  const groupFor = (bucket: number, dvals: (string | null)[], other: boolean) => {
    const key = `${bucket}|${other ? OTHER : ""}|${JSON.stringify(dvals)}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { bucket, dims: dvals, other, cur: {}, cmp: comps.map(() => ({})) }));
    return g;
  };
  const accIn = (holder: Record<string, Acc>, schema: string) => (holder[schema] ??= newAcc());

  const feed = (rows: Record<string, Row[]>, bucketIndex: Map<string, number> | null, slot: number | null) => {
    for (const schema of usedSchemas) {
      for (const r of rows[schema]) {
        let bucket = -1;
        if (ts && bucketIndex) {
          const i = bucketIndex.get(bucketKey(ts, r.t));
          if (i == null) continue;
          bucket = i;
        }
        let dvals = dims.map((d) => dimValue(schema, d, r));
        let other = false;
        if (topKeep && !topKeep.has(dvals[0])) {
          other = true;
          dvals = [null, ...dvals.slice(1)];
        }
        const g = groupFor(bucket, dvals, other);
        SCHEMAS[schema].add(accIn(slot == null ? g.cur : g.cmp[slot], schema), r);
      }
    }
  };
  feed(curRecs, ts ? new Map(curBuckets.map((b, i) => [b, i])) : null, null);
  comps.forEach((_, ci) => feed(cmpRecs[ci], ts ? new Map(cmpBuckets[ci].map((b, i) => [b, i])) : null, ci));

  // rows to emit
  let states: GroupState[];
  if (!ts && !dims.length) {
    states = [groups.get(`-1||[]`) ?? { bucket: -1, dims: [], other: false, cur: {}, cmp: comps.map(() => ({})) }];
  } else if (ts && !dims.length) {
    states = curBuckets.map((_, i) => groups.get(`${i}||[]`) ?? { bucket: i, dims: [], other: false, cur: {}, cmp: comps.map(() => ({})) });
  } else if (ts) {
    const byBucket = new Map<number, GroupState[]>();
    for (const g of groups.values()) byBucket.set(g.bucket, [...(byBucket.get(g.bucket) ?? []), g]);
    states = curBuckets.flatMap(
      (_, i) => byBucket.get(i) ?? [{ bucket: i, dims: dims.map(() => null), other: false, cur: {}, cmp: comps.map(() => ({})) }],
    );
  } else {
    states = [...groups.values()];
  }
  if (dims.length && !ts && !states.length) {
    return { parseErrors: [], parseWarnings: warnings, analyticsTargets: [], tableData: { columns: [], rows: [], rowMetadata: [] } };
  }

  // totals
  const totalAcc = (rows: Record<string, Row[]>) => {
    const out: Record<string, Acc> = {};
    for (const s of usedSchemas) {
      const a = (out[s] = newAcc());
      for (const r of rows[s]) SCHEMAS[s].add(a, r);
    }
    return out;
  };
  let curTotals = totalAcc(curRecs);
  const cmpTotals = cmpRecs.map(totalAcc);
  const value = (m: OutMetric, holder: Record<string, Acc>) => m.def.get(holder[m.schema] ?? newAcc());

  // HAVING
  if (having.length) {
    if (comps.length) states = [];
    else {
      const ok = (g: GroupState) =>
        having.every((h) => {
          const m = outMetrics.find((x) => x.out === h.col) as OutMetric;
          const v = value(m, g.cur) ?? 0;
          return h.op === ">" ? v > h.value : h.op === ">=" ? v >= h.value : h.op === "<" ? v < h.value : h.op === "<=" ? v <= h.value : h.op === "=" ? v === h.value : v !== h.value;
        });
      states = states.filter(ok);
      const merged: Record<string, Acc> = {};
      for (const g of states) for (const s of usedSchemas) if (g.cur[s]) mergeAcc((merged[s] ??= newAcc()), g.cur[s]);
      curTotals = merged;
    }
  }

  /* ------------ columns */
  const columns: DemoQlColumn[] = [];
  const col = (name: string, dataType: string, displayName: string, meta: ColumnMeta | null): void => {
    columns.push({ name, dataType, displayName, shortDisplayName: null, subType: null, columnOrigin: meta ? "GENERATED" : "REQUESTED", dynamicColumnMetadata: meta });
  };
  const meta = (type: string, original: string, reference: string | null = null): ColumnMeta => ({
    type,
    aggregatedBy: [],
    comparisonReference: reference,
    originalColumnName: original,
  });
  const attr = models.length ? "ATTRIBUTION_" : "";
  const display = (m: OutMetric) => (m.out === m.base ? m.def.display : m.out.startsWith(`${m.base}__`) ? `${m.def.display} (${m.out.slice(m.base.length + 2).replace(/_/g, " ")})` : m.out);
  if (ts) col(ts, TS_TYPES[ts], sentence(ts), null);
  for (const d of dims) col(d, isTsUnit(d) ? TS_TYPES[d] : "STRING", sentence(d), null);
  for (const m of outMetrics) col(m.out, m.def.type, display(m), models.length && m.out !== m.base ? meta("ATTRIBUTION", m.base) : null);
  comps.forEach((c) => {
    if (ts) col(`comparison_${ts}__${c.ref}`, TS_TYPES[ts], `${sentence(ts)} (${c.ref})`, meta("COMPARISON", ts, c.reference));
    for (const m of outMetrics) col(`comparison_${m.out}__${c.ref}`, m.def.type, `${display(m)} (${c.ref})`, meta(`${attr}COMPARISON`, m.out, c.reference));
  });
  if (withPct) {
    comps.forEach((c) => {
      for (const m of outMetrics) col(`percent_change_${m.out}__${c.ref}`, m.def.type, `${display(m)} (${c.ref})`, meta(`${attr}PERCENT_CHANGE`, m.out));
    });
  }
  const totalsOn = withTotals && Boolean(ts || dims.length);
  if (totalsOn) {
    for (const m of outMetrics) col(`${m.out}__totals`, m.def.type, `${display(m)} (totals)`, meta(`${attr}TOTALS`, m.out));
    comps.forEach((c) => {
      for (const m of outMetrics) col(`comparison_${m.out}__${c.ref}__totals`, m.def.type, `${display(m)} (${c.ref}, totals)`, meta(`${attr}COMPARISON_TOTALS`, m.out, c.reference));
    });
    if (withPct) {
      comps.forEach((c) => {
        for (const m of outMetrics) col(`percent_change_${m.out}__${c.ref}__totals`, m.def.type, `${display(m)} (${c.ref}, totals)`, meta(`${attr}PERCENT_CHANGE`, m.out));
      });
    }
  }
  const cumulativeOn = withCumulative && Boolean(ts);
  if (cumulativeOn) for (const m of outMetrics) col(`${m.out}__cumulative`, m.def.type, `${display(m)} (cumulative)`, meta(`${attr}CUMULATIVE`, m.out));

  /* ------------ rows */
  const running = new Map<string, Record<string, Acc>>();
  let built = states.map((g) => {
    const row: Record<string, string | null> = {};
    if (ts) row[ts] = curBuckets[g.bucket] ?? null;
    dims.forEach((d, i) => (row[d] = g.dims[i]));
    for (const m of outMetrics) row[m.out] = fmtValue(value(m, g.cur), m.def.type);
    comps.forEach((c, ci) => {
      if (ts) row[`comparison_${ts}__${c.ref}`] = cmpBuckets[ci][g.bucket] ?? null;
      for (const m of outMetrics) row[`comparison_${m.out}__${c.ref}`] = fmtValue(value(m, g.cmp[ci]), m.def.type);
    });
    if (withPct) comps.forEach((c, ci) => outMetrics.forEach((m) => (row[`percent_change_${m.out}__${c.ref}`] = fmtPct(value(m, g.cur), value(m, g.cmp[ci])))));
    if (totalsOn) {
      for (const m of outMetrics) row[`${m.out}__totals`] = fmtValue(value(m, curTotals), m.def.type);
      comps.forEach((c, ci) => outMetrics.forEach((m) => (row[`comparison_${m.out}__${c.ref}__totals`] = fmtValue(value(m, cmpTotals[ci]), m.def.type))));
      if (withPct) {
        comps.forEach((c, ci) =>
          outMetrics.forEach((m) => (row[`percent_change_${m.out}__${c.ref}__totals`] = fmtPct(value(m, curTotals), value(m, cmpTotals[ci])))),
        );
      }
    }
    if (cumulativeOn) {
      const key = `${g.other ? OTHER : ""}|${JSON.stringify(g.dims)}`;
      const acc = running.get(key) ?? {};
      for (const s of usedSchemas) if (g.cur[s]) mergeAcc((acc[s] ??= newAcc()), g.cur[s]);
      running.set(key, acc);
      for (const m of outMetrics) row[`${m.out}__cumulative`] = fmtValue(value(m, acc), m.def.type);
    }
    const metaRow: DemoQlRowMetadata = {
      rawResourceIds: [],
      topNRemainderColumnNames: g.other ? [dims[0]] : [],
      nullCellTranslations: g.other ? [{ columnName: dims[0], displayText: "Other" }] : [],
    };
    return { row, meta: metaRow };
  });

  /* ------------ order, offset, limit */
  const sortKeys = order.length
    ? order
    : ts
      ? [{ col: ts, desc: false }, ...(dims.length ? [{ col: outMetrics[0].out, desc: true }] : [])]
      : dims.length
        ? [{ col: outMetrics[0].out, desc: true }]
        : [];
  if (sortKeys.length) {
    const known = new Set(columns.map((c) => c.name));
    for (const k of sortKeys) if (!known.has(k.col)) throw new QlError(`Column Not Found: ORDER BY column '${k.col}' not found`);
    const cmp = (a: string | null, b: string | null) => {
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      const na = Number(a);
      const nb = Number(b);
      if (Number.isFinite(na) && Number.isFinite(nb)) return na - nb;
      return a < b ? -1 : a > b ? 1 : 0;
    };
    built = built
      .map((x, i) => ({ x, i }))
      .sort((p, q) => {
        for (const k of sortKeys) {
          const av = p.x.row[k.col];
          const bv = q.x.row[k.col];
          if (av == null || bv == null) {
            const c = cmp(av, bv); // nulls last regardless of direction
            if (c) return c;
            continue;
          }
          const c = cmp(av, bv);
          if (c) return k.desc ? -c : c;
        }
        return p.i - q.i;
      })
      .map((p) => p.x);
  }
  built = built.slice(offset, limit != null ? offset + limit : undefined);

  return {
    parseErrors: [],
    parseWarnings: warnings,
    analyticsTargets: [],
    tableData: { columns, rows: built.map((b) => b.row), rowMetadata: built.map((b) => b.meta) },
  };
}
