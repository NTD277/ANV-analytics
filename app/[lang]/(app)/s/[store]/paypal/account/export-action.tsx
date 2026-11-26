import type { ReactNode } from "react";
import { paypalAccountAllLabels, paypalAccountExportLabels, paypalAccountSheetLabels } from "@/components/paypal/export-labels";
import { AllStoresSheetDialog } from "@/components/payouts/all-stores-sheet-dialog";
import { ExportDialog } from "@/components/payouts/export-dialog";
import { pickMany, type SP } from "@/components/payouts/params";
import { SheetExportDialog } from "@/components/payouts/sheet-export-dialog";
import { Button } from "@/components/ui/primitives";
import { formatMonthLabel, monthOfResolved, recentMonths, type ResolvedRange } from "@/lib/date-range";
import { paypalAccountSheetSetup } from "@/lib/google/sheets";
import { intlLocale, type Locale } from "@/lib/i18n/config";
import type { PaypalAccountContext } from "@/lib/paypal/account";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { getPaypalTransactions } from "@/lib/paypal/reporting";
import { paypalAccountMonthly } from "@/lib/shopify/sheet-datasets";
import type { StoreContext } from "@/lib/store-context";
import { sheetInfoFrom } from "../export-action";
import { AllStoresButton } from "@/components/payouts/all-stores-sheet-dialog";
import { SheetButton } from "@/components/payouts/sheet-export-dialog";

/** The PayPal account page's URL params an export carries (the table's page is used by the "Current page" scope only). */
const ACCOUNT_FILTER_KEYS: readonly string[] = ["range", "from", "to", "event", "page"];

/** The three buttons while their data loads. */
export function PaypalAccountExportActionSkeleton({ lang }: { lang: Locale }) {
  return (
    <>
      <AllStoresButton label={paypalAccountAllLabels(lang).allButton} disabled />
      <SheetButton label={paypalAccountSheetLabels(lang).sheetButton} disabled />
      <Button variant="primary" disabled>
        {paypalAccountExportLabels(lang).exportButton}
      </Button>
    </>
  );
}

/**
 * Export all accounts · Export to Sheets · Export — like the PayPal page's three, for the whole PayPal account. Sheets:
 * the account's one tab "<account email>", whichever store using the account is open.
 */
export async function PaypalAccountExportAction({
  ctx,
  account,
  sp,
  range,
  today,
}: {
  ctx: StoreContext;
  account: PaypalAccountContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
}): Promise<ReactNode> {
  // the table's own (cached) read: "N transactions matching the event filter" counts the same rows
  const res = await getPaypalTransactions(account.id, range.from, range.to, account.timeZone);
  const sheet = sheetInfoFrom(ctx, paypalAccountSheetSetup(account), account.name, (tab) => (paypalAccountMonthly(account) ? tab : null));
  const events = pickMany(sp.event, EVENT_GROUPS);
  // "Last month" / "Month to date" …: Export all accounts opens on that month
  const rangeMonth = monthOfResolved(range);
  const months = recentMonths(today, 24);
  if (rangeMonth && !months.includes(rangeMonth)) months.push(rangeMonth);
  const scope = {
    currentCount: res.ok ? (events.length ? res.data.rows.filter((x) => events.includes(x.group)).length : res.data.rows.length) : null,
    hasMore: res.ok && res.data.truncated,
    filtersActive: events.length > 0,
    today,
    locale: intlLocale[ctx.lang],
    // no Month filter on this page (and the account has one tab for every month)
    month: null,
  };
  const labels = paypalAccountExportLabels(ctx.lang);
  return (
    <>
      <AllStoresSheetDialog
        endpoint={`/${ctx.lang}/export-sheets`}
        dataset="paypalAccount"
        defaultMonth={rangeMonth ?? today.slice(0, 7)}
        months={months.map((m) => ({ value: m, label: formatMonthLabel(m, ctx.lang) }))}
        locale={intlLocale[ctx.lang]}
        account={sheet.account}
        labels={paypalAccountAllLabels(ctx.lang)}
      />
      <SheetExportDialog
        sheetUrl={`${ctx.base}/paypal/account/sheet`}
        storageKey={`paypalAccountSheetTab:${account.id}`}
        sheet={sheet}
        labels={labels}
        sheetLabels={paypalAccountSheetLabels(ctx.lang)}
        filterKeys={ACCOUNT_FILTER_KEYS}
        tabMonth={null}
        {...scope}
      />
      <ExportDialog
        exportUrl={`${ctx.base}/paypal/account/export`}
        labels={labels}
        filterKeys={ACCOUNT_FILTER_KEYS}
        fallbackFileName="paypal_account_export.csv"
        {...scope}
      />
    </>
  );
}
