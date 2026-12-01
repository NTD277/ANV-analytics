import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { normalizeEmail } from "@/lib/admin-groups";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { demoStoreConfig } from "@/lib/shopify/demo";

/**
 * Store credentials live server-side only:
 *  - data/stores.json      → added from the UI, secrets AES-256-GCM encrypted with APP_SECRET
 *  - SHOPIFY_STORES (env)  → optional JSON array, read-only in the UI
 * Nothing from this module may be passed to a Client Component except via `toPublicStore`.
 */

export type PayPalCredentials = {
  clientId: string;
  clientSecret: string;
  sandbox: boolean;
};

/**
 * AppLovin's read-only Report Key (ads.applovin.com → account → Keys → "Report Key"): SHOPIFY_STORE_<KEY>_REPORTING_KEY,
 * or the Connect page's "Report Key AppLovin" field (encrypted in data/stores.json). It travels in AppLovin's query
 * string, so it is as secret as a password: lib/applovin/* reads it inside the cache scope only and masks it from
 * every message; only `PublicStore.hasAppLovin` (a boolean) ever leaves the server.
 */
export type AppLovinCredentials = {
  reportKey: string;
};

export type StoreConfig = {
  /** URL slug, derived from the myshopify subdomain. */
  id: string;
  /** Canonical `xxx.myshopify.com` domain. */
  domain: string;
  /** Optional display label (falls back to the shop name from Shopify). */
  label?: string;
  /**
   * Login email of the store owner's Shopify account (LOGIN_EMAIL): the stores are grouped by it. Configured,
   * because Shopify only exposes it (shop.accountOwner + read_users) to apps on Plus / Advanced stores.
   */
  loginEmail?: string;
  /**
   * Email of the PayPal account the store's PayPal payments and payouts go to (PAYPAL_EMAIL). Often not the
   * Shopify login email; configured, because PayPal's REST API doesn't return the account's own email.
   */
  paypalEmail?: string;
  clientId: string;
  clientSecret: string;
  /** PayPal REST credentials: the store's own, or those of another store using the same PayPal account. */
  paypal?: PayPalCredentials;
  /** Set when this store shares its PayPal account with other configured stores (see linkPaypalAccounts). */
  paypalAccount?: PaypalAccount;
  /** AppLovin Report Key: shows the "AppLovin report" page (lib/applovin/report.ts). */
  applovin?: AppLovinCredentials;
  /** Google Sheets destination of the transactions "Export to Sheets" (env stores only); monthly=false opts out of the daily cron. */
  sheet?: { spreadsheet?: string; tab?: string; monthly?: boolean };
  /** Google Sheets destination of the Orders export (env stores only); monthly=false opts out of the daily cron. */
  ordersSheet?: { spreadsheet?: string; monthly?: boolean };
  /**
   * Google Sheets destination of the PayPal exports (env stores only); monthly=false opts the store's PayPal tabs out
   * of the daily cron, accountMonthly=false the PayPal account's tabs (see PaypalAccount.monthly).
   */
  paypalSheet?: PaypalSheetConfig;
  source: "env" | "file";
  createdAt: string;
};

/**
 * The PayPal account a store's PayPal is read through, when it isn't simply the store's own credentials: an account
 * of its own (PAYPAL_ACCOUNT_<KEY>_*, matched by email) or one shared by several stores (same PAYPAL_EMAIL, or the
 * same PayPal client ID). `lead` = the id the account is read as — the env account's id ("pp.<key>") or the store
 * whose credentials read it — so every store using it shares one PayPal read (and its cache).
 */
export type PaypalAccount = {
  lead: string;
  /** Stores using the account (this one included). More than one = shared (see isPaypalShared). */
  stores: string[];
  /** The account's email (lowercase) when the group is keyed by PAYPAL_EMAIL; null when only the client ID links it. */
  email: string | null;
  /** False when any store of the group turned the account's daily export off (PAYPAL_ACCOUNT_SHEET_MONTHLY=0). */
  monthly: boolean;
};

export type PaypalSheetConfig = { spreadsheet?: string; monthly?: boolean; accountMonthly?: boolean };

/** Several stores use this store's PayPal account (their transactions are told apart by order). */
export function isPaypalShared(store: Pick<StoreConfig, "paypalAccount">): boolean {
  return (store.paypalAccount?.stores.length ?? 0) > 1;
}

/**
 * A PayPal account configured on its own, without a Shopify store (user's choice, 2026-11-16):
 *   PAYPAL_ACCOUNT_<KEY>_EMAIL, PAYPAL_ACCOUNT_<KEY>_CLIENT_ID, PAYPAL_ACCOUNT_<KEY>_CLIENT_SECRET
 *   optional: PAYPAL_ACCOUNT_<KEY>_SANDBOX=1, PAYPAL_ACCOUNT_<KEY>_SHEET_ID (another PayPal spreadsheet),
 *             PAYPAL_ACCOUNT_<KEY>_SHEET_MONTHLY=0 (no daily export)
 * Stores whose PAYPAL_EMAIL (or PayPal client ID) is the account's use it — they need no PayPal credentials.
 */
export type EnvPaypalAccount = {
  /** "pp.<key>" — never a store id (store ids have no dots). */
  id: string;
  email: string;
  paypal: PayPalCredentials;
  spreadsheet?: string;
  monthly: boolean;
};

const ENV_ACCOUNT_PREFIX = "pp.";

let envAccountsCache: { key: string; accounts: EnvPaypalAccount[] } | null = null;

/** A PayPal account's variables, by the PAYPAL_ACCOUNT_<KEY>_ suffix (EMAIL, CLIENT_ID, …). */
type AccountVars = { name: string; key: string; get: (suffix: string) => string | undefined };

/** SHOPIFY_STORE_<KEY>_ variables read for a PayPal account when <KEY> has no _DOMAIN (no Shopify store). */
const STORE_STYLE: Record<string, string> = {
  EMAIL: "PAYPAL_EMAIL",
  CLIENT_ID: "PAYPAL_CLIENT_ID",
  CLIENT_SECRET: "PAYPAL_CLIENT_SECRET",
  SANDBOX: "PAYPAL_SANDBOX",
  SHEET_ID: "PAYPAL_SHEET_ID",
  SHEET_MONTHLY: "PAYPAL_ACCOUNT_SHEET_MONTHLY",
};

/**
 * PayPal accounts configured without a store, parsed once per configuration (problems are logged once, by variable
 * name only): PAYPAL_ACCOUNT_<KEY>_*, and — the same thing written the stores' way (user's .env, 2026-11-18) —
 * SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL / _PAYPAL_CLIENT_ID / _PAYPAL_CLIENT_SECRET with no SHOPIFY_STORE_<KEY>_DOMAIN
 * (a key without a domain is no Shopify store, so its PayPal would otherwise be ignored). PAYPAL_ACCOUNT_ ones win
 * on the same key, email or client ID.
 */
export function readEnvPaypalAccounts(): EnvPaypalAccount[] {
  const vars = Object.keys(process.env)
    .filter((k) => k.startsWith("PAYPAL_ACCOUNT_") || (k.startsWith("SHOPIFY_STORE_") && (k.includes("_PAYPAL_") || k.endsWith("_DOMAIN"))))
    .sort();
  const cacheKey = JSON.stringify(vars.map((k) => [k, process.env[k]]));
  if (envAccountsCache?.key === cacheKey) return envAccountsCache.accounts;
  const value = (k: string) => process.env[k]?.trim() || undefined;
  const sources: AccountVars[] = [];
  for (const name of vars) {
    const m = name.match(/^PAYPAL_ACCOUNT_([A-Z0-9_]+?)_EMAIL$/);
    if (m) sources.push({ name: `PAYPAL_ACCOUNT_${m[1]}`, key: m[1], get: (s) => value(`PAYPAL_ACCOUNT_${m[1]}_${s}`) });
  }
  const storeKeys = new Set<string>();
  for (const name of vars) {
    const m = name.match(/^SHOPIFY_STORE_([A-Z0-9_]+?)_PAYPAL_(?:EMAIL|CLIENT_ID|CLIENT_SECRET)$/);
    if (m && !value(`SHOPIFY_STORE_${m[1]}_DOMAIN`)) storeKeys.add(m[1]);
  }
  for (const k of [...storeKeys].sort()) {
    sources.push({ name: `SHOPIFY_STORE_${k}`, key: k, get: (s) => value(`SHOPIFY_STORE_${k}_${STORE_STYLE[s] ?? s}`) });
  }
  const out: EnvPaypalAccount[] = [];
  for (const src of sources) {
    const storeStyle = src.name.startsWith("SHOPIFY_STORE_");
    const email = normalizeEmail(src.get("EMAIL"))?.toLowerCase();
    const clientId = src.get("CLIENT_ID");
    const clientSecret = src.get("CLIENT_SECRET");
    if (!email || !clientId || !clientSecret) {
      console.error(
        storeStyle
          ? `[stores] ${src.name}: no _DOMAIN, so it is read as a PayPal account without a store — needs _PAYPAL_EMAIL (an email address), _PAYPAL_CLIENT_ID and _PAYPAL_CLIENT_SECRET — ignoring it`
          : `[stores] ${src.name}: needs _EMAIL (an email address), _CLIENT_ID and _CLIENT_SECRET — ignoring it`,
      );
      continue;
    }
    const id = ENV_ACCOUNT_PREFIX + src.key.toLowerCase();
    if (out.some((a) => a.id === id || a.email === email || a.paypal.clientId === clientId)) {
      console.error(`[stores] ${src.name}: another PayPal account without a store has the same key, email or client ID — ignoring it`);
      continue;
    }
    out.push({
      id,
      email,
      paypal: { clientId, clientSecret, sandbox: src.get("SANDBOX") === "1" || src.get("SANDBOX") === "true" },
      spreadsheet: src.get("SHEET_ID"),
      monthly: !/^(0|false|off|no)$/i.test(src.get("SHEET_MONTHLY") ?? ""),
    });
  }
  envAccountsCache = { key: cacheKey, accounts: out };
  return out;
}

/** Credentials of a PayPal account read as `id` that isn't a store (PAYPAL_ACCOUNT_<KEY>_*), else null. */
export function getEnvPaypalAccount(id: string): EnvPaypalAccount | null {
  if (!id.startsWith(ENV_ACCOUNT_PREFIX)) return null;
  return readEnvPaypalAccounts().find((a) => a.id === id) ?? null;
}

/** Safe-to-render subset (no secrets). */
export type PublicStore = {
  id: string;
  domain: string;
  label?: string;
  loginEmail?: string;
  paypalEmail?: string;
  clientIdTail: string;
  hasPayPal: boolean;
  paypalSandbox: boolean;
  /** Ids of the stores sharing this store's PayPal account (itself included); null = not shared. */
  paypalSharedWith: string[] | null;
  /** The store whose credentials read this store's PayPal account (itself unless shared). */
  paypalSource: string;
  /** An AppLovin Report Key is configured (never the key, nor any part of it: it isn't an id like the client ID). */
  hasAppLovin: boolean;
  source: "env" | "file";
  createdAt: string;
};

export function toPublicStore(s: StoreConfig): PublicStore {
  return {
    id: s.id,
    domain: s.domain,
    label: s.label,
    loginEmail: s.loginEmail,
    paypalEmail: s.paypalEmail,
    clientIdTail: s.clientId.slice(-6),
    hasPayPal: Boolean(s.paypal),
    paypalSandbox: Boolean(s.paypal?.sandbox),
    paypalSharedWith: isPaypalShared(s) ? s.paypalAccount!.stores : null,
    paypalSource: s.paypalAccount?.lead ?? s.id,
    hasAppLovin: Boolean(s.applovin?.reportKey),
    source: s.source,
    createdAt: s.createdAt,
  };
}

/**
 * Stores using the same PayPal account: the same PAYPAL_EMAIL (case-insensitive), or the same PayPal client ID
 * (a store that only has the credentials joins the email of a store that has both). Within a group, a store
 * without credentials uses those of the group's lead (the first store, by id, that has them). A group whose email
 * is a PAYPAL_ACCOUNT_<KEY>_EMAIL uses that account's credentials and is read as the account — even a single store.
 */
export function linkPaypalAccounts(stores: StoreConfig[], accounts: EnvPaypalAccount[] = []): StoreConfig[] {
  const accountByEmail = new Map(accounts.map((a) => [a.email, a]));
  const accountEmailOfClient = new Map(accounts.map((a) => [a.paypal.clientId, a.email]));
  const emailOfClient = new Map<string, string>();
  for (const s of stores) if (s.paypal && s.paypalEmail && !emailOfClient.has(s.paypal.clientId)) emailOfClient.set(s.paypal.clientId, s.paypalEmail.toLowerCase());
  // A store whose PayPal app is a configured account's uses that account, whatever PAYPAL_EMAIL it declares (a PayPal
  // account can have several emails); stores declaring that same other email follow it.
  const alias = new Map<string, string>();
  for (const s of stores) {
    const accountEmail = s.paypal ? accountEmailOfClient.get(s.paypal.clientId) : undefined;
    const own = s.paypalEmail?.toLowerCase();
    if (accountEmail && own && own !== accountEmail && !accountByEmail.has(own)) alias.set(own, accountEmail);
  }
  const keyOf = (s: StoreConfig) => {
    const accountEmail = s.paypal ? accountEmailOfClient.get(s.paypal.clientId) : undefined;
    if (accountEmail) return accountEmail;
    const own = s.paypalEmail?.toLowerCase();
    if (own) return alias.get(own) ?? own;
    return s.paypal ? (emailOfClient.get(s.paypal.clientId) ?? `client:${s.paypal.clientId}`) : null;
  };
  const groups = new Map<string, StoreConfig[]>();
  for (const s of stores) {
    const key = keyOf(s);
    if (key) groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  const optedOut = (group: StoreConfig[]) => group.some((g) => g.paypalSheet?.accountMonthly === false);
  return stores.map((s) => {
    const key = keyOf(s);
    const group = key ? (groups.get(key) ?? []) : [];
    // the store's PayPal account is configured on its own: its credentials, read as the account
    const account = key ? accountByEmail.get(key) : undefined;
    if (account) {
      const paypalAccount: PaypalAccount = {
        lead: account.id,
        stores: group.map((g) => g.id).sort(),
        email: account.email,
        monthly: account.monthly && !optedOut(group),
      };
      return { ...s, paypal: account.paypal, paypalAccount };
    }
    if (group.length < 2) return s;
    const lead = group.filter((g) => g.paypal).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!lead?.paypal) return s; // nobody in the group can read the account
    const paypalAccount: PaypalAccount = {
      lead: lead.id,
      stores: group.map((g) => g.id).sort(),
      email: key!.startsWith("client:") ? null : key!,
      monthly: !optedOut(group),
    };
    return { ...s, paypal: s.paypal ?? lead.paypal, paypalAccount };
  });
}

/**
 * Name of the PayPal account `lead` reads (the group's lead, or a store with its own account): its email, else
 * "<store> PayPal account". The "PayPal account" page shows it; its Google Sheets tabs are named after it.
 */
export function paypalAccountName(lead: StoreConfig, fallbackName?: string): string {
  const email = lead.paypalAccount?.email ?? lead.paypalEmail?.toLowerCase();
  return (email ?? `${(lead.label || fallbackName || lead.domain).trim()} PayPal account`).slice(0, 100);
}

type FileStore = {
  id: string;
  domain: string;
  label?: string;
  loginEmail?: string;
  paypalEmail?: string;
  clientId: string;
  clientSecretEnc: string;
  paypal?: { clientId: string; clientSecretEnc: string; sandbox: boolean };
  /** The AppLovin Report Key, encrypted like the secrets (encryptSecret, APP_SECRET). */
  applovin?: { reportKeyEnc: string };
  createdAt: string;
};
type FileShape = { version: 1; stores: FileStore[] };

const DATA_FILE = path.join(process.cwd(), "data", "stores.json");

/**
 * Accepts "my-shop", "my-shop.myshopify.com", "https://my-shop.myshopify.com/admin",
 * "admin.shopify.com/store/my-shop" and returns "my-shop.myshopify.com".
 * Returns null for anything that is not a myshopify domain (custom domains cannot be used with the Admin API).
 */
export function normalizeShopDomain(input: string): string | null {
  let v = input.trim().toLowerCase();
  if (!v) return null;
  v = v.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  const adminMatch = v.match(/^admin\.shopify\.com\/store\/([a-z0-9][a-z0-9-]*)/);
  if (adminMatch) return `${adminMatch[1]}.myshopify.com`;
  v = v.split("/")[0];
  if (/^[a-z0-9][a-z0-9-]*$/.test(v)) return `${v}.myshopify.com`;
  if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(v)) return v;
  return null;
}

export function storeIdFromDomain(domain: string): string {
  return domain.replace(/\.myshopify\.com$/, "");
}

let fileCache: { mtimeMs: number; stores: StoreConfig[] } | null = null;

/**
 * Never throws: an unreadable file or an entry whose secret can't be decrypted (typically APP_SECRET
 * changed since it was saved) is logged and skipped, so one bad entry can't take down every page.
 * Re-saving the store on the Connect page re-encrypts it with the current APP_SECRET.
 */
async function readFileStores(): Promise<StoreConfig[]> {
  if (!canWriteStores()) return [];
  let stat;
  try {
    stat = await fs.stat(DATA_FILE);
  } catch {
    return [];
  }
  if (fileCache && fileCache.mtimeMs === stat.mtimeMs) return fileCache.stores;
  let raw: FileShape | null = null;
  try {
    raw = JSON.parse(await fs.readFile(DATA_FILE, "utf8")) as FileShape;
  } catch {
    // no error details: the parser message can quote file content
    console.error("[stores] data/stores.json is not valid JSON — ignoring the stores saved on this server");
  }
  const stores: StoreConfig[] = [];
  for (const s of Array.isArray(raw?.stores) ? raw.stores : []) {
    let clientSecret: string;
    try {
      clientSecret = decryptSecret(s.clientSecretEnc);
    } catch (e) {
      console.error(
        `[stores] Skipping ${s.domain}: its saved client secret can't be decrypted (was APP_SECRET changed?). ` +
          `Enter the store again on the Connect page. (${(e as Error).message})`,
      );
      continue;
    }
    let paypal: PayPalCredentials | undefined;
    if (s.paypal) {
      try {
        paypal = { clientId: s.paypal.clientId, clientSecret: decryptSecret(s.paypal.clientSecretEnc), sandbox: s.paypal.sandbox };
      } catch (e) {
        console.error(
          `[stores] ${s.domain}: ignoring its PayPal credentials, the saved secret can't be decrypted. (${(e as Error).message})`,
        );
      }
    }
    // like PayPal: an undecryptable key drops the key (no AppLovin page), not the store
    let applovin: AppLovinCredentials | undefined;
    if (s.applovin?.reportKeyEnc) {
      try {
        const reportKey = decryptSecret(s.applovin.reportKeyEnc);
        if (reportKey) applovin = { reportKey };
      } catch (e) {
        console.error(
          `[stores] ${s.domain}: ignoring its AppLovin Report Key, the saved key can't be decrypted. (${(e as Error).message})`,
        );
      }
    }
    stores.push({
      id: s.id,
      domain: s.domain,
      label: s.label,
      loginEmail: normalizeEmail(s.loginEmail) ?? undefined,
      paypalEmail: normalizeEmail(s.paypalEmail) ?? undefined,
      clientId: s.clientId,
      clientSecret,
      paypal,
      applovin,
      source: "file",
      createdAt: s.createdAt,
    });
  }
  fileCache = { mtimeMs: stat.mtimeMs, stores };
  return stores;
}

type EnvStore = {
  domain: string;
  label?: string;
  /** Login email of the store owner's Shopify account (groups the stores). */
  loginEmail?: string;
  /** Email of the PayPal account that receives the store's PayPal payments / payouts. */
  paypalEmail?: string;
  clientId: string;
  clientSecret: string;
  paypal?: { clientId: string; clientSecret: string; sandbox?: boolean };
  /** Spreadsheet ID or URL + tab name for "Export to Sheets". */
  sheet?: { spreadsheet?: string; tab?: string; monthly?: boolean };
  /** Spreadsheet ID or URL for the Orders export (default GOOGLE_ORDERS_SHEET_ID). */
  ordersSheet?: { spreadsheet?: string; monthly?: boolean };
  /** Spreadsheet ID or URL for the PayPal exports (default GOOGLE_PAYPAL_SHEET_ID). */
  paypalSheet?: PaypalSheetConfig;
  /** AppLovin Report Key (SHOPIFY_STORE_<KEY>_REPORTING_KEY). */
  applovin?: { reportKey?: string };
};

let envCache: { raw: string; stores: StoreConfig[] } | null = null;

/**
 * Per-store variables (recommended on Vercel — one value per field, secrets can be "Sensitive"):
 *   SHOPIFY_STORE_<KEY>_DOMAIN, SHOPIFY_STORE_<KEY>_CLIENT_ID, SHOPIFY_STORE_<KEY>_CLIENT_SECRET
 *   optional: SHOPIFY_STORE_<KEY>_LABEL, SHOPIFY_STORE_<KEY>_LOGIN_EMAIL, SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL,
 *             SHOPIFY_STORE_<KEY>_PAYPAL_CLIENT_ID,
 *             SHOPIFY_STORE_<KEY>_PAYPAL_CLIENT_SECRET, SHOPIFY_STORE_<KEY>_PAYPAL_SANDBOX=1,
 *             SHOPIFY_STORE_<KEY>_SHEET_ID, SHOPIFY_STORE_<KEY>_SHEET_TAB, SHOPIFY_STORE_<KEY>_SHEET_MONTHLY (Google Sheets export)
 *             SHOPIFY_STORE_<KEY>_ORDERS_SHEET_ID, SHOPIFY_STORE_<KEY>_ORDERS_SHEET_MONTHLY (Orders → Google Sheets)
 *             SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID, SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_MONTHLY (PayPal → Google Sheets),
 *             SHOPIFY_STORE_<KEY>_PAYPAL_ACCOUNT_SHEET_MONTHLY (the PayPal account's daily export)
 *             SHOPIFY_STORE_<KEY>_REPORTING_KEY (AppLovin Report Key: the "AppLovin report" page; mark it Sensitive)
 * Legacy/alternative: SHOPIFY_STORES = JSON array of EnvStore.
 */
function collectPrefixedEnvStores(): EnvStore[] {
  const out: EnvStore[] = [];
  for (const [name, value] of Object.entries(process.env)) {
    const m = name.match(/^SHOPIFY_STORE_([A-Z0-9_]+?)_DOMAIN$/);
    if (!m || !value) continue;
    const p = `SHOPIFY_STORE_${m[1]}_`;
    const env = (k: string) => process.env[p + k]?.trim() || undefined;
    out.push({
      domain: value.trim(),
      label: env("LABEL"),
      loginEmail: env("LOGIN_EMAIL"),
      paypalEmail: env("PAYPAL_EMAIL"),
      clientId: env("CLIENT_ID") ?? "",
      clientSecret: env("CLIENT_SECRET") ?? "",
      paypal:
        env("PAYPAL_CLIENT_ID") && env("PAYPAL_CLIENT_SECRET")
          ? {
              clientId: env("PAYPAL_CLIENT_ID")!,
              clientSecret: env("PAYPAL_CLIENT_SECRET")!,
              sandbox: env("PAYPAL_SANDBOX") === "1" || env("PAYPAL_SANDBOX") === "true",
            }
          : undefined,
      sheet:
        env("SHEET_ID") || env("SHEET_TAB") || env("SHEET_MONTHLY")
          ? { spreadsheet: env("SHEET_ID"), tab: env("SHEET_TAB"), monthly: !/^(0|false|off|no)$/i.test(env("SHEET_MONTHLY") ?? "") }
          : undefined,
      ordersSheet:
        env("ORDERS_SHEET_ID") || env("ORDERS_SHEET_MONTHLY")
          ? { spreadsheet: env("ORDERS_SHEET_ID"), monthly: !/^(0|false|off|no)$/i.test(env("ORDERS_SHEET_MONTHLY") ?? "") }
          : undefined,
      paypalSheet:
        env("PAYPAL_SHEET_ID") || env("PAYPAL_SHEET_MONTHLY") || env("PAYPAL_ACCOUNT_SHEET_MONTHLY")
          ? {
              spreadsheet: env("PAYPAL_SHEET_ID"),
              monthly: !/^(0|false|off|no)$/i.test(env("PAYPAL_SHEET_MONTHLY") ?? ""),
              accountMonthly: !/^(0|false|off|no)$/i.test(env("PAYPAL_ACCOUNT_SHEET_MONTHLY") ?? ""),
            }
          : undefined,
      applovin: env("REPORTING_KEY") ? { reportKey: env("REPORTING_KEY") } : undefined,
    });
  }
  return out.sort((a, b) => a.domain.localeCompare(b.domain));
}

/**
 * The SHOPIFY_STORE_<KEY>_ key of a store configured from env vars (its _DOMAIN normalizes to `domain`), else the key
 * the Connect page would suggest for it (the myshopify subdomain, uppercased, "-" → "_"). Variable NAMES only — for
 * setup instructions such as "add SHOPIFY_STORE_SOL_REPORTING_KEY"; never reads a value other than the domains.
 */
export function envKeyOf(domain: string): string {
  for (const [name, value] of Object.entries(process.env)) {
    const m = name.match(/^SHOPIFY_STORE_([A-Z0-9_]+?)_DOMAIN$/);
    if (m && value && normalizeShopDomain(value) === domain) return m[1];
  }
  return storeIdFromDomain(domain).toUpperCase().replace(/[^A-Z0-9]/g, "_");
}

function readEnvStores(): StoreConfig[] {
  const prefixed = collectPrefixedEnvStores();
  const raw = process.env.SHOPIFY_STORES?.trim() ?? "";
  const cacheKey = raw + "|" + JSON.stringify(prefixed);
  if (envCache?.raw === cacheKey) return envCache.stores;
  let parsed: EnvStore[] = [...prefixed];
  if (raw) {
    try {
      parsed = parsed.concat(JSON.parse(raw) as EnvStore[]);
    } catch {
      console.error("[stores] SHOPIFY_STORES is not valid JSON — ignoring it");
    }
  }
  const stores: StoreConfig[] = [];
  for (const s of parsed) {
    const domain = normalizeShopDomain(s.domain ?? "");
    if (!domain || !s.clientId || !s.clientSecret) {
      console.error(`[stores] Skipping incomplete store config: ${s.domain || "(no domain)"}`);
      continue;
    }
    if (stores.some((x) => x.domain === domain)) continue;
    const loginEmail = normalizeEmail(s.loginEmail);
    if (s.loginEmail && !loginEmail) console.error(`[stores] ${domain}: LOGIN_EMAIL isn't an email address — ignoring it`);
    const paypalEmail = normalizeEmail(s.paypalEmail);
    if (s.paypalEmail && !paypalEmail) console.error(`[stores] ${domain}: PAYPAL_EMAIL isn't an email address — ignoring it`);
    stores.push({
      id: storeIdFromDomain(domain),
      domain,
      label: s.label,
      loginEmail: loginEmail ?? undefined,
      paypalEmail: paypalEmail ?? undefined,
      clientId: s.clientId,
      clientSecret: s.clientSecret,
      paypal: s.paypal?.clientId && s.paypal.clientSecret
        ? { clientId: s.paypal.clientId, clientSecret: s.paypal.clientSecret, sandbox: Boolean(s.paypal.sandbox) }
        : undefined,
      sheet: s.sheet ? { spreadsheet: s.sheet.spreadsheet, tab: s.sheet.tab, monthly: s.sheet.monthly } : undefined,
      ordersSheet: s.ordersSheet ? { spreadsheet: s.ordersSheet.spreadsheet, monthly: s.ordersSheet.monthly } : undefined,
      paypalSheet: s.paypalSheet
        ? { spreadsheet: s.paypalSheet.spreadsheet, monthly: s.paypalSheet.monthly, accountMonthly: s.paypalSheet.accountMonthly }
        : undefined,
      applovin: typeof s.applovin?.reportKey === "string" && s.applovin.reportKey.trim() ? { reportKey: s.applovin.reportKey.trim() } : undefined,
      source: "env",
      createdAt: "1970-01-01T00:00:00.000Z",
    });
  }
  envCache = { raw: cacheKey, stores };
  return stores;
}

/**
 * The UI "add store" form can only persist on a writable filesystem (local / VPS).
 * On Vercel the deployment filesystem is read-only → stores come from env vars only.
 */
export function canWriteStores(): boolean {
  return !process.env.VERCEL && process.env.STORES_READONLY !== "1";
}

/** All configured stores; env entries win over file entries with the same domain. */
export async function listStores(): Promise<StoreConfig[]> {
  const env = readEnvStores();
  const seen = new Set(env.map((s) => s.domain));
  const file = (await readFileStores()).filter((s) => !seen.has(s.domain));
  const demo = demoStoreConfig();
  return linkPaypalAccounts(demo ? [...env, ...file, demo] : [...env, ...file], readEnvPaypalAccounts());
}

export async function getStore(id: string): Promise<StoreConfig | null> {
  return (await listStores()).find((s) => s.id === id) ?? null;
}

async function writeFileStores(mutate: (stores: FileStore[]) => FileStore[]): Promise<void> {
  let current: FileShape = { version: 1, stores: [] };
  try {
    current = JSON.parse(await fs.readFile(DATA_FILE, "utf8")) as FileShape;
  } catch {
    /* first write */
  }
  const next: FileShape = { version: 1, stores: mutate(current.stores ?? []) };
  await fs.mkdir(path.dirname(DATA_FILE), { recursive: true });
  const tmp = `${DATA_FILE}.${process.pid}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(next, null, 2), { encoding: "utf8", mode: 0o600 });
  await fs.rename(tmp, DATA_FILE);
  fileCache = null;
}

export type UpsertStoreInput = {
  domain: string;
  label?: string;
  /** Empty = none. */
  loginEmail?: string;
  /** Empty = none. */
  paypalEmail?: string;
  clientId: string;
  /** Empty string on edit = keep the existing secret. */
  clientSecret: string;
  paypal?: { clientId: string; clientSecret: string; sandbox: boolean } | null;
  /**
   * AppLovin Report Key, PayPal's semantics: null removes it, undefined keeps the saved one, and an empty `reportKey`
   * keeps the saved one too (the Connect form never pre-fills secrets).
   */
  applovin?: { reportKey: string } | null;
};

export async function upsertStore(input: UpsertStoreInput): Promise<StoreConfig> {
  const domain = normalizeShopDomain(input.domain);
  if (!domain) throw new Error("INVALID_DOMAIN");
  const id = storeIdFromDomain(domain);
  if (readEnvStores().some((s) => s.domain === domain)) throw new Error("ENV_MANAGED");

  await writeFileStores((stores) => {
    const existing = stores.find((s) => s.id === id);
    const clientSecretEnc = input.clientSecret
      ? encryptSecret(input.clientSecret)
      : existing?.clientSecretEnc;
    if (!clientSecretEnc) throw new Error("MISSING_SECRET");

    let paypal = existing?.paypal;
    if (input.paypal === null) paypal = undefined;
    else if (input.paypal) {
      const enc = input.paypal.clientSecret
        ? encryptSecret(input.paypal.clientSecret)
        : existing?.paypal?.clientSecretEnc;
      if (!enc) throw new Error("MISSING_PAYPAL_SECRET");
      paypal = { clientId: input.paypal.clientId, clientSecretEnc: enc, sandbox: input.paypal.sandbox };
    }

    let applovin = existing?.applovin;
    if (input.applovin === null) applovin = undefined;
    else if (input.applovin?.reportKey.trim()) applovin = { reportKeyEnc: encryptSecret(input.applovin.reportKey.trim()) };

    const record: FileStore = {
      id,
      domain,
      label: input.label?.trim() || undefined,
      loginEmail: normalizeEmail(input.loginEmail) ?? undefined,
      paypalEmail: normalizeEmail(input.paypalEmail) ?? undefined,
      clientId: input.clientId.trim(),
      clientSecretEnc,
      paypal,
      applovin,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    return existing ? stores.map((s) => (s.id === id ? record : s)) : [...stores, record];
  });

  const saved = await getStore(id);
  if (!saved) throw new Error("WRITE_FAILED");
  return saved;
}

export async function removeStore(id: string): Promise<void> {
  if (readEnvStores().some((s) => s.id === id)) throw new Error("ENV_MANAGED");
  await writeFileStores((stores) => stores.filter((s) => s.id !== id));
}
