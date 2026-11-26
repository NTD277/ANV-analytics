import "server-only";
import { addDays, todayInZone } from "@/lib/date-range";
import { paypalAccountSheetSetup, sheetSetupFor, sheetsClient, spreadsheetUrl, type ServiceAccount } from "@/lib/google/sheets";
import { isDemoStore } from "@/lib/shopify/demo";
import { getStoreStatus } from "@/lib/shopify/status";
import { listPaypalAccounts } from "@/lib/paypal/account";
import { isPaypalShared, listStores } from "@/lib/stores/repository";
import { DATASETS, ORDER_HISTORY_DAYS, type SheetDataset } from "./sheet-datasets";
import { monthKey, monthSpan, resolveFixedTab, resolveMonthTab, type Month } from "./transactions-monthly";

/**
 * "Export all stores": every connected store with where its month goes ("<store> MM/YY") and whether it can be
 * exported — for Order transactions or for Orders (each has its own spreadsheet). Shared by the dialog's store
 * list (GET) and the export itself (POST), both in app/[lang]/(app)/export-sheets/route.ts.
 * PayPal accounts ("paypalAccount"): one target per PayPal account (lib/paypal/account.ts listPaypalAccounts, ids are
 * account ids), named after the account, with the stores using it in place of the domain, and its one tab.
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
  const accounts = dataset === "paypalAccount";
  const targets = accounts ? await accountTargets(month, now) : await storeTargets(month, now, dataset);

  // One tab lookup per spreadsheet (stores usually share one).
  const bySheet = new Map<string, StoreTarget[]>();
  for (const t of targets) if (t.run) bySheet.set(t.run.spreadsheetId, [...(bySheet.get(t.run.spreadsheetId) ?? []), t]);
  await Promise.all(
    [...bySheet].map(async ([spreadsheetId, group]) => {
      try {
        const book = await sheetsClient(group[0].run!.account, spreadsheetId).getSpreadsheet();
        for (const t of group) {
          // a PayPal account has one tab for every month
          const resolved = accounts ? resolveFixedTab(book.tabs, t.run!.base) : resolveMonthTab(book.tabs, t.run!.base, month);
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

async function storeTargets(month: Month, now: Date, dataset: Exclude<SheetDataset, "paypalAccount">): Promise<StoreTarget[]> {
  const stores = (await listStores()).filter((s) => !isDemoStore(s));
  return Promise.all(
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
      const byOrders = dataset === "orders" || (dataset === "paypal" && isPaypalShared(store));
      const partial = byOrders && !status.features.allOrders && monthSpan(month, today).from < addDays(today, -(ORDER_HISTORY_DAYS - 1));
      return {
        ...named,
        eligible: true,
        warning: partial ? "history_60_days" : null,
        run: { account: setup.account, spreadsheetId: setup.spreadsheetId, base: setup.tab, timeZone, today },
      };
    }),
  );
}

/**
 * One target per PayPal account (configured on its own or from the stores): named after the account, the stores
 * using it in place of a domain, dates in UTC. No Shopify status is needed — PayPal is read with the account's keys.
 */
async function accountTargets(month: Month, now: Date): Promise<StoreTarget[]> {
  return (await listPaypalAccounts()).map((a): StoreTarget => {
    const base: StoreTarget = {
      id: a.id,
      name: a.name,
      domain: a.stores.map((s) => s.name).join(", "),
      // accounts aren't grouped by the stores' Shopify login
      loginEmail: null,
      eligible: false,
      reason: null,
      detail: null,
      warning: null,
      tab: null,
      tabExists: false,
      url: null,
      run: null,
    };
    const setup = paypalAccountSheetSetup(a);
    if (!setup.ok) return { ...base, reason: "not_configured", detail: setup.problems.join(", ") };
    const today = todayInZone(a.timeZone, now);
    if (monthKey(month) > today.slice(0, 7)) return { ...base, reason: "future_month", detail: today };
    return { ...base, eligible: true, run: { account: setup.account, spreadsheetId: setup.spreadsheetId, base: setup.tab, timeZone: a.timeZone, today } };
  });
}

export function publicTarget({ run, ...info }: StoreTarget): StoreTargetInfo {
  void run;
  return info;
}
