import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { MonthFilter } from "@/components/client/month-filter";
import { RefreshButton } from "@/components/client/refresh-button";
import { SelectionProvider } from "@/components/client/selection";
import { PendingArea } from "@/components/client/url-state";
import { selectionKey, selectionLabels } from "@/components/selection-labels";
import { DateRangeControl } from "@/components/date-range-control";
import { AllStoresSheetDialog } from "@/components/payouts/all-stores-sheet-dialog";
import { ExportDialog } from "@/components/payouts/export-dialog";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, payoutBack, pickMany, type SP } from "@/components/payouts/params";
import { SheetExportDialog, type SheetInfo } from "@/components/payouts/sheet-export-dialog";
import { SheetsMenu } from "@/components/payouts/sheets-menu";
import { OrderTxnTable } from "@/components/payouts/txn-table";
import { TxnViewBar } from "@/components/payouts/txn-view-bar";
import {
  allStoresLabels,
  DataUpdatedAt,
  exportLabels,
  FiltersSkeleton,
  PageSkeleton,
  sheetLabels,
  SubtitleLine,
} from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { BadCursor, isBadCursorError } from "@/components/ui/bad-cursor";
import { CursorPagination, hrefWith, pageRangeLabel } from "@/components/ui/nav";
import { Button, Card, EmptyState, Page, SkeletonTable } from "@/components/ui/primitives";
import { formatMonthLabel, monthBounds, monthOfResolved, rangeParamsFrom, recentMonths, resolveRange, todayInZone } from "@/lib/date-range";
import { sheetSetupFor, spreadsheetUrl, type SheetSetupProblem } from "@/lib/google/sheets";
import { monthFormat, monthlyAutoEnabled, monthOf, monthTabName } from "@/lib/shopify/transactions-monthly";
import { fmt, intlLocale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { listOrderTransactions, TXN_PAGE_SIZE, type DataResult, type PageInfo } from "@/lib/shopify/payouts";
import {
  hasActiveSearch,
  TXN_GROUP_KEYS,
  TXN_PAYOUT_STATUSES,
  type TxnRow,
  type TxnSearch,
} from "@/lib/shopify/transactions";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";
import { getStore } from "@/lib/stores/repository";
import { AllStoresButton } from "@/components/payouts/all-stores-sheet-dialog";
import { SheetButton } from "@/components/payouts/sheet-export-dialog";

/**
 * Payouts → Order transactions (Shopify Payments balance transactions), laid out like Shopify admin.
 * URL: ?type=charge&type=refund … &payout_status=pending … &range=…|from/to &dir=asc &after|before &p
 * No text search: balanceTransactions' documented search filters have no order field, so the toolbar offers
 * filters only (and says so: "Lọc", filter-only empty state).
 * (the Month filter is range=custom&from=YYYY-MM-01&to=<last day of that month>)
 */

/** How many months the Month filter offers (this month and the ones before it). */
const MONTHS_SHOWN = 24;
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts/transactions">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => payoutsMessages[l].transactionsTitle) };
}

export default function TransactionsPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts/transactions">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={4}>
          <Card padded={false}>
            <FiltersSkeleton />
            <SkeletonTable rows={12} cols={8} />
          </Card>
        </PageSkeleton>
      }
    >
      <TransactionsView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

type TxnsResult = DataResult<{ rows: TxnRow[]; pageInfo: PageInfo }>;

function Breadcrumb({ href, parent, current }: { href: string; parent: string; current: string }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <Link href={href} className="shrink-0 text-subdued hover:text-ink hover:underline">
        {parent}
      </Link>
      <span className="text-subdued" aria-hidden>
        /
      </span>
      <span className="truncate">{current}</span>
    </span>
  );
}

async function TransactionsView({
  params,
  searchParams,
}: Pick<PageProps<"/[lang]/s/[store]/payouts/transactions">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.transactionsTitle} />;

  const payoutsPath = `${ctx.base}/payouts`;
  const path = `${payoutsPath}/transactions`;
  const title = <Breadcrumb href={payoutsPath} parent={t.crumbPayouts} current={t.transactionsTitle} />;
  const refresh = <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />;
  const gate = paymentsGate(ctx);
  if (gate) {
    return (
      <Page title={title} backHref={payoutsPath} actions={refresh}>
        {gate}
      </Page>
    );
  }

  const now = new Date(); // session check above already awaited io()
  const today = todayInZone(ctx.timeZone, now);
  const range = one(sp.range) ? resolveRange(rangeParamsFrom(sp), ctx.timeZone, now, { range: "last_30_days", compare: "none" }) : null;
  const reverse = one(sp.dir) !== "asc";
  const search: TxnSearch = {
    groups: pickMany(sp.type, TXN_GROUP_KEYS),
    payoutStatuses: pickMany(sp.payout_status, TXN_PAYOUT_STATUSES),
    from: range?.searchFrom ?? null,
    toExclusive: range?.searchToExclusive ?? null,
    payoutId: null,
  };
  const filtersActive = hasActiveSearch(search);
  // Month filter: the last MONTHS_SHOWN months, plus an older month the URL already selects.
  const month = monthOfResolved(range);
  const months = recentMonths(today, MONTHS_SHOWN);
  if (month && !months.includes(month)) months.push(month);
  // Started here, awaited by the table and by the Export button (it needs the page size / next page).
  const data = listOrderTransactions(ctx.storeId, { search, reverse, ...cursors(sp) }, ctx.timeZone, today);
  const sort = { href: hrefWith(path, sp, { dir: reverse ? "asc" : null, after: null, before: null }), reverse };

  // Shopify-style row checkboxes: the header's exports export the ticked transactions (2026-12-01)
  return (
    <SelectionProvider resetKey={selectionKey(ctx.storeId, sp)} labels={selectionLabels(ctx.lang, t)} locale={intlLocale[ctx.lang]}>
      <Page
        title={title}
        subtitle={
          <Suspense fallback={<SubtitleLine />}>
            <DataUpdatedAt data={data} lang={ctx.lang} timeZone={ctx.timeZone} />
          </Suspense>
        }
        backHref={payoutsPath}
        wide
        actions={
          <>
            {refresh}
            {/* phones: the two Sheets exports are one "Sheets" menu */}
            <SheetsMenu label={c.sheetsMenu} menuLabel={c.sheetsMenuLabel}>
              <Suspense
                fallback={
                  <>
                    <AllStoresButton label={t.allButton} disabled />
                    <SheetButton label={t.sheetButton} disabled />
                    <Button variant="primary" disabled>
                      {t.exportButton}
                    </Button>
                  </>
                }
              >
                <ExportAction ctx={ctx} data={data} paged={sp} today={today} filtersActive={filtersActive} month={month} months={months} />
              </Suspense>
            </SheetsMenu>
          </>
        }
      >
        <Card padded={false}>
          <TxnViewBar tabLabel={t.tabAll} viewsLabel={t.viewsLabel} toggleLabel={t.filterToggle} filtersActive={filtersActive}>
            <FilterPill
              label={t.filterType}
              param="type"
              options={TXN_GROUP_KEYS.map((g) => ({ value: g, label: t[`group_${g}`] }))}
              selected={search.groups}
              clearLabel={c.clear}
            />
            <FilterPill
              label={t.filterPayoutStatus}
              param="payout_status"
              options={TXN_PAYOUT_STATUSES.filter((s) => s !== "IN_TRANSIT").map((s) => ({ value: s.toLowerCase(), label: t[`txnStatus_${s}`] }))}
              selected={search.payoutStatuses.map((s) => s.toLowerCase())}
              clearLabel={c.clear}
            />
            <MonthFilter
              label={t.filterMonth}
              options={months.map((m) => ({ value: m, label: formatMonthLabel(m, ctx.lang), ...monthBounds(m)! }))}
              selected={month}
              clearLabel={c.clear}
            />
            <DateRangeControl lang={ctx.lang} range={range} today={today} allowAll timeZone={ctx.timeZone} />
            {filtersActive ? <ClearFilters params={["type", "payout_status", "range", "from", "to"]} label={t.clearFilters} /> : null}
          </TxnViewBar>
          <PendingArea>
            <Suspense fallback={<SkeletonTable rows={12} cols={8} />}>
              <TransactionsTable ctx={ctx} sp={sp} path={path} data={data} filtersActive={filtersActive} sort={sort} />
            </Suspense>
          </PendingArea>
        </Card>
      </Page>
    </SelectionProvider>
  );
}

/** Where "Export to Sheets" writes for this store, as the client may see it (no key material). */
async function sheetInfo(ctx: StoreContext, today: string): Promise<SheetInfo> {
  const config = await getStore(ctx.storeId);
  const shopName = ctx.status.ok ? ctx.status.shop.name : ctx.name;
  const setup = config ? sheetSetupFor(config, shopName) : null;
  if (setup?.ok) {
    return {
      configured: true,
      tab: setup.tab,
      url: spreadsheetUrl(setup.spreadsheetId),
      account: setup.account.email,
      missing: [],
      // Provisional spelling; the dialog's tab list (GET …/sheet) returns the real tab name.
      autoTab: config && monthlyAutoEnabled(config) ? monthTabName(setup.tab, monthOf(today), monthFormat()) : null,
    };
  }
  const t = payoutsMessages[ctx.lang];
  const names: Record<SheetSetupProblem, string> = {
    account_missing: "GOOGLE_SERVICE_ACCOUNT_JSON",
    account_invalid: fmt(t.sheetInvalid, { name: "GOOGLE_SERVICE_ACCOUNT_JSON" }),
    sheet_missing: "GOOGLE_SHEET_ID",
    sheet_invalid: fmt(t.sheetInvalid, { name: "GOOGLE_SHEET_ID" }),
  };
  return {
    configured: false,
    tab: setup?.tab ?? ctx.name,
    url: setup?.spreadsheetId ? spreadsheetUrl(setup.spreadsheetId) : null,
    account: setup?.accountEmail ?? null,
    missing: (setup?.problems ?? ["account_missing", "sheet_missing"]).map((p) => names[p]),
    autoTab: null,
  };
}

async function ExportAction({
  ctx,
  data,
  today,
  filtersActive,
  month,
  months,
  paged,
}: {
  ctx: StoreContext;
  data: Promise<TxnsResult>;
  /** The page's URL query (its cursor says whether this is the list's first page). */
  paged: SP;
  today: string;
  filtersActive: boolean;
  /** Month filter ("YYYY-MM"): both exports default to that month. */
  month: string | null;
  /** The Month filter's options (newest first; includes an older month the URL selects). */
  months: string[];
}): Promise<ReactNode> {
  const [res, sheet] = await Promise.all([data, sheetInfo(ctx, today)]);
  // Shopify gives no count of the matching transactions: this page's rows are it only on a one-page list's page.
  // Any other page (a cursor, or rows before it) → unknown ("Select all transactions" in the selection bar, which
  // ticks span since 2026-12-01; "transactions matching your search" in the dialogs), never this page's 12 rows.
  const { after, before } = cursors(paged);
  const firstPage = res.ok && !after && !before && !res.data.pageInfo.hasPreviousPage;
  const scope = {
    currentCount: res.ok ? (firstPage ? res.data.rows.length : null) : 0,
    hasMore: res.ok && (res.data.pageInfo.hasNextPage || !firstPage),
    filtersActive,
    today,
    locale: intlLocale[ctx.lang],
    month,
  };
  const labels = exportLabels(ctx.lang);
  return (
    <>
      <AllStoresSheetDialog
        endpoint={`/${ctx.lang}/export-sheets`}
        defaultMonth={month ?? today.slice(0, 7)}
        months={months.map((m) => ({ value: m, label: formatMonthLabel(m, ctx.lang) }))}
        locale={intlLocale[ctx.lang]}
        account={sheet.account}
        labels={allStoresLabels(ctx.lang)}
      />
      <SheetExportDialog
        sheetUrl={`${ctx.base}/payouts/transactions/sheet`}
        storageKey={`sheetTab:${ctx.storeId}`}
        sheet={sheet}
        labels={labels}
        sheetLabels={sheetLabels(ctx.lang)}
        {...scope}
      />
      <ExportDialog exportUrl={`${ctx.base}/payouts/transactions/export`} labels={labels} {...scope} />
    </>
  );
}

async function TransactionsTable({
  ctx,
  sp,
  path,
  data,
  filtersActive,
  sort,
}: {
  ctx: StoreContext;
  sp: SP;
  path: string;
  data: Promise<TxnsResult>;
  filtersActive: boolean;
  sort: { href: string; reverse: boolean };
}) {
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  const res = await data;
  if (!res.ok) {
    // a hand-edited or truncated ?after= / ?before= link: say so and offer page 1 (with the filters), not a retry
    const { after, before } = cursors(sp);
    if ((after || before) && isBadCursorError(res.error)) return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
    return <PaymentsDataError error={res.error} ctx={ctx} />;
  }
  const { rows, pageInfo } = res.data;
  // an empty page reached through a cursor (a stale bookmark): offer page 1 with the filters, not "no results"
  const { after, before } = cursors(sp);
  if (!rows.length && (after || before)) return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
  if (!rows.length) {
    return filtersActive ? (
      <EmptyState title={c.noResults} hint={t.noResultsFiltersHint} />
    ) : (
      <EmptyState title={t.noTransactions} hint={t.noTransactionsHint} />
    );
  }
  const { prevHref, nextHref, page } = pageHrefs(path, sp, pageInfo);
  return (
    <>
      {/* payout links remember these filters and this page for the payout page's back arrow */}
      <OrderTxnTable
        rows={rows}
        lang={ctx.lang}
        timeZone={ctx.timeZone}
        base={ctx.base}
        sort={sort}
        idPrefix="tx"
        payoutBack={payoutBack("transactions", sp)}
        selectable
      />
      {prevHref || nextHref ? (
        <CursorPagination
          prevHref={prevHref}
          nextHref={nextHref}
          label={pageRangeLabel(ctx.lang, { page, pageSize: TXN_PAGE_SIZE, rows: rows.length })}
          prevLabel={c.previous}
          nextLabel={c.next}
        />
      ) : null}
    </>
  );
}
