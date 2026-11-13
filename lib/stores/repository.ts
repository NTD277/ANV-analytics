import "server-only";
import { promises as fs } from "node:fs";
import path from "node:path";
import { decryptSecret, encryptSecret } from "@/lib/crypto";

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
  clientId: string;
  clientSecret: string;
  paypal?: PayPalCredentials;
  source: "env" | "file";
  createdAt: string;
};

/** Safe-to-render subset (no secrets). */
export type PublicStore = {
  id: string;
  domain: string;
  label?: string;
  clientIdTail: string;
  hasPayPal: boolean;
  paypalSandbox: boolean;
  source: "env" | "file";
  createdAt: string;
};

export function toPublicStore(s: StoreConfig): PublicStore {
  return {
    id: s.id,
    domain: s.domain,
    label: s.label,
    clientIdTail: s.clientId.slice(-6),
    hasPayPal: Boolean(s.paypal),
    paypalSandbox: Boolean(s.paypal?.sandbox),
    source: s.source,
    createdAt: s.createdAt,
  };
}

type FileStore = {
  id: string;
  domain: string;
  label?: string;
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

async function readFileStores(): Promise<StoreConfig[]> {
  let stat;
  try {
    stat = await fs.stat(DATA_FILE);
  } catch {
    return [];
  }
  if (fileCache && fileCache.mtimeMs === stat.mtimeMs) return fileCache.stores;
  const raw = JSON.parse(await fs.readFile(DATA_FILE, "utf8")) as FileShape;
  const stores = (raw.stores ?? []).map<StoreConfig>((s) => ({
    id: s.id,
    domain: s.domain,
    label: s.label,
    clientId: s.clientId,
    clientSecret: decryptSecret(s.clientSecretEnc),
    paypal: s.paypal
      ? {
          clientId: s.paypal.clientId,
          clientSecret: decryptSecret(s.paypal.clientSecretEnc),
          sandbox: s.paypal.sandbox,
        }
      : undefined,
    source: "file",
    createdAt: s.createdAt,
  }));
  fileCache = { mtimeMs: stat.mtimeMs, stores };
  return stores;
}

type EnvStore = {
  domain: string;
  label?: string;
  clientId: string;
  clientSecret: string;
  paypal?: { clientId: string; clientSecret: string; sandbox?: boolean };
};

let envCache: { raw: string; stores: StoreConfig[] } | null = null;

function readEnvStores(): StoreConfig[] {
  const raw = process.env.SHOPIFY_STORES?.trim();
  if (!raw) return [];
  if (envCache?.raw === raw) return envCache.stores;
  let parsed: EnvStore[];
  try {
    parsed = JSON.parse(raw) as EnvStore[];
  } catch {
    console.error("[stores] SHOPIFY_STORES is not valid JSON — ignoring it");
    return [];
  }
  const stores: StoreConfig[] = [];
  for (const s of parsed) {
    const domain = normalizeShopDomain(s.domain ?? "");
    if (!domain || !s.clientId || !s.clientSecret) {
      console.error(`[stores] Skipping invalid SHOPIFY_STORES entry: ${s.domain}`);
      continue;
    }
    stores.push({
      id: storeIdFromDomain(domain),
      domain,
      label: s.label,
      clientId: s.clientId,
      clientSecret: s.clientSecret,
      paypal: s.paypal?.clientId && s.paypal.clientSecret
        ? { clientId: s.paypal.clientId, clientSecret: s.paypal.clientSecret, sandbox: Boolean(s.paypal.sandbox) }
        : undefined,
      source: "env",
      createdAt: "1970-01-01T00:00:00.000Z",
    });
  }
  envCache = { raw, stores };
  return stores;
}

/** All configured stores; env entries win over file entries with the same domain. */
export async function listStores(): Promise<StoreConfig[]> {
  const env = readEnvStores();
  const seen = new Set(env.map((s) => s.domain));
  const file = (await readFileStores()).filter((s) => !seen.has(s.domain));
  return [...env, ...file];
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
