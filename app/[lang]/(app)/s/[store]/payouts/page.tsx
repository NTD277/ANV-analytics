import type { Metadata } from "next";
import { storeTitle } from "@/components/stores/metadata";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import { PaymentsDataError, paymentsGate } from "@/components/payouts/gate";
import { cursors, one, pageHrefs, payoutBack, payoutHref, pickMany, type SP } from "@/components/payouts/params";
import {
  DataUpdatedAt,
  FiltersSkeleton,
  Money,
  PageSkeleton,
  PayoutStatusBadge,
  StatsSkeleton,
  SubtitleLine,
} from "@/components/payouts/ui";
import { RetryFailed, StoreNotReady } from "@/components/store-gate";
import { BadCursor, isBadCursorError } from "@/components/ui/bad-cursor";
import { InfoTip } from "@/components/ui/info-tip";
import { CursorPagination, hrefWith, pageRangeLabel } from "@/components/ui/nav";
import { Card, cx, EmptyState, LinkButton, Page, rowClass, Skeleton, SkeletonTable, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import { addDays, formatRangeLabel, rangeParamsFrom, resolveRange, todayInZone, type ResolvedRange } from "@/lib/date-range";
import { formatCalendarDate, formatDate, formatMoney } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { dates } from "@/lib/i18n/messages/dates";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import {
  getPaymentsAccount,
  getPayoutLedger,
  ledgerRows,
  listPayouts,
  nextPayouts,
  PAYOUT_STATUSES,
  PAYOUTS_PAGE_SIZE,
  payoutTotals,
  reserveHeld,
  type DataResult,
  type PageInfo,
  type PayoutFilters,
  type PayoutLedger,
  type PayoutRow,
} from "@/lib/shopify/payouts";
import { loadStoreContext, type StoreContext } from "@/lib/store-context";

/** Finance → Payouts (Shopify Payments). URL: ?status=paid&status=scheduled &range=…|from/to &after|before &p */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/payouts">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => common[l].payouts) };
}

export default function PayoutsPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/payouts">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={2}>
          <StatsSkeleton count={3} />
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

type ListResult = DataResult<{ rows: PayoutRow[]; pageInfo: PageInfo; fetchedAt: string }>;
type LedgerResult = DataResult<PayoutLedger>;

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
      <Page title={t.payoutsTitle} actions={refresh}>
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
  // Started here: the list feeds the table and the header's "updated" time; the ledger (every payout) feeds the
  // summary tiles and the footer total of a date range or of a filter that spans several pages.
  const list = listPayouts(ctx.storeId, filters);
  const ledger = getPayoutLedger(ctx.storeId);
  // payout links remember this list's filters and page for the detail page's back arrow
  const back = payoutBack("payouts", sp);

  return (
    <Page
      title={t.payoutsTitle}
      subtitle={
        <Suspense fallback={<SubtitleLine />}>
          <DataUpdatedAt data={list} lang={ctx.lang} timeZone={ctx.timeZone} />
        </Suspense>
      }
      actions={
        <>
          <LinkButton href={`${path}/transactions`}>{t.viewTransactions}</LinkButton>
          {refresh}
        </>
      }
    >
      <Suspense fallback={<StatsSkeleton count={3} />}>
        <BalanceCard ctx={ctx} ledger={ledger} range={range} back={back} />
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
          <DateRangeControl lang={ctx.lang} range={range} today={today} allowAll timeZone={ctx.timeZone} />
          {filtersActive ? <ClearFilters params={["status", "range", "from", "to"]} label={t.clearFilters} /> : null}
        </div>
        <PendingArea>
          <Suspense fallback={<SkeletonTable rows={10} cols={3} />}>
            <PayoutsTable ctx={ctx} sp={sp} path={path} list={list} ledger={ledger} filters={filters} filtersActive={filtersActive} back={back} />
          </Suspense>
        </PendingArea>
      </Card>
    </Page>
  );
}

/* ------------------------------------------------------------------ summary tiles */

const WEEKDAYS = ["MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY", "SUNDAY"];

/** One figure of the summary card: label, value(s), small lines under it. */
function Tile({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-subdued">{label}</p>
      <div className="flex flex-wrap items-baseline gap-x-4 text-xl leading-7 font-semibold text-ink tnum">{children}</div>
      {hint ? <div className="mt-0.5 flex flex-col gap-0.5 text-xs text-subdued">{hint}</div> : null}
    </div>
  );
}

function TileSkeleton() {
  return (
    <div className="flex flex-col gap-2" aria-busy="true">
      <Skeleton className="h-2.5 w-24" />
      <Skeleton className="h-5 w-32" />
      <Skeleton className="h-2.5 w-28" />
    </div>
  );
}

/**
 * Số dư | Khoản thanh toán tiếp theo | Đã về ngân hàng (the selected dates) | Shopify đang tạm giữ ≈ (only when
 * something is held). The balance is a live read and shows first; the other tiles come from the payout ledger.
 */
async function BalanceCard({
  ctx,
  ledger,
  range,
  back,
}: {
  ctx: StoreContext;
  ledger: Promise<LedgerResult>;
  range: ResolvedRange | null;
  back: string;
}) {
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
      {/* auto-fit: 4 tiles side by side on a wide card, 2 on a tablet, 1 on a phone */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(13rem,1fr))] gap-x-8 gap-y-5">
        <Tile
          label={t.balance}
          hint={
            <>
              <span>{t.balanceHint}</span>
              {schedule ? <span>{`${t.payoutSchedule}: ${schedule}`}</span> : null}
            </>
          }
        >
          {balances.map((b) => (
            <span key={b.currency}>{formatMoney(b.amount, b.currency, ctx.lang)}</span>
          ))}
        </Tile>
        <Suspense
          fallback={
            <>
              <TileSkeleton />
              <TileSkeleton />
            </>
          }
        >
          <LedgerTiles ctx={ctx} ledger={ledger} range={range} back={back} currency={a.defaultCurrency} />
        </Suspense>
      </div>
    </Card>
  );
}

async function LedgerTiles({
  ctx,
  ledger,
  range,
  back,
  currency,
}: {
  ctx: StoreContext;
  ledger: Promise<LedgerResult>;
  range: ResolvedRange | null;
  back: string;
  /** Account currency, for a zero total. */
  currency: string;
}) {
  const t = payoutsMessages[ctx.lang];
  const res = await ledger;
  if (!res.ok) {
    return (
      <div className="min-w-0 text-xs text-subdued">
        <p>{t.ledgerFailed}</p>
        <div className="mt-1.5">
          <RetryFailed error={res.error} lang={ctx.lang} storeId={ctx.storeId} />
        </div>
      </div>
    );
  }
  // every payout of the next payout date (several can land the same day): their total per currency, linking to the
  // payout itself, or to the scheduled payouts when there are several
  const next = nextPayouts(res.data, ctx.timeZone);
  const first = next[0];
  const nextTotals = payoutTotals(next).totals;
  const nextHref = next.length > 1 ? `${ctx.base}/payouts?status=scheduled` : first ? payoutHref(ctx.base, first.id, back) : "";
  const paid = ledgerRows(res.data, { statuses: ["PAID"], from: range?.searchFrom ?? null, toExclusive: range?.searchToExclusive ?? null });
  const deposited = paid ? payoutTotals(paid).totals : null;
  const held = reserveHeld(res.data);
  const count = deposited?.reduce((n, d) => n + d.count, 0) ?? 0;
  return (
    <>
      <Tile
        label={t.nextPayout}
        hint={
          first ? (
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <PayoutStatusBadge status={first.status} lang={ctx.lang} withdrawal={next.length === 1 && first.transactionType === "WITHDRAWAL"} />
              <span>
                {formatDate(first.issuedAt, ctx.timeZone, ctx.lang)}
                {next.length > 1 ? ` · ${fmt(t.payoutCount, { count: next.length })}` : ""}
              </span>
            </span>
          ) : (
            <span>{t.noNextPayout}</span>
          )
        }
      >
        {nextTotals.length ? (
          nextTotals.map((n) => (
            <Link key={n.currency} href={nextHref} className="hover:underline">
              {formatMoney(n.net, n.currency, ctx.lang)}
            </Link>
          ))
        ) : (
          <span className="text-faint">—</span>
        )}
      </Tile>
      <Tile
        label={t.deposited}
        hint={
          <span>
            {range ? formatRangeLabel(range.from, range.to, ctx.lang) : dates[ctx.lang].allTime}
            {deposited ? ` · ${count === 1 ? t.payoutCountOne : fmt(t.payoutCount, { count })}` : ""}
          </span>
        }
      >
        {!deposited ? (
          <span className="text-faint">—</span>
        ) : deposited.length ? (
          deposited.map((d) => <span key={d.currency}>{formatMoney(d.net, d.currency, ctx.lang)}</span>)
        ) : (
          <span>{formatMoney(0, currency, ctx.lang)}</span>
        )}
      </Tile>
      {held.length ? (
        <Tile
          label={
            <span className="inline-flex items-center gap-1">
              {t.reserveHeld}
              <InfoTip label={t.reserveInfoLabel}>{t.reserveInfo}</InfoTip>
            </span>
          }
          hint={
            <Link href={`${ctx.base}/payouts/transactions?type=reserve`} className="w-fit text-accent hover:underline">
              {t.reserveLink} →
            </Link>
          }
        >
          {held.map((h) => (
            <span key={h.currency}>≈ {formatMoney(h.amount, h.currency, ctx.lang)}</span>
          ))}
        </Tile>
      ) : null}
    </>
  );
}

/* ------------------------------------------------------------------ payouts table */

async function PayoutsTable({
  ctx,
  sp,
  path,
  list,
  ledger,
  filters,
  filtersActive,
  back,
}: {
  ctx: StoreContext;
  sp: SP;
  path: string;
  list: Promise<ListResult>;
  ledger: Promise<LedgerResult>;
  filters: PayoutFilters;
  filtersActive: boolean;
  back: string;
}) {
  const t = payoutsMessages[ctx.lang];
  const c = common[ctx.lang];
  const res = await list;
  if (!res.ok) {
    // a hand-edited or truncated ?after= / ?before= link: say so and offer page 1 (with the filters), not a retry
    if ((filters.after || filters.before) && isBadCursorError(res.error)) {
      return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
    }
    return <PaymentsDataError error={res.error} ctx={ctx} />;
  }
  const { rows, pageInfo } = res.data;
  // an empty page reached through a cursor (a stale bookmark): offer page 1 with the filters, not "no results"
  if (!rows.length && (filters.after || filters.before)) {
    return <BadCursor href={hrefWith(path, sp, { after: null, before: null })} t={t} />;
  }
  if (!rows.length) {
    return filtersActive ? (
      <EmptyState title={c.noResults} hint={t.noResultsFiltersHint} />
    ) : (
      <EmptyState title={t.noPayouts} hint={t.noPayoutsHint} />
    );
  }
  const { prevHref, nextHref, page } = pageHrefs(path, sp, pageInfo);
  // One page holding the whole filter totals its own rows (listPayouts keeps them to the exact date range, the rule
  // ledgerRows uses), so the footer always matches the rows above it. A filter spanning several pages takes the
  // ledger's total (a separate cache entry, so it can briefly lag the list after a payout changes status).
  const wholeFilter = !prevHref && !nextHref;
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
                <Link
                  href={payoutHref(ctx.base, p.id, back)}
                  className={cx(stretchedLink, "font-medium text-ink outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent")}
                >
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
        <tfoot>
          {wholeFilter ? (
            <TotalRows ctx={ctx} rows={rows} />
          ) : (
            <Suspense fallback={<TotalSkeletonRow />}>
              <LedgerTotalRows ctx={ctx} ledger={ledger} filters={filters} fallback={null} />
            </Suspense>
          )}
        </tfoot>
      </Table>
      {prevHref || nextHref ? (
        <CursorPagination
          prevHref={prevHref}
          nextHref={nextHref}
          label={pageRangeLabel(ctx.lang, { page, pageSize: PAYOUTS_PAGE_SIZE, rows: rows.length })}
          prevLabel={c.previous}
          nextLabel={c.next}
        />
      ) : null}
    </>
  );
}

const totalRowClass = "bg-surface-muted [&>td]:border-t [&>td]:border-b-0 [&>td]:border-line";

/** "Total · 16 payouts" per currency for the current filter (status, dates), failed and canceled ones left out. */
function TotalRows({ ctx, rows }: { ctx: StoreContext; rows: Pick<PayoutRow, "status" | "transactionType" | "net" | "currency">[] }) {
  const t = payoutsMessages[ctx.lang];
  const { totals, excluded } = payoutTotals(rows);
  if (!totals.length) return null;
  return totals.map((total, i) => (
    <tr key={total.currency} className={totalRowClass}>
      <Td className="font-semibold text-ink" wrap>
        {total.count === 1 ? t.totalRowOne : fmt(t.totalRow, { count: total.count })}
        {excluded && i === totals.length - 1 ? (
          <span className="block text-xs font-normal text-subdued">{fmt(t.totalExcluded, { count: excluded })}</span>
        ) : null}
      </Td>
      <Td className="max-sm:hidden" />
      <Td align="right" className="align-top">
        <Money value={total.net} currency={total.currency} lang={ctx.lang} strong />
      </Td>
    </tr>
  ));
}

/**
 * The filter's total from the ledger. Failed ledger (the tiles say so) or a filter older than a truncated ledger:
 * `fallback` (the page's rows, when they are the whole filter), else no total rather than a wrong one.
 */
async function LedgerTotalRows({
  ctx,
  ledger,
  filters,
  fallback,
}: {
  ctx: StoreContext;
  ledger: Promise<LedgerResult>;
  filters: PayoutFilters;
  fallback: PayoutRow[] | null;
}) {
  const res = await ledger;
  const rows = (res.ok ? ledgerRows(res.data, filters) : null) ?? fallback;
  return rows ? <TotalRows ctx={ctx} rows={rows} /> : null;
}

function TotalSkeletonRow() {
  return (
    <tr className={totalRowClass}>
      <Td>
        <Skeleton className="h-3 w-40" />
      </Td>
      <Td className="max-sm:hidden" />
      <Td align="right">
        <Skeleton className="ml-auto h-3 w-24" />
      </Td>
    </tr>
  );
}
