import "server-only";
import type { SheetDataset } from "@/lib/google/sheets";
import type { StoreConfig } from "@/lib/stores/repository";
import { isDemoStore } from "./demo";
import { syncOrdersMonth } from "./orders-sheet";
import type { StoreStatus } from "./status";
import { monthlyAutoEnabled, syncMonth, type MonthSyncArgs, type MonthSyncResult } from "./transactions-monthly";

/**
 * What differs between the two Google Sheets exports — Order transactions (payouts) and Orders — for the
 * month-tab features they share: "Export all stores" (app/[lang]/(app)/export-sheets/route.ts) and the daily
 * cron (lib/shopify/sheet-cron.ts). Both write "<store> MM/YY" tabs; each has its own spreadsheet.
 */

export type { SheetDataset } from "@/lib/google/sheets";

export const SHEET_DATASETS: readonly SheetDataset[] = ["transactions", "orders"];

export function parseDataset(v: unknown): SheetDataset {
  return v === "orders" ? "orders" : "transactions";
}

/** Why a ready store can't be exported (null = it can). */
export type DatasetBlock = { reason: "payments_scopes" | "payments_inactive"; message: string } | null;

type Dataset = {
  /** Checked after the store is known to be ready (read_orders granted). */
  blocked(status: Extract<StoreStatus, { ok: true }>): DatasetBlock;
  /** The daily automatic export runs for this store (CRON_SECRET set, not opted out). */
  monthly(store: StoreConfig): boolean;
  /** Upserts one month into the store's "<label> MM/YY" tab. */
  syncMonth(args: MonthSyncArgs): Promise<MonthSyncResult>;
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
    syncMonth,
    readMs: 230_000,
  },
  orders: {
    blocked: () => null,
    monthly: (store) => !isDemoStore(store) && cronSecretSet() && store.ordersSheet?.monthly !== false,
    syncMonth: syncOrdersMonth,
    readMs: 200_000,
  },
};

/** Without read_all_orders Shopify only returns the last 60 days of orders. */
export const ORDER_HISTORY_DAYS = 60;
