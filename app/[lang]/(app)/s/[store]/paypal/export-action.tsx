import type { ReactNode } from "react";
import { paypalAllStoresLabels, paypalExportLabels, paypalSheetLabels } from "@/components/paypal/export-labels";
import { AllStoresSheetDialog } from "@/components/payouts/all-stores-sheet-dialog";
import { ExportDialog } from "@/components/payouts/export-dialog";
import { one, pickMany, type SP } from "@/components/payouts/params";
import { SheetExportDialog, type SheetInfo } from "@/components/payouts/sheet-export-dialog";
import { Button } from "@/components/ui/primitives";
import { formatMonthLabel, monthOfResolved, recentMonths, type ResolvedRange } from "@/lib/date-range";
import { SHEET_ID_ENV, sheetSetupFor, spreadsheetUrl, type SheetSetupProblem } from "@/lib/google/sheets";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { getStorePaypalActivity, parsePaypalView } from "@/lib/paypal/attribution";
import { DATASETS } from "@/lib/shopify/sheet-datasets";
import { monthFormat, monthOf, monthTabName } from "@/lib/shopify/transactions-monthly";
import type { StoreContext } from "@/lib/store-context";
import { getStore } from "@/lib/stores/repository";
import { AllStoresButton } from "@/components/payouts/all-stores-sheet-dialog";
import { SheetButton } from "@/components/payouts/sheet-export-dialog";

/**
 * The PayPal page's URL params an export carries (the table's page is used by the "Current page" scope only;
 * view=account exports a shared PayPal account's every transaction instead of this store's).
 */
const PAYPAL_FILTER_KEYS: readonly string[] = ["range", "from", "to", "event", "page", "view"];
/** Sheets: a store's tabs only ever hold its own transactions (the daily cron fills the same tabs), never view=account. */
const PAYPAL_SHEET_FILTER_KEYS: readonly string[] = ["range", "from", "to", "event", "page"];

/** The three buttons while their data loads. */
export function PaypalExportActionSkeleton({ lang }: { lang: Locale }) {
  return (
    <>
      <AllStoresButton label={paypalAllStoresLabels(lang).allButton} disabled />
      <SheetButton label={paypalSheetLabels(lang).sheetButton} disabled />
      <Button variant="primary" disabled>
        {paypalExportLabels(lang).exportButton}
      </Button>
    </>
  );
}

/** Where PayPal "Export to Sheets" writes for this store, as the client may see it (no key material). */
async function paypalSheetInfo(ctx: StoreContext, today: string): Promise<SheetInfo> {
  const config = await getStore(ctx.storeId);
  const shopName = ctx.status.ok ? ctx.status.shop.name : ctx.name;
  const setup = config ? sheetSetupFor(config, shopName, "paypal") : null;
  // Provisional spelling; the dialog's tab list (GET …/paypal/sheet) returns the real tab name.
  const auto = (tab: string) => (config && DATASETS.paypal.monthly(config) ? monthTabName(tab, monthOf(today), monthFormat()) : null);
  return sheetInfoFrom(ctx, setup, `${ctx.name} PayPal`, auto);
}

/**
 * A PayPal "Export to Sheets" destination as the dialog may see it (no key material): `autoTab` = the tab the daily
 * cron fills (null when it doesn't run); `fallbackTab` names the tab when the store's setup can't be computed.
 */
export function sheetInfoFrom(
  ctx: StoreContext,
  setup: ReturnType<typeof sheetSetupFor> | null,
  fallbackTab: string,
  autoTab: (tab: string) => string | null,
): SheetInfo {
  if (setup?.ok) {
    return {
      configured: true,
      tab: setup.tab,
      url: spreadsheetUrl(setup.spreadsheetId),
      account: setup.account.email,
      missing: [],
      autoTab: autoTab(setup.tab),
    };
  }
  const p = payoutsMessages[ctx.lang];
  const names: Record<SheetSetupProblem, string> = {
    account_missing: "GOOGLE_SERVICE_ACCOUNT_JSON",
    account_invalid: fmt(p.sheetInvalid, { name: "GOOGLE_SERVICE_ACCOUNT_JSON" }),
    sheet_missing: SHEET_ID_ENV.paypal,
    sheet_invalid: fmt(p.sheetInvalid, { name: SHEET_ID_ENV.paypal }),
  };
  return {
    configured: false,
    tab: setup?.tab ?? fallbackTab,
    url: setup?.spreadsheetId ? spreadsheetUrl(setup.spreadsheetId) : null,
    account: setup?.accountEmail ?? null,
    missing: (setup?.problems ?? ["account_missing", "sheet_missing"]).map((x) => names[x]),
    autoTab: null,
  };
}

/** Export all stores · Export to Sheets · Export — the same three as on Order transactions, for PayPal activity. */
export async function PaypalExportAction({
  ctx,
  sp,
  range,
  today,
}: {
  ctx: StoreContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
}): Promise<ReactNode> {
  // the table's own (cached) read: "N transactions matching the event filter" counts the same rows
  const view = parsePaypalView(one(sp.view));
  // Sheets always writes this store's own transactions; on a shared account's whole-account view that's another read
  const sheetView = view === "account" && ctx.store.paypalSharedWith ? "store" : view;
  const [res, sheetRes, sheet] = await Promise.all([
    getStorePaypalActivity(ctx.storeId, range.from, range.to, ctx.timeZone, view),
    sheetView === view ? null : getStorePaypalActivity(ctx.storeId, range.from, range.to, ctx.timeZone, sheetView),
    paypalSheetInfo(ctx, today),
  ]);
  const events = pickMany(sp.event, EVENT_GROUPS);
  // "Last month" / "Month to date" …: the Sheets tab picker and Export all stores open on that month
  const rangeMonth = monthOfResolved(range);
  const months = recentMonths(today, 24);
  if (rangeMonth && !months.includes(rangeMonth)) months.push(rangeMonth);
  const scopeOf = (r: typeof res) => ({
    currentCount: r.ok ? (events.length ? r.data.rows.filter((x) => events.includes(x.group)).length : r.data.rows.length) : null,
    hasMore: r.ok && r.data.truncated,
    filtersActive: events.length > 0,
    today,
    locale: intlLocale[ctx.lang],
    // no Month filter on this page: a month here would preselect the "matching the event filter" scope
    month: null,
  });
  const scope = scopeOf(res);
  const sheetScope = sheetRes ? scopeOf(sheetRes) : scope;
  const labels = paypalExportLabels(ctx.lang);
  return (
    <>
      <AllStoresSheetDialog
        endpoint={`/${ctx.lang}/export-sheets`}
        dataset="paypal"
        defaultMonth={rangeMonth ?? today.slice(0, 7)}
        months={months.map((m) => ({ value: m, label: formatMonthLabel(m, ctx.lang) }))}
        locale={intlLocale[ctx.lang]}
        account={sheet.account}
        labels={paypalAllStoresLabels(ctx.lang)}
      />
      <SheetExportDialog
        sheetUrl={`${ctx.base}/paypal/sheet`}
        storageKey={`paypalSheetTab:${ctx.storeId}`}
        sheet={sheet}
        labels={labels}
        sheetLabels={paypalSheetLabels(ctx.lang)}
        filterKeys={PAYPAL_SHEET_FILTER_KEYS}
        tabMonth={rangeMonth}
        {...sheetScope}
      />
      <ExportDialog
        exportUrl={`${ctx.base}/paypal/export`}
        labels={labels}
        filterKeys={PAYPAL_FILTER_KEYS}
        fallbackFileName="paypal_activity_export.csv"
        {...scope}
      />
    </>
  );
}
