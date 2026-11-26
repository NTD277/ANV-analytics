import "server-only";
import type { SheetDataset } from "@/lib/google/sheets";
import { syncPaypalAccountMonth, syncPaypalMonth } from "@/lib/paypal/sheet";
import type { StoreConfig } from "@/lib/stores/repository";
import { isDemoStore } from "./demo";
import { syncOrdersMonth } from "./orders-sheet";
import type { StoreStatus } from "./status";
import { monthlyAutoEnabled, syncMonth, type MonthSyncArgs, type MonthSyncResult } from "./transactions-monthly";

/**
 * What differs between the Google Sheets exports — Order transactions (payouts), Orders, a store's PayPal activity and
 * a whole PayPal account — for the month-tab features they share: "Export all stores" (app/[lang]/(app)/export-sheets/
 * route.ts) and the daily cron (lib/shopify/sheet-cron.ts). They write "<store> MM/YY" tabs (PayPal: "<store> PayPal
 * MM/YY"), except a PayPal account: one tab "<account email>" for every month. Each has its own spreadsheet, except
 * that both PayPal datasets share one. A PayPal account is exported once, by its lead store (the others sharing it
 * are skipped).
 */

export type { SheetDataset } from "@/lib/google/sheets";

export const SHEET_DATASETS: readonly SheetDataset[] = ["transactions", "orders", "paypal", "paypalAccount"];

export function parseDataset(v: unknown): SheetDataset {
  return v === "orders" || v === "paypal" || v === "paypalAccount" ? v : "transactions";
}

/** Why a ready store can't be exported (null = it can). */
export type DatasetBlock = { reason: "payments_scopes" | "payments_inactive" | "paypal_not_configured"; message: string } | null;

type Dataset = {
  /** Checked after the store is known to be ready (read_orders granted). */
  blocked(status: Extract<StoreStatus, { ok: true }>, store: StoreConfig): DatasetBlock;
  /** The daily automatic export runs for this store (CRON_SECRET set, not opted out). */
  monthly(store: StoreConfig): boolean;
  /** The store turned the daily export off (`optOutVar`=0). */
  optedOut(store: StoreConfig): boolean;
  optOutVar: string;
  /** Upserts one month into the store's "<label> MM/YY" tab (or, with `fixedTab`, into its one tab). */
  syncMonth(args: MonthSyncArgs): Promise<MonthSyncResult>;
  /**
   * Every month goes to one tab (the PayPal account's): months are synced oldest first so that rows are appended in
   * date order (a later month's rows never end up above the previous month's last ones).
   */
  fixedTab?: boolean;
  /**
   * Time (ms from the request start) after which reading Shopify stops, leaving the rest of the 300 s budget for
   * Google: order rows are 80 columns wide, so they get more writing time than transactions (18).
   */
  readMs: number;
};

/** Writing to Google stops (with `partial`) at this point of the 300 s function budget. */
export const WRITE_DEADLINE_MS = 285_000;

/** Stores exported at the same time (one service account: Google allows ~60 reads + 60 writes a minute). */
export const STORE_CONCURRENCY = 4;

const cronSecretSet = () => (process.env.CRON_SECRET?.trim().length ?? 0) >= 16;

export const DATASETS: Record<SheetDataset, Dataset> = {
  transactions: {
    blocked(status) {
      if (!status.features.paymentsScopes) return { reason: "payments_scopes", message: "Shopify Payments scopes are not granted." };
      if (!status.features.payments) return { reason: "payments_inactive", message: "Shopify Payments isn't active on this store." };
      return null;
    },
    monthly: (store) => !isDemoStore(store) && monthlyAutoEnabled(store),
    optedOut: (store) => store.sheet?.monthly === false,
    optOutVar: "SHEET_MONTHLY",
    syncMonth,
    readMs: 230_000,
  },
  orders: {
    blocked: () => null,
    monthly: (store) => !isDemoStore(store) && cronSecretSet() && store.ordersSheet?.monthly !== false,
    optedOut: (store) => store.ordersSheet?.monthly === false,
    optOutVar: "ORDERS_SHEET_MONTHLY",
    syncMonth: syncOrdersMonth,
    readMs: 200_000,
  },
  paypal: {
    blocked: (_status, store) =>
      store.paypal ? null : { reason: "paypal_not_configured", message: "PayPal API credentials are not set for this store." },
    monthly: (store) => !isDemoStore(store) && cronSecretSet() && Boolean(store.paypal) && store.paypalSheet?.monthly !== false,
    optedOut: (store) => store.paypalSheet?.monthly === false,
    optOutVar: "PAYPAL_SHEET_MONTHLY",
    syncMonth: syncPaypalMonth,
    // 12 narrow columns: little writing; PayPal pages are read in one go
    readMs: 230_000,
  },
  // Exported per PayPal account, not per store (lib/paypal/account.ts listPaypalAccounts): "Export all accounts"
  // and the cron list the accounts themselves, so the store hooks below never apply — see paypalAccountMonthly.
  paypalAccount: {
    blocked: () => null,
    monthly: () => false,
    optedOut: () => false,
    optOutVar: "PAYPAL_ACCOUNT_SHEET_MONTHLY",
    syncMonth: syncPaypalAccountMonth,
    fixedTab: true,
    // 14 narrow columns, like the store's PayPal tabs
    readMs: 230_000,
  },
};

/** The daily export runs for this PayPal account (CRON_SECRET set, not opted out). */
export function paypalAccountMonthly(account: { monthly: boolean }): boolean {
  return cronSecretSet() && account.monthly;
}

/** Without read_all_orders Shopify only returns the last 60 days of orders. */
export const ORDER_HISTORY_DAYS = 60;
