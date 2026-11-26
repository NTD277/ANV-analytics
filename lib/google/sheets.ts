import "server-only";
import { createHash, createSign } from "node:crypto";
import type { StoreConfig } from "@/lib/stores/repository";

/**
 * Minimal Google Sheets API v4 client authenticated as a service account (JWT bearer grant, RS256),
 * so the app needs no Google SDK. Configuration (server env only):
 *
 *   GOOGLE_SERVICE_ACCOUNT_JSON       the service account's key file (JSON), raw or base64-encoded
 *   GOOGLE_SHEET_ID                   default spreadsheet: its ID or full URL
 *   SHOPIFY_STORE_<KEY>_SHEET_ID      optional per-store spreadsheet (ID or URL)
 *   SHOPIFY_STORE_<KEY>_SHEET_TAB     optional tab name (default: the store's label / shop name)
 *   GOOGLE_ORDERS_SHEET_ID            spreadsheet of the Orders export (ID or URL)
 *   SHOPIFY_STORE_<KEY>_ORDERS_SHEET_ID  optional per-store Orders spreadsheet
 *
 * The spreadsheet must be shared with the service account's email as Editor.
 * The private key never leaves this module and is never logged.
 */

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export class SheetsError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = "SheetsError";
    this.code = code;
    this.status = status;
  }
}

/* ------------------------------------------------------------------ configuration */

export type ServiceAccount = { email: string; privateKey: string };

type AccountConfig = { ok: true; account: ServiceAccount } | { ok: false; reason: "missing" | "invalid" };

/**
 * JSON.parse that also accepts raw line breaks inside strings: a key file pasted in double quotes in
 * .env.local has its "\n" escapes turned into real newlines by dotenv, which strict JSON rejects.
 */
function parseKeyJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    let out = "";
    let inString = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inString && ch === "\\") {
        out += ch + (text[i + 1] ?? "");
        i++;
        continue;
      }
      if (ch === '"') inString = !inString;
      if (inString && ch === "\n") out += "\\n";
      else if (!(inString && ch === "\r")) out += ch;
    }
    return JSON.parse(out);
  }
}

function readServiceAccount(): AccountConfig {
  const raw = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return { ok: false, reason: "missing" };
  const text = raw.startsWith("{") ? raw : Buffer.from(raw, "base64").toString("utf8");
  try {
    const j = parseKeyJson(text) as { client_email?: unknown; private_key?: unknown };
    const email = typeof j.client_email === "string" ? j.client_email.trim() : "";
    // A key pasted through some UIs keeps its newlines escaped.
    const privateKey = typeof j.private_key === "string" ? j.private_key.replace(/\\n/g, "\n") : "";
    if (!email.includes("@") || !privateKey.includes("PRIVATE KEY")) return { ok: false, reason: "invalid" };
    return { ok: true, account: { email, privateKey } };
  } catch {
    return { ok: false, reason: "invalid" }; // never echo the parser message: it can quote the key
  }
}

/** Spreadsheet ID from an ID or any docs.google.com/spreadsheets/d/<id>/… URL. */
export function spreadsheetIdFrom(input: string | undefined): string | null {
  const v = input?.trim();
  if (!v) return null;
  const m = v.match(/\/spreadsheets\/d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,}$/.test(v) ? v : null;
}

export function spreadsheetUrl(spreadsheetId: string, sheetId?: number): string {
  return `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit${sheetId != null ? `#gid=${sheetId}` : ""}`;
}

export type SheetSetup =
  | { ok: true; account: ServiceAccount; spreadsheetId: string; tab: string }
  | { ok: false; tab: string; spreadsheetId: string | null; accountEmail: string | null; problems: SheetSetupProblem[] };

export type SheetSetupProblem = "account_missing" | "account_invalid" | "sheet_missing" | "sheet_invalid";

/**
 * What a spreadsheet receives: Order transactions (GOOGLE_SHEET_ID), Orders (GOOGLE_ORDERS_SHEET_ID), a store's PayPal
 * activity or a whole PayPal account's (both GOOGLE_PAYPAL_SHEET_ID).
 */
export type SheetDataset = "transactions" | "orders" | "paypal" | "paypalAccount";

/** Environment variable naming the spreadsheet of a dataset (for setup hints). */
export const SHEET_ID_ENV: Record<SheetDataset, string> = {
  transactions: "GOOGLE_SHEET_ID",
  orders: "GOOGLE_ORDERS_SHEET_ID",
  paypal: "GOOGLE_PAYPAL_SHEET_ID",
  paypalAccount: "GOOGLE_PAYPAL_SHEET_ID",
};

/**
 * Where a store's transactions (or orders) go, or what's missing. `fallbackName` = shop name (used when the
 * store has no label). Month tabs are "<base> MM/YY"; should the orders spreadsheet be the transactions one, orders
 * use "<base> Orders" so the two never share a tab. PayPal tabs are always "<base> PayPal" ("<base> PayPal MM/YY").
 * A whole PayPal account isn't a store's: see paypalAccountSheetSetup.
 */
export function sheetSetupFor(
  store: StoreConfig,
  fallbackName: string,
  dataset: Exclude<SheetDataset, "paypalAccount"> = "transactions",
): SheetSetup {
  const base = (store.sheet?.tab || store.label || fallbackName || store.id).trim().slice(0, 100);
  const account = readServiceAccount();
  const txnSheet = spreadsheetIdFrom(store.sheet?.spreadsheet || process.env.GOOGLE_SHEET_ID);
  const sheetInput =
    dataset === "orders"
      ? store.ordersSheet?.spreadsheet || process.env.GOOGLE_ORDERS_SHEET_ID
      : dataset === "paypal"
        ? store.paypalSheet?.spreadsheet || process.env.GOOGLE_PAYPAL_SHEET_ID
        : store.sheet?.spreadsheet || process.env.GOOGLE_SHEET_ID;
  const spreadsheetId = spreadsheetIdFrom(sheetInput);
  const tab =
    dataset === "paypal"
      ? `${base} PayPal`.slice(0, 100)
      : dataset === "orders" && spreadsheetId && spreadsheetId === txnSheet
        ? `${base} Orders`.slice(0, 100)
        : base;
  return setupOf(account, sheetInput, spreadsheetId, tab);
}

/**
 * Where a whole PayPal account goes: its one tab, named after it (its email), in its own spreadsheet
 * (PAYPAL_ACCOUNT_<KEY>_SHEET_ID / the lead store's PAYPAL_SHEET_ID) or GOOGLE_PAYPAL_SHEET_ID.
 */
export function paypalAccountSheetSetup(target: { name: string; spreadsheet?: string }): SheetSetup {
  const sheetInput = target.spreadsheet || process.env.GOOGLE_PAYPAL_SHEET_ID;
  return setupOf(readServiceAccount(), sheetInput, spreadsheetIdFrom(sheetInput), target.name.trim().slice(0, 100));
}

function setupOf(
  account: ReturnType<typeof readServiceAccount>,
  sheetInput: string | undefined,
  spreadsheetId: string | null,
  tab: string,
): SheetSetup {
  const problems: SheetSetupProblem[] = [];
  if (!account.ok) problems.push(account.reason === "missing" ? "account_missing" : "account_invalid");
  if (!spreadsheetId) problems.push(sheetInput?.trim() ? "sheet_invalid" : "sheet_missing");
  if (account.ok && spreadsheetId) return { ok: true, account: account.account, spreadsheetId, tab };
  return { ok: false, tab, spreadsheetId, accountEmail: account.ok ? account.account.email : null, problems };
}

/* ------------------------------------------------------------------ access token */

type CachedToken = { token: string; expiresAt: number };
const g = globalThis as typeof globalThis & { __googleTokens?: Map<string, CachedToken> };
const tokens = (g.__googleTokens ??= new Map<string, CachedToken>());

function tokenKey(a: ServiceAccount): string {
  return `${a.email}|${createHash("sha256").update(a.privateKey).digest("hex").slice(0, 16)}`;
}

const b64url = (s: string) => Buffer.from(s).toString("base64url");

/** Signed JWT assertion for the OAuth 2.0 JWT bearer grant. */
export function signAssertion(a: ServiceAccount, nowMs: number, aud = TOKEN_URL): string {
  const iat = Math.floor(nowMs / 1000);
  const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(
    JSON.stringify({ iss: a.email, scope: SCOPE, aud, iat, exp: iat + 3600 }),
  )}`;
  let signature: string;
  try {
    signature = createSign("RSA-SHA256").update(unsigned).sign(a.privateKey).toString("base64url");
  } catch {
    throw new SheetsError("google_key_invalid", "The private key in GOOGLE_SERVICE_ACCOUNT_JSON can't be used to sign.");
  }
  return `${unsigned}.${signature}`;
}

export type SheetsTransport = {
  fetch: typeof fetch;
  tokenUrl: string;
  apiBase: string;
  now: () => number;
  /** Waits between retries (tests pass a no-op). */
  sleep: (ms: number) => Promise<void>;
};

const defaultTransport: SheetsTransport = {
  fetch: ((input, init) => fetch(input, init)) as typeof fetch,
  tokenUrl: TOKEN_URL,
  apiBase: API_BASE,
  now: () => Date.now(),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
};

async function accessToken(a: ServiceAccount, t: SheetsTransport, force = false): Promise<string> {
  const key = tokenKey(a);
  const hit = tokens.get(key);
  if (!force && hit && hit.expiresAt - 60_000 > t.now()) return hit.token;
  const res = await t.fetch(t.tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: signAssertion(a, t.now()) }),
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number; error?: string; error_description?: string } | null;
  if (!res.ok || !body?.access_token) {
    const why = body?.error_description || body?.error || `HTTP ${res.status}`;
    throw new SheetsError("google_auth_failed", `Google rejected the service account: ${why}`, res.status);
  }
  tokens.set(key, { token: body.access_token, expiresAt: t.now() + (body.expires_in ?? 3600) * 1000 });
  return body.access_token;
}

/* ------------------------------------------------------------------ Sheets API */

export type SheetTab = { sheetId: number; title: string; rows: number; cols: number };
export type CellValue = string | number | boolean | null;

export type SheetsApi = {
  spreadsheetId: string;
  /** Title + tabs of the spreadsheet. */
  getSpreadsheet(): Promise<{ title: string; tabs: SheetTab[] }>;
  /** New tab, sized to `size` (default 1000 × 26) — Google counts every grid cell against the 10M-cell limit. */
  addTab(title: string, size?: { rows: number; cols: number }): Promise<SheetTab>;
  /** Grows a tab by `rows` / `cols` (Sheets refuses writes outside the grid). */
  expand(sheetId: number, add: { rows?: number; cols?: number }): Promise<void>;
  /** Unformatted values of an A1 range (trailing empty rows/cells are omitted by Google). */
  getValues(range: string): Promise<CellValue[][]>;
  /** Writes ranges as-is (valueInputOption RAW: no formulas, no date parsing). */
  writeValues(data: { range: string; values: CellValue[][] }[]): Promise<void>;
  /** Bold + frozen first row. */
  styleHeader(sheetId: number): Promise<void>;
  /**
   * Sorts rows [start, end) (0-based) of the tab by one column, ascending, moving whole rows (columns [0, cols)) —
   * the user's own cells and formulas go with their row, as with Data → Sort range.
   */
  sortRows(sheetId: number, rows: { start: number; end: number }, cols: number, byColumn: number): Promise<void>;
};

type GoogleErrorBody = { error?: { code?: number; message?: string; status?: string; details?: { reason?: string }[] } };

function toSheetsError(status: number, body: GoogleErrorBody | null, account: ServiceAccount): SheetsError {
  const e = body?.error;
  const message = e?.message ?? `HTTP ${status}`;
  const reasons = (e?.details ?? []).map((d) => d.reason ?? "");
  if (status === 403 && (reasons.includes("SERVICE_DISABLED") || /has not been used|is disabled/i.test(message))) {
    return new SheetsError("sheets_api_disabled", message, status);
  }
  if (status === 403) return new SheetsError("sheet_forbidden", `${account.email} can't edit this spreadsheet. ${message}`, status);
  if (status === 404) return new SheetsError("sheet_not_found", message, status);
  if (/above the limit of [d,.]+ cells/i.test(message)) return new SheetsError("sheet_full", message, status);
  return new SheetsError("google_error", message, status);
}

/**
 * Sheets API client for one spreadsheet. Re-mints the token once on 401, retries 5xx briefly and 429 for up to
 * about a minute (Google's quotas are per minute: 60 reads + 60 writes per service account), honoring Retry-After.
 */
export function sheetsClient(account: ServiceAccount, spreadsheetId: string, transport: Partial<SheetsTransport> = {}): SheetsApi {
  const t: SheetsTransport = { ...defaultTransport, ...transport };
  const base = `${t.apiBase}/${encodeURIComponent(spreadsheetId)}`;

  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let refreshed = false;
    let forceToken = false;
    for (let attempt = 0; ; attempt++) {
      const token = await accessToken(account, t, forceToken);
      forceToken = false;
      let res: Response;
      try {
        res = await t.fetch(base + path, {
          method,
          headers: { authorization: `Bearer ${token}`, ...(body ? { "content-type": "application/json" } : {}) },
          body: body ? JSON.stringify(body) : undefined,
          redirect: "error",
          cache: "no-store",
          signal: AbortSignal.timeout(60_000),
        });
      } catch (err) {
        if (attempt < 2) {
          await t.sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new SheetsError("google_error", `Couldn't reach Google Sheets: ${(err as Error).message}`);
      }
      if (res.ok) return (await res.json()) as T;
      const errBody = (await res.json().catch(() => null)) as GoogleErrorBody | null;
      if (res.status === 401 && !refreshed) {
        refreshed = true;
        forceToken = true;
        continue;
      }
      if (res.status === 429 && attempt < 6) {
        const after = Number(res.headers.get("retry-after"));
        const wait = Number.isFinite(after) && after > 0 ? after * 1000 : 1000 * 2 ** attempt; // 1, 2, 4 … 32 s
        await t.sleep(Math.min(32_000, wait) + Math.floor(Math.random() * 1000));
        continue;
      }
      if (res.status >= 500 && attempt < 4) {
        await t.sleep(Math.min(16_000, 1000 * 2 ** attempt));
        continue;
      }
      throw toSheetsError(res.status, errBody, account);
    }
  }

  type Props = { sheetId: number; title: string; gridProperties?: { rowCount?: number; columnCount?: number } };
  const toTab = (p: Props): SheetTab => ({
    sheetId: p.sheetId,
    title: p.title,
    rows: p.gridProperties?.rowCount ?? 0,
    cols: p.gridProperties?.columnCount ?? 0,
  });

  return {
    spreadsheetId,
    async getSpreadsheet() {
      const fields = "properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))";
      const r = await call<{ properties?: { title?: string }; sheets?: { properties: Props }[] }>(
        "GET",
        `?fields=${encodeURIComponent(fields)}`,
      );
      return { title: r.properties?.title ?? "", tabs: (r.sheets ?? []).map((s) => toTab(s.properties)) };
    },
    async addTab(title, size) {
      const gridProperties = { rowCount: Math.max(2, size?.rows ?? 1000), columnCount: Math.max(1, size?.cols ?? 26) };
      const r = await call<{ replies: { addSheet: { properties: Props } }[] }>("POST", ":batchUpdate", {
        requests: [{ addSheet: { properties: { title, gridProperties } } }],
      });
      return toTab(r.replies[0].addSheet.properties);
    },
    async expand(sheetId, add) {
      const requests = [
        add.rows ? { appendDimension: { sheetId, dimension: "ROWS", length: add.rows } } : null,
        add.cols ? { appendDimension: { sheetId, dimension: "COLUMNS", length: add.cols } } : null,
      ].filter(Boolean);
      if (requests.length) await call("POST", ":batchUpdate", { requests });
    },
    async getValues(range) {
      const q = new URLSearchParams({ majorDimension: "ROWS", valueRenderOption: "UNFORMATTED_VALUE", dateTimeRenderOption: "FORMATTED_STRING" });
      const r = await call<{ values?: CellValue[][] }>("GET", `/values/${encodeURIComponent(range)}?${q}`);
      return r.values ?? [];
    },
    async writeValues(data) {
      if (!data.length) return;
      await call("POST", "/values:batchUpdate", {
        valueInputOption: "RAW",
        data: data.map((d) => ({ range: d.range, majorDimension: "ROWS", values: d.values })),
      });
    },
    async sortRows(sheetId, rows, cols, byColumn) {
      await call("POST", ":batchUpdate", {
        requests: [
          {
            sortRange: {
              range: { sheetId, startRowIndex: rows.start, endRowIndex: rows.end, startColumnIndex: 0, endColumnIndex: cols },
              sortSpecs: [{ dimensionIndex: byColumn, sortOrder: "ASCENDING" }],
            },
          },
        ],
      });
    },
    async styleHeader(sheetId) {
      await call("POST", ":batchUpdate", {
        requests: [
          { updateSheetProperties: { properties: { sheetId, gridProperties: { frozenRowCount: 1 } }, fields: "gridProperties.frozenRowCount" } },
          {
            repeatCell: {
              range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
              cell: { userEnteredFormat: { textFormat: { bold: true } } },
              fields: "userEnteredFormat.textFormat.bold",
            },
          },
        ],
      });
    },
  };
}

/* ------------------------------------------------------------------ A1 helpers */

/** 1 → "A", 18 → "R", 27 → "AA". */
export function columnLetter(n: number): string {
  let s = "";
  for (let x = n; x > 0; x = Math.floor((x - 1) / 26)) s = String.fromCharCode(65 + ((x - 1) % 26)) + s;
  return s;
}

/** 'Tab name'!A1:R10 — the tab name is always quoted (quotes doubled). */
export function a1(tab: string, range: string): string {
  return `'${tab.replace(/'/g, "''")}'!${range}`;
}
