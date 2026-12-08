import "server-only";
import type { StoreConfig } from "@/lib/stores/repository";
import type { GraphqlResult } from "../client";
import { ordersHandlers } from "./orders";
import { payoutsHandlers, payoutsRestHandlers } from "./payouts";
import { demoShopifyql } from "./shopifyql";
import { storesHandlers } from "./stores";
import type { DemoHandlers } from "./types";

/**
 * Demo store (enabled with DEMO_STORE=1) — lets the UI be exercised without real credentials.
 * Every Admin GraphQL operation is answered from fixtures keyed by operation name.
 * Shopify itself is never contacted for this store.
 */

export const DEMO_DOMAIN = "demo-store.myshopify.com";
export const DEMO_TIMEZONE = "Asia/Ho_Chi_Minh";
export const DEMO_CURRENCY = "USD";

export function isDemoStore(store: Pick<StoreConfig, "domain">): boolean {
  return store.domain === DEMO_DOMAIN;
}

export function demoStoreConfig(): StoreConfig | null {
  if (process.env.DEMO_STORE !== "1") return null;
  return {
    id: "demo-store",
    domain: DEMO_DOMAIN,
    label: "Demo store",
    loginEmail: "owner@demo-store.example",
    paypalEmail: "paypal@demo-store.example",
    clientId: "demo",
    clientSecret: "demo",
    paypal: { clientId: "demo", clientSecret: "demo", sandbox: true },
    // shows the "AppLovin report" page, read from lib/applovin/demo.ts fixtures (AppLovin is never called)
    applovin: { reportKey: "demo" },
    sheet: { monthly: false }, // fixture data never goes to the real sheet automatically
    source: "env",
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const SCOPES = [
  "read_orders",
  "read_all_orders",
  "read_customers",
  "read_reports",
  "read_shopify_payments_accounts",
  "read_shopify_payments_payouts",
  // every connected store has it (write_, 2026-12-07): the rows' due dates and the response-due filter
  "read_shopify_payments_disputes",
  "read_products",
];

const baseHandlers: DemoHandlers = {
  StoreStatus: () => ({
    currentAppInstallation: { accessScopes: SCOPES.map((handle) => ({ handle })) },
    shop: {
      name: "Demo Store",
      myshopifyDomain: DEMO_DOMAIN,
      currencyCode: DEMO_CURRENCY,
      ianaTimezone: DEMO_TIMEZONE,
      timezoneOffsetMinutes: 420,
      primaryDomain: { url: "https://demo-store.example" },
      plan: { publicDisplayName: "Grow", partnerDevelopment: false, shopifyPlus: false },
      features: { reports: true },
    },
    shopifyPaymentsAccount: { activated: true, defaultCurrency: DEMO_CURRENCY, country: "US" },
  }),
  /** Generic multi-alias ShopifyQL operation built by lib/shopify/shopifyql.ts */
  ShopifyQL: (variables) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(variables)) {
      if (typeof value === "string") out[key] = demoShopifyql(value);
    }
    return out;
  },
};

const handlers: DemoHandlers = { ...baseHandlers, ...storesHandlers, ...ordersHandlers, ...payoutsHandlers };

/** REST fixtures keyed by resource path without query string, e.g. "orders.json". */
const restHandlers: Record<string, (query: URLSearchParams) => unknown> = { ...payoutsRestHandlers };

export const demoGraphql = {
  scopes: SCOPES,
  async run<T>(query: string, variables: Record<string, unknown>): Promise<GraphqlResult<T>> {
    const op = query.match(/(?:query|mutation)\s+(\w+)/)?.[1];
    const handler = op ? handlers[op] : undefined;
    if (!handler) throw new Error(`[demo] No demo fixture for GraphQL operation "${op ?? "anonymous"}"`);
    await new Promise((r) => setTimeout(r, 150)); // simulate network latency
    return { data: handler(variables, query) as T, errors: [] };
  },
  async rest<T>(pathAndQuery: string): Promise<T> {
    const [path, qs = ""] = pathAndQuery.replace(/^\//, "").split("?");
    const handler = restHandlers[path];
    if (!handler) throw new Error(`[demo] No demo REST fixture for "${path}"`);
    await new Promise((r) => setTimeout(r, 150));
    return handler(new URLSearchParams(qs)) as T;
  },
};
