import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import { adminGraphql, deniedField, getGrantedScopes, ShopifyError, type ShopifyErrorCode } from "./client";
import { cacheFailure } from "./result";

/**
 * Store eligibility = token can be minted + API reachable + read_orders granted.
 * Feature flags (soft) decide which pages/cards are available.
 */

export type StoreFeatures = {
  orders: boolean; // read_orders (60 days)
  allOrders: boolean; // read_all_orders (full history)
  customers: boolean; // read_customers
  reports: boolean; // read_reports → ShopifyQL analytics
  payments: boolean; // Shopify Payments scopes granted AND account activated
  paymentsScopes: boolean; // read_shopify_payments_payouts + accounts granted
  products?: boolean; // read_products → order line items link to the product page (absent in statuses cached before 2026-11-26)
};

export type ShopInfo = {
  name: string;
  myshopifyDomain: string;
  currencyCode: string;
  ianaTimezone: string;
  primaryDomain: string | null;
  plan: string;
  shopifyPlus: boolean;
  devStore: boolean;
};

export type StoreStatus =
  | {
      ok: true;
      shop: ShopInfo;
      scopes: string[];
      features: StoreFeatures;
      missingScopes: string[]; // recommended scopes not granted
      paymentsActivated: boolean;
      checkedAt: string;
    }
  | {
      ok: false;
      code: ShopifyErrorCode | "missing_read_orders";
      message: string;
      shop?: ShopInfo;
      scopes?: string[];
      checkedAt: string;
    };

/** Scopes the dashboard uses (read-only). A write_* scope also satisfies its read_* counterpart. */
export const RECOMMENDED_SCOPES = [
  "read_orders",
  "read_all_orders",
  "read_customers",
  "read_reports",
  "read_shopify_payments_accounts",
  "read_shopify_payments_payouts",
  // Orders export: Lineitem compare at price (variant) and Payment Terms columns; without them those cells stay empty.
  "read_products",
  "read_payment_terms",
] as const;

export function hasScope(scopes: string[], scope: string): boolean {
  return scopes.includes(scope) || (scope.startsWith("read_") && scopes.includes(`write_${scope.slice(5)}`));
}

const STATUS_QUERY = /* GraphQL */ `
  query StoreStatus {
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

type StatusData = {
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

async function probe(storeId: string): Promise<StoreStatus> {
  const checkedAt = new Date().toISOString();
  try {
    await getGrantedScopes(storeId); // surfaces token errors with precise codes
    const { data, errors } = await adminGraphql<StatusData>(storeId, STATUS_QUERY);
    const scopes = data.currentAppInstallation.accessScopes.map((s) => s.handle);
    const shop: ShopInfo = {
      name: data.shop.name,
      myshopifyDomain: data.shop.myshopifyDomain,
      currencyCode: data.shop.currencyCode,
      ianaTimezone: data.shop.ianaTimezone,
      primaryDomain: data.shop.primaryDomain?.url ?? null,
      plan: data.shop.plan.publicDisplayName,
      shopifyPlus: data.shop.plan.shopifyPlus,
      devStore: data.shop.plan.partnerDevelopment,
    };
    if (!hasScope(scopes, "read_orders")) {
      return { ok: false, code: "missing_read_orders", message: "read_orders", shop, scopes, checkedAt };
    }
    const paymentsScopes =
      hasScope(scopes, "read_shopify_payments_payouts") &&
      (hasScope(scopes, "read_shopify_payments_accounts") || scopes.includes("read_shopify_payments"));
    const paymentsActivated = !deniedField(errors, "shopifyPaymentsAccount") && Boolean(data.shopifyPaymentsAccount?.activated);
    return {
      ok: true,
      shop,
      scopes,
      features: {
        orders: true,
        allOrders: hasScope(scopes, "read_all_orders"),
        customers: hasScope(scopes, "read_customers"),
        reports: hasScope(scopes, "read_reports"),
        payments: paymentsScopes && paymentsActivated,
        paymentsScopes,
        products: hasScope(scopes, "read_products"),
      },
      missingScopes: RECOMMENDED_SCOPES.filter((s) => !hasScope(scopes, s)),
      paymentsActivated,
      checkedAt,
    };
  } catch (e) {
    if (e instanceof ShopifyError) return { ok: false, code: e.code, message: e.message, checkedAt };
    return { ok: false, code: "http_error", message: (e as Error).message, checkedAt };
  }
}

/**
 * Cached per store (tag `store:<id>`). Failures by kind (cacheFailure): a frozen store, wrong credentials or a
 * missing scope for 5 min (Refresh / saving the store re-probe at once), a timeout for 30 s, throttling for 5 s.
 */
export async function getStoreStatus(storeId: string): Promise<StoreStatus> {
  "use cache";
  cacheTag(`store:${storeId}`, `status:${storeId}`);
  const status = await probe(storeId);
  if (status.ok) cacheLife("shopifyMeta");
  else cacheFailure(status.code);
  return status;
}
