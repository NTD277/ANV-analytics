import "server-only";
import { cacheTag } from "next/cache";
import { addDays, endOfMonth, isValidYmd, startOfMonth, startOfWeek } from "@/lib/date-range";
import type { Locale } from "@/lib/i18n/config";
import { isDemoStore } from "@/lib/shopify/demo";
import { settle, type DataResult } from "@/lib/shopify/result";
import { getStore } from "@/lib/stores/repository";
import { AppLovinError, appLovinGet, maskKey } from "./client";
import { API_METRICS, API_RATE_METRIC, API_SUM_METRICS, emptyInputs, metricDef, type MetricInputs, type MetricKey, type MetricKind } from "./columns";
import { demoAppLovinRows } from "./demo";
import {
  API_DIM_ORDER,
  API_FILTER_PARAMS,
  apiColumnsOf,
  codeFilterColumn,
  dimColumnLabel,
  dimensionDef,
  dimValueLabel,
  EMPTY_VALUE,
  FILTER_DIMS,
  filterRunsInCode,
  hourOptions,
  LOOKBACK_DAYS,
  type AppLovinApiQuery,
  type AppLovinQuery,
  type DimKey,
  type FilterDimKey,
  type SortDir,
} from "./params";

/**
 * The AppLovin report's data (server-only): one cached `webReport` read per distinct AppLovinApiQuery, and the pure
 * table builder that turns its rows into what the page shows (grouping, week / month roll-up, code-side filters,
 * recomputed ratios, sort, pages, Total).
 *
 * The Report Key is read from the store config INSIDE the cache scope (`appLovinCredentials`, PayPal's precedent in
 * lib/paypal/reporting.ts): only the store id and the primitive AppLovinApiQuery are cache-key arguments, and no
 * closure captures the key. Failures are RETURNED as DataResult (an Error thrown out of 'use cache' loses its code and
 * its message is hidden in production), with the key masked from every message. The demo store reads fixtures
 * (demo.ts): AppLovin is never called for it.
 *
 * Cache tags `store:<id>` (the page's Refresh and saving the store on Connect expire it) and `applovin:<id>`. Lifetime
 * by outcome (lib/shopify/result.ts settle): a range that includes today → "shopifyLive" (60 s), a past range →
 * "shopifyReport" (15 min), failures by code (lib/shopify/error-codes.ts: a refused request 5 min, a rate limit 5 s,
 * anything else 30 s).
 */

/** One AppLovin row: its dimension columns as AppLovin returns them (strings), its metrics as numbers. */
export type AppLovinRow = Record<string, string | number>;

export type AppLovinReport = {
  /** The dimension columns of `rows` (AppLovinApiQuery.dims). */
  dims: string[];
  /** AppLovin's rows, without those whose every metric is 0 (`not_zero=1` + a filter): they add nothing to any sum. */
  rows: AppLovinRow[];
  /**
   * Every row summed — before the code-side filters (hour, goal type, target event): buildAppLovinTable makes the
   * Total the page shows. NV% only when there is exactly one row.
   */
  total: AppLovinRow;
  /** When AppLovin was read (epoch ms) — "Updated 3 minutes ago". */
  fetchedAt: number;
};

export type AppLovinValue = { value: string; label: string };

/* ------------------------------------------------------------------ credentials and failures */

/** The store's Report Key. Call it inside a cache scope only: the key must never become a cache-key argument. */
async function appLovinCredentials(storeId: string): Promise<{ demo: boolean; key: string }> {
  const store = await getStore(storeId);
  if (!store?.applovin?.reportKey) throw new AppLovinError("not_configured", "No AppLovin Report Key for this store");
  return { demo: isDemoStore(store), key: store.applovin.reportKey };
}

/** A failed read as a DataResult. AppLovinError details are already masked; anything else is masked here. */
export function appLovinFailure(e: unknown, key = ""): { ok: false; error: { code: string; message: string } } {
  if (e instanceof AppLovinError) return { ok: false, error: { code: e.code, message: maskKey(e.detail, key) } };
  const message = (e as Error)?.message ?? String(e);
  return { ok: false, error: { code: "generic", message: maskKey(message, key).slice(0, 240) } };
}

/* ------------------------------------------------------------------ the request */

type CheckedQuery = { dims: string[]; filters: [string, string[]][] };

/**
 * Re-validate the cache-key query (it may come from a route's URL): real dates within AppLovin's lookback, known
 * dimension columns in request order, known filter parameters. Throws AppLovinError("invalid_request").
 */
function checkApi(api: AppLovinApiQuery, today: string): CheckedQuery {
  if (!isValidYmd(api.from) || !isValidYmd(api.to) || api.from > api.to) {
    throw new AppLovinError("invalid_request", `Invalid date range ${String(api.from)} – ${String(api.to)}`);
  }
  if (api.from < addDays(today, -LOOKBACK_DAYS)) throw new AppLovinError("invalid_request", "Start date is too far in the past", 400);
  if (api.mode !== "realtime" && api.mode !== "cohort") throw new AppLovinError("invalid_request", "Invalid report mode");
  if (api.attribution !== "click_and_view" && api.attribution !== "click") throw new AppLovinError("invalid_request", "Invalid attribution mode");
  const asked = new Set(api.dims ? api.dims.split(",") : []);
  const dims = API_DIM_ORDER.filter((d) => asked.has(d));
  const filters: [string, string[]][] = [];
  for (const line of api.filters ? api.filters.split("\n") : []) {
    const eq = line.indexOf("=");
    const param = eq > 0 ? line.slice(0, eq) : "";
    const values = line
      .slice(eq + 1)
      .split(",")
      .map((v) => v.trim())
      .filter(Boolean);
    if (API_FILTER_PARAMS.includes(param) && values.length) filters.push([param, values]);
  }
  return { dims, filters };
}

/**
 * One filter value, percent-encoded — including the characters encodeURIComponent leaves alone (! ' ( ) *): AppLovin
 * URL-decodes filter values twice, and a once-encoded "skx (" is refused with 400 "Invalid utf-8 string" (probed live
 * 2026-11-30), while the fully encoded one matches.
 */
const encodeFilterValue = (v: string): string => encodeURIComponent(v).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/**
 * The `webReport` parameters (report_type, format and api_key are client.ts's). `day_column`: event_day = Real time
 * (AppLovin's default), day = Cohort. Filter values are encoded one by one (encodeFilterValue: AppLovin URL-decodes
 * twice, a raw "%" is a 400) and joined with commas, which AppLovin reads as "any of".
 */
function requestParams(api: AppLovinApiQuery, q: CheckedQuery, metrics: readonly string[]): [string, string][] {
  const params: [string, string][] = [
    ["start", api.from],
    ["end", api.to],
    ["columns", [...q.dims, ...metrics].join(",")],
    ["attribution_mode", api.attribution],
    ["day_column", api.mode === "cohort" ? "day" : "event_day"],
    ["not_zero", "1"],
  ];
  for (const [param, values] of q.filters) params.push([param, values.map(encodeFilterValue).join(",")]);
  return params;
}

const finite = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

/** AppLovin's string row → AppLovinRow (dimensions as strings, metrics as numbers). */
function toRow(raw: Record<string, string>, dims: readonly string[]): AppLovinRow {
  const row: AppLovinRow = {};
  for (const d of dims) row[d] = raw[d] == null ? "" : String(raw[d]);
  for (const m of API_SUM_METRICS) row[m] = finite(raw[m]);
  if (raw[API_RATE_METRIC] != null && raw[API_RATE_METRIC] !== "") row[API_RATE_METRIC] = finite(raw[API_RATE_METRIC]);
  return row;
}

function sumRows(rows: readonly AppLovinRow[]): AppLovinRow {
  const total: AppLovinRow = {};
  for (const m of API_SUM_METRICS) total[m] = 0;
  for (const r of rows) for (const m of API_SUM_METRICS) total[m] = (total[m] as number) + (r[m] as number);
  if (rows.length === 1 && typeof rows[0][API_RATE_METRIC] === "number") total[API_RATE_METRIC] = rows[0][API_RATE_METRIC];
  return total;
}

const utcToday = () => new Date().toISOString().slice(0, 10);

/**
 * AppLovin's rows for `api` (one `webReport` call, every metric column), cached per store + query. Build the query with
 * apiQueryOf(parseAppLovinQuery(…)); render with buildAppLovinTable. Never throws.
 */
export async function getAppLovinReport(storeId: string, api: AppLovinApiQuery): Promise<DataResult<AppLovinReport>> {
  "use cache";
  cacheTag(`store:${storeId}`, `applovin:${storeId}`);
  const today = utcToday();
  let result: DataResult<AppLovinReport>;
  let key = "";
  try {
    const q = checkApi(api, today);
    const creds = await appLovinCredentials(storeId);
    key = creds.key;
    const nowMs = Date.now();
    const raw = creds.demo ? demoAppLovinRows(api, nowMs) : await appLovinGet(creds.key, requestParams(api, q, API_METRICS));
    // `not_zero=1` keeps a row whose only non-zero value is NV% (SOL's "Clouds", 2026-11-23 → 29: no impression,
    // click, spend or purchase, NV% 100): a row of zeros, dropped like AppLovin drops the all-zero ones
    const rows = raw.map((r) => toRow(r, q.dims)).filter((r) => API_SUM_METRICS.some((m) => r[m] !== 0));
    result = { ok: true, data: { dims: q.dims, rows, total: sumRows(rows), fetchedAt: nowMs } };
  } catch (e) {
    result = appLovinFailure(e, key);
    // ids and codes only: never the URL, the key or AppLovin's text
    console.warn(`[applovin] report ${storeId} ${api.from}…${api.to}: ${result.error.code}`);
  }
  return settle(result, api.to >= today ? "shopifyLive" : "shopifyReport");
}

/**
 * The options of a filter row's value picker, for [from, to] (clamped to AppLovin's lookback): the values AppLovin has
 * rows for (`not_zero=1`), sorted by label. Campaign / creative set → `{ value: id, label: name }` (a name shared by
 * several ids gets the id's start appended); empty values → EMPTY_VALUE ("—"); other labels are dimValueLabel(…, "en")
 * — relabel with the page's language if needed. Hours need no AppLovin call. Never throws.
 */
export async function getAppLovinValues(storeId: string, dim: FilterDimKey, from: string, to: string): Promise<DataResult<AppLovinValue[]>> {
  "use cache";
  cacheTag(`store:${storeId}`, `applovin:${storeId}`);
  let result: DataResult<AppLovinValue[]>;
  let key = "";
  try {
    if (!FILTER_DIMS.includes(dim)) throw new AppLovinError("invalid_request", `Unknown dimension ${String(dim)}`);
    if (dim === "hour") {
      result = { ok: true, data: hourOptions() };
    } else {
      const today = utcToday();
      const oldest = addDays(today, -LOOKBACK_DAYS);
      const f = isValidYmd(from) && from > oldest ? (from < today ? from : today) : oldest;
      const t = isValidYmd(to) && to >= f ? (to < today ? to : today) : today;
      const def = dimensionDef(dim);
      const api: AppLovinApiQuery = { from: f, to: t, mode: "realtime", attribution: "click_and_view", dims: apiColumnsOf(dim).join(","), filters: "" };
      const q = checkApi(api, today);
      const creds = await appLovinCredentials(storeId);
      key = creds.key;
      // with `not_zero=1`: a value with only late purchases (no impressions in the range) still has a report row, so
      // purchases count too (sales_28d holds every window's)
      const raw = creds.demo
        ? demoAppLovinRows(api, Date.now())
        : await appLovinGet(creds.key, requestParams(api, q, ["impressions", "clicks", "cost", "sales_28d"]));
      const byValue = new Map<string, string>();
      for (const r of raw) {
        const value = (def.idColumn ? r[def.idColumn] : r[def.apiColumn]) || EMPTY_VALUE;
        if (byValue.has(value)) continue;
        byValue.set(value, def.idColumn ? r[def.apiColumn] || value : dimValueLabel(dim, value, "en"));
      }
      const labels = [...byValue.values()];
      const values = [...byValue].map(([value, label]) => ({
        value,
        label: def.idColumn && labels.indexOf(label) !== labels.lastIndexOf(label) ? `${label} (${value.slice(0, 6)})` : label,
      }));
      values.sort((a, b) => Number(a.value === EMPTY_VALUE) - Number(b.value === EMPTY_VALUE) || collator.compare(a.label, b.label));
      result = { ok: true, data: values };
    }
  } catch (e) {
    result = appLovinFailure(e, key);
    console.warn(`[applovin] values ${storeId} ${String(dim)}: ${result.error.code}`);
  }
  return settle(result, "shopifyReport");
}

/* ------------------------------------------------------------------ the table (pure) */

/** A dimension cell: its value (date / week / month start, hour "0"–"23", an id, a country code …) and its text. */
export type AppLovinCell = { value: string; label: string };

export type AppLovinTableRow = {
  /** Stable React key: the grouped values. */
  key: string;
  dims: Partial<Record<DimKey, AppLovinCell>>;
  /** The visible metrics; null = "—" (÷0, or NV% of a merged row). */
  metrics: Partial<Record<MetricKey, number | null>>;
  /** How many AppLovin rows it adds up. */
  apiRows: number;
};

/** A plain column description (no functions: safe to pass to a Client Component). */
export type AppLovinMetricCol = { key: MetricKey; label: string; kind: MetricKind };

export type AppLovinTable = {
  /** Grouped dimensions, in DIMENSIONS order (the date first), with their English headers. */
  dimCols: { key: DimKey; label: string }[];
  /** Visible metrics, in `?cols=` order. */
  metricCols: AppLovinMetricCol[];
  /** Sorted rows of the current page (every row when built with `{ paged: false }`); [] when nothing is grouped. */
  rows: AppLovinTableRow[];
  /** Every row of every page added up (key "total", no dims). */
  total: AppLovinTableRow;
  /** Rows before paging. */
  rowCount: number;
  pages: number;
  /** The page shown (the query's, clamped to `pages`). */
  page: number;
  /** The sort applied (null: the sort column isn't shown — rows are in dimension order). */
  sort: { key: DimKey | MetricKey; dir: SortDir } | null;
};

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

const str = (v: string | number | undefined) => (v == null ? "" : String(v));

/** The hour of AppLovin's "13:00" as "13" (or "" when absent). */
function hourValue(v: string | number | undefined): string {
  const n = parseInt(str(v), 10);
  return Number.isInteger(n) ? String(n) : "";
}

/** A row's cell for a grouped dimension (the date bucketed by `gran`, its label clipped to the report's dates). */
function cellOf(dim: DimKey, row: AppLovinRow, q: AppLovinQuery, lang: Locale): AppLovinCell {
  const def = dimensionDef(dim);
  if (dim === "date") {
    const day = str(row.day);
    if (!day || q.gran === "day") return { value: day, label: day };
    const start = q.gran === "week" ? startOfWeek(day) : startOfMonth(day);
    const end = q.gran === "week" ? addDays(start, 6) : endOfMonth(day);
    return { value: start, label: `${start < q.from ? q.from : start} - ${end > q.to ? q.to : end}` };
  }
  if (dim === "hour") {
    const value = hourValue(row.hour);
    return { value, label: dimValueLabel("hour", value, lang) };
  }
  if (def.idColumn) {
    const value = str(row[def.idColumn]) || EMPTY_VALUE;
    return { value, label: str(row[def.apiColumn]) || dimValueLabel(dim, value, lang) };
  }
  const value = str(row[def.apiColumn]) || EMPTY_VALUE;
  return { value, label: dimValueLabel(dim, value, lang) };
}

/**
 * The code-side filters as one predicate (params.ts filterRunsInCode: AppLovin ignores filter_hour /
 * filter_campaign_type / filter_target_event, and no `filter_` parameter can name its empty value).
 */
function codeFilter(q: AppLovinQuery): (row: AppLovinRow) => boolean {
  const tests: ((row: AppLovinRow) => boolean)[] = [];
  for (const dim of FILTER_DIMS) {
    const f = q.filters[dim];
    if (!f?.values.length || !filterRunsInCode(dim, f)) continue;
    const column = codeFilterColumn(dim);
    const wanted = new Set(f.values.map((v) => (v === EMPTY_VALUE ? "" : v)));
    const valueOf = dim === "hour" ? (r: AppLovinRow) => hourValue(r.hour) : (r: AppLovinRow) => str(r[column]);
    tests.push(f.op === "not" ? (r) => !wanted.has(valueOf(r)) : (r) => wanted.has(valueOf(r)));
  }
  return (row) => tests.every((t) => t(row));
}

function addInto(acc: MetricInputs, row: AppLovinRow): void {
  for (const m of API_SUM_METRICS) acc[m] += typeof row[m] === "number" ? row[m] : finite(row[m]);
}

function metricsOf(inputs: MetricInputs, cols: readonly MetricKey[]): Partial<Record<MetricKey, number | null>> {
  const out: Partial<Record<MetricKey, number | null>> = {};
  for (const k of cols) {
    const v = metricDef(k).compute(inputs);
    out[k] = v != null && Number.isFinite(v) ? v : null;
  }
  return out;
}

function compareCells(dim: DimKey, a: AppLovinCell | undefined, b: AppLovinCell | undefined): number {
  const av = a?.value ?? "";
  const bv = b?.value ?? "";
  if (dim === "date") return av < bv ? -1 : av > bv ? 1 : 0;
  if (dim === "hour") return (av === "" ? -1 : Number(av)) - (bv === "" ? -1 : Number(bv));
  // the empty value ("—") last; then by text (numbers inside names compared as numbers), then by id
  const empty = Number(av === EMPTY_VALUE) - Number(bv === EMPTY_VALUE);
  return empty || collator.compare(a?.label ?? "", b?.label ?? "") || (av < bv ? -1 : av > bv ? 1 : 0);
}

/**
 * The table the page shows, from a cached report and the parsed query (pure: no I/O, no clock — safe to call on every
 * render, page change and re-sort without calling AppLovin):
 *  1. code-side filters (hour, goal type, target event) drop AppLovin rows;
 *  2. the rest are grouped by the grouped dimensions — campaigns and creative sets by id (names repeat), the date by
 *     day, Monday-start week or calendar month (labelled "start - end", clipped to the report's dates, like
 *     AppLovin's "weekIntervalStart - weekIntervalEnd");
 *  3. each group's additive metrics are summed and every ratio recomputed from the sums (columns.ts); the Total is the
 *     same over every remaining row, so it equals AppLovin's own dims-free total;
 *  4. rows are sorted — dates and hours chronologically, numbers numerically (null last either way), text naturally
 *     ("LF2" before "LF10") — ties broken by the grouped dimensions (date newest first, the rest A→Z);
 *  5. and paged (`opts.paged: false` keeps every row: the CSV export).
 * `opts.lang` localizes country names (default English).
 */
export function buildAppLovinTable(report: AppLovinReport, query: AppLovinQuery, opts: { lang?: Locale; paged?: boolean } = {}): AppLovinTable {
  const lang = opts.lang ?? "en";
  const keep = codeFilter(query);
  const group = query.group;
  const groups = new Map<string, { dims: Partial<Record<DimKey, AppLovinCell>>; inputs: MetricInputs; apiRows: number; nv: number | null }>();
  const totalInputs = emptyInputs();
  let totalRows = 0;
  let lastNv: number | null = null;

  for (const row of report.rows) {
    if (!keep(row)) continue;
    const nv = typeof row[API_RATE_METRIC] === "number" ? (row[API_RATE_METRIC] as number) : null;
    addInto(totalInputs, row);
    totalRows++;
    lastNv = nv;
    if (!group.length) continue;
    const cells: Partial<Record<DimKey, AppLovinCell>> = {};
    for (const dim of group) cells[dim] = cellOf(dim, row, query, lang);
    const key = group.map((d) => cells[d]!.value).join("\u0000");
    let g = groups.get(key);
    if (!g) {
      g = { dims: cells, inputs: emptyInputs(), apiRows: 0, nv };
      groups.set(key, g);
    }
    addInto(g.inputs, row);
    g.apiRows++;
  }

  const rows: AppLovinTableRow[] = [...groups].map(([key, g]) => {
    g.inputs.new_visitor_rate = g.apiRows === 1 ? g.nv : null;
    return { key: key.replace(/\u0000/g, "|"), dims: g.dims, metrics: metricsOf(g.inputs, query.cols), apiRows: g.apiRows };
  });
  totalInputs.new_visitor_rate = totalRows === 1 ? lastNv : null;
  const total: AppLovinTableRow = { key: "total", dims: {}, metrics: metricsOf(totalInputs, query.cols), apiRows: totalRows };

  // the sort applied: the asked column when it is shown, else AppLovin's default (date, newest first) when grouped
  let sort: AppLovinTable["sort"] = null;
  if ((group as string[]).includes(query.sort) || (query.cols as string[]).includes(query.sort)) sort = { key: query.sort, dir: query.dir };
  else if (group.includes("date")) sort = { key: "date", dir: "desc" };

  const tieBreak = (a: AppLovinTableRow, b: AppLovinTableRow) => {
    for (const dim of group) {
      if (sort?.key === dim) continue;
      const c = compareCells(dim, a.dims[dim], b.dims[dim]);
      if (c) return dim === "date" ? -c : c;
    }
    return 0;
  };
  rows.sort((a, b) => {
    if (sort) {
      const sign = sort.dir === "asc" ? 1 : -1;
      if ((group as string[]).includes(sort.key)) {
        const c = compareCells(sort.key as DimKey, a.dims[sort.key as DimKey], b.dims[sort.key as DimKey]);
        if (c) return sign * c;
      } else {
        const av = a.metrics[sort.key as MetricKey];
        const bv = b.metrics[sort.key as MetricKey];
        if (av == null || bv == null) {
          if (av != null) return -1;
          if (bv != null) return 1;
        } else if (av !== bv) return sign * (av - bv);
      }
    }
    return tieBreak(a, b);
  });

  const rowCount = rows.length;
  const paged = opts.paged !== false;
  const pages = paged ? Math.max(1, Math.ceil(rowCount / query.rows)) : 1;
  const page = paged ? Math.min(Math.max(1, query.page), pages) : 1;
  return {
    dimCols: group.map((key) => ({ key, label: dimColumnLabel(key, query.gran) })),
    metricCols: query.cols.map((key) => {
      const m = metricDef(key);
      return { key, label: m.label, kind: m.kind };
    }),
    rows: paged ? rows.slice((page - 1) * query.rows, page * query.rows) : rows,
    total,
    rowCount,
    pages,
    page,
    sort,
  };
}
