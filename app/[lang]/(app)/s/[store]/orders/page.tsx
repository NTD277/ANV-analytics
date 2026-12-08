import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { ClearFilters, FilterPill, SearchField, TransitionLink } from "@/components/client/filters";
import { MonthFilter } from "@/components/client/month-filter";
import { RefreshButton } from "@/components/client/refresh-button";
import { SelectionProvider } from "@/components/client/selection";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { orderAllStoresLabels, orderExportLabels, orderSheetLabels } from "@/components/orders/export-labels";
import { MoreFilters } from "@/components/orders/more-filters";
import { OrderSortMenu, type SortFieldOption } from "@/components/orders/sort-menu";
import { enumLabel } from "@/components/orders/status";
import { TagFilter } from "@/components/orders/tag-filter";
import { AllStoresSheetDialog } from "@/components/payouts/all-stores-sheet-dialog";
import { ExportDialog } from "@/components/payouts/export-dialog";
import { SheetExportDialog, type SheetInfo } from "@/components/payouts/sheet-export-dialog";
import { SheetsMenu } from "@/components/payouts/sheets-menu";
import { DataUpdatedAt, SubtitleLine } from "@/components/payouts/ui";
import { selectionKey, selectionLabels } from "@/components/selection-labels";
import { StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { hrefWith, ViewTabs } from "@/components/ui/nav";
import { Banner, Button, Card, Page, Skeleton } from "@/components/ui/primitives";
import { addDays, formatMonthLabel, formatRangeLabel, monthBounds, monthOfResolved, recentMonths, resolveRange, todayInZone, type RangePreset } from "@/lib/date-range";
import { formatNumber } from "@/lib/format";
import { SHEET_ID_ENV, sheetSetupFor, spreadsheetUrl, type SheetSetupProblem } from "@/lib/google/sheets";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { dates } from "@/lib/i18n/messages/dates";
import { ordersMessages, type OrdersMessages } from "@/lib/i18n/messages/orders";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import {
  buildOrdersSearchQuery,
  countOrders,
  DISPUTES_SCOPE,
  DUE_PRESETS,
  DUE_SORT,
  dueOrderIds,
  getOpenDisputes,
  getStaleUnfulfilled,
  hasActiveFilters,
  idsCount,
  listOrderIds,
  listOrders,
  listOrdersByDue,
  listPageNumber,
  ORDER_FILTER_PARAMS,
  ORDER_LIST_PARAMS,
  ORDER_VIEWS,
  parseOrderFilters,
  PAYMENT_FILTERS,
  resolveDue,
  RETURN_FILTERS,
  RISK_FILTERS,
  SORT_DEFAULT_DIR,
  SORT_FIELDS,
  STALE_UNFULFILLED_DAYS,
  staleUnfulfilledParams,
  type DuePreset,
  type OpenDisputes,
  type OrderCount,
  type OrdersPage,
  type OrderFilters,
  type OrderView,
  type SortField,
  type StaleUnfulfilled,
} from "@/lib/shopify/orders";
import type { DataResult } from "@/lib/shopify/result";
import { isDemoStore } from "@/lib/shopify/demo";
import { hasScope } from "@/lib/shopify/status";
import { DueDateFilter, type DueCounts, type DueFilterProps } from "@/components/orders/due-filter";
import { DATASETS } from "@/lib/shopify/sheet-datasets";
import { monthFormat, monthOf, monthTabName } from "@/lib/shopify/transactions-monthly";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";
import { getStore } from "@/lib/stores/repository";
import { OrderMetricsBar, OrderMetricsSkeleton } from "./order-metrics";
import { OrdersTable, OrdersTableSkeleton } from "./orders-table";
import { AllStoresButton } from "@/components/payouts/all-stores-sheet-dialog";
import { SheetButton } from "@/components/payouts/sheet-export-dialog";

/**
 * Orders index (like Shopify admin → Orders).
 *
 * URL params:
 *   view=unfulfilled|unpaid|disputes|open|archived   Shopify's default views + open chargebacks (absent = All)
 *   q=<free text>                              order number, customer, email, product, SKU, tag … (field:value terms allowed)
 *   payment=paid|pending|authorized|partially_paid|partially_refunded|refunded|voided|expired|unpaid   (repeatable)
 *   fulfillment=unfulfilled|partial|fulfilled|scheduled|on_hold|request_declined                      (repeatable)
 *   status=open|archived|canceled                                                                     (repeatable)
 *   delivery=shipping|local|pickup|pickup_point|retail|none                                           (repeatable)
 *   return=return_requested|in_progress|inspection_complete|returned|return_failed|no_return          (repeatable)
 *   channel=web|pos|shopify_draft_order        source_name                                           (repeatable)
 *   risk=high|medium|low|none|pending                                                                 (repeatable)
 *   tag=<tag>                                  repeatable, AND-ed
 *   range=<preset>|custom&from=&to=            created_at in the shop timezone (absent = all time)
 *   due=today|tomorrow|next_3_days|next_7_days|next_14_days|custom&due_from=&due_to=
 *                                              disputes needing a response whose evidence is due on those shop-local
 *                                              days (needs read_shopify_payments_disputes; an id group in the search)
 *   sort=created_at|number|updated_at|customer|total|items|payment|fulfillment|destination  &dir=asc|desc
 *   sort=due                                   response due date (DUE_SORT, the app's own sort): offered and the
 *                                              default on the Disputes tab / with a due filter, soonest first
 *   after=<cursor> | before=<cursor>  &p=<n>   cursor pagination (50 per page); p = page number for "51–100"
 *                                              (the due sort pages by `p` alone)
 *
 * Header actions like Order transactions: Export all stores (Google Sheets, one month per store), Export to
 * Sheets (this store, orders spreadsheet) and Export (Shopify's orders_export.csv layout). The Month filter sets
 * range=custom for one calendar month; the export dialogs then default to that month.
 *
 * Side reads that never hold the list back (own Suspense boundaries, failures render nothing): the open disputes
 * (count on the "Tranh chấp" tab, badges on the rows) and, on the plain Unfulfilled tab, the paid orders waiting
 * STALE_UNFULFILLED_DAYS+ days (one banner line linking to them, oldest first).
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/orders">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => ordersMessages[l].title) };
}

export default function OrdersPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/orders">) {
  return (
    <Suspense fallback={<OrdersPageSkeleton />}>
      <OrdersView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const DATE_PRESETS: readonly RangePreset[] = [
  "today",
  "yesterday",
  "last_7_days",
  "last_30_days",
  "last_90_days",
  "last_365_days",
  "last_week",
  "last_month",
  "month_to_date",
  "year_to_date",
];

/** Months offered by the Month filter (newest first). */
const MONTHS_SHOWN = 24;

/** Page URL params copied into an export request (the cursor is added for "Current page" only; the page number never). */
const EXPORT_FILTER_KEYS: readonly string[] = ORDER_LIST_PARAMS.filter((k) => k !== "after" && k !== "before" && k !== "p");

const SORT_DIR_LABELS: Record<SortField, "date" | "number" | "text"> = {
  created_at: "date",
  updated_at: "date",
  number: "number",
  total: "number",
  items: "number",
  customer: "text",
  destination: "text",
  payment: "text",
  fulfillment: "text",
};

async function OrdersView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/orders">, "params" | "searchParams">) {
  const { lang: rawLang, store } = await params;
  const sp = await searchParams;
  const ctx = await loadStoreContext(rawLang, store);
  const { lang } = ctx;
  const t = ordersMessages[lang];
  const c = common[lang];
  const status = ctx.status;
  if (!status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;

  // the store's dispute due dates can be read: the response-due filter and the due sort (DUE_SORT)
  const withDeadlines = hasScope(status.scopes, DISPUTES_SCOPE);
  const filters = parseOrderFilters(sp, { dueSort: withDeadlines });
  const now = new Date();
  const today = todayInZone(ctx.timeZone, now);
  const range = filters.range ? resolveRange(filters.range, ctx.timeZone, now, { range: "last_30_days", compare: "none" }) : null;
  const filtered = hasActiveFilters(filters);
  // Month filter: the last MONTHS_SHOWN months, plus an older month the URL already selects.
  const month = monthOfResolved(range);
  const months = recentMonths(today, MONTHS_SHOWN);
  if (month && !months.includes(month)) months.push(month);
  const path = `${ctx.base}/orders`;
  const features = status.features;

  const viewLabels: Record<OrderView, string> = {
    all: t.viewAll,
    unfulfilled: t.viewUnfulfilled,
    unpaid: t.viewUnpaid,
    disputes: t.viewDisputes,
    open: t.viewOpen,
    archived: t.viewArchived,
  };
  // The Disputes tab opens on its own default sort (by response due date, soonest first): its link drops the sort, and
  // so do the other tabs' links while the due sort is on (it isn't theirs). Other sorts carry over like the filters.
  const tabs = ORDER_VIEWS.map((v) => ({
    view: v,
    label: viewLabels[v],
    href: hrefWith(path, sp, {
      view: v === "all" ? null : v,
      after: null,
      before: null,
      // explicit for the Disputes tab where it has the due sort: a sort change still loading elsewhere can't ride along
      // (TransitionLink replays only the keys a link changes onto an in-flight URL)
      ...(v === "disputes" && withDeadlines
        ? { sort: DUE_SORT, dir: "asc" }
        : v === "disputes" || filters.sort === DUE_SORT
          ? { sort: null, dir: null }
          : {}),
    }),
    active: filters.view === v,
  }));

  const sortFields: SortFieldOption[] = (Object.keys(SORT_FIELDS) as SortField[]).map((f) => {
    const kind = SORT_DIR_LABELS[f];
    return {
      value: f,
      label: t[`sort_${f}`],
      asc: kind === "date" ? t.sortOldest : kind === "number" ? t.sortLowHigh : t.sortAZ,
      desc: kind === "date" ? t.sortNewest : kind === "number" ? t.sortHighLow : t.sortZA,
      defaultDir: SORT_DEFAULT_DIR[f],
    };
  });
  // the due sort: offered (first, it is the default there) where parseOrderFilters allows it
  if (withDeadlines && (filters.view === "disputes" || filters.due)) {
    sortFields.unshift({ value: DUE_SORT, label: t.sort_due, asc: t.sortDueSoonest, desc: t.sortDueLatest, defaultDir: "asc" });
  }

  // every open dispute of the store (not the list's filters): the Disputes tab's count, the rows' badges and due
  // dates, the response-due filter and the due sort (the due dates need DISPUTES_SCOPE; every connected store had it
  // 2026-12-07)
  const disputes = settled(getOpenDisputes(ctx.storeId, withDeadlines));
  const dueDays = filters.due ? resolveDue(filters.due, today) : null;
  // The search. With the response-due filter it waits for the due dates (one cached read) and names the matching
  // orders; that read failing, or no due dates (scope), is the list's error — never a silently unfiltered list.
  const query: Promise<DataResult<string>> = dueDays
    ? disputes.then((res): DataResult<string> => {
        if (!res.ok) return res;
        if (!res.data.dueBy) return { ok: false, error: noDueDates(withDeadlines) };
        return { ok: true, data: buildOrdersSearchQuery(filters, range, dueOrderIds(res.data.dueBy, dueDays, ctx.timeZone)) };
      })
    : Promise.resolve({ ok: true, data: buildOrdersSearchQuery(filters, range) });

  // Start list + count NOW (in parallel with the metrics strip below); each streams in its own boundary.
  // The due sort orders the list itself (listOrdersByDue: every matching id, sorted by due date, paged by `?p=`);
  // every other sort is Shopify's, paged by cursor.
  const { sort, dir } = filters;
  const paging = sort === DUE_SORT ? { after: null, before: null } : { after: filters.after, before: filters.before };
  let list: Promise<DataResult<OrdersPage>>;
  let count: Promise<DataResult<OrderCount>>;
  if (sort === DUE_SORT) {
    // the matching ids and the due dates are read side by side; the count needs only the ids
    const ids = query.then((q) => (q.ok ? listOrderIds(ctx.storeId, q.data) : q));
    list = settled(
      Promise.all([ids, disputes]).then(([all, d]) =>
        listOrdersByDue(ctx.storeId, { dir, page: listPageNumber(sp.p), withCustomer: features.customers }, all, d.ok ? d.data.dueBy : null),
      ),
    );
    count = settled(ids.then(idsCount));
  } else {
    list = settled(query.then((q) => (q.ok ? listOrders(ctx.storeId, { sort, dir, ...paging, query: q.data, withCustomer: features.customers }) : q)));
    count = settled(query.then((q) => (q.ok ? countOrders(ctx.storeId, q.data) : q)));
  }
  const listArgs = { ...paging, withCustomer: features.customers };
  // the plain Unfulfilled tab only: following the banner's link sets filters, which hides the banner again
  const stale = filters.view === "unfulfilled" && !filtered ? settled(getStaleUnfulfilled(ctx.storeId, ctx.timeZone, today)) : null;

  const metricsLabel = !range ? t.metricToday : range.preset === "custom" ? formatRangeLabel(range.from, range.to, lang) : dates[lang][range.preset];
  const metricsRange = range ? { from: range.from, to: range.to } : { from: today, to: today };
  // row checkboxes go with the exports they feed (the demo store has none)
  const selectable = !isDemoStore(ctx.store);
  // Response-due pill: offered where the due dates can be read; shown anyway while the URL has one, so it can be cleared.
  // Its counts per preset stream in with the disputes, as a promise the open panel reads (the pill works without them).
  const duePill =
    withDeadlines || filters.due ? (
      <DueDateFilter {...dueFilterProps(t, lang, filters, today, c.clear)} counts={dueCounts(disputes, today, ctx.timeZone)} />
    ) : null;

  const content = (
    <Page
      title={t.title}
      wide
      // page meta: how old the list is (cache fill), next to Refresh
      subtitle={
        <Suspense fallback={<SubtitleLine />}>
          <DataUpdatedAt data={list} lang={lang} timeZone={ctx.timeZone} />
        </Suspense>
      }
      actions={
        <>
          <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
          {/* the demo store has no export fixtures. Phones: the two Sheets exports are one "Sheets" menu */}
          {isDemoStore(ctx.store) ? null : (
            <SheetsMenu label={c.sheetsMenu} menuLabel={c.sheetsMenuLabel}>
              <Suspense
                fallback={
                  <>
                    <AllStoresButton label={orderAllStoresLabels(lang).allButton} disabled />
                    <SheetButton label={orderSheetLabels(lang).sheetButton} disabled />
                    <Button variant="primary" disabled>
                      {orderExportLabels(lang).exportButton}
                    </Button>
                  </>
                }
              >
                <ExportAction
                  ctx={ctx}
                  count={count}
                  today={today}
                  // a view tab (Unfulfilled …) narrows the list too: "orders matching your search" exports it
                  filtersActive={filtered || filters.view !== "all"}
                  month={month}
                  months={months}
                />
              </Suspense>
            </SheetsMenu>
          )}
        </>
      }
    >
      {!features.allOrders ? (
        <Banner tone="info" title={t.historyBannerTitle}>
          {t.historyBannerBody}
        </Banner>
      ) : null}

      {features.reports ? (
        <Suspense fallback={<OrderMetricsSkeleton />}>
          <OrderMetricsBar
            storeId={ctx.storeId}
            lang={lang}
            from={metricsRange.from}
            to={metricsRange.to}
            today={today}
            rangeLabel={metricsLabel}
          />
        </Suspense>
      ) : null}

      {/* right above the list it is about (streams in; nothing when there are none) */}
      {stale ? (
        <Suspense fallback={null}>
          <StaleUnfulfilledBanner stale={stale} t={t} lang={lang} path={path} today={today} />
        </Suspense>
      ) : null}

      <Card padded={false}>
        <div className="border-b border-line">
          {/* the tabs render at once; the Disputes tab gets its count when the open disputes arrive */}
          <Suspense fallback={<ViewTabs tabs={tabs} />}>
            <OrderViewTabs tabs={tabs} disputes={disputes} t={t} lang={lang} />
          </Suspense>
        </div>
        <div className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
          <div className="flex items-center gap-2">
            <SearchField value={filters.q} placeholder={t.searchPlaceholder} clearLabel={c.clear} />
            <OrderSortMenu label={t.sortLabel} dirLabel={t.sortDirection} fields={sortFields} value={filters.sort} dir={filters.dir} />
          </div>
          {/* Below lg: one row that scrolls sideways (edge to edge, so a cut-off pill shows there is more) instead
              of five wrapped rows. The pill menus are position:fixed popovers, so the scroller can't clip them. */}
          <div className="-mx-3 -my-1 flex items-center gap-1.5 overflow-x-auto px-3 py-1 [scrollbar-width:thin] *:shrink-0 lg:mx-0 lg:my-0 lg:flex-wrap lg:overflow-visible lg:px-0 lg:py-0">
            <MonthFilter
              label={t.filterMonth}
              options={months.map((m) => ({ value: m, label: formatMonthLabel(m, lang), ...monthBounds(m)! }))}
              selected={month}
              clearLabel={c.clear}
            />
            <DateRangeControl lang={lang} range={range} today={today} allowAll presets={DATE_PRESETS} timeZone={ctx.timeZone} />
            <FilterPills t={t} filters={filters} clearLabel={c.clear} duePill={duePill} />
            {filtered ? <ClearFilters params={[...ORDER_FILTER_PARAMS]} label={t.clearAll} /> : null}
          </div>
        </div>
        <PendingArea>
          <Suspense fallback={<OrdersTableSkeleton />}>
            <OrdersTable
              list={list}
              count={count}
              disputes={disputes}
              storeId={ctx.storeId}
              lang={lang}
              timeZone={ctx.timeZone}
              today={today}
              base={ctx.base}
              searchParams={sp}
              filtered={filtered}
              args={listArgs}
              selectable={selectable}
            />
          </Suspense>
        </PendingArea>
      </Card>
    </Page>
  );
  // Shopify-style row selection: the export dialogs in the header export the ticked orders (2026-12-01)
  return selectable ? (
    <SelectionProvider resetKey={selectionKey(ctx.storeId, sp)} labels={selectionLabels(lang, t)} locale={intlLocale[lang]}>
      {content}
    </SelectionProvider>
  ) : (
    content
  );
}

/** Where Orders "Export to Sheets" writes for this store, as the client may see it (no key material). */
async function orderSheetInfo(ctx: StoreContext, today: string): Promise<SheetInfo> {
  const config = await getStore(ctx.storeId);
  const shopName = ctx.status.ok ? ctx.status.shop.name : ctx.name;
  const setup = config ? sheetSetupFor(config, shopName, "orders") : null;
  if (setup?.ok) {
    return {
      configured: true,
      tab: setup.tab,
      url: spreadsheetUrl(setup.spreadsheetId),
      account: setup.account.email,
      missing: [],
      // Provisional spelling; the dialog's tab list (GET …/orders/sheet) returns the real tab name.
      autoTab: config && DATASETS.orders.monthly(config) ? monthTabName(setup.tab, monthOf(today), monthFormat()) : null,
    };
  }
  const p = payoutsMessages[ctx.lang];
  const names: Record<SheetSetupProblem, string> = {
    account_missing: "GOOGLE_SERVICE_ACCOUNT_JSON",
    account_invalid: fmt(p.sheetInvalid, { name: "GOOGLE_SERVICE_ACCOUNT_JSON" }),
    sheet_missing: SHEET_ID_ENV.orders,
    sheet_invalid: fmt(p.sheetInvalid, { name: SHEET_ID_ENV.orders }),
  };
  return {
    configured: false,
    tab: setup?.tab ?? ctx.name,
    url: setup?.spreadsheetId ? spreadsheetUrl(setup.spreadsheetId) : null,
    account: setup?.accountEmail ?? null,
    missing: (setup?.problems ?? ["account_missing", "sheet_missing"]).map((x) => names[x]),
    autoTab: null,
  };
}

/** Export all stores · Export to Sheets · Export — the same three as on Order transactions, for orders. */
async function ExportAction({
  ctx,
  count,
  today,
  filtersActive,
  month,
  months,
}: {
  ctx: StoreContext;
  /** Orders matching the page's filters ("N orders matching your search"). */
  count: Promise<DataResult<OrderCount>>;
  today: string;
  filtersActive: boolean;
  /** Month filter ("YYYY-MM"): the dialogs default to that month. */
  month: string | null;
  /** The Month filter's options (newest first; includes an older month the URL selects). */
  months: string[];
}): Promise<ReactNode> {
  const [res, sheet] = await Promise.all([count, orderSheetInfo(ctx, today)]);
  const scope = {
    currentCount: res.ok ? res.data.count : null, // unknown: the option is shown without a number
    hasMore: res.ok && res.data.precision === "AT_LEAST",
    filtersActive,
    today,
    locale: intlLocale[ctx.lang],
    month,
  };
  const labels = orderExportLabels(ctx.lang);
  return (
    <>
      <AllStoresSheetDialog
        endpoint={`/${ctx.lang}/export-sheets`}
        dataset="orders"
        defaultMonth={month ?? today.slice(0, 7)}
        months={months.map((m) => ({ value: m, label: formatMonthLabel(m, ctx.lang) }))}
        locale={intlLocale[ctx.lang]}
        account={sheet.account}
        labels={orderAllStoresLabels(ctx.lang)}
      />
      <SheetExportDialog
        sheetUrl={`${ctx.base}/orders/sheet`}
        storageKey={`orderSheetTab:${ctx.storeId}`}
        sheet={sheet}
        labels={labels}
        sheetLabels={orderSheetLabels(ctx.lang)}
        filterKeys={EXPORT_FILTER_KEYS}
        {...scope}
      />
      <ExportDialog
        exportUrl={`${ctx.base}/orders/export`}
        labels={labels}
        filterKeys={EXPORT_FILTER_KEYS}
        fallbackFileName="orders_export.csv"
        {...scope}
      />
    </>
  );
}

/**
 * View tabs with the number of open disputes on "Tranh chấp" ("Tranh chấp (11)"), so a dispute waiting for an answer
 * is seen without opening the tab. No number when there are none or the read failed.
 */
async function OrderViewTabs({
  tabs,
  disputes,
  t,
  lang,
}: {
  tabs: { view: OrderView; label: string; href: string; active: boolean }[];
  disputes: Promise<DataResult<OpenDisputes>>;
  t: OrdersMessages;
  lang: Locale;
}) {
  const res = await disputes;
  const n = res.ok ? res.data.count : 0;
  const count = res.ok && res.data.more ? `${formatNumber(n, lang)}+` : formatNumber(n, lang);
  return <ViewTabs tabs={tabs.map((tab) => (tab.view === "disputes" && n > 0 ? { ...tab, label: fmt(t.viewCount, { view: tab.label, count }) } : tab))} />;
}

/**
 * One banner line over the plain Unfulfilled tab: "6 đơn đã thanh toán chưa xử lý quá 3 ngày — Xem các đơn này".
 * The link only sets params the list already has (payment, sort, date range), so the result is the same orders the
 * banner counted, oldest first. Nothing when there are none or the count failed.
 */
async function StaleUnfulfilledBanner({
  stale,
  t,
  lang,
  path,
  today,
}: {
  stale: Promise<DataResult<StaleUnfulfilled>>;
  t: OrdersMessages;
  lang: Locale;
  path: string;
  today: string;
}) {
  const res = await stale;
  if (!res.ok || !res.data.count || !res.data.oldestDay) return null;
  const { count, precision, oldestDay } = res.data;
  const n = precision === "AT_LEAST" ? `${formatNumber(count, lang)}+` : formatNumber(count, lang);
  const text = fmt(count === 1 ? t.staleBannerOne : t.staleBanner, { count: n, days: STALE_UNFULFILLED_DAYS });
  const href = `${path}?${new URLSearchParams(staleUnfulfilledParams(oldestDay, today))}`;
  return (
    <Banner
      tone="warning"
      title={
        <>
          {text} —{" "}
          <TransitionLink href={href} className="font-medium underline hover:no-underline">
            {t.staleView}
          </TransitionLink>
        </>
      }
    />
  );
}

/**
 * The list's error when a due filter can't be applied because the due dates are unknown: the scope is missing (fixed
 * on Connect), or — with the scope — Shopify's disputes read failed this time and the search filled in the statuses
 * (a transient failure: Retry).
 */
function noDueDates(withScope: boolean): { code: string; message: string } {
  // due_dates_unavailable: a code of its own (localized in statusMessages; unknown to error-codes.ts → "Try again")
  return withScope
    ? { code: "due_dates_unavailable", message: "Shopify did not return the disputes' due dates this time." }
    : { code: "access_denied", message: `${DISPUTES_SCOPE} is required for the response-due filter.` };
}

/** Loaders return DataResult; this only guards an unexpected rejection of a promise that may never be awaited. */
function settled<T>(p: Promise<DataResult<T>>): Promise<DataResult<T>> {
  return p.catch((e: unknown) => ({ ok: false, error: { code: "http_error", message: e instanceof Error ? e.message : String(e) } }));
}

/**
 * Last day of the due filter's calendar, from today. Shopify gives ~2–6 weeks to answer (SOL 2026-12-07: 7–38 days
 * ahead); the calendar opens on this month either way (CalendarRange `ahead`), so a generous end costs nothing.
 */
const DUE_CALENDAR_DAYS = 90;

/** The due pill's props from the URL alone (no counts yet). */
function dueFilterProps(t: OrdersMessages, lang: Locale, filters: OrderFilters, today: string, clearLabel: string): DueFilterProps {
  const d = dates[lang];
  return {
    label: t.filterDue,
    value: filters.due?.due ?? null,
    from: filters.due?.due === "custom" ? filters.due.from : null,
    to: filters.due?.due === "custom" ? filters.due.to : null,
    presets: (Object.keys(DUE_PRESETS) as DuePreset[]).map((p) => ({ value: p, label: t[`due_${p}`] })),
    today,
    max: addDays(today, DUE_CALENDAR_DAYS),
    lang,
    hint: t.dueHint,
    countLabel: { one: t.dueCountOne, other: t.dueCount },
    labels: {
      custom: d.custom,
      apply: d.apply,
      cancel: d.cancel,
      prevMonth: d.prevMonth,
      nextMonth: d.nextMonth,
      pickEnd: d.pickEnd,
      clear: clearLabel,
    },
  };
}

/**
 * How many disputes each due preset matches — the whole store's disputes waiting for a response, not narrowed by the
 * other filters — once the open disputes are read; null when their due dates are unknown. Handed to the client pill
 * as a promise.
 */
function dueCounts(disputes: Promise<DataResult<OpenDisputes>>, today: string, timeZone: string): Promise<DueCounts> {
  return disputes.then((res) => {
    const dueBy = res.ok ? res.data.dueBy : null;
    if (!dueBy) return null;
    return Object.fromEntries(
      (Object.keys(DUE_PRESETS) as DuePreset[]).map((p) => [p, dueOrderIds(dueBy, resolveDue({ due: p }, today), timeZone).length]),
    );
  });
}

function FilterPills({
  t,
  filters,
  clearLabel,
  duePill,
}: {
  t: OrdersMessages;
  filters: ReturnType<typeof parseOrderFilters>;
  clearLabel: string;
  /** The response-due pill (null when the store's due dates can't be read): a pill of its own on the Disputes tab. */
  duePill: ReactNode;
}) {
  const payment = PAYMENT_FILTERS.map((v) => ({ value: v, label: enumLabel(t, "fin", v.toUpperCase()) }));
  const fulfillment = [
    { value: "unfulfilled", label: t.optUnfulfilled },
    { value: "partial", label: t.optPartial },
    { value: "fulfilled", label: t.optFulfilled },
    { value: "scheduled", label: t.optScheduled },
    { value: "on_hold", label: t.optOnHold },
    { value: "request_declined", label: t.optRequestDeclined },
  ];
  const statusOptions = [
    { value: "open", label: t.optOpen },
    { value: "archived", label: t.optArchived },
    { value: "canceled", label: t.optCanceled },
  ];
  const delivery = [
    { value: "shipping", label: t.optShipping },
    { value: "local", label: t.optLocalDelivery },
    { value: "pickup", label: t.optPickup },
    { value: "pickup_point", label: t.optPickupPoint },
    { value: "retail", label: t.optRetail },
    { value: "none", label: t.optNoDelivery },
  ];
  const returns = RETURN_FILTERS.map((v) => ({ value: v, label: v === "no_return" ? t.optNoReturn : enumLabel(t, "ret", v.toUpperCase()) }));
  const channels = [
    { value: "web", label: t.channel_web },
    { value: "pos", label: t.channel_pos },
    { value: "shopify_draft_order", label: t.channel_shopify_draft_order },
  ];
  const risk = RISK_FILTERS.map((v) => ({ value: v, label: enumLabel(t, "risk", v.toUpperCase()) }));

  // Payment, fulfillment and status are always pills; the rest wait in "+ Thêm bộ lọc" until used (an active one
  // is a pill too), so the bar fits one row on a 1280px screen. The response-due filter is a pill of its own on the
  // Disputes tab (what that tab is for), and waits in the menu on the other tabs.
  const dueOwnPill = filters.view === "disputes";
  return (
    <>
      <FilterPill label={t.filterPayment} param="payment" options={payment} selected={filters.payment} clearLabel={clearLabel} />
      <FilterPill label={t.filterFulfillment} param="fulfillment" options={fulfillment} selected={filters.fulfillment} clearLabel={clearLabel} />
      <FilterPill label={t.filterStatus} param="status" options={statusOptions} selected={filters.status} clearLabel={clearLabel} />
      {duePill && dueOwnPill ? duePill : null}
      <MoreFilters
        label={t.addFilter}
        items={[
          {
            key: "delivery",
            label: t.filterDelivery,
            active: filters.delivery.length > 0,
            pill: <FilterPill label={t.filterDelivery} param="delivery" options={delivery} selected={filters.delivery} clearLabel={clearLabel} />,
          },
          {
            key: "return",
            label: t.filterReturn,
            active: filters.returns.length > 0,
            pill: <FilterPill label={t.filterReturn} param="return" options={returns} selected={filters.returns} clearLabel={clearLabel} />,
          },
          {
            key: "channel",
            label: t.filterChannel,
            active: filters.channel.length > 0,
            pill: <FilterPill label={t.filterChannel} param="channel" options={channels} selected={filters.channel} clearLabel={clearLabel} />,
          },
          {
            key: "risk",
            label: t.filterRisk,
            active: filters.risk.length > 0,
            pill: <FilterPill label={t.filterRisk} param="risk" options={risk} selected={filters.risk} clearLabel={clearLabel} />,
          },
          {
            key: "tag",
            label: t.filterTag,
            active: filters.tags.length > 0,
            pill: (
              <TagFilter
                selected={filters.tags}
                labels={{ title: t.filterTag, placeholder: t.tagPlaceholder, add: t.tagAdd, remove: t.tagRemove, clear: clearLabel }}
              />
            ),
          },
          ...(duePill && !dueOwnPill ? [{ key: "due", label: t.filterDue, active: filters.due != null, pill: duePill }] : []),
        ]}
      />
    </>
  );
}

/** Page-shaped fallback while the session/store context resolves (no params available here). */
function OrdersPageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6" aria-busy="true">
      {/* title (28px) + "Cập nhật …" line (20px), like the real header */}
      <div className="mb-4 flex items-start justify-between">
        <div className="flex flex-col gap-2 py-1">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-3 w-36" />
        </div>
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
      <div className="flex flex-col gap-4">
        <OrderMetricsSkeleton />
        <Card padded={false}>
          <div className="flex gap-2 border-b border-line px-3 py-3">
            {Array.from({ length: 5 }, (_, i) => (
              <Skeleton key={i} className="h-4 w-16" />
            ))}
          </div>
          <div className="flex flex-col gap-2 border-b border-line px-3 py-2.5">
            <Skeleton className="h-8 w-full rounded-lg" />
            <div className="flex gap-1.5 overflow-hidden *:shrink-0 lg:flex-wrap">
              {Array.from({ length: 6 }, (_, i) => (
                <Skeleton key={i} className="h-7 w-24 rounded-lg" />
              ))}
            </div>
          </div>
          <OrdersTableSkeleton />
        </Card>
      </div>
    </div>
  );
}
