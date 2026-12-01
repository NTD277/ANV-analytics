import { addDays, RANGE_PRESETS, rangeParamsFrom, resolveRange, type RangePreset } from "@/lib/date-range";
import { intlLocale, type Locale } from "@/lib/i18n/config";
import { DEFAULT_COLS, isMetricKey, type MetricKey } from "./columns";

/**
 * The AppLovin report's URL state (client-safe: the page, the Customize filters card, saved reports, the export and
 * values routes all parse and build it here). The URL is the single source of truth — Share is just the link
 * (user's decision 4, 2026-11-30) — and every default is left out of it.
 *
 * URL keys (defaults omitted):
 *   range, from, to        the shared date params (lib/date-range.ts), UTC; default `today`
 *   mode=cohort            Cohort (AppLovin `day_column=day`); Real time (`event_day`) is the default
 *   attr=click             "Clicks" attribution; "Clicks and views" (`click_and_view`) is the default
 *   group=date,hour        grouped dimensions (default `date,campaign`; `group=none` = nothing grouped, the Total only)
 *   gran=week|month        how the date is grouped (default `day`)
 *   <dim>=<v>&<dim>=<v2>   a filter row's values (repeated or comma-separated), <dim> = FILTER_DIMS
 *   <dim>_op=not|contains  its operator (`is` omitted)
 *   cols=impressions,…     visible metric columns, in order (default DEFAULT_COLS)
 *   sort, dir              sort column (a dimension or metric key) and direction (default `date` desc)
 *   p                      page (1-based)
 *   rows=25|100|200        rows per page (default 50)
 *
 * AppLovin's own limits (probed live 2026-11-30): a report starts at most LOOKBACK_DAYS ago (`Start date is too far in
 * the past`), and one with the `hour` column at most HOURLY_LOOKBACK_DAYS ago (`Hourly reporting is not available for
 * reports older than 30 days` — today−30 is already refused). parseAppLovinQuery moves the start forward to them and says
 * so (`clamped`). A range that ENDS before the window (e.g. "Last month" grouped by hour, late in a month) has no day
 * AppLovin can report: it is flagged `outside`, and the page explains that instead of showing another period's numbers.
 */

export type SP = Record<string, string | string[] | undefined>;

/**
 * Oldest start AppLovin accepts: today − 88 (UTC). 2026-09-03 accepted, 09-02 refused on 2026-11-30. With today that
 * is a window of LOOKBACK_DAYS + 1 = 89 calendar days (the clamp note's `{days}`).
 */
export const LOOKBACK_DAYS = 88;
/**
 * Oldest start of a report with the `hour` column: today − 29 (2026-11-01 accepted, 10-31 refused on 2026-11-30) — the
 * "30 days" of AppLovin's message, today included (HOURLY_LOOKBACK_DAYS + 1).
 */
export const HOURLY_LOOKBACK_DAYS = 29;

/**
 * The date picker's presets, in AppLovin's order (its dashboard bundle, 2026-11-30): Today, Yesterday, This week
 * (Monday start), Last week, This month, Last month, Last 7 days, Last 30 days, Year to date. "Last 7 / 30 days" are the
 * complete days BEFORE today on AppLovin too (`[d(-7), d(-1)]`) — the same as lib/date-range.ts. Any other shared
 * preset in a URL (e.g. carried over from another page) still resolves, clamped to the lookback.
 */
export const APPLOVIN_PRESETS: readonly RangePreset[] = [
  "today",
  "yesterday",
  "week_to_date",
  "last_week",
  "month_to_date",
  "last_month",
  "last_7_days",
  "last_30_days",
  "year_to_date",
];
export const DEFAULT_RANGE: RangePreset = "today";

export type AppLovinMode = "realtime" | "cohort";
export type AppLovinAttribution = "click_and_view" | "click";
export type AppLovinGranularity = "day" | "week" | "month";
export type SortDir = "asc" | "desc";
export type FilterOp = "is" | "not" | "contains";

export const ROWS_OPTIONS = [25, 50, 100, 200] as const;
export type RowsPerPage = (typeof ROWS_OPTIONS)[number];
export const DEFAULT_ROWS: RowsPerPage = 50;

/**
 * A filter value standing for AppLovin's empty string (e.g. `target_event` of a non-CPE campaign), which can't be a
 * URL value of its own. Shown as "—".
 */
export const EMPTY_VALUE = "_none";

/* ------------------------------------------------------------------ dimensions (Customize filters rows) */

export type DimKey = "date" | "hour" | "campaign" | "creative_set" | "goal_type" | "day_target" | "audience_strategy" | "target_event" | "country";
export type FilterDimKey = Exclude<DimKey, "date">;
/** Rows of AppLovin's card that a Report Key can't serve (decision 3: hidden, with one note). */
export type HiddenDimKey = "dynamic_catalog" | "bidding_strategy" | "tracking_platform" | "destination_url";

export type DimensionDef = {
  key: DimKey;
  /** The row's name in Customize filters, English like AppLovin ("Date range", "Country / Region"). */
  label: string;
  /** The table column's header (the date's follows `gran`: dateColumnLabel). */
  columnLabel: string;
  /** AppLovin's grey hint next to the row ("CPP / ROAS", "Day 0 / Day 7"). */
  hint?: string;
  /** Operators of its "Filter by" select ([] = no filter: the date row, whose filter is the date range). */
  ops: readonly FilterOp[];
  /** AppLovin `webReport` dimension column (its display value). */
  apiColumn: string;
  /** Stable id column, grouped and filtered on instead of the name (names repeat: SOL has two campaigns "LF1"). */
  idColumn: string | null;
  /**
   * Where the filter runs. "api": `filter_` / `filter_not_` / `filter_ilike_` parameters. "code": AppLovin silently
   * IGNORES `filter_hour`, `filter_campaign_type` and `filter_target_event` (verified 2026-11-30: `filter_campaign_type=
   * CPP` still returned IAP_ROAS rows), so the column is requested and the rows are filtered in lib/applovin/report.ts.
   * An "api" row that names AppLovin's empty value runs in code too (filterRunsInCode).
   */
  filterIn: "api" | "code" | null;
  /** Where the value picker's options come from: the values route (AppLovin), the 24 UTC hours, or nowhere. */
  values: "api" | "hours" | "none";
};

/**
 * The available rows, in AppLovin's order. Verified live on SOL (2026-11-30): `optimization_day_target` is a column
 * ("0") and its filter works (`=7` → no rows); `filter_ilike_` works on campaign, creative_set and country (comma =
 * any of the texts) and fails with HTTP 500 on audience_strategy; `filter_not_` works on campaign(_id_external),
 * creative_set(_id), country, audience_strategy and optimization_day_target; different filters combine with AND.
 */
export const DIMENSIONS: readonly DimensionDef[] = [
  { key: "date", label: "Date range", columnLabel: "Date", ops: [], apiColumn: "day", idColumn: null, filterIn: null, values: "none" },
  { key: "hour", label: "Hour (UTC)", columnLabel: "Hour (UTC)", ops: ["is", "not"], apiColumn: "hour", idColumn: null, filterIn: "code", values: "hours" },
  { key: "campaign", label: "Campaign", columnLabel: "Campaign", ops: ["is", "not", "contains"], apiColumn: "campaign", idColumn: "campaign_id_external", filterIn: "api", values: "api" },
  { key: "creative_set", label: "Creative set", columnLabel: "Creative set", ops: ["is", "not", "contains"], apiColumn: "creative_set", idColumn: "creative_set_id", filterIn: "api", values: "api" },
  { key: "goal_type", label: "Goal type", columnLabel: "Goal type", hint: "CPP / ROAS", ops: ["is", "not"], apiColumn: "campaign_type", idColumn: null, filterIn: "code", values: "api" },
  { key: "day_target", label: "Day target", columnLabel: "Day target", hint: "Day 0 / Day 7", ops: ["is", "not"], apiColumn: "optimization_day_target", idColumn: null, filterIn: "api", values: "api" },
  { key: "audience_strategy", label: "Audience strategy", columnLabel: "Audience strategy", ops: ["is", "not"], apiColumn: "audience_strategy", idColumn: null, filterIn: "api", values: "api" },
  { key: "target_event", label: "Target event", columnLabel: "Target event", ops: ["is", "not"], apiColumn: "target_event", idColumn: null, filterIn: "code", values: "api" },
  { key: "country", label: "Country / Region", columnLabel: "Country / Region", ops: ["is", "not"], apiColumn: "country", idColumn: null, filterIn: "api", values: "api" },
];

/** AppLovin's rows a Report Key can't serve (≈40 column names tried, all refused): listed for the "not available" note. */
export const HIDDEN_DIMENSIONS: readonly { key: HiddenDimKey; label: string }[] = [
  { key: "dynamic_catalog", label: "Is Dynamic Catalog" },
  { key: "bidding_strategy", label: "Bidding strategy" },
  { key: "tracking_platform", label: "Tracking platform" },
  { key: "destination_url", label: "Destination URL" },
];

/** AppLovin's columns a Report Key can't read (decision 3): for the same note. */
export const HIDDEN_METRIC_LABELS: readonly string[] = ["View product", "Add to cart", "Initiate checkout"];

export const DIM_KEYS: readonly DimKey[] = DIMENSIONS.map((d) => d.key);
export const FILTER_DIMS: readonly FilterDimKey[] = DIMENSIONS.filter((d) => d.ops.length > 0).map((d) => d.key as FilterDimKey);

const DIM_BY_KEY = new Map<string, DimensionDef>(DIMENSIONS.map((d) => [d.key, d]));

export function dimensionDef(key: DimKey): DimensionDef {
  return DIM_BY_KEY.get(key)!;
}

export function isDimKey(v: unknown): v is DimKey {
  return typeof v === "string" && DIM_BY_KEY.has(v);
}

/** A dimension with a filter row (every one but the date): the values route's `?dim=` guard. */
export function isFilterDimKey(v: unknown): v is FilterDimKey {
  return typeof v === "string" && (FILTER_DIMS as readonly string[]).includes(v);
}

/** The date column's header, like AppLovin's: Date / Week / Month. */
export function dateColumnLabel(gran: AppLovinGranularity): string {
  return gran === "week" ? "Week" : gran === "month" ? "Month" : "Date";
}

/** A grouped dimension's column header (English in both languages). */
export function dimColumnLabel(key: DimKey, gran: AppLovinGranularity): string {
  return key === "date" ? dateColumnLabel(gran) : dimensionDef(key).columnLabel;
}

/* ------------------------------------------------------------------ the parsed query */

export type DimFilter = { op: FilterOp; values: string[] };
export type AppLovinFilters = Partial<Record<FilterDimKey, DimFilter>>;

/** Every piece of the report's URL state, validated. Build links with appLovinSearch. */
export type AppLovinQuery = {
  /** The date preset (APPLOVIN_PRESETS, or any shared preset found in the URL) or "custom". */
  range: RangePreset | "custom";
  /** Inclusive UTC calendar dates, after clamping to AppLovin's limits. */
  from: string;
  to: string;
  /** Today in UTC (the date control's max, and the preset's anchor). */
  today: string;
  /** Why `from`/`to` were moved: AppLovin's 88-day lookback, or the 29-day limit of hourly data; null = as asked. */
  clamped: null | "lookback" | "hourly";
  /** The range the URL asked for, before clamping (▶ Run restores it, so a clamp never sticks to the URL). */
  requestedFrom: string;
  requestedTo: string;
  /**
   * The asked-for range ends before AppLovin's window (`clamped` says which window): there is nothing to report.
   * `from` / `to` then keep the asked-for dates (the date control shows them), and the page / export read nothing.
   */
  outside: boolean;
  mode: AppLovinMode;
  attribution: AppLovinAttribution;
  /** Grouped dimensions, in DIMENSIONS order ([] = nothing grouped: the Total only). */
  group: DimKey[];
  gran: AppLovinGranularity;
  /** Active filter rows (rows without values are absent). Values: ids for campaign / creative set `is` / `not`. */
  filters: AppLovinFilters;
  /** Visible metric columns, in order (never empty). */
  cols: MetricKey[];
  /** Requested sort column (a dimension or metric key); buildAppLovinTable reports the one actually applied. */
  sort: DimKey | MetricKey;
  dir: SortDir;
  page: number;
  rows: RowsPerPage;
};

/** Grouped by Date and Campaign unless the URL says otherwise (user's request 2026-12-01). */
export const DEFAULT_GROUP: readonly DimKey[] = ["date", "campaign"];
export const DEFAULT_GRAN: AppLovinGranularity = "day";
export const DEFAULT_MODE: AppLovinMode = "realtime";
export const DEFAULT_ATTRIBUTION: AppLovinAttribution = "click_and_view";
/** AppLovin's default sort (its reporting store: `sorterInfos: [{ field: "day", direction: DESCEND }]`). */
export const DEFAULT_SORT: DimKey = "date";
export const DEFAULT_DIR: SortDir = "desc";

/**
 * The keys that make sense on another store's AppLovin page (store switcher, components/client/store-search.tsx):
 * dates, modes, grouping, columns, sort and page size — not the filter values, which name one account's campaigns.
 */
export const APPLOVIN_KEEP_KEYS = ["range", "from", "to", "mode", "attr", "group", "gran", "cols", "sort", "dir", "rows"] as const;

type ParamSource = SP | URLSearchParams;

function allOf(src: ParamSource, key: string): string[] {
  if (src instanceof URLSearchParams) return src.getAll(key);
  const v = src[key];
  return Array.isArray(v) ? v : v == null ? [] : [v];
}
function oneOf(src: ParamSource, key: string): string | undefined {
  return allOf(src, key)[0];
}
/** Repeated and/or comma-separated values, trimmed, without empties and control characters. */
function listOf(src: ParamSource, key: string): string[] {
  return allOf(src, key)
    .flatMap((x) => x.split(","))
    .map((x) => x.replace(/[\u0000-\u001f\u007f]/g, "").trim())
    .filter(Boolean);
}

const ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_VALUES = 50;

/**
 * A filter value as stored in the URL, or null when it can't be one. Exact filters on campaign / creative set use their
 * ids (a name may contain a comma, which AppLovin's comma-separated `filter_` values can't express); "contains" keeps
 * free text (commas already split it into alternatives: AppLovin ORs them). Countries are lowercase ISO-2, as AppLovin
 * returns and matches them (case-sensitive: `filter_country=US` finds nothing). Hours are "0" … "23".
 */
function cleanValue(dim: FilterDimKey, op: FilterOp, raw: string): string | null {
  const v = raw.slice(0, 200);
  if (op === "contains") return v.slice(0, 100);
  // AppLovin's empty value ("—" in the pickers): matched in our code (filterRunsInCode), whatever the row
  if (v === EMPTY_VALUE) return dim === "hour" ? null : v;
  switch (dim) {
    case "hour": {
      const h = Number(v.replace(/:00$/, ""));
      return Number.isInteger(h) && h >= 0 && h <= 23 ? String(h) : null;
    }
    case "campaign":
    case "creative_set":
      return ID.test(v) ? v : null;
    case "country":
      return /^[a-z]{2}$/i.test(v) ? v.toLowerCase() : null;
    case "day_target":
      return /^\d{1,3}$/.test(v) ? String(Number(v)) : null;
    case "audience_strategy":
      return /^[A-Za-z0-9_ -]{1,60}$/.test(v) ? v : null;
    case "goal_type":
    case "target_event":
      return /^[A-Za-z0-9_ .:-]{1,80}$/.test(v) ? v : null;
  }
}

function parseFilters(src: ParamSource): AppLovinFilters {
  const out: AppLovinFilters = {};
  for (const dim of FILTER_DIMS) {
    const def = dimensionDef(dim);
    const rawOp = oneOf(src, `${dim}_op`);
    const op: FilterOp = rawOp === "not" || rawOp === "contains" ? rawOp : "is";
    if (!def.ops.includes(op)) continue;
    const values: string[] = [];
    for (const raw of listOf(src, dim)) {
      const v = cleanValue(dim, op, raw);
      if (v !== null && !values.includes(v)) values.push(v);
      if (values.length >= MAX_VALUES) break;
    }
    if (dim === "hour") values.sort((a, b) => Number(a) - Number(b));
    if (values.length) out[dim] = { op, values };
  }
  return out;
}

function parseGroup(src: ParamSource): DimKey[] {
  const raw = listOf(src, "group");
  if (!raw.length) return [...DEFAULT_GROUP];
  if (raw.includes("none")) return [];
  const picked = DIM_KEYS.filter((k) => raw.includes(k));
  return picked.length ? picked : [...DEFAULT_GROUP];
}

function parseCols(src: ParamSource): MetricKey[] {
  const out: MetricKey[] = [];
  for (const v of listOf(src, "cols")) if (isMetricKey(v) && !out.includes(v)) out.push(v);
  return out.length ? out : [...DEFAULT_COLS];
}

/** True when the report reads AppLovin's `hour` column (grouped or filtered by hour): its 29-day limit applies. */
export function usesHour(q: Pick<AppLovinQuery, "group" | "filters">): boolean {
  return q.group.includes("hour") || Boolean(q.filters.hour);
}

/**
 * Parse and whitelist the page's search params (a Next `searchParams` object or URLSearchParams). `todayUtc` is today's
 * UTC date ("YYYY-MM-DD"), read by the caller after a dynamic API (the page's session check) — never inside here, so
 * the same URL parses the same way on the server and in a client component.
 */
export function parseAppLovinQuery(src: ParamSource, todayUtc: string): AppLovinQuery {
  const sp: SP = src instanceof URLSearchParams ? { range: src.get("range") ?? undefined, from: src.get("from") ?? undefined, to: src.get("to") ?? undefined } : src;
  const resolved = resolveRange(rangeParamsFrom(sp), "UTC", new Date(`${todayUtc}T12:00:00Z`), { range: DEFAULT_RANGE, compare: "none" });
  const filters = parseFilters(src);
  const group = parseGroup(src);

  let from = resolved.from;
  const to = resolved.to;
  let clamped: AppLovinQuery["clamped"] = null;
  // the window's oldest day: the hourly one when the report reads the hour column (the narrower of the two)
  const hourly = usesHour({ group, filters });
  const oldest = addDays(resolved.today, -(hourly ? HOURLY_LOOKBACK_DAYS : LOOKBACK_DAYS));
  // never invent a day: a range wholly before the window keeps its own dates and is flagged (nothing is read)
  const outside = to < oldest;
  if (from < oldest) {
    if (!outside) from = oldest;
    // an hourly report that also ends before the 89-day window is the lookback's case: dropping Hour wouldn't help
    clamped = hourly && to >= addDays(resolved.today, -LOOKBACK_DAYS) ? "hourly" : "lookback";
  }

  const sortRaw = oneOf(src, "sort");
  const sort: DimKey | MetricKey = isDimKey(sortRaw) || isMetricKey(sortRaw) ? sortRaw : DEFAULT_SORT;
  const dirRaw = oneOf(src, "dir");
  const page = Number(oneOf(src, "p"));
  const rows = Number(oneOf(src, "rows"));
  const gran = oneOf(src, "gran");

  return {
    range: resolved.preset,
    from,
    to,
    today: resolved.today,
    clamped,
    requestedFrom: resolved.from,
    requestedTo: resolved.to,
    outside,
    mode: oneOf(src, "mode") === "cohort" ? "cohort" : "realtime",
    attribution: oneOf(src, "attr") === "click" ? "click" : "click_and_view",
    group,
    gran: gran === "week" || gran === "month" ? gran : "day",
    filters,
    cols: parseCols(src),
    sort,
    dir: dirRaw === "asc" || dirRaw === "desc" ? dirRaw : DEFAULT_DIR,
    page: Number.isInteger(page) && page >= 1 && page <= 10_000 ? page : 1,
    rows: (ROWS_OPTIONS as readonly number[]).includes(rows) ? (rows as RowsPerPage) : DEFAULT_ROWS,
  };
}

const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

/**
 * The query string (no leading "?"; "" when everything is default) of `query` with `overrides` applied — what ▶ Run,
 * Save report, sort headers, pagination and the toolbar navigate to. Defaults are left out, filters are written in
 * DIMENSIONS order, so one report has one URL.
 *  - Any override other than `page` sends the report back to page 1 (a new sort, filter or page size starts over).
 *  - To set dates, override `range` too: `{ range: "custom", from, to }`.
 *  - Commas stay literal ("group=date,campaign"): they separate values everywhere in this URL.
 */
export function appLovinSearch(query: AppLovinQuery, overrides: Partial<AppLovinQuery> = {}): string {
  const q: AppLovinQuery = { ...query, ...overrides };
  if (Object.keys(overrides).length && !("page" in overrides)) q.page = 1;
  const p = new URLSearchParams();
  if (q.range === "custom") {
    p.set("range", "custom");
    // the dates the user asked for, not the clamped ones: the clamp is derived from the URL on every parse, so a
    // report that stops reading hours (Run without Hour) gets its whole range back
    p.set("from", "from" in overrides ? q.from : q.requestedFrom);
    p.set("to", "to" in overrides ? q.to : q.requestedTo);
  } else if (q.range !== DEFAULT_RANGE) p.set("range", q.range);
  if (q.mode !== DEFAULT_MODE) p.set("mode", q.mode);
  if (q.attribution !== DEFAULT_ATTRIBUTION) p.set("attr", q.attribution);
  const group = DIM_KEYS.filter((k) => q.group.includes(k));
  if (!sameList(group, DEFAULT_GROUP)) p.set("group", group.length ? group.join(",") : "none");
  if (q.gran !== DEFAULT_GRAN) p.set("gran", q.gran);
  for (const dim of FILTER_DIMS) {
    const f = q.filters[dim];
    if (!f?.values.length) continue;
    for (const v of f.values) p.append(dim, v);
    if (f.op !== "is") p.set(`${dim}_op`, f.op);
  }
  if (!sameList(q.cols, DEFAULT_COLS)) p.set("cols", q.cols.join(","));
  if (q.sort !== DEFAULT_SORT) p.set("sort", q.sort);
  if (q.dir !== DEFAULT_DIR) p.set("dir", q.dir);
  if (q.page > 1) p.set("p", String(q.page));
  if (q.rows !== DEFAULT_ROWS) p.set("rows", String(q.rows));
  return p.toString().replace(/%2C/gi, ",");
}

/** How many filter rows are active (the collapsed card's badge). */
export function activeFilterCount(q: Pick<AppLovinQuery, "filters">): number {
  return FILTER_DIMS.filter((d) => q.filters[d]?.values.length).length;
}

/**
 * The sort a click on column `key` asks for: the same column flips its direction; another one starts descending for
 * metrics and the date (newest / biggest first, AppLovin's default), ascending for the other dimensions.
 * `current` = the sort buildAppLovinTable applied (AppLovinTable.sort).
 */
export function nextSort(current: { key: DimKey | MetricKey; dir: SortDir } | null, key: DimKey | MetricKey): { sort: DimKey | MetricKey; dir: SortDir } {
  if (current?.key === key) return { sort: key, dir: current.dir === "asc" ? "desc" : "asc" };
  return { sort: key, dir: isMetricKey(key) || key === "date" ? "desc" : "asc" };
}

/* ------------------------------------------------------------------ the AppLovin request (cache key) */

/**
 * What getAppLovinReport sends to AppLovin — and its cache key, so primitives only: no secret, nothing per viewer.
 * Sort, paging, columns, the week / month roll-up and the code-side filters (hour, goal type, target event) are NOT in
 * it: they are applied to the cached rows (buildAppLovinTable), so changing them never calls AppLovin again.
 */
export type AppLovinApiQuery = {
  /** Inclusive UTC dates (`start`, `end`). */
  from: string;
  to: string;
  mode: AppLovinMode;
  attribution: AppLovinAttribution;
  /** AppLovin dimension columns, comma-separated, in API_DIM_ORDER ("" = one total row). */
  dims: string;
  /**
   * Server-side filters, one `filter_…=v1,v2` line per row, "\n"-separated, values NOT URL-encoded (report.ts encodes
   * each value, as AppLovin decodes twice). "" = none.
   */
  filters: string;
};

/** Every dimension column the report may request, in request order. */
export const API_DIM_ORDER = [
  "day",
  "hour",
  "campaign_id_external",
  "campaign",
  "creative_set_id",
  "creative_set",
  "campaign_type",
  "optimization_day_target",
  "audience_strategy",
  "target_event",
  "country",
] as const;
export type ApiDim = (typeof API_DIM_ORDER)[number];

/** Server-side filter parameter names report.ts accepts (anything else in AppLovinApiQuery.filters is dropped). */
export const API_FILTER_PARAMS: readonly string[] = [
  "filter_campaign_id_external",
  "filter_not_campaign_id_external",
  "filter_ilike_campaign",
  "filter_creative_set_id",
  "filter_not_creative_set_id",
  "filter_ilike_creative_set",
  "filter_optimization_day_target",
  "filter_not_optimization_day_target",
  "filter_audience_strategy",
  "filter_not_audience_strategy",
  "filter_country",
  "filter_not_country",
];

/** The AppLovin columns a dimension needs: its id (when it has one) and its display value. */
export function apiColumnsOf(dim: DimKey): ApiDim[] {
  const d = dimensionDef(dim);
  return (d.idColumn ? [d.idColumn, d.apiColumn] : [d.apiColumn]) as ApiDim[];
}

/**
 * Whether a filter row is applied to the rows in our code (lib/applovin/report.ts) rather than sent as an AppLovin
 * `filter_` parameter: the rows AppLovin ignores (`filterIn: "code"`: hour, goal type, target event), and an
 * "is" / "is not" that includes AppLovin's empty value (EMPTY_VALUE, "—" in the picker) — `filter_x=` can't name an
 * empty string, and dropping it would silently show the unfiltered report under an active filter.
 */
export function filterRunsInCode(dim: FilterDimKey, f: DimFilter): boolean {
  const def = dimensionDef(dim);
  return def.filterIn === "code" || (def.filterIn === "api" && f.op !== "contains" && f.values.includes(EMPTY_VALUE));
}

/** The AppLovin column a code-side filter compares: the id for campaign / creative set (what the URL holds). */
export function codeFilterColumn(dim: FilterDimKey): ApiDim {
  const def = dimensionDef(dim);
  return (def.idColumn ?? def.apiColumn) as ApiDim;
}

/** The AppLovin request of a parsed query (see AppLovinApiQuery). */
export function apiQueryOf(q: AppLovinQuery): AppLovinApiQuery {
  const cols = new Set<string>();
  for (const dim of q.group) for (const c of apiColumnsOf(dim)) cols.add(c);
  // code-side filters need their column on every row, grouped or not
  for (const dim of FILTER_DIMS) {
    const f = q.filters[dim];
    if (f?.values.length && filterRunsInCode(dim, f)) cols.add(codeFilterColumn(dim));
  }
  const lines: string[] = [];
  for (const dim of FILTER_DIMS) {
    const f = q.filters[dim];
    const def = dimensionDef(dim);
    if (!f?.values.length || def.filterIn !== "api" || filterRunsInCode(dim, f)) continue;
    const column = f.op === "contains" ? def.apiColumn : (def.idColumn ?? def.apiColumn);
    const prefix = f.op === "contains" ? "filter_ilike_" : f.op === "not" ? "filter_not_" : "filter_";
    lines.push(`${prefix}${column}=${f.values.join(",")}`);
  }
  return {
    from: q.from,
    to: q.to,
    mode: q.mode,
    attribution: q.attribution,
    dims: API_DIM_ORDER.filter((c) => cols.has(c)).join(","),
    filters: lines.join("\n"),
  };
}

/* ------------------------------------------------------------------ value labels */

const regionNames = new Map<string, Intl.DisplayNames | null>();
function regionName(code: string, lang: Locale): string | null {
  if (!regionNames.has(lang)) {
    try {
      regionNames.set(lang, new Intl.DisplayNames([intlLocale[lang]], { type: "region" }));
    } catch {
      regionNames.set(lang, null);
    }
  }
  try {
    const name = regionNames.get(lang)?.of(code.toUpperCase());
    return name && name !== code.toUpperCase() ? name : null;
  } catch {
    return null;
  }
}

/** AppLovin's `campaign_type` as the dashboard's Goal type: "IAP_ROAS" → "ROAS", "CPP" → "CPP". */
export function goalTypeLabel(value: string): string {
  const v = value.toUpperCase().replace(/^IAP_/, "");
  return ["CPP", "ROAS", "CPE", "CPI", "CPL"].includes(v) ? v : value;
}

/**
 * How a dimension value is shown (table cells, value pickers, filter chips). Campaign and creative set values are ids:
 * their names come with the data (rows, the values route), so they are returned as is here. Countries are localized
 * ("United States (US)" / "Hoa Kỳ (US)"): call it on the server and pass the string down (ICU differs by runtime).
 */
export function dimValueLabel(dim: DimKey, value: string, lang: Locale): string {
  if (value === EMPTY_VALUE || value === "") return "—";
  switch (dim) {
    case "hour": {
      const h = Number(value.replace(/:00$/, ""));
      return Number.isInteger(h) ? `${String(h).padStart(2, "0")}:00` : value;
    }
    case "goal_type":
      return goalTypeLabel(value);
    case "day_target":
      return /^\d+$/.test(value) ? `Day ${Number(value)}` : value;
    case "audience_strategy":
      return value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, " ");
    case "country": {
      const name = regionName(value, lang);
      return name ? `${name} (${value.toUpperCase()})` : value.toUpperCase();
    }
    default:
      return value;
  }
}

/** The 24 options of the Hour (UTC) picker. */
export function hourOptions(): { value: string; label: string }[] {
  return Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: `${String(h).padStart(2, "0")}:00` }));
}

/** Presets that RANGE_PRESETS knows (a guard for callers building `range` values). */
export function isRangePreset(v: unknown): v is RangePreset {
  return typeof v === "string" && (RANGE_PRESETS as readonly string[]).includes(v);
}
