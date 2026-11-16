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
  /** Google Sheets destination of the transactions "Export to Sheets" (env stores only); monthly=false opts out of the daily cron. */
  sheet?: { spreadsheet?: string; tab?: string; monthly?: boolean };
  /** Google Sheets destination of the Orders export (env stores only); monthly=false opts out of the daily cron. */
  ordersSheet?: { spreadsheet?: string; monthly?: boolean };
  /** Google Sheets destination of the PayPal export (env stores only); monthly=false opts out of the daily cron. */
  paypalSheet?: { spreadsheet?: string; monthly?: boolean };
  source: "env" | "file";
  createdAt: string;
};

/**
 * One PayPal account used by several stores (same PAYPAL_EMAIL, or the same PayPal client ID). `lead` = the store
 * whose credentials read the account, so every store of the group shares one PayPal read (and its cache).
 */
export type PaypalAccount = { lead: string; stores: string[] };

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
    paypalSharedWith: s.paypalAccount?.stores ?? null,
    paypalSource: s.paypalAccount?.lead ?? s.id,
    source: s.source,
    createdAt: s.createdAt,
  };
}

/**
 * Stores using the same PayPal account: the same PAYPAL_EMAIL (case-insensitive), or the same PayPal client ID
 * (a store that only has the credentials joins the email of a store that has both). Within a group, a store
 * without credentials uses those of the group's lead (the first store, by id, that has them).
 */
export function linkPaypalAccounts(stores: StoreConfig[]): StoreConfig[] {
  const emailOfClient = new Map<string, string>();
  for (const s of stores) if (s.paypal && s.paypalEmail) emailOfClient.set(s.paypal.clientId, s.paypalEmail.toLowerCase());
  const keyOf = (s: StoreConfig) =>
    s.paypalEmail?.toLowerCase() ?? (s.paypal ? (emailOfClient.get(s.paypal.clientId) ?? `client:${s.paypal.clientId}`) : null);
  const groups = new Map<string, StoreConfig[]>();
  for (const s of stores) {
    const key = keyOf(s);
    if (key) groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return stores.map((s) => {
    const key = keyOf(s);
    const group = key ? (groups.get(key) ?? []) : [];
    if (group.length < 2) return s;
    const lead = group.filter((g) => g.paypal).sort((a, b) => a.id.localeCompare(b.id))[0];
    if (!lead?.paypal) return s; // nobody in the group can read the account
    return { ...s, paypal: s.paypal ?? lead.paypal, paypalAccount: { lead: lead.id, stores: group.map((g) => g.id).sort() } };
  });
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
    stores.push({
      id: s.id,
      domain: s.domain,
      label: s.label,
      loginEmail: normalizeEmail(s.loginEmail) ?? undefined,
      paypalEmail: normalizeEmail(s.paypalEmail) ?? undefined,
      clientId: s.clientId,
      clientSecret,
      paypal,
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
  /** Spreadsheet ID or URL for the PayPal export (default GOOGLE_PAYPAL_SHEET_ID). */
  paypalSheet?: { spreadsheet?: string; monthly?: boolean };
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
 *             SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID, SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_MONTHLY (PayPal → Google Sheets)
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
        env("PAYPAL_SHEET_ID") || env("PAYPAL_SHEET_MONTHLY")
          ? { spreadsheet: env("PAYPAL_SHEET_ID"), monthly: !/^(0|false|off|no)$/i.test(env("PAYPAL_SHEET_MONTHLY") ?? "") }
          : undefined,
    });
  }
  return out.sort((a, b) => a.domain.localeCompare(b.domain));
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
      paypalSheet: s.paypalSheet ? { spreadsheet: s.paypalSheet.spreadsheet, monthly: s.paypalSheet.monthly } : undefined,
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
  return linkPaypalAccounts(demo ? [...env, ...file, demo] : [...env, ...file]);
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

    const record: FileStore = {
      id,
      domain,
      label: input.label?.trim() || undefined,
      loginEmail: normalizeEmail(input.loginEmail) ?? undefined,
      paypalEmail: normalizeEmail(input.paypalEmail) ?? undefined,
      clientId: input.clientId.trim(),
      clientSecretEnc,
      paypal,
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
