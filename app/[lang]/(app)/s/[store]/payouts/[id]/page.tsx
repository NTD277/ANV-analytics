import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, type SP } from "@/components/payouts/params";
import { OrderTxnTable } from "@/components/payouts/txn-table";
import { Money, PageSkeleton, PayoutStatusBadge } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Card, EmptyState, Page, Skeleton, SkeletonTable, Table, Td, Th } from "@/components/ui/primitives";
import { todayInZone } from "@/lib/date-range";
import { formatDate } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { getPayout, listOrderTransactions, type DataResult, type PageInfo, type PayoutDetail } from "@/lib/shopify/payouts";
import { EMPTY_SEARCH, type TxnRow } from "@/lib/shopify/transactions";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/** One Shopify Payments payout: summary breakdown + its transactions (same table as Order transactions). URL: ?dir=asc &after|before */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts/[id]">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => common[l].payouts) };
}

export default function PayoutDetailPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts/[id]">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton>
          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <SkeletonTable rows={4} cols={4} />
            </Card>
            <Card>
              <div className="flex flex-col gap-3">
                <Skeleton className="h-6 w-32" />
                <Skeleton className="w-24" />
                <Skeleton className="w-40" />
              </div>
            </Card>
          </div>
          <Card padded={false}>
            <SkeletonTable rows={8} cols={9} />
          </Card>
        </PageSkeleton>
      }
    >
      <PayoutDetailView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

type TxnsResult = DataResult<{ rows: TxnRow[]; pageInfo: PageInfo }>;

async function PayoutDetailView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/payouts/[id]">, "params" | "searchParams">) {
  const { lang, store, id } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.payoutsTitle} />;
  if (!/^\d{1,20}$/.test(id)) notFound();

  const back = `${ctx.base}/payouts`;
  const path = `${back}/${id}`;
  const refresh = <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />;
  const gate = paymentsGate(ctx);
  if (gate) {
    return (
      <Page title={t.payoutsTitle} subtitle={ctx.name} backHref={back} actions={refresh}>
        {gate}
      </Page>
    );
  }

  const reverse = one(sp.dir) !== "asc";
  const today = todayInZone(ctx.timeZone, new Date()); // session check above already awaited io()
  // The payout's transactions don't depend on the payout lookup → start both in parallel.
  const txns = listOrderTransactions(ctx.storeId, { search: { ...EMPTY_SEARCH, payoutId: id }, reverse, ...cursors(sp) }, ctx.timeZone, today);

  const res = await getPayout(ctx.storeId, id);
  if (!res.ok) {
    return (
      <Page title={fmt(t.payoutId, { id })} subtitle={ctx.name} backHref={back} actions={refresh}>
        <Card padded={false}>
          <PaymentsDataError error={res.error} ctx={ctx} />
        </Card>
      </Page>
    );
  }
  const p = res.data;
  if (!p) {
    return (
      <Page title={t.payoutNotFound} subtitle={ctx.name} backHref={back}>
        <Card>
          <EmptyState title={t.payoutNotFound} hint={t.payoutNotFoundHint} />
        </Card>
      </Page>
    );
  }

  return (
    <Page
      title={formatDate(p.issuedAt, ctx.timeZone, ctx.lang, "long")}
      subtitle={
        <span className="mt-0.5 flex flex-wrap items-center gap-2">
          <PayoutStatusBadge status={p.status} lang={ctx.lang} withdrawal={p.transactionType === "WITHDRAWAL"} />
          <span>{fmt(t.payoutId, { id: p.id })}</span>
        </span>
      }
      backHref={back}
      actions={refresh}
      wide
    >
      <div className="grid gap-4 lg:grid-cols-3">
        <Card title={t.summary} padded={false} className="lg:col-span-2">
          <SummaryTable payout={p} ctx={ctx} />
        </Card>
        <Card>
          <DetailsList payout={p} ctx={ctx} />
        </Card>
      </div>

      <Card title={t.transactionsInPayout} padded={false}>
        <div className="mt-3">
          <PendingArea>
            <Suspense fallback={<SkeletonTable rows={8} cols={9} />}>
              <PayoutTransactions
                ctx={ctx}
                sp={sp}
                path={path}
                data={txns}
                sort={{ href: hrefWith(path, sp, { dir: reverse ? "asc" : null, after: null, before: null }), reverse }}
              />
            </Suspense>
          </PendingArea>
        </div>
      </Card>
    </Page>
  );
}

function SummaryTable({ payout, ctx }: { payout: PayoutDetail; ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  const s = payout.summary;
  const lines = [
    { key: "charges", label: t.row_charges, gross: s.chargesGross, fee: s.chargesFee, always: true },
    { key: "refunds", label: t.row_refunds, gross: s.refundsGross, fee: s.refundsFee, always: true },
    { key: "adjustments", label: t.row_adjustments, gross: s.adjustmentsGross, fee: s.adjustmentsFee, always: true },
    { key: "reserved", label: t.row_reserved, gross: s.reservedGross, fee: s.reservedFee, always: false },
    { key: "retried", label: t.row_retried, gross: s.retriedGross, fee: s.retriedFee, always: false },
    { key: "advances", label: t.row_advances, gross: s.advanceGross, fee: s.advanceFee, always: false },
    { key: "usdc", label: t.row_usdc, gross: s.usdcRebate, fee: 0, always: false },
  ].filter((l) => l.always || l.gross !== 0 || l.fee !== 0);
  const cur = payout.currency;
  const sumGross = lines.reduce((a, l) => a + l.gross, 0);
  const sumFee = lines.reduce((a, l) => a + l.fee, 0);
  return (
    <div className="mt-3">
      <Table>
        <thead>
          <tr>
            <Th>{t.type}</Th>
            <Th align="right">{t.gross}</Th>
            <Th align="right">{t.fees}</Th>
            <Th align="right">{t.net}</Th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <Td>{l.label}</Td>
              <Td align="right">
                <Money value={l.gross} currency={cur} lang={ctx.lang} muted />
              </Td>
              <Td align="right">
                <Money value={l.fee === 0 ? 0 : -l.fee} currency={cur} lang={ctx.lang} muted />
              </Td>
              <Td align="right">
                <Money value={l.gross - l.fee} currency={cur} lang={ctx.lang} muted />
              </Td>
            </tr>
          ))}
          <tr className="bg-surface-muted [&>td]:border-b-0">
            <Td className="font-semibold">{t.total}</Td>
            <Td align="right">
              <Money value={sumGross} currency={cur} lang={ctx.lang} />
            </Td>
            <Td align="right">
              <Money value={sumFee === 0 ? 0 : -sumFee} currency={cur} lang={ctx.lang} />
            </Td>
            <Td align="right">
              <Money value={payout.net} currency={cur} lang={ctx.lang} strong />
            </Td>
          </tr>
        </tbody>
      </Table>
    </div>
  );
}

function DetailsList({ payout, ctx }: { payout: PayoutDetail; ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  const item = (label: string, value: ReactNode) => (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-subdued">{label}</dt>
      <dd className="text-ink">{value}</dd>
    </div>
  );
  return (
    <dl className="flex flex-col gap-3">
      <div>
        <dt className="text-xs text-subdued">{t.amount}</dt>
        <dd className="text-2xl leading-8 font-semibold text-ink">
          <Money value={payout.net} currency={payout.currency} lang={ctx.lang} />
        </dd>
      </div>
      {item(t.status, <PayoutStatusBadge status={payout.status} lang={ctx.lang} withdrawal={payout.transactionType === "WITHDRAWAL"} />)}
      {item(t.payoutDate, formatDate(payout.issuedAt, ctx.timeZone, ctx.lang))}
      {item(t.direction, payout.transactionType === "WITHDRAWAL" ? t.withdrawal : t.deposit)}
      {item(t.bankReference, payout.externalTraceId ? <span className="font-mono text-xs break-all">{payout.externalTraceId}</span> : "—")}
    </dl>
  );
}


async function PayoutTransactions({
  ctx,
  sp,
  path,
  data,
  sort,
}: {
  ctx: StoreContext;
  sp: SP;
  path: string;
  data: Promise<TxnsResult>;
  sort: { href: string; reverse: boolean };
}) {
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  const res = await data;
  if (!res.ok) return <PaymentsDataError error={res.error} ctx={ctx} />;
  const { rows, pageInfo } = res.data;
  const { prevHref, nextHref } = pageHrefs(path, sp, pageInfo);
  return (
    <>
      {rows.length ? (
        <OrderTxnTable rows={rows} lang={ctx.lang} timeZone={ctx.timeZone} base={ctx.base} sort={sort} idPrefix="ptx" />
      ) : (
        <EmptyState title={t.noTransactions} />
      )}
      {prevHref || nextHref ? (
        <CursorPagination prevHref={prevHref} nextHref={nextHref} prevLabel={c.previous} nextLabel={c.next} />
      ) : null}
    </>
  );
}
