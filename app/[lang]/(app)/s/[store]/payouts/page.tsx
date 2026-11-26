import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import Link from "next/link";
import { Suspense } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, pickMany, type SP } from "@/components/payouts/params";
import { FiltersSkeleton, Money, PageSkeleton, PayoutStatusBadge, StatsSkeleton } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { CursorPagination } from "@/components/ui/nav";
import { Card, cx, EmptyState, LinkButton, Page, rowClass, SkeletonTable, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import { addDays, rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { formatCalendarDate, formatDate, formatMoney } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { getPaymentsAccount, listPayouts, PAYOUT_STATUSES, type PayoutFilters } from "@/lib/shopify/payouts";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/** Finance → Payouts (Shopify Payments). URL: ?status=paid&status=scheduled &range=…|from/to &after|before */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => common[l].payouts) };
}

export default function PayoutsPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={2}>
          <StatsSkeleton count={2} />
          <Card padded={false}>
            <FiltersSkeleton />
            <SkeletonTable rows={10} cols={3} />
          </Card>
        </PageSkeleton>
      }
    >
      <PayoutsView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function PayoutsView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/payouts">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.payoutsTitle} />;

  const refresh = <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />;
  const gate = paymentsGate(ctx);
  if (gate) {
    return (
      <Page title={t.payoutsTitle} subtitle={ctx.name} actions={refresh}>
        {gate}
      </Page>
    );
  }

  const now = new Date();
  const today = todayInZone(ctx.timeZone, now);
  const range = one(sp.range) ? resolveRange(rangeParamsFrom(sp), ctx.timeZone, now, { range: "last_30_days", compare: "none" }) : null;
  const statuses = pickMany(sp.status, PAYOUT_STATUSES);
  const filtersActive = statuses.length > 0 || range != null;
  const path = `${ctx.base}/payouts`;
  const filters: PayoutFilters = {
    statuses,
    from: range?.searchFrom ?? null,
    toExclusive: range?.searchToExclusive ?? null,
    ...cursors(sp),
  };

  return (
    <Page
      title={t.payoutsTitle}
      subtitle={ctx.name}
      actions={
        <>
          <LinkButton href={`${path}/transactions`}>{t.viewTransactions}</LinkButton>
          {refresh}
        </>
      }
    >
      <Suspense fallback={<StatsSkeleton count={2} />}>
        <BalanceCard ctx={ctx} />
      </Suspense>

      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
          <FilterPill
            label={t.filterStatus}
            param="status"
            options={PAYOUT_STATUSES.map((s) => ({ value: s.toLowerCase(), label: t[`payout_${s}`] }))}
            selected={statuses.map((s) => s.toLowerCase())}
            clearLabel={c.clear}
          />
          <DateRangeControl lang={ctx.lang} range={range} today={today} allowAll />
          {filtersActive ? <ClearFilters params={["status", "range", "from", "to"]} label={t.clearFilters} /> : null}
        </div>
        <PendingArea>
          <Suspense fallback={<SkeletonTable rows={10} cols={3} />}>
            <PayoutsTable ctx={ctx} sp={sp} path={path} filters={filters} filtersActive={filtersActive} />
          </Suspense>
        </PendingArea>
      </Card>
    </Page>
  );
}

/* ------------------------------------------------------------------ balance + schedule */

const WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

async function BalanceCard({ ctx }: { ctx: StoreContext }) {
  const t = payoutsMessages[ctx.lang];
  const res = await getPaymentsAccount(ctx.storeId);
  if (!res.ok) {
    return (
      <Card padded={false}>
        <PaymentsDataError error={res.error} ctx={ctx} />
      </Card>
    );
  }
  const a = res.data;
  const balances = a.balance.length ? a.balance : [{ amount: 0, currency: a.defaultCurrency }];
  let schedule: string | null = null;
  if (a.schedule) {
    const s = a.schedule;
    const dayIdx = WEEKDAYS.indexOf(s.weeklyAnchor ?? "");
    const weekday = dayIdx >= 0 ? formatCalendarDate(addDays("2024-01-01", dayIdx), ctx.lang, { weekday: "long" }) : "";
    schedule =
      s.interval === "WEEKLY"
        ? fmt(t.schedule_WEEKLY, { day: weekday })
        : s.interval === "MONTHLY"
          ? fmt(t.schedule_MONTHLY, { day: s.monthlyAnchor ?? "—" })
          : t[`schedule_${s.interval}`] ?? s.interval;
  }
  return (
    <Card>
      <div className="flex flex-wrap items-start justify-between gap-x-10 gap-y-4">
        <div className="min-w-0">
          <p className="text-xs text-subdued">{t.balance}</p>
          <div className="flex flex-wrap items-baseline gap-x-5">
            {balances.map((b) => (
              <p key={b.currency} className="text-2xl leading-8 font-semibold text-ink tnum">
                {formatMoney(b.amount, b.currency, ctx.lang)}
              </p>
            ))}
          </div>
          <p className="mt-0.5 text-xs text-subdued">{t.balanceHint}</p>
        </div>
        {schedule ? (
          <div>
            <p className="text-xs text-subdued">{t.payoutSchedule}</p>
            <p className="font-medium text-ink">{schedule}</p>
          </div>
        ) : null}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ payouts table */

async function PayoutsTable({
  ctx,
  sp,
  path,
  filters,
  filtersActive,
}: {
  ctx: StoreContext;
  sp: SP;
  path: string;
  filters: PayoutFilters;
  filtersActive: boolean;
}) {
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  const res = await listPayouts(ctx.storeId, filters);
  if (!res.ok) return <PaymentsDataError error={res.error} ctx={ctx} />;
  const { rows, pageInfo } = res.data;
  if (!rows.length) {
    return filtersActive ? (
      <EmptyState title={c.noResults} hint={c.noResultsHint} />
    ) : (
      <EmptyState title={t.noPayouts} hint={t.noPayoutsHint} />
    );
  }
  const { prevHref, nextHref } = pageHrefs(path, sp, pageInfo);
  return (
    <>
      <Table>
        <thead>
          <tr>
            <Th>{t.payoutDate}</Th>
            {/* phones: the status moves under the date so the amount column keeps its room */}
            <Th className="max-sm:hidden">{t.status}</Th>
            <Th align="right">{t.amount}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id} className={rowClass}>
              <Td className="max-sm:py-2">
                <Link href={`${path}/${p.id}`} className={cx(stretchedLink, "font-medium text-ink outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent")}>
                  {formatDate(p.issuedAt, ctx.timeZone, ctx.lang)}
                </Link>
                <span className="mt-0.5 block sm:hidden">
                  <PayoutStatusBadge status={p.status} lang={ctx.lang} withdrawal={p.transactionType === "WITHDRAWAL"} />
                </span>
              </Td>
              <Td className="max-sm:hidden">
                <PayoutStatusBadge status={p.status} lang={ctx.lang} withdrawal={p.transactionType === "WITHDRAWAL"} />
              </Td>
              <Td align="right">
                <Money value={p.net} currency={p.currency} lang={ctx.lang} />
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      {prevHref || nextHref ? (
        <CursorPagination prevHref={prevHref} nextHref={nextHref} prevLabel={c.previous} nextLabel={c.next} />
      ) : null}
    </>
  );
}
