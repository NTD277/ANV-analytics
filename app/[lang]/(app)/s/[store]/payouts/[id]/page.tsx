import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { UpdatedAt } from "@/components/client/updated-at";
import { PendingArea } from "@/components/client/url-state";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, payoutBackHref, type SP } from "@/components/payouts/params";
import { OrderTxnTable } from "@/components/payouts/txn-table";
import { Money, PageSkeleton, PayoutStatusBadge } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { BadCursor, isBadCursorError } from "@/components/ui/bad-cursor";
import { IconExternal } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { CursorPagination, hrefWith, pageRangeLabel } from "@/components/ui/nav";
import {
  Card,
  EmptyState,
  iconOnlyBelowSm,
  labelBelowSm,
  LinkButton,
  Page,
  Skeleton,
  SkeletonTable,
  Table,
  Td,
  Th,
} from "@/components/ui/primitives";
import { StoreTimeZone } from "@/components/ui/time-zone";
import { todayInZone } from "@/lib/date-range";
import { formatDate, formatMoney } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import {
  getPayout,
  listOrderTransactions,
  signedNet,
  TXN_PAGE_SIZE,
  type DataResult,
  type PageInfo,
  type PayoutDetail,
} from "@/lib/shopify/payouts";
import { EMPTY_SEARCH, type TxnRow } from "@/lib/shopify/transactions";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/**
 * One Shopify Payments payout: summary breakdown + its transactions (same table as Order transactions).
 * URL: ?dir=asc &after|before &p &back=<list it was opened from, see components/payouts/params.ts>
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts/[id]">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => common[l].payouts) };
}

export default function PayoutDetailPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts/[id]">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={2}>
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
            <SkeletonTable rows={8} cols={6} />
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

  // back to the list (and its filters / page) this payout was opened from
  const back = payoutBackHref(ctx.base, sp.back);
  const path = `${ctx.base}/payouts/${id}`;
  const refresh = <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />;
  const gate = paymentsGate(ctx);
  if (gate) {
    return (
      <Page title={t.payoutsTitle} backHref={back} actions={refresh}>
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
      <Page title={fmt(t.payoutId, { id })} backHref={back} actions={refresh}>
        <Card padded={false}>
          <PaymentsDataError error={res.error} ctx={ctx} />
        </Card>
      </Page>
    );
  }
  const p = res.data;
  if (!p) {
    return (
      <Page title={t.payoutNotFound} backHref={back}>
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
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <PayoutStatusBadge status={p.status} lang={ctx.lang} withdrawal={p.transactionType === "WITHDRAWAL"} />
          <span>{fmt(t.payoutId, { id: p.id })}</span>
          <StoreTimeZone timeZone={ctx.timeZone} lang={ctx.lang} at={p.issuedAt} />
          <UpdatedAt at={p.fetchedAt} lang={ctx.lang} timeZone={ctx.timeZone} className="text-xs" />
        </span>
      }
      backHref={back}
      actions={
        <>
          {refresh}
          {/* read-only app: refunds, disputes and bank details are handled in Shopify */}
          <LinkButton
            href={`https://${ctx.store.domain}/admin/payments/payouts/${p.id}`}
            target="_blank"
            rel="noopener noreferrer"
            title={t.viewInAdmin}
            className={iconOnlyBelowSm}
          >
            <span className={labelBelowSm}>{t.viewInAdmin}</span>
            <IconExternal size={14} />
          </LinkButton>
        </>
      }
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
            <Suspense fallback={<SkeletonTable rows={8} cols={6} />}>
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

type SummaryLine = { key: string; label: ReactNode; gross: number; fee: number };

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Shopify's payout summary by type, with Gross − Fees = Net on every line and on the Total line.
 * Phones: Type | Net only, with "Gross … · Fees …" under the type, so the net isn't cut off at the right edge.
 */
function SummaryTable({ payout, ctx }: { payout: PayoutDetail; ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  const s = payout.summary;
  const lines: SummaryLine[] = [
    { key: "charges", label: t.row_charges, gross: s.chargesGross, fee: s.chargesFee, always: true },
    { key: "refunds", label: t.row_refunds, gross: s.refundsGross, fee: s.refundsFee, always: true },
    { key: "adjustments", label: t.row_adjustments, gross: s.adjustmentsGross, fee: s.adjustmentsFee, always: true },
    { key: "reserved", label: t.row_reserved, gross: s.reservedGross, fee: s.reservedFee, always: false },
    { key: "retried", label: t.row_retried, gross: s.retriedGross, fee: s.retriedFee, always: false },
    { key: "advances", label: t.row_advances, gross: s.advanceGross, fee: s.advanceFee, always: false },
    { key: "usdc", label: t.row_usdc, gross: s.usdcRebate, fee: 0, always: false },
  ].filter((l) => l.always || l.gross !== 0 || l.fee !== 0);
  // Shopify's summary has no field for some transactions (dispute prevention fees …), so its lines can fall short
  // of the payout's net (e.g. −170,00 HK$ for two such fees). The gap gets its own line, so the Total line reads
  // Gross − Fees = Net instead of a net that doesn't follow from the two columns before it.
  // A withdrawal's lines add up to a negative amount whatever sign Shopify gives its net.
  const net = signedNet(payout);
  const other = round2(net - lines.reduce((a, l) => a + l.gross - l.fee, 0));
  if (Math.abs(other) >= 0.005) {
    lines.push({
      key: "other",
      label: (
        <>
          {t.row_other}{" "}
          <InfoTip label={t.row_otherInfoLabel}>{t.row_otherInfo}</InfoTip>
        </>
      ),
      gross: other,
      fee: 0,
    });
  }
  const cur = payout.currency;
  const sumGross = round2(lines.reduce((a, l) => a + l.gross, 0));
  const sumFee = round2(lines.reduce((a, l) => a + l.fee, 0));
  // Shopify lists fees as positive numbers; they read as deductions here, as in Shopify admin
  const minus = (fee: number) => (fee === 0 ? 0 : -fee);
  const phoneBreakdown = (gross: number, fee: number) => (
    <span className="block text-xs font-normal text-subdued sm:hidden">
      <span className="whitespace-nowrap">
        {t.gross} {formatMoney(gross, cur, ctx.lang)}
      </span>
      {" · "}
      <span className="whitespace-nowrap">
        {t.fees} {formatMoney(minus(fee), cur, ctx.lang)}
      </span>
    </span>
  );
  return (
    <div className="mt-3">
      <Table>
        <thead>
          <tr>
            <Th>{t.type}</Th>
            <Th align="right" className="max-sm:hidden">
              {t.gross}
            </Th>
            <Th align="right" className="max-sm:hidden">
              {t.fees}
            </Th>
            <Th align="right">{t.net}</Th>
          </tr>
        </thead>
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <Td wrap>
                {l.label}
                {phoneBreakdown(l.gross, l.fee)}
              </Td>
              <Td align="right" className="max-sm:hidden">
                <Money value={l.gross} currency={cur} lang={ctx.lang} muted />
              </Td>
              <Td align="right" className="max-sm:hidden">
                <Money value={minus(l.fee)} currency={cur} lang={ctx.lang} muted />
              </Td>
              <Td align="right" className="max-sm:align-top max-sm:font-semibold max-sm:text-ink">
                <Money value={round2(l.gross - l.fee)} currency={cur} lang={ctx.lang} muted />
              </Td>
            </tr>
          ))}
          <tr className="bg-surface-muted [&>td]:border-b-0">
            <Td className="font-semibold" wrap>
              {t.total}
              {phoneBreakdown(sumGross, sumFee)}
            </Td>
            <Td align="right" className="max-sm:hidden">
              <Money value={sumGross} currency={cur} lang={ctx.lang} />
            </Td>
            <Td align="right" className="max-sm:hidden">
              <Money value={minus(sumFee)} currency={cur} lang={ctx.lang} />
            </Td>
            <Td align="right" className="max-sm:align-top">
              <Money value={net} currency={cur} lang={ctx.lang} strong />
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
  if (!res.ok) {
    // a hand-edited or truncated ?after= / ?before= link: say so and offer page 1 (keeps ?back= and the sort), not a retry
    const { after, before } = cursors(sp);
    if ((after || before) && isBadCursorError(res.error)) return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
    return <PaymentsDataError error={res.error} ctx={ctx} />;
  }
  const { rows, pageInfo } = res.data;
  // an empty page reached through a cursor (a stale bookmark): offer page 1, not "no transactions"
  const { after, before } = cursors(sp);
  if (!rows.length && (after || before)) return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
  const { prevHref, nextHref, page } = pageHrefs(path, sp, pageInfo);
  return (
    <>
      {rows.length ? (
        <OrderTxnTable rows={rows} lang={ctx.lang} timeZone={ctx.timeZone} base={ctx.base} sort={sort} idPrefix="ptx" inPayout />
      ) : (
        <EmptyState title={t.noTransactions} />
      )}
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
