"use server";

import { refresh, updateTag } from "next/cache";
import { redirect } from "next/navigation";
import { normalizeEmail } from "@/lib/admin-groups";
import { assertSession, hasSuperadmin } from "@/lib/auth/require";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { statusMessages } from "@/lib/i18n/messages/status";
import { connectMessages } from "@/lib/i18n/messages/stores";
import { paypalCredsTag } from "@/lib/paypal/reporting";
import { adminGraphqlWithToken, deniedField, forgetToken, ShopifyError, testCredentials } from "@/lib/shopify/client";
import { hasScope, RECOMMENDED_SCOPES } from "@/lib/shopify/status";
import {
  canWriteStores,
  envKeyOf,
  getStore,
  listStores,
  normalizeShopDomain,
  removeStore,
  storeIdFromDomain,
  upsertStore,
  type StoreConfig,
} from "@/lib/stores/repository";
import { REPORT_KEY_RE, testAppLovinKey, type AppLovinCheck } from "./applovin-check";

/**
 * Connect page actions. Every action re-checks the session (proxy.ts is only optimistic).
 * Secrets arrive in the FormData, are used for one request each and are NEVER returned or logged —
 * results only carry shop facts, scope names and localized explanations.
 * The AppLovin Report Key (field `applovinKey`) is a secret too: its test is ./applovin-check.ts. It is the super
 * admin's only (the AppLovin report is: user's request 2026-12-01): for anyone else the field is ignored — no test, no
 * change to a saved key — and no result says a word about AppLovin (`applovin` / `hasAppLovin` are left out).
 */

/* ------------------------------------------------------------------ result types */

export type ScopeCheck = { scope: string; granted: boolean };

/**
 * A store the test's domain already belongs to. `hasAppLovin`: it has a Report Key (only the flag, never the key) —
 * given to the super admin only.
 */
export type ConfiguredStore = { source: "env" | "file"; id: string; hasAppLovin?: boolean };

export type PayPalCheck = {
  ok: boolean;
  sandbox: boolean;
  transactionSearch: boolean;
  message: string | null;
};

export type ShopFacts = {
  name: string;
  myshopifyDomain: string;
  primaryDomain: string | null;
  plan: string;
  shopifyPlus: boolean;
  devStore: boolean;
  currencyCode: string;
  ianaTimezone: string;
};

export type TestResult =
  | { kind: "session"; message: string }
  | {
      kind: "invalid";
      field: "domain" | "clientId" | "clientSecret" | "loginEmail" | "paypalEmail" | "paypal" | "applovinKey";
      message: string;
    }
  | {
      kind: "failed";
      domain: string;
      envKey: string;
      title: string;
      message: string;
      detail: string | null;
      paypal: PayPalCheck | null;
      /** Super admin only (absent for everyone else). */
      applovin?: AppLovinCheck | null;
      configured: ConfiguredStore | null;
    }
  | {
      kind: "connected";
      domain: string;
      envKey: string;
      eligible: boolean;
      reason: string | null;
      shop: ShopFacts;
      scopes: ScopeCheck[];
      writeScopes: string[];
      payments: "active" | "inactive" | "no_scope";
      shopifyql: { state: "ok" | "failed" | "skipped"; message: string | null; basicPlan: boolean };
      warnings: string[];
      paypal: PayPalCheck | null;
      /** Super admin only (absent for everyone else). */
      applovin?: AppLovinCheck | null;
      configured: ConfiguredStore | null;
    };

export type SaveState = { error?: string };

/* ------------------------------------------------------------------ helpers */

function langOf(fd: FormData): Locale {
  const v = fd.get("lang");
  return isLocale(v) ? v : "en";
}

function field(fd: FormData, name: string, max: number): string {
  const v = fd.get(name);
  return typeof v === "string" ? v.trim().slice(0, max) : "";
}

/** Remove any echo of a secret from a message before it leaves the server (defensive). */
function scrub(text: string, secrets: string[]): string {
  let out = text;
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join("•••");
  return out.slice(0, 300);
}

/**
 * A store's credentials changed (saved, removed): what is cached under its PayPal account and kept through every
 * Refresh (the hold schedule, paypalCredsTag) is read again. The account is the store's own or its shared one's lead —
 * and any store of that group may lead it now. `store:<id>` (the rest) is the caller's.
 */
function expirePaypalCredentials(...stores: (StoreConfig | null)[]): void {
  const ids = new Set<string>();
  for (const s of stores) {
    if (!s) continue;
    ids.add(s.id);
    if (s.paypalAccount) for (const id of [s.paypalAccount.lead, ...s.paypalAccount.stores]) ids.add(id);
  }
  for (const id of ids) updateTag(paypalCredsTag(id));
}

function shopifyErrorText(e: unknown, lang: Locale, stage: "token" | "probe"): { message: string; detail: string | null } {
  const st = statusMessages[lang] as Record<string, string>;
  const t = connectMessages[lang];
  if (e instanceof ShopifyError) {
    const raw = e.message || null;
    if (e.code === "http_error" || e.code === "unauthorized" || e.code === "shop_inactive" || e.code === "shop_forbidden") {
      if (e.status === 402) return { message: t.http402, detail: raw };
      if (e.status === 403) return { message: t.http403, detail: raw };
      if (e.status === 423) return { message: t.http423, detail: raw };
      if (stage === "token" && (e.status === 400 || e.status === 401 || e.status === 403)) {
        return { message: t.badCredentials, detail: raw };
      }
    }
    if (e.code in st) return { message: st[e.code], detail: raw };
    return { message: fmt(st.generic, { message: e.message }), detail: null };
  }
  const msg = e instanceof Error ? e.message : String(e);
  return { message: fmt(st.generic, { message: msg }), detail: null };
}

const PROBE_QUERY = /* GraphQL */ `
  query ConnectProbe {
    currentAppInstallation { accessScopes { handle } }
    shop {
      name
      myshopifyDomain
      currencyCode
      ianaTimezone
      primaryDomain { url }
      plan { publicDisplayName partnerDevelopment shopifyPlus }
    }
    shopifyPaymentsAccount { activated defaultCurrency }
  }
`;

type ProbeData = {
  currentAppInstallation: { accessScopes: { handle: string }[] };
  shop: {
    name: string;
    myshopifyDomain: string;
    currencyCode: string;
    ianaTimezone: string;
    primaryDomain: { url: string } | null;
    plan: { publicDisplayName: string; partnerDevelopment: boolean; shopifyPlus: boolean };
  };
  shopifyPaymentsAccount: { activated: boolean; defaultCurrency: string } | null;
};

/** Tiny ShopifyQL call: detects stores where shopifyqlQuery is refused (PCD Level 2 on Basic). */
const QL_PROBE_QUERY = /* GraphQL */ `
  query ConnectShopifyqlProbe {
    shopifyqlQuery(query: "FROM sales SHOW orders SINCE -1d UNTIL today") {
      parseErrors
      tableData { columns { name } }
    }
  }
`;

type QlProbeData = { shopifyqlQuery: { parseErrors: string[]; tableData: { columns: { name: string }[] } | null } | null };

const BLOCKED_PLANS = new Set(["Inactive", "Paused", "Frozen", "Cancelled", "Closed"]);

/* ------------------------------------------------------------------ PayPal */

const PAYPAL_SEARCH_SCOPE = "https://uri.paypal.com/services/reporting/search/read";

async function testPayPal(clientId: string, secret: string, sandbox: boolean, lang: Locale): Promise<PayPalCheck> {
  const t = connectMessages[lang];
  const host = sandbox ? "https://api-m.sandbox.paypal.com" : "https://api-m.paypal.com";
  let res: Response;
  try {
    res = await fetch(`${host}/v1/oauth2/token`, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: "grant_type=client_credentials",
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    const msg = scrub((e as Error).message, [secret]);
    return { ok: false, sandbox, transactionSearch: false, message: fmt(t.paypalUnreachable, { message: msg }) };
  }
  const json = (await res.json().catch(() => null)) as { scope?: unknown; error?: unknown; error_description?: unknown } | null;
  if (!res.ok || typeof json?.scope !== "string") {
    const reason = [json?.error, json?.error_description].filter((x) => typeof x === "string").join(": ") || `HTTP ${res.status}`;
    return { ok: false, sandbox, transactionSearch: false, message: fmt(t.paypalInvalid, { message: scrub(reason, [secret]) }) };
  }
  // The access token in `json` is deliberately dropped here.
  return { ok: true, sandbox, transactionSearch: json.scope.split(/\s+/).includes(PAYPAL_SEARCH_SCOPE), message: null };
}

/* ------------------------------------------------------------------ Shopify */

type ShopifyOutcome =
  | { kind: "failed"; title: string; message: string; detail: string | null }
  | Omit<Extract<TestResult, { kind: "connected" }>, "domain" | "envKey" | "paypal" | "applovin" | "configured">;

async function probeShopify(domain: string, clientId: string, clientSecret: string, lang: Locale): Promise<ShopifyOutcome> {
  const t = connectMessages[lang];
  const st = statusMessages[lang];
  const secrets = [clientSecret];

  let token: string;
  let tokenScopes: string[];
  try {
    const minted = await testCredentials({ domain, clientId, clientSecret });
    token = minted.token;
    tokenScopes = minted.scopes;
  } catch (e) {
    const { message, detail } = shopifyErrorText(e, lang, "token");
    return { kind: "failed", title: t.connectFailedTitle, message, detail: detail ? scrub(detail, secrets) : null };
  }

  // Shop facts and the ShopifyQL probe run in parallel (both only need the token).
  const [probe, qlProbe] = await Promise.allSettled([
    adminGraphqlWithToken<ProbeData>(domain, token, PROBE_QUERY),
    hasScope(tokenScopes, "read_reports") ? adminGraphqlWithToken<QlProbeData>(domain, token, QL_PROBE_QUERY) : Promise.resolve(null),
  ]);

  if (probe.status === "rejected") {
    const { message, detail } = shopifyErrorText(probe.reason, lang, "probe");
    return { kind: "failed", title: t.connectFailedTitle, message, detail: detail ? scrub(detail, secrets) : null };
  }

  const { data, errors } = probe.value;
  const granted = data.currentAppInstallation.accessScopes.map((s) => s.handle);
  const shop: ShopFacts = {
    name: data.shop.name,
    myshopifyDomain: data.shop.myshopifyDomain,
    primaryDomain: data.shop.primaryDomain?.url ?? null,
    plan: data.shop.plan.publicDisplayName,
    shopifyPlus: data.shop.plan.shopifyPlus,
    devStore: data.shop.plan.partnerDevelopment,
    currencyCode: data.shop.currencyCode,
    ianaTimezone: data.shop.ianaTimezone,
  };
  const eligible = hasScope(granted, "read_orders");
  const paymentsScopes =
    hasScope(granted, "read_shopify_payments_payouts") &&
    (hasScope(granted, "read_shopify_payments_accounts") || granted.includes("read_shopify_payments"));
  const payments: "active" | "inactive" | "no_scope" =
    !paymentsScopes || deniedField(errors, "shopifyPaymentsAccount")
      ? "no_scope"
      : data.shopifyPaymentsAccount?.activated
        ? "active"
        : "inactive";

  let shopifyql: { state: "ok" | "failed" | "skipped"; message: string | null; basicPlan: boolean } = {
    state: "skipped",
    message: null,
    basicPlan: false,
  };
  if (qlProbe.status === "rejected") {
    const { message } = shopifyErrorText(qlProbe.reason, lang, "probe");
    const raw = qlProbe.reason instanceof Error ? qlProbe.reason.message : message;
    shopifyql = { state: "failed", message: scrub(raw, secrets), basicPlan: shop.plan === "Basic" };
  } else if (qlProbe.value) {
    const r = qlProbe.value.data.shopifyqlQuery;
    const err = deniedField(qlProbe.value.errors, "shopifyqlQuery");
    if (!r || err || r.parseErrors.length || !r.tableData) {
      const msg = err?.message ?? r?.parseErrors.join("; ") ?? "No data";
      shopifyql = { state: "failed", message: scrub(msg, secrets), basicPlan: shop.plan === "Basic" };
    } else {
      shopifyql = { state: "ok", message: null, basicPlan: false };
    }
  }

  const warnings: string[] = [];
  if (BLOCKED_PLANS.has(shop.plan)) warnings.push(fmt(t.planBlocked, { plan: shop.plan }));

  return {
    kind: "connected",
    eligible,
    reason: eligible ? null : st.missing_read_orders,
    shop,
    scopes: RECOMMENDED_SCOPES.map((scope) => ({ scope, granted: hasScope(granted, scope) })),
    writeScopes: granted.filter((s) => s.startsWith("write_")),
    payments,
    shopifyql,
    warnings,
  };
}

/* ------------------------------------------------------------------ actions */

/**
 * Test credentials without saving them: token mint → shop/scopes probe (+ ShopifyQL probe) and, when given, a PayPal
 * token request and an AppLovin Report Key test (one read-only report GET), all in parallel. Called from the client
 * with the form's FormData only.
 */
export async function testConnection(formData: FormData): Promise<TestResult> {
  const lang = langOf(formData);
  const t = connectMessages[lang];
  try {
    await assertSession();
  } catch {
    return { kind: "session", message: t.sessionExpired };
  }
  // the AppLovin section is the super admin's only: anyone else's `applovinKey` is ignored
  const superadmin = await hasSuperadmin();

  const domain = normalizeShopDomain(field(formData, "domain", 300));
  const clientId = field(formData, "clientId", 200);
  const clientSecret = field(formData, "clientSecret", 500);
  const ppId = field(formData, "paypalClientId", 300);
  const ppSecret = field(formData, "paypalSecret", 300);
  const sandbox = formData.get("paypalSandbox") === "on";
  const alKey = superadmin ? field(formData, "applovinKey", 300) : "";

  if (!domain) return { kind: "invalid", field: "domain", message: t.invalidDomain };
  if (!clientId) return { kind: "invalid", field: "clientId", message: t.requiredClientId };
  if (!clientSecret) return { kind: "invalid", field: "clientSecret", message: t.requiredClientSecret };
  const loginEmail = field(formData, "loginEmail", 300);
  if (loginEmail && !normalizeEmail(loginEmail)) return { kind: "invalid", field: "loginEmail", message: t.invalidLoginEmail };
  const paypalEmail = field(formData, "paypalEmail", 300);
  if (paypalEmail && !normalizeEmail(paypalEmail)) return { kind: "invalid", field: "paypalEmail", message: t.invalidPaypalEmail };
  if (Boolean(ppId) !== Boolean(ppSecret)) return { kind: "invalid", field: "paypal", message: t.paypalIncomplete };
  if (alKey && !REPORT_KEY_RE.test(alKey)) return { kind: "invalid", field: "applovinKey", message: t.applovinKeyInvalid };

  const [shopify, paypal, applovin, stores] = await Promise.all([
    probeShopify(domain, clientId, clientSecret, lang),
    ppId && ppSecret ? testPayPal(ppId, ppSecret, sandbox, lang) : Promise.resolve(null),
    alKey ? testAppLovinKey(alKey, lang) : Promise.resolve(null),
    listStores(),
  ]);
  const existing = stores.find((s) => s.domain === domain);
  const common = {
    domain,
    // an env store's own <KEY> (its variables are added next to the existing ones), else one from the domain
    envKey: envKeyOf(domain),
    paypal,
    ...(superadmin ? { applovin } : {}),
    configured: existing
      ? { source: existing.source, id: existing.id, ...(superadmin ? { hasAppLovin: Boolean(existing.applovin) } : {}) }
      : null,
  };
  return shopify.kind === "failed" ? { ...shopify, ...common } : { ...shopify, ...common };
}

/** Save the store on this server (local / VPS only), then open its orders page. */
export async function saveStore(_prev: SaveState, formData: FormData): Promise<SaveState> {
  const lang = langOf(formData);
  const t = connectMessages[lang];
  try {
    await assertSession();
  } catch {
    return { error: t.sessionExpired };
  }
  if (!canWriteStores()) return { error: t.saveReadonly };
  // the AppLovin section is the super admin's only: anyone else's save leaves a saved Report Key as it is
  const superadmin = await hasSuperadmin();

  const domain = normalizeShopDomain(field(formData, "domain", 300));
  const clientId = field(formData, "clientId", 200);
  const clientSecret = field(formData, "clientSecret", 500);
  const ppId = field(formData, "paypalClientId", 300);
  const ppSecret = field(formData, "paypalSecret", 300);
  const alKey = superadmin ? field(formData, "applovinKey", 300) : "";
  if (!domain) return { error: t.invalidDomain };
  if (!clientId) return { error: t.requiredClientId };
  if (!clientSecret) return { error: t.requiredClientSecret };
  const loginEmail = field(formData, "loginEmail", 300);
  if (loginEmail && !normalizeEmail(loginEmail)) return { error: t.invalidLoginEmail };
  const paypalEmail = field(formData, "paypalEmail", 300);
  if (paypalEmail && !normalizeEmail(paypalEmail)) return { error: t.invalidPaypalEmail };
  if (Boolean(ppId) !== Boolean(ppSecret)) return { error: t.paypalIncomplete };
  if (alKey && !REPORT_KEY_RE.test(alKey)) return { error: t.applovinKeyInvalid };

  // the PayPal account it used until now (it may stop leading a shared one); a read error is upsertStore's to report
  const previous = await getStore(storeIdFromDomain(domain)).catch(() => null);
  let saved: StoreConfig;
  try {
    saved = await upsertStore({
      domain,
      label: field(formData, "label", 100),
      loginEmail,
      paypalEmail,
      clientId,
      clientSecret,
      paypal: ppId && ppSecret ? { clientId: ppId, clientSecret: ppSecret, sandbox: formData.get("paypalSandbox") === "on" } : null,
      // Secrets are never pre-filled, so an empty Report Key keeps the saved one (undefined); only the Save card's
      // "Remove the saved Report Key" checkbox (shown when the field is empty) removes it (null). Not the super admin:
      // always kept (undefined).
      applovin: !superadmin ? undefined : alKey ? { reportKey: alKey } : formData.get("applovinRemove") === "on" ? null : undefined,
    });
  } catch (e) {
    const code = e instanceof Error ? e.message : String(e);
    if (code === "ENV_MANAGED") return { error: t.saveEnvManaged };
    if (code === "INVALID_DOMAIN") return { error: t.invalidDomain };
    if (code.includes("APP_SECRET")) return { error: t.saveNoAppSecret };
    return { error: fmt(t.saveFailed, { message: scrub(code, [clientSecret, ppSecret, alKey]) }) };
  }

  const id = saved.id;
  forgetToken(id); // never reuse a token minted with the previous credentials
  // drop a cached "not ready" status from earlier credentials — and AppLovin reports read with an earlier Report Key
  // (lib/applovin/report.ts tags them `store:<id>` too)
  updateTag(`store:${id}`);
  expirePaypalCredentials(previous, saved); // …and a hold schedule read with the previous PayPal credentials
  redirect(`/${lang}/s/${id}/orders`);
}

/** Remove a store saved on this server (env-managed stores can't be removed from the UI). */
export async function removeSavedStore(formData: FormData): Promise<void> {
  await assertSession();
  if (!canWriteStores()) return;
  const id = field(formData, "id", 200);
  const store = id ? await getStore(id) : null;
  if (!store || store.source !== "file") return;
  await removeStore(id);
  forgetToken(id);
  updateTag(`store:${id}`);
  expirePaypalCredentials(store);
  refresh();
}
