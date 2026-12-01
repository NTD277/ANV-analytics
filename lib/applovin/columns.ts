import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { applovinMessages, type AppLovinMessages } from "@/lib/i18n/messages/applovin";

/**
 * The AppLovin report's metric catalog (client-safe: no secrets, no server-only imports) — what the Columns chooser
 * lists, how each column is computed from AppLovin's `webReport` columns, and how it is formatted.
 *
 * Labels are AppLovin's own English names in BOTH languages (user's decision 7, 2026-11-30); their InfoTip definitions
 * are translated (applovinMessages.def_*).
 *
 * How the numbers are made (verified live on SOL, 2026-11-23 → 11-29, both report modes, 2026-11-30):
 *  - Only ADDITIVE columns are requested from AppLovin (API_SUM_METRICS): counts and USD amounts. Summing any set of
 *    rows gives exactly what AppLovin returns for the same set aggregated server side (day rows and campaign rows
 *    summed = the dims-free total, to the last decimal).
 *  - Every ratio (CPM, CPC, CTR, ROAS, CPP, AOV, NC%) is RECOMPUTED from those sums, in every row and in the Total —
 *    never summed or averaged. Each formula matches AppLovin's own column to rounding: `ctr` = clicks/impressions,
 *    `average_cpc` = cost/clicks (AppLovin rounds it to 3 decimals), `roas_Xd` = chka_usd_Xd/cost, `cpp_Xd` =
 *    cost/sales_Xd, `nc_dX_roas` = nc_dX_checkout_rev/cost, `nc_dX_cpp` = cost/nc_dX_checkouts,
 *    `nc_percent_dX_checkouts` = nc_dX_checkouts/sales_Xd, `nc_percent_dX_checkout_rev` = nc_dX_checkout_rev/chka_usd_Xd.
 *    CPM is no API column at all: 1000·cost/impressions (the dashboard's 398.63 / 9,970 → $39.98 ✓).
 *  - NV% (`new_visitor_rate`) is the one exception: it is no weighted mean of anything AppLovin returns (tried clicks,
 *    impressions, purchases, spend), so it is shown only for a row that IS one AppLovin row, "—" elsewhere.
 *  - A division by zero is null → "—" (AppLovin's API says 0 for a CPP without purchases; "—" is clearer).
 *
 * Not available through a Report Key (≈450 column names tried, 2026-11-30): View product, Add to cart, Initiate checkout,
 * Page view — the dashboard reads them from an internal session-only API. They are left out (decision 3).
 */

/** Attribution windows AppLovin's `webReport` accepts (`_2d` and `_30d` are rejected). D28 = AppLovin's `sales`. */
export const WINDOWS = [0, 1, 3, 7, 14, 28] as const;
export type Window = (typeof WINDOWS)[number];

/**
 * The additive API columns requested on every call (whatever columns are shown, so toggling columns never re-reads
 * AppLovin). Values come back as strings; report.ts turns them into numbers.
 */
export const API_SUM_METRICS = [
  "impressions",
  "clicks",
  "cost",
  ...WINDOWS.map((w) => `sales_${w}d` as const),
  ...WINDOWS.map((w) => `chka_usd_${w}d` as const),
  "nc_d0_checkouts",
  "nc_d0_checkout_rev",
  "nc_d7_checkouts",
  "nc_d7_checkout_rev",
] as const;
export type ApiSumMetric = (typeof API_SUM_METRICS)[number];

/** Non-additive API column (see NV% above): kept as AppLovin's value for single rows only. */
export const API_RATE_METRIC = "new_visitor_rate";

/** Every metric column of an AppLovin request, in request order. */
export const API_METRICS: readonly string[] = [...API_SUM_METRICS, API_RATE_METRIC];

/** Summed additive columns of a set of rows, plus NV% when the set is exactly one AppLovin row (else null). */
export type MetricInputs = Record<ApiSumMetric, number> & { new_visitor_rate: number | null };

/** All-zero inputs (an empty set of rows). */
export function emptyInputs(): MetricInputs {
  const out = { new_visitor_rate: null } as MetricInputs;
  for (const k of API_SUM_METRICS) out[k] = 0;
  return out;
}

/**
 * How a metric aggregates and is formatted:
 *   count   — summed; integer with grouping ("26,756")
 *   money   — summed USD amount; "$1,648.71"
 *   percent — recomputed ratio, stored as a FRACTION (2.9465 → "294.65%")
 *   ratio   — recomputed USD per unit (CPM, CPC, CPP, AOV); formatted like money
 */
export type MetricKind = "count" | "money" | "percent" | "ratio";

/** Sections of the Columns chooser (labels: applovinMessages.group_<group>). */
export const METRIC_GROUPS = ["delivery", "purchases", "revenue", "roas", "cpp", "new_customers", "other"] as const;
export type MetricGroup = (typeof METRIC_GROUPS)[number];

type DefKey = Extract<keyof AppLovinMessages, `def_${string}`>;

export type MetricDef<K extends string = string> = {
  /** URL / table key (`?cols=`, `?sort=`). */
  key: K;
  /** AppLovin's English column name, in both languages. */
  label: string;
  kind: MetricKind;
  group: MetricGroup;
  /** The API columns it is computed from (documentation; every API_METRICS column is always requested). */
  api: readonly string[];
  /** Value from summed inputs; null when undefined (÷0, or NV% of a merged row). */
  compute: (s: MetricInputs) => number | null;
  /** InfoTip definition: applovinMessages[def] with `{window}` = applovinMessages.win_<window>. */
  def: DefKey;
  window?: Window;
};

const div = (a: number, b: number): number | null => (b ? a / b : null);

function windowed(w: Window) {
  const sales = `sales_${w}d` as const;
  const rev = `chka_usd_${w}d` as const;
  return {
    purchases: { key: `d${w}_purchases`, label: `D${w} purchases`, kind: "count", group: "purchases", api: [sales], compute: (s: MetricInputs) => s[sales], def: "def_purchases", window: w },
    rev: { key: `d${w}_purchase_rev`, label: `D${w} purchase rev`, kind: "money", group: "revenue", api: [rev], compute: (s: MetricInputs) => s[rev], def: "def_purchase_rev", window: w },
    roas: { key: `d${w}_roas`, label: `D${w} ROAS`, kind: "percent", group: "roas", api: [rev, "cost"], compute: (s: MetricInputs) => div(s[rev], s.cost), def: "def_roas", window: w },
    cpp: { key: `d${w}_cpp`, label: `D${w} CPP`, kind: "ratio", group: "cpp", api: ["cost", sales], compute: (s: MetricInputs) => div(s.cost, s[sales]), def: "def_cpp", window: w },
  } as const;
}

function newCustomers(w: 0 | 7) {
  const n = `nc_d${w}_checkouts` as const;
  const rev = `nc_d${w}_checkout_rev` as const;
  const all = `sales_${w}d` as const;
  const allRev = `chka_usd_${w}d` as const;
  return [
    { key: `nc_d${w}_purchases`, label: `NC D${w} purchases`, kind: "count", group: "new_customers", api: [n], compute: (s: MetricInputs) => s[n], def: "def_nc_purchases", window: w },
    { key: `nc_pct_d${w}_purchases`, label: `NC% D${w} purchases`, kind: "percent", group: "new_customers", api: [n, all], compute: (s: MetricInputs) => div(s[n], s[all]), def: "def_nc_pct_purchases", window: w },
    { key: `nc_d${w}_purchase_rev`, label: `NC D${w} purchase rev`, kind: "money", group: "new_customers", api: [rev], compute: (s: MetricInputs) => s[rev], def: "def_nc_purchase_rev", window: w },
    { key: `nc_pct_d${w}_purchase_rev`, label: `NC% D${w} purchase rev`, kind: "percent", group: "new_customers", api: [rev, allRev], compute: (s: MetricInputs) => div(s[rev], s[allRev]), def: "def_nc_pct_purchase_rev", window: w },
    { key: `nc_d${w}_roas`, label: `NC D${w} ROAS`, kind: "percent", group: "new_customers", api: [rev, "cost"], compute: (s: MetricInputs) => div(s[rev], s.cost), def: "def_nc_roas", window: w },
    { key: `nc_d${w}_cpp`, label: `NC D${w} CPP`, kind: "ratio", group: "new_customers", api: ["cost", n], compute: (s: MetricInputs) => div(s.cost, s[n]), def: "def_nc_cpp", window: w },
  ] as const;
}

const W = WINDOWS.map(windowed);

/**
 * The catalog, in the Columns chooser's order (AppLovin's: delivery, purchases, revenue, ROAS, CPP, new customers).
 * `as const` keeps every key literal, so MetricKey is the exact union.
 */
export const METRICS = [
  { key: "impressions", label: "Impressions", kind: "count", group: "delivery", api: ["impressions"], compute: (s: MetricInputs) => s.impressions, def: "def_impressions" },
  { key: "clicks", label: "Clicks", kind: "count", group: "delivery", api: ["clicks"], compute: (s: MetricInputs) => s.clicks, def: "def_clicks" },
  { key: "ctr", label: "CTR", kind: "percent", group: "delivery", api: ["clicks", "impressions"], compute: (s: MetricInputs) => div(s.clicks, s.impressions), def: "def_ctr" },
  { key: "spend", label: "Spend", kind: "money", group: "delivery", api: ["cost"], compute: (s: MetricInputs) => s.cost, def: "def_spend" },
  { key: "cpm", label: "CPM", kind: "ratio", group: "delivery", api: ["cost", "impressions"], compute: (s: MetricInputs) => (s.impressions ? (1000 * s.cost) / s.impressions : null), def: "def_cpm" },
  { key: "cpc", label: "CPC", kind: "ratio", group: "delivery", api: ["cost", "clicks"], compute: (s: MetricInputs) => div(s.cost, s.clicks), def: "def_cpc" },
  ...W.map((w) => w.purchases),
  ...W.map((w) => w.rev),
  ...W.map((w) => w.roas),
  ...W.map((w) => w.cpp),
  ...newCustomers(0),
  ...newCustomers(7),
  { key: "d0_aov", label: "D0 AOV", kind: "ratio", group: "other", api: ["chka_usd_0d", "sales_0d"], compute: (s: MetricInputs) => div(s.chka_usd_0d, s.sales_0d), def: "def_aov" },
  { key: "nc_d0_aov", label: "NC D0 AOV", kind: "ratio", group: "other", api: ["nc_d0_checkout_rev", "nc_d0_checkouts"], compute: (s: MetricInputs) => div(s.nc_d0_checkout_rev, s.nc_d0_checkouts), def: "def_nc_aov" },
  { key: "nv_rate", label: "NV%", kind: "percent", group: "other", api: [API_RATE_METRIC], compute: (s: MetricInputs) => (s.new_visitor_rate == null ? null : s.new_visitor_rate / 100), def: "def_nv_rate" },
] as const satisfies readonly MetricDef[];

export type MetricKey = (typeof METRICS)[number]["key"];

export const METRIC_KEYS: readonly MetricKey[] = METRICS.map((m) => m.key);

const BY_KEY = new Map<string, MetricDef<MetricKey>>(METRICS.map((m) => [m.key, m as MetricDef<MetricKey>]));

export function isMetricKey(v: unknown): v is MetricKey {
  return typeof v === "string" && BY_KEY.has(v);
}

export function metricDef(key: MetricKey): MetricDef<MetricKey> {
  return BY_KEY.get(key)!;
}

/**
 * The columns shown by default — the user's screenshot of AppLovin's Reporting page (2026-11-30), minus the three
 * columns a Report Key can't read (View product, Add to cart, Initiate checkout).
 */
export const DEFAULT_COLS: readonly MetricKey[] = [
  "impressions",
  "spend",
  "cpm",
  "cpc",
  "d0_purchases",
  "d0_purchase_rev",
  "d7_purchase_rev",
  "d0_roas",
  "d7_roas",
];

/** The metric's InfoTip text in `lang` (AppLovin's tooltip in English). */
export function metricDefinition(key: MetricKey, lang: Locale): string {
  const m = metricDef(key);
  const t = applovinMessages[lang];
  return m.window === undefined ? t[m.def] : fmt(t[m.def], { window: t[`win_${m.window}`] });
}

/* ------------------------------------------------------------------ formatting */

const nf = new Map<string, Intl.NumberFormat>();
function numberFormat(lang: Locale, kind: MetricKind): Intl.NumberFormat {
  const k = `${lang}|${kind}`;
  let f = nf.get(k);
  if (!f) {
    f =
      kind === "count"
        ? new Intl.NumberFormat(intlLocale[lang], { maximumFractionDigits: 0 })
        : kind === "percent"
          ? new Intl.NumberFormat(intlLocale[lang], { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 })
          : new Intl.NumberFormat(intlLocale[lang], { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
    nf.set(k, f);
  }
  return f;
}

/**
 * A metric value as the dashboard shows it: integers with grouping, USD with 2 decimals, percentages with 2 decimals
 * ("294.65%"); null / non-finite → "—". Locale-dependent (vi: "1.174,56 US$"): call it on the server and pass the
 * strings down — Node's and the browser's ICU can differ (hydration).
 */
export function formatMetric(kind: MetricKind, value: number | null | undefined, lang: Locale): string {
  if (value == null || !Number.isFinite(value)) return "—";
  return numberFormat(lang, kind).format(value);
}

/**
 * A metric value for the CSV export (locale-free, spreadsheet-friendly): counts as integers, money and ratios with 2
 * decimals and no currency sign, percentages with 2 decimals and "%" ("294.65%"); null → "".
 */
export function csvMetric(kind: MetricKind, value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "";
  const fixed = (n: number) => {
    const s = (Math.round(n * 100) / 100).toFixed(2);
    return s === "-0.00" ? "0.00" : s;
  };
  if (kind === "count") return String(Math.round(value));
  if (kind === "percent") return `${fixed(value * 100)}%`;
  return fixed(value);
}

/** Right-aligned, tabular figures (every metric is a number). */
export const METRIC_ALIGN = "right" as const;
