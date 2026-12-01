import "server-only";
import { addDays, diffDays } from "@/lib/date-range";
import { AppLovinError } from "./client";
import { API_SUM_METRICS, WINDOWS, type ApiSumMetric } from "./columns";
import { HOURLY_LOOKBACK_DAYS, LOOKBACK_DAYS, type AppLovinApiQuery } from "./params";

/**
 * Fake AppLovin answers for the demo store (DEMO_STORE=1): deterministic hourly rows for a few made-up campaigns,
 * aggregated and filtered the way `webReport` does it, returned in AppLovin's own shape (every value a string) — so the
 * demo goes through exactly the code real data does (report.ts, buildAppLovinTable). AppLovin is never called, and the
 * numbers are never presented as real data.
 *
 * Emulated: the dimension columns of AppLovinApiQuery.dims, the server-side filters (`filter_` / `filter_not_` /
 * `filter_ilike_`), `not_zero=1`, Cohort vs Real time and the two attribution modes (slightly different purchase
 * counts), today up to the current UTC hour, and AppLovin's two date limits (same errors as the real API).
 */

type DemoCreative = { id: string; name: string };
type DemoCampaign = {
  id: string;
  name: string;
  type: string;
  dayTarget: string;
  audience: string;
  targetEvent: string;
  creatives: DemoCreative[];
  /** Share of the traffic and conversion rate multiplier. */
  weight: number;
  cr: number;
};

const CAMPAIGNS: DemoCampaign[] = [
  {
    id: "d3m0c4a1b2c3d4e5f6a7b8c9d0e1f2a3",
    name: "Winter Boots – ROAS",
    type: "IAP_ROAS",
    dayTarget: "0",
    audience: "universal",
    targetEvent: "",
    creatives: [
      { id: "d3m0c5a1000000000000000000000001", name: "Boots video A" },
      { id: "d3m0c5a1000000000000000000000002", name: "Boots carousel" },
    ],
    weight: 0.55,
    cr: 1.1,
  },
  {
    id: "d3m0c4a1b2c3d4e5f6a7b8c9d0e1f2a4",
    name: "Sneakers – CPP",
    type: "CPP",
    dayTarget: "0",
    audience: "prospecting",
    targetEvent: "",
    creatives: [{ id: "d3m0c5a1000000000000000000000003", name: "Sneakers UGC" }],
    weight: 0.2,
    cr: 0.8,
  },
  {
    id: "d3m0c4a1b2c3d4e5f6a7b8c9d0e1f2a5",
    name: "Sandals – D7",
    type: "IAP_ROAS",
    dayTarget: "7",
    audience: "universal",
    targetEvent: "",
    creatives: [
      { id: "d3m0c5a1000000000000000000000004", name: "Sandals lifestyle" },
      { id: "d3m0c5a1000000000000000000000005", name: "Sandals, summer edit" },
    ],
    weight: 0.17,
    cr: 0.9,
  },
  {
    id: "d3m0c4a1b2c3d4e5f6a7b8c9d0e1f2a6",
    name: "Retargeting",
    type: "IAP_ROAS",
    dayTarget: "0",
    audience: "discovery",
    targetEvent: "",
    creatives: [{ id: "d3m0c5a1000000000000000000000006", name: "Catalog" }],
    weight: 0.08,
    cr: 1.6,
  },
];

const COUNTRIES: [string, number][] = [
  ["us", 0.82],
  ["ca", 0.12],
  ["gb", 0.06],
];

/** 32-bit hash of the parts → [0, 1). */
function rand(...parts: (string | number)[]): number {
  let h = 2166136261;
  for (const ch of parts.join("|")) {
    h ^= ch.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

type Fact = {
  dims: Record<string, string>;
  m: Record<ApiSumMetric, number>;
  nv: number;
};

/** One hour of one creative in one country. */
function fact(day: string, hour: number, c: DemoCampaign, cs: DemoCreative, country: string, share: number, api: AppLovinApiQuery, today: string): Fact {
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay();
  const dayFactor = (dow === 0 || dow === 6 ? 1.15 : 1) * (0.85 + 0.3 * rand(day, "d"));
  const hourFactor = 0.45 + 0.9 * Math.sin((Math.PI * ((hour + 10) % 24)) / 24) ** 2;
  const perCreative = 1 / c.creatives.length;
  const impressions = Math.round(1500 * c.weight * share * perCreative * dayFactor * hourFactor * (0.7 + 0.6 * rand(day, hour, cs.id, country)));
  const clicks = Math.round(impressions * (0.055 + 0.03 * rand(day, hour, cs.id, country, "c")));
  const cost = Math.round(impressions * (0.045 + 0.02 * rand(day, cs.id, country, "cpm")) * 1e6) / 1e6;
  const salt = `${api.mode}|${api.attribution}`;
  const attr = api.attribution === "click" ? 0.95 : 1;
  const expected = clicks * 0.022 * c.cr * attr;
  const s0 = Math.floor(expected + rand(day, hour, cs.id, country, salt, "p"));
  const age = diffDays(day, today);
  const sales: Record<number, number> = {};
  let s = s0;
  for (const w of WINDOWS) {
    // later windows add a few purchases; in Cohort a recent day's later windows are still filling up
    if (w > 0 && (api.mode === "realtime" || age >= w)) s += Math.floor(s0 * 0.03 + rand(day, hour, cs.id, country, salt, w));
    sales[w] = s;
  }
  const aov = 48 + 18 * rand(day, cs.id, country, "aov");
  const m = {} as Record<ApiSumMetric, number>;
  m.impressions = impressions;
  m.clicks = clicks;
  m.cost = cost;
  for (const w of WINDOWS) {
    m[`sales_${w}d`] = sales[w];
    m[`chka_usd_${w}d`] = Math.round(sales[w] * aov * 1e6) / 1e6;
  }
  const nc0 = Math.min(sales[0], Math.floor(sales[0] * 0.93 + rand(day, hour, cs.id, country, "nc0")));
  const nc7 = Math.min(sales[7], nc0 + Math.floor((sales[7] - sales[0]) * 0.9 + rand(day, hour, cs.id, country, "nc7")));
  m.nc_d0_checkouts = nc0;
  m.nc_d0_checkout_rev = Math.round(nc0 * aov * 1e6) / 1e6;
  m.nc_d7_checkouts = nc7;
  m.nc_d7_checkout_rev = Math.round(nc7 * aov * 1e6) / 1e6;
  return {
    dims: {
      day,
      hour: `${String(hour).padStart(2, "0")}:00`,
      campaign_id_external: c.id,
      campaign: c.name,
      creative_set_id: cs.id,
      creative_set: cs.name,
      campaign_type: c.type,
      optimization_day_target: c.dayTarget,
      audience_strategy: c.audience,
      target_event: c.targetEvent,
      country,
    },
    m,
    nv: 45 + 20 * rand(day, cs.id, country, "nv"),
  };
}

/** AppLovinApiQuery.filters → predicates over a fact's dimension values (AppLovin's semantics: exact, NOT, ILIKE). */
function filterOf(filters: string): (dims: Record<string, string>) => boolean {
  const tests: ((dims: Record<string, string>) => boolean)[] = [];
  for (const line of filters.split("\n")) {
    const eq = line.indexOf("=");
    if (eq < 0) continue;
    const param = line.slice(0, eq);
    const values = line.slice(eq + 1).split(",");
    const m = param.match(/^filter_(not_|ilike_)?(\w+)$/);
    if (!m) continue;
    const [, kind, column] = m;
    if (kind === "ilike_") {
      const needles = values.map((v) => v.toLowerCase());
      tests.push((d) => needles.some((n) => (d[column] ?? "").toLowerCase().includes(n)));
    } else if (kind === "not_") tests.push((d) => !values.includes(d[column] ?? ""));
    else tests.push((d) => values.includes(d[column] ?? ""));
  }
  return (d) => tests.every((t) => t(d));
}

/**
 * The demo store's answer to `webReport` for `api` (with `not_zero=1`), as of `nowMs`. Throws the same AppLovinError
 * AppLovin's limits produce.
 */
export function demoAppLovinRows(api: AppLovinApiQuery, nowMs: number): Record<string, string>[] {
  const now = new Date(nowMs);
  const today = now.toISOString().slice(0, 10);
  const dims = api.dims ? api.dims.split(",") : [];
  if (api.from < addDays(today, -LOOKBACK_DAYS)) throw new AppLovinError("invalid_request", "Start date is too far in the past", 400);
  if (dims.includes("hour") && api.from < addDays(today, -HOURLY_LOOKBACK_DAYS)) {
    throw new AppLovinError("invalid_request", "Hourly reporting is not available for reports older than 30 days", 400);
  }
  const keep = filterOf(api.filters);
  const groups = new Map<string, { dims: Record<string, string>; m: Record<ApiSumMetric, number>; nvw: number; clicks: number }>();
  const to = api.to < today ? api.to : today;
  for (let day = api.from; day <= to; day = addDays(day, 1)) {
    const lastHour = day === today ? now.getUTCHours() : 23;
    for (let hour = 0; hour <= lastHour; hour++) {
      for (const c of CAMPAIGNS) {
        for (const cs of c.creatives) {
          for (const [country, share] of COUNTRIES) {
            const f = fact(day, hour, c, cs, country, share, api, today);
            if (!keep(f.dims)) continue;
            const key = dims.map((d) => f.dims[d] ?? "").join("\u0000");
            let g = groups.get(key);
            if (!g) {
              const m = {} as Record<ApiSumMetric, number>;
              for (const k of API_SUM_METRICS) m[k] = 0;
              g = { dims: Object.fromEntries(dims.map((d) => [d, f.dims[d] ?? ""])), m, nvw: 0, clicks: 0 };
              groups.set(key, g);
            }
            for (const k of API_SUM_METRICS) g.m[k] += f.m[k];
            g.nvw += f.nv * Math.max(1, f.m.clicks);
            g.clicks += Math.max(1, f.m.clicks);
          }
        }
      }
    }
  }
  const out: Record<string, string>[] = [];
  for (const g of groups.values()) {
    if (API_SUM_METRICS.every((k) => g.m[k] === 0)) continue; // not_zero=1
    const row: Record<string, string> = { ...g.dims };
    for (const k of API_SUM_METRICS) row[k] = Number.isInteger(g.m[k]) ? String(g.m[k]) : g.m[k].toFixed(6);
    row.new_visitor_rate = String(g.clicks ? g.nvw / g.clicks : 0);
    out.push(row);
  }
  return out;
}
