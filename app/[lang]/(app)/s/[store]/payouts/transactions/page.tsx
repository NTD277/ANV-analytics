import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { ExportDialog } from "@/components/payouts/export-dialog";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, pickMany, type SP } from "@/components/payouts/params";
import { OrderTxnTable } from "@/components/payouts/txn-table";
import { TxnViewBar } from "@/components/payouts/txn-view-bar";
import { exportLabels, FiltersSkeleton, PageSkeleton } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Button, Card, EmptyState, Page, SkeletonTable } from "@/components/ui/primitives";
import { rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { intlLocale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { listOrderTransactions, type DataResult, type PageInfo } from "@/lib/shopify/payouts";
import {
  hasActiveSearch,
  TXN_GROUP_KEYS,
  TXN_PAYOUT_STATUSES,
  type TxnRow,
  type TxnSearch,
} from "@/lib/shopify/transactions";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/**
 * Payouts → Order transactions (Shopify Payments balance transactions), laid out like Shopify admin.
 * URL: ?type=charge&type=refund … &payout_status=pending … &range=…|from/to &dir=asc &after|before
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts/transactions">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => payoutsMessages[l].transactionsTitle) };
}

export default function TransactionsPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts/transactions">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={2}>
          <Card padded={false}>
            <FiltersSkeleton />
            <SkeletonTable rows={12} cols={9} />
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
      <span className="text-faint" aria-hidden>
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
  // Started here, awaited by the table and by the Export button (it needs the page size / next page).
  const data = listOrderTransactions(ctx.storeId, { search, reverse, ...cursors(sp) }, ctx.timeZone, today);
  const sort = { href: hrefWith(path, sp, { dir: reverse ? "asc" : null, after: null, before: null }), reverse };

  return (
    <Page
      title={title}
      backHref={payoutsPath}
      wide
      actions={
        <>
          {refresh}
          <Suspense
            fallback={
              <Button variant="primary" disabled>
                {t.exportButton}
              </Button>
            }
          >
            <ExportAction ctx={ctx} data={data} today={today} filtersActive={filtersActive} />
          </Suspense>
        </>
      }
    >
      <Card padded={false}>
        <TxnViewBar tabLabel={t.tabAll} viewsLabel={t.viewsLabel} toggleLabel={t.searchFilter} filtersActive={filtersActive}>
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
          <DateRangeControl lang={ctx.lang} range={range} today={today} allowAll />
          {filtersActive ? <ClearFilters params={["type", "payout_status", "range", "from", "to"]} label={t.clearFilters} /> : null}
        </TxnViewBar>
        <PendingArea>
          <Suspense fallback={<SkeletonTable rows={12} cols={9} />}>
            <TransactionsTable ctx={ctx} sp={sp} path={path} data={data} filtersActive={filtersActive} sort={sort} />
          </Suspense>
        </PendingArea>
      </Card>
    </Page>
  );
}

async function ExportAction({
  ctx,
  data,
  today,
  filtersActive,
}: {
  ctx: StoreContext;
  data: Promise<TxnsResult>;
  today: string;
  filtersActive: boolean;
}): Promise<ReactNode> {
  const res = await data;
  return (
    <ExportDialog
      exportUrl={`${ctx.base}/payouts/transactions/export`}
      currentCount={res.ok ? res.data.rows.length : 0}
      hasMore={res.ok && res.data.pageInfo.hasNextPage}
      filtersActive={filtersActive}
      today={today}
      locale={intlLocale[ctx.lang]}
      labels={exportLabels(ctx.lang)}
    />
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
  if (!res.ok) return <PaymentsDataError error={res.error} ctx={ctx} />;
  const { rows, pageInfo } = res.data;
  if (!rows.length) {
    return filtersActive ? (
      <EmptyState title={c.noResults} hint={c.noResultsHint} />
    ) : (
      <EmptyState title={t.noTransactions} hint={t.noTransactionsHint} />
    );
  }
  const { prevHref, nextHref } = pageHrefs(path, sp, pageInfo);
  return (
    <>
      <OrderTxnTable rows={rows} lang={ctx.lang} timeZone={ctx.timeZone} base={ctx.base} sort={sort} idPrefix="tx" />
      {prevHref || nextHref ? (
        <CursorPagination prevHref={prevHref} nextHref={nextHref} prevLabel={c.previous} nextLabel={c.next} />
      ) : null}
    </>
  );
}
