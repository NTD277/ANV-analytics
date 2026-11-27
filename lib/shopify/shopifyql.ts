import "server-only";
import { adminGraphql, ShopifyError } from "./client";

/**
 * ShopifyQL through Admin GraphQL `shopifyqlQuery` (requires read_reports).
 * Several queries are batched as aliases of one operation (max 5 per request); requests go through a per-store
 * queue (at most MAX_IN_FLIGHT_PER_STORE at a time).
 *
 * Facts (verified 2026-11 on API 2026-10):
 *  - rows are objects keyed by column name; every value is a string or null
 *  - parse errors → tableData null + parseErrors[]
 *  - generated columns: comparison_<m>__<ref>, percent_change_<m>__<ref> (percent units, relative),
 *    <m>__totals, comparison_<m>__<ref>__totals … — read by NAME, never by position
 *  - empty results come back as columns: [] and rows: []
 *  - sessions include bots unless WHERE human_or_bot_session = 'human'
 */

export type QlColumn = {
  name: string;
  dataType: string;
  displayName: string;
  dynamicType: string | null;
  originalColumnName: string | null;
};

export type QlRow = Record<string, string | null>;

export type QlTable = {
  columns: QlColumn[];
  rows: QlRow[];
  /** Index of rows that are the TOP-N "Other" remainder. */
  remainderRows: number[];
  warnings: string[];
};

export type QlResult = { ok: true; table: QlTable } | { ok: false; error: string; code?: string };

const FIELDS = `parseErrors parseWarnings tableData { columns { name dataType displayName dynamicColumnMetadata { type originalColumnName } } rows rowMetadata { topNRemainderColumnNames } }`;

type RawResponse = {
  parseErrors: string[];
  parseWarnings?: string[];
  tableData: {
    columns: { name: string; dataType: string; displayName: string; dynamicColumnMetadata?: { type: string; originalColumnName: string | null } | null }[];
    rows: QlRow[];
    rowMetadata?: { topNRemainderColumnNames: string[] }[];
  } | null;
} | null;

function toResult(raw: RawResponse): QlResult {
  if (!raw) return { ok: false, error: "No response" };
  if (raw.parseErrors?.length || !raw.tableData) return { ok: false, error: raw.parseErrors?.join("; ") || "No data", code: "parse_error" };
  const t = raw.tableData;
  return {
    ok: true,
    table: {
      columns: t.columns.map((c) => ({
        name: c.name,
        dataType: c.dataType,
        displayName: c.displayName,
        dynamicType: c.dynamicColumnMetadata?.type ?? null,
        originalColumnName: c.dynamicColumnMetadata?.originalColumnName ?? null,
      })),
      rows: Array.isArray(t.rows) ? t.rows : [],
      remainderRows: (t.rowMetadata ?? []).flatMap((m, i) => (m?.topNRemainderColumnNames?.length ? [i] : [])),
      warnings: raw.parseWarnings ?? [],
    },
  };
}

/**
 * A refused `shopifyqlQuery` (top-level ACCESS_DENIED with data:null → "access_denied", or a per-alias
 * ACCESS_DENIED) gets its own code. Callers only run ShopifyQL once read_reports is granted, so "missing
 * scope" would send the user after a scope they already have: the usual cause is protected customer data
 * (Level 2) or the plan, and Shopify's own message (kept in `error`) says which.
 */
export function qlErrorCode(code: string | undefined): string | undefined {
  return code === "access_denied" || code === "ACCESS_DENIED" ? "shopifyql_denied" : code;
}

/* ------------------------------------------------------------------ per-store queue */

/**
 * At most this many ShopifyQL requests per store are in flight; the rest wait in line. One Analytics view starts
 * about a dozen heavy queries at once (one cached loader per card, plus the Orders metrics strip and the Home row);
 * sent together they drain the store's API bucket, come back THROTTLED and adminGraphql sleeps up to 10 s before
 * each retry, so a long range ended in a wall of "rate limited" cards. Queued, they finish sooner and fail less.
 * Per server process (each instance has its own queue). Only ShopifyQL goes through it: order lists and counts are
 * cheap and must not wait behind analytics.
 */
const MAX_IN_FLIGHT_PER_STORE = 3;

type Lane = { active: number; high: (() => void)[]; normal: (() => void)[] };
const lanes = new Map<string, Lane>();

/** Run `fn` once the store has a free slot. `priority` requests (the KPI tiles' series) go before queued others. */
async function withSlot<T>(storeId: string, priority: boolean, fn: () => Promise<T>): Promise<T> {
  let lane = lanes.get(storeId);
  if (!lane) {
    lane = { active: 0, high: [], normal: [] };
    lanes.set(storeId, lane);
  }
  const own = lane;
  if (own.active < MAX_IN_FLIGHT_PER_STORE) own.active++;
  else await new Promise<void>((resolve) => (priority ? own.high : own.normal).push(resolve));
  try {
    return await fn();
  } finally {
    // hand the slot straight to the next request in line (active stays the same), or give it back
    const next = own.high.shift() ?? own.normal.shift();
    if (next) next();
    else if (--own.active === 0 && lanes.get(storeId) === own) lanes.delete(storeId);
  }
}

/**
 * Run several ShopifyQL queries. Keys must be valid GraphQL identifiers (they become aliases).
 * Never throws for query-level problems — each key gets its own QlResult.
 * Requests share the store's queue (MAX_IN_FLIGHT_PER_STORE); `priority` puts them ahead of queued ones.
 */
export async function runShopifyQL<K extends string>(
  storeId: string,
  queries: Record<K, string>,
  opts: { priority?: boolean } = {},
): Promise<Record<K, QlResult>> {
  const keys = Object.keys(queries) as K[];
  for (const k of keys) if (!/^[A-Za-z_]\w*$/.test(k)) throw new Error(`Invalid ShopifyQL alias "${k}"`);

  const chunks: K[][] = [];
  for (let i = 0; i < keys.length; i += 5) chunks.push(keys.slice(i, i + 5));

  const out = {} as Record<K, QlResult>;
  await Promise.all(
    chunks.map(async (chunk) => {
      const vars = chunk.map((k) => `$${k}: String!`).join(", ");
      const body = chunk.map((k) => `${k}: shopifyqlQuery(query: $${k}) { ${FIELDS} }`).join("\n");
      const op = `query ShopifyQL(${vars}) {\n${body}\n}`;
      const variables = Object.fromEntries(chunk.map((k) => [k, queries[k]]));
      try {
        const { data, errors } = await withSlot(storeId, opts.priority ?? false, () =>
          adminGraphql<Record<string, RawResponse>>(storeId, op, variables),
        );
        for (const k of chunk) {
          const err = errors.find((e) => e.path?.[0] === k);
          out[k] = data[k] ? toResult(data[k]) : { ok: false, error: err?.message ?? "No data", code: qlErrorCode(err?.extensions?.code) };
        }
      } catch (e) {
        const msg = e instanceof ShopifyError ? e.message : (e as Error).message;
        const code = e instanceof ShopifyError ? qlErrorCode(e.code) : undefined;
        for (const k of chunk) out[k] = { ok: false, error: msg, code };
      }
    }),
  );
  return out;
}

/* ------------------------------------------------------------------ reading helpers */

/** Parse a ShopifyQL cell to a number (null stays null). */
export function num(row: QlRow | undefined, column: string): number | null {
  const v = row?.[column];
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Column name helpers for COMPARE TO <ref> output. */
export const ql = {
  comparison: (metric: string, ref: string) => `comparison_${metric}__${ref}`,
  percentChange: (metric: string, ref: string) => `percent_change_${metric}__${ref}`,
  totals: (metric: string) => `${metric}__totals`,
  comparisonTotals: (metric: string, ref: string) => `comparison_${metric}__${ref}__totals`,
  percentChangeTotals: (metric: string, ref: string) => `percent_change_${metric}__${ref}__totals`,
  comparisonTime: (timeDim: string, ref: string) => `comparison_${timeDim}__${ref}`,
};

/** Escape a string literal for ShopifyQL (single quotes). */
export function qlString(value: string): string {
  return `'${value.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}
