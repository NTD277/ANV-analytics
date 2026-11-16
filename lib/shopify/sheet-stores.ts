import "server-only";
import { addDays, todayInZone } from "@/lib/date-range";
import { sheetSetupFor, sheetsClient, spreadsheetUrl, type ServiceAccount } from "@/lib/google/sheets";
import { isDemoStore } from "@/lib/shopify/demo";
import { getStoreStatus } from "@/lib/shopify/status";
import { listStores } from "@/lib/stores/repository";
import { DATASETS, ORDER_HISTORY_DAYS, type SheetDataset } from "./sheet-datasets";
import { monthKey, monthSpan, resolveMonthTab, type Month } from "./transactions-monthly";

/**
 * "Export all stores": every connected store with where its month goes ("<store> MM/YY") and whether it can be
 * exported — for Order transactions or for Orders (each has its own spreadsheet). Shared by the dialog's store
 * list (GET) and the export itself (POST), both in app/[lang]/(app)/export-sheets/route.ts.
 */

export type StoreReason =
  | "store_not_ready"
  | "payments_scopes"
  | "payments_inactive"
  | "paypal_not_configured"
  | "not_configured"
  | "future_month"
  | "sheet_error";

/** Exportable, but not everything will be there. */
export type StoreWarning = "history_60_days";

/** What the dialog may see about a store (no key material). */
export type StoreTargetInfo = {
  id: string;
  name: string;
  domain: string;
  /** Login email of the store owner's Shopify account (configured); the dialog groups the stores by it. */
  loginEmail: string | null;
  eligible: boolean;
  reason: StoreReason | null;
  /** Shopify's / Google's explanation for `reason` (status code, error message). */
  detail: string | null;
  warning: StoreWarning | null;
  /** The month's tab: the existing one, else the name it will be created with. */
  tab: string | null;
  tabExists: boolean;
  /** Link to the tab (or the spreadsheet when the tab doesn't exist yet). */
  url: string | null;
};

/** Server-side extras needed to run the export. */
export type StoreTarget = StoreTargetInfo & {
  run: { account: ServiceAccount; spreadsheetId: string; base: string; timeZone: string; today: string } | null;
};

export async function loadStoreTargets(month: Month, now: Date, dataset: SheetDataset = "transactions"): Promise<StoreTarget[]> {
  const stores = (await listStores()).filter((s) => !isDemoStore(s));
  const targets: StoreTarget[] = await Promise.all(
    stores.map(async (store): Promise<StoreTarget> => {
      const base: StoreTarget = {
        id: store.id,
        name: store.label || store.domain,
        domain: store.domain,
        loginEmail: store.loginEmail ?? null,
        eligible: false,
        reason: null,
        detail: null,
        warning: null,
        tab: null,
        tabExists: false,
        url: null,
        run: null,
      };
      const status = await getStoreStatus(store.id);
      if (!status.ok) return { ...base, reason: "store_not_ready", detail: status.code };
      const named = { ...base, name: store.label || status.shop.name || store.domain };
      const blocked = DATASETS[dataset].blocked(status, store);
      if (blocked) return { ...named, reason: blocked.reason };
      const setup = sheetSetupFor(store, status.shop.name, dataset);
      if (!setup.ok) return { ...named, reason: "not_configured", detail: setup.problems.join(", ") };
      const timeZone = status.shop.ianaTimezone || "UTC";
      const today = todayInZone(timeZone, now);
      if (monthKey(month) > today.slice(0, 7)) return { ...named, reason: "future_month", detail: today };
      // Without read_all_orders Shopify hides orders older than 60 days: that month's tab would miss some — orders,
      // and the PayPal transactions of a shared PayPal account (they are picked out through the store's orders).
      const byOrders = dataset === "orders" || (dataset === "paypal" && Boolean(store.paypalAccount));
      const partial = byOrders && !status.features.allOrders && monthSpan(month, today).from < addDays(today, -(ORDER_HISTORY_DAYS - 1));
      return {
        ...named,
        eligible: true,
        warning: partial ? "history_60_days" : null,
        run: { account: setup.account, spreadsheetId: setup.spreadsheetId, base: setup.tab, timeZone, today },
      };
    }),
  );

  // One tab lookup per spreadsheet (stores usually share one).
  const bySheet = new Map<string, StoreTarget[]>();
  for (const t of targets) if (t.run) bySheet.set(t.run.spreadsheetId, [...(bySheet.get(t.run.spreadsheetId) ?? []), t]);
  await Promise.all(
    [...bySheet].map(async ([spreadsheetId, group]) => {
      try {
        const book = await sheetsClient(group[0].run!.account, spreadsheetId).getSpreadsheet();
        for (const t of group) {
          const resolved = resolveMonthTab(book.tabs, t.run!.base, month);
          const existing = book.tabs.find((x) => x.title === resolved.title);
          t.tab = resolved.title;
          t.tabExists = resolved.exists;
          t.url = spreadsheetUrl(spreadsheetId, existing?.sheetId);
        }
      } catch (e) {
        const err = e as { code?: string; message?: string };
        for (const t of group)
          Object.assign(t, { eligible: false, reason: "sheet_error", detail: `${err?.code ?? "error"}: ${err?.message ?? String(e)}`, warning: null, run: null });
      }
    }),
  );
  return targets.sort((a, b) => a.name.localeCompare(b.name));
}

export function publicTarget({ run, ...info }: StoreTarget): StoreTargetInfo {
  void run;
  return info;
}
