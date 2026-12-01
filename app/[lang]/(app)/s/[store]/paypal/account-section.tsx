import Link from "next/link";
import type { ReactNode } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { RowCheckbox, SelectAllTh, SelectionRows } from "@/components/client/selection";
import { UpdatedAt } from "@/components/client/updated-at";
import { DateRangeControl } from "@/components/date-range-control";
import { PaypalDisputesCard } from "@/components/paypal/disputes";
import { disputesErrorText, PaypalErrorNote } from "@/components/paypal/error-note";
import { pageNumber, pickMany, type SP } from "@/components/payouts/params";
import { Money, PaypalErrorBanner, totalsByCurrency } from "@/components/payouts/ui";
import { selectRowLabel, tickedRowClass } from "@/components/selection-labels";
import { InfoTip } from "@/components/ui/info-tip";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, cx, EmptyState, stretchedLink, Table, Td, Th, type BadgeTone } from "@/components/ui/primitives";
import type { ResolvedRange } from "@/lib/date-range";
import { formatDate, formatDateTime, formatMoney, formatNumber, formatTimeZone } from "@/lib/format";
import { fmt, intlLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { getStorePaypalActivity, listStorePaypalPayments, ordersSince, ownTransactions } from "@/lib/paypal/attribution";
import { getStorePaypalDisputes } from "@/lib/paypal/disputes";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { eventLabel } from "@/lib/paypal/labels";
import { getPaypalBalances, getPaypalTransactions, MAX_PAYPAL_ROWS, type PaypalTxn } from "@/lib/paypal/reporting";
import { findOrdersByPaymentIds, isPaymentIdLike } from "@/lib/shopify/paypal-orders";
import type { StoreContext } from "@/lib/store-context";
import { listStores, normalizeShopDomain } from "@/lib/stores/repository";

/** Section (b): the PayPal account itself, through PayPal's Reporting API (Transaction Search + Balances). */

const PAGE_SIZE = 50;

/**
 * Completed is what nearly every row is: neutral grey (as Shopify shows Paid), so colour is left for the rows that
 * need a look — pending, denied, reversed.
 */
const PP_STATUS_TONE: Record<string, BadgeTone> = { S: "neutral", P: "attention", D: "critical", V: "warning" };

/* ------------------------------------------------------------------ balances */

export async function PaypalBalancesCard({ ctx }: { ctx: StoreContext }) {
  const t = paypalMessages[ctx.lang];
  const res = await getPaypalBalances(ctx.store.paypalSource);
  if (!res.ok) {
    return (
      <Card title={t.balances} padded={false}>
        <PaypalErrorBanner error={res.error} lang={ctx.lang} />
      </Card>
    );
  }
  const { asOf } = res.data;
  // currencies the account holds nothing in (0.00 AU$, 0.00 €, …) are left out; the primary one always shows
  const balances = res.data.balances.filter((b) => b.primary || b.total !== 0 || b.available !== 0 || b.withheld !== 0);
  const shared = ctx.store.paypalSharedWith;
  return (
    <Card title={shared ? fmt(t.balancesShared, { count: shared.length }) : t.balances}>
      {balances.length ? (
        <ul className="flex flex-col gap-3">
          {balances.map((b) => (
            <li key={b.currency} className="flex flex-col gap-1">
              <p className="flex items-baseline gap-2">
                <span className="text-2xl leading-8 font-semibold text-ink tnum">{formatMoney(b.available, b.currency, ctx.lang)}</span>
                <span className="text-xs text-subdued">{t.available}</span>
                {b.primary && balances.length > 1 ? <Badge>{t.primary}</Badge> : null}
              </p>
              <p className="text-xs text-subdued tnum">
                {t.withheld}: {formatMoney(b.withheld, b.currency, ctx.lang)} · {t.totalBalance}: {formatMoney(b.total, b.currency, ctx.lang)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-subdued">{t.noBalances}</p>
      )}
      {asOf ? <p className="mt-3 text-xs text-subdued">{fmt(t.asOf, { time: formatDateTime(asOf, ctx.timeZone, ctx.lang) })}</p> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ withdrawals to bank (PayPal "payouts") */

/**
 * Account-level: shown only when the dates hold withdrawals (otherwise one line in the activity's filter bar says
 * so), and only for a store's own account — on a shared one no store owns a withdrawal (the PayPal account page).
 */
function WithdrawalsCard({ rows, ctx }: { rows: PaypalTxn[]; ctx: StoreContext }) {
  const t = paypalMessages[ctx.lang];
  const withdrawals = rows.filter((r) => r.group === "withdrawal" && r.status !== "D");
  if (!withdrawals.length) return null;
  const totals = totalsByCurrency(withdrawals, (r) => ({ amount: -r.gross, fee: -r.fee, net: -r.net }));
  const last = withdrawals[0];
  // a stat card like Payouts' balance: small label, the total, one line of detail
  return (
    <Card>
      <h2 className="text-xs text-subdued">{t.withdrawalsTitle}</h2>
      <div className="flex flex-wrap items-baseline gap-x-5">
        {totals.map((x) => (
          <p key={x.currency} className="text-2xl leading-8 font-semibold text-ink tnum">
            {formatMoney(x.amount, x.currency, ctx.lang)}
          </p>
        ))}
      </div>
      <p className="mt-0.5 text-xs text-subdued">
        {fmt(t.withdrawalsCount, { count: formatNumber(withdrawals.length, ctx.lang) })}
        {last ? ` · ${fmt(t.lastWithdrawal, { date: formatDate(last.date, ctx.timeZone, ctx.lang) })}` : ""} · {t.withdrawalsHint}
      </p>
    </Card>
  );
}

/* ------------------------------------------------------------------ open disputes (this store's) */

function StoreDisputes({
  ctx,
  nowMs,
  res,
}: {
  ctx: StoreContext;
  nowMs: number;
  res: Awaited<ReturnType<typeof getStorePaypalDisputes>>;
}) {
  const t = paypalMessages[ctx.lang];
  if (!res.ok) {
    // most often the app lacks the "Customer disputes" feature: one line and how to fix it, not a page error
    return (
      <Card title={t.disputesTitle}>
        <p className="text-xs text-subdued">
          <PaypalErrorNote lang={ctx.lang} error={res.error} short={t.disputesFailedShort} detail={disputesErrorText(ctx.lang, res.error)} />
        </p>
      </Card>
    );
  }
  const { disputes, unknown } = res.data;
  // nothing open: no card (the account page says "No open disputes" for every account)
  if (!disputes.length && !unknown) return null;
  return (
    <PaypalDisputesCard
      lang={ctx.lang}
      timeZone={ctx.timeZone}
      nowMs={nowMs}
      hint={t.disputesHint}
      sandbox={ctx.store.paypalSandbox}
      rows={disputes.map((d) => ({ ...d, order: d.order ? { href: `${ctx.base}/orders/${d.order.id}`, name: d.order.name } : null }))}
      notes={unknown ? <p>{t.disputesUnknown}</p> : undefined}
    />
  );
}

/* ------------------------------------------------------------------ activity: summary + table */

/**
 * The activity card's bar: the date range (it scopes the whole page, as on Orders and Payouts it sits with the
 * table's filters), the event filter, and on the right the page's meta — no withdrawals, when the data was read,
 * how fresh PayPal's data is (with what the table lists and in which time zone, on tap).
 */
function ActivityBar({
  ctx,
  sp,
  range,
  today,
  meta,
}: {
  ctx: StoreContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
  meta?: ReactNode;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const events = pickMany(sp.event, EVENT_GROUPS);
  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
      {/* the store's zone only when Shopify gave it (otherwise ctx.timeZone is the UTC fallback the banner explains) */}
      <DateRangeControl lang={ctx.lang} range={range} today={today} timeZone={ctx.status.ok ? ctx.timeZone : undefined} />
      <FilterPill
        label={t.filterEvent}
        param="event"
        options={EVENT_GROUPS.map((g) => ({ value: g, label: t[`ev_${g}`] }))}
        selected={events}
        clearLabel={c.clear}
      />
      {events.length ? <ClearFilters params={["event"]} label={c.clearAll} /> : null}
      {meta ? <span className="ml-auto flex flex-wrap items-center justify-end gap-x-1.5 px-1 text-xs text-subdued">{meta}</span> : null}
    </div>
  );
}

/**
 * The page's content under the header: this store's open disputes, the withdrawals to bank (own account) and the
 * activity table. `nowMs` = the page's request time (the disputes' "N days left").
 */
export async function PaypalActivity({
  ctx,
  sp,
  range,
  today,
  nowMs,
  selectable = false,
}: {
  ctx: StoreContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
  nowMs: number;
  /** Shopify-style row checkboxes (inside a SelectionProvider: the page's exports act on the ticked rows). */
  selectable?: boolean;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const shopifyCode = ctx.status.ok ? null : ctx.status.code;
  const shared = Boolean(ctx.store.paypalSharedWith);
  // a shared PayPal account: only this store's transactions, picked out by its Shopify orders. Always the store view:
  // the whole shared account is the PayPal account page's (super admin; page.tsx sends ?view=account there)
  const [res, disputes] = await Promise.all([
    shopifyCode && shared
      ? ({ ok: false, error: { code: "orders_lookup", message: shopifyCode } } as const)
      : getStorePaypalActivity(ctx.storeId, range.from, range.to, ctx.timeZone, "store"),
    getStorePaypalDisputes(ctx.storeId, { shopify: !shopifyCode }),
  ]);
  const disputesCard = <StoreDisputes ctx={ctx} nowMs={nowMs} res={disputes} />;
  if (!res.ok) {
    return (
      <>
        {disputesCard}
        <Card padded={false}>
          <h2 className="sr-only">{t.sectionActivity}</h2>
          <ActivityBar ctx={ctx} sp={sp} range={range} today={today} />
          <PaypalErrorBanner error={res.error} lang={ctx.lang} />
        </Card>
      </>
    );
  }
  const { rows, truncated, lastRefreshed, fetchedAt } = res.data;
  const events = pickMany(sp.event, EVENT_GROUPS);
  const filtered = events.length ? rows.filter((r) => events.includes(r.group)) : rows;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pageNumber(sp.page), pages);
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // PayPal invoice id = Shopify payment id (Express Checkout) → link the Shopify order when it matches.
  let orderByInvoice: Record<string, { id: string; name: string }> = res.data.orders ?? {};
  if (!res.data.orders && !shopifyCode) {
    const ids = [...new Set(pageRows.map((r) => r.invoiceId).filter(isPaymentIdLike))].sort();
    const matches = ids.length ? await findOrdersByPaymentIds(ctx.storeId, ids) : null;
    orderByInvoice = matches?.ok ? matches.data : {};
  }

  const path = `${ctx.base}/paypal`;
  const pageHref = (p: number) => hrefWith(path, sp, { page: p > 1 ? String(p) : null });
  // the account's withdrawals: the rows are the whole account unless it is shared (store view)
  const ownAccount = !res.data.sharedWith;
  const noWithdrawals = ownAccount && !rows.some((r) => r.group === "withdrawal" && r.status !== "D");
  const zoneNote = shopifyCode ? t.sectionAccountHintUtc : fmt(t.sectionAccountHint, { zone: formatTimeZone(ctx.timeZone, ctx.lang, today) });
  const meta = (
    <>
      {noWithdrawals ? (
        <>
          <span>{t.noWithdrawals}</span>
          <span aria-hidden>·</span>
        </>
      ) : null}
      <UpdatedAt at={fetchedAt} lang={ctx.lang} timeZone={ctx.timeZone} />
      <span aria-hidden>·</span>
      <InfoTip
        label={t.aboutData}
        align="end"
        trigger={lastRefreshed ? fmt(t.dataAsOf, { time: formatDateTime(lastRefreshed, ctx.timeZone, ctx.lang) }) : undefined}
      >
        {t.latency} {zoneNote}
      </InfoTip>
    </>
  );

  return (
    <>
      {disputesCard}
      {ownAccount ? <WithdrawalsCard rows={rows} ctx={ctx} /> : null}
      {/* "Activity by event" (PaypalSummaryCard) is hidden at the user's request (2026-11-16) */}
      <Card padded={false}>
        {/* the page's one table: named for screen readers (the visible heading would repeat the page title) */}
        <h2 className="sr-only">{t.sectionActivity}</h2>
        <ActivityBar ctx={ctx} sp={sp} range={range} today={today} meta={meta} />
        {truncated ? (
          <div className="p-3">
            <Banner tone="warning" title={fmt(t.truncated, { count: formatNumber(MAX_PAYPAL_ROWS, ctx.lang) })} />
          </div>
        ) : null}
        {pageRows.length ? (
          <ActivityTable rows={pageRows} ctx={ctx} orderByInvoice={orderByInvoice} selectable={selectable} />
        ) : events.length ? (
          <EmptyState title={c.noResults} hint={c.noResultsFiltersHint} />
        ) : (
          <EmptyState title={t.noAccountTxns} hint={t.noAccountTxnsHint} />
        )}
        {pages > 1 ? (
          <CursorPagination
            prevHref={page > 1 ? pageHref(page - 1) : null}
            nextHref={page < pages ? pageHref(page + 1) : null}
            label={fmt(t.pageOf, { page, pages })}
            prevLabel={c.previous}
            nextLabel={c.next}
          />
        ) : null}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ shared account: money per store */

type SplitRow = {
  id: string;
  name: string;
  currency: string;
  payments: number;
  paid: number;
  fees: number;
  refunds: number;
  held: number;
  net: number;
};

/**
 * One PayPal account used by several stores: each store's share of the selected dates — its transactions are those
 * whose invoice ID is one of its PayPal orders' payment IDs. Transactions of no store (withdrawals, conversions,
 * payments from elsewhere) are left out.
 */
export async function PaypalStoreSplit({ ctx, sp, range }: { ctx: StoreContext; sp: SP; range: ResolvedRange }) {
  const t = paypalMessages[ctx.lang];
  const shared = ctx.store.paypalSharedWith;
  if (!shared) return null;
  const [res, stores] = await Promise.all([
    getPaypalTransactions(ctx.store.paypalSource, range.from, range.to, ctx.timeZone),
    listStores(),
  ]);
  if (!res.ok) return null; // the activity card explains the error
  const since = ordersSince(range.from);
  const perStore = await Promise.all(
    shared.map(async (id) => ({ id, own: await listStorePaypalPayments(id, since) })),
  );
  const rows: SplitRow[] = [];
  const failed: string[] = [];
  for (const { id, own } of perStore) {
    const name = stores.find((s) => s.id === id)?.label ?? id;
    if (!own.ok) {
      failed.push(name);
      continue;
    }
    const mine = ownTransactions(res.data.rows, own.data.payments).filter((r) => r.status !== "D");
    const currencies = [...new Set(mine.map((r) => r.currency))].sort();
    for (const currency of currencies.length ? currencies : [""]) {
      const x = mine.filter((r) => r.currency === currency);
      const sum = (pick: (r: PaypalTxn) => number, only?: (r: PaypalTxn) => boolean) =>
        Math.round(x.filter((r) => !only || only(r)).reduce((n, r) => n + pick(r), 0) * 100) / 100;
      rows.push({
        id,
        name,
        currency,
        payments: x.filter((r) => r.group === "payment").length,
        paid: sum((r) => r.gross, (r) => r.group === "payment"),
        fees: sum((r) => r.fee),
        refunds: sum((r) => r.gross, (r) => r.group === "refund"),
        held: sum((r) => r.net, (r) => r.group === "hold"),
        net: sum((r) => r.net),
      });
    }
  }
  rows.sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
  const money = (v: number, currency: string, opts?: { muted?: boolean; strong?: boolean }) =>
    currency ? <Money value={v} currency={currency} lang={ctx.lang} {...opts} /> : <span className="text-faint">—</span>;
  return (
    <Card title={t.splitTitle} padded={false}>
      <p className="px-4 pt-1 text-xs text-subdued">{t.splitHint}</p>
      <div className="mt-3">
        <Table>
          <thead>
            <tr>
              <Th>{t.splitStore}</Th>
              <Th align="right">{t.splitPayments}</Th>
              <Th align="right">{t.gross}</Th>
              <Th align="right">{t.fee}</Th>
              <Th align="right">{t.ev_refund}</Th>
              <Th align="right">{t.splitHeld}</Th>
              <Th align="right">{t.net}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const current = r.id === ctx.storeId;
              return (
                <tr
                  key={`${r.id}-${r.currency}`}
                  className={cx("[&:last-child>td]:border-b-0", current && "bg-badge-info/40")}
                  aria-current={current ? "true" : undefined}
                >
                  <Td>
                    <Link
                      href={hrefWith(`/${ctx.lang}/s/${r.id}/paypal`, sp, { page: null, view: null })}
                      className={cx("hover:underline", current ? "font-semibold text-ink" : "text-accent")}
                    >
                      {r.name}
                    </Link>
                    {r.currency && rows.some((x) => x.currency !== r.currency) ? (
                      <span className="ml-1 text-xs text-subdued">{r.currency}</span>
                    ) : null}
                  </Td>
                  <Td align="right">{formatNumber(r.payments, ctx.lang)}</Td>
                  <Td align="right">{money(r.paid, r.currency)}</Td>
                  <Td align="right">{money(r.fees, r.currency, { muted: true })}</Td>
                  <Td align="right">{money(r.refunds, r.currency)}</Td>
                  <Td align="right">{money(r.held, r.currency)}</Td>
                  <Td align="right">{money(r.net, r.currency, { strong: true })}</Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      {failed.length ? (
        <p className="px-4 py-3 text-xs text-negative">{fmt(t.splitFailed, { stores: failed.join(", ") })}</p>
      ) : null}
    </Card>
  );
}

/** "Activity by event": totals per event group. Not shown at the moment (see PaypalActivity). */
export function PaypalSummaryCard({ rows, lang }: { rows: PaypalTxn[]; lang: Locale }) {
  const t = paypalMessages[lang];
  const groups = EVENT_GROUPS.flatMap((g) =>
    totalsByCurrency(
      rows.filter((r) => r.group === g && r.status !== "D"),
      (r) => ({ amount: r.gross, fee: r.fee, net: r.net }),
    ).map((x) => ({ group: g, ...x })),
  );
  if (!groups.length) return null;
  return (
    <Card title={t.summaryTitle} padded={false}>
      <div className="mt-3">
        <Table>
          <thead>
            <tr>
              <Th>{t.event}</Th>
              <Th align="right">{t.count}</Th>
              <Th align="right">{t.gross}</Th>
              <Th align="right">{t.fee}</Th>
              <Th align="right">{t.net}</Th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr
                key={`${g.group}-${g.currency}`}
                className={cx("[&:last-child>td]:border-b-0", g.group === "withdrawal" && "bg-badge-info/40 font-medium")}
              >
                <Td>
                  {t[`ev_${g.group}`]}
                  {groups.some((x) => x.currency !== g.currency) ? <span className="ml-1 text-xs text-subdued">{g.currency}</span> : null}
                </Td>
                <Td align="right">{formatNumber(g.count, lang)}</Td>
                <Td align="right">
                  <Money value={g.amount} currency={g.currency} lang={lang} />
                </Td>
                <Td align="right">
                  <Money value={g.fee} currency={g.currency} lang={lang} muted />
                </Td>
                <Td align="right">
                  <Money value={g.net} currency={g.currency} lang={lang} strong />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ activity table (also used by ./account/activity.tsx) */

const clockFormats = new Map<string, Intl.DateTimeFormat>();

/** "21:40" / "9:40 PM" in `timeZone`. */
function formatClock(iso: string, timeZone: string, lang: Locale): string {
  const key = `${lang}|${timeZone}`;
  let f = clockFormats.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(intlLocale[lang], { timeZone, hour: "numeric", minute: "2-digit" });
    clockFormats.set(key, f);
  }
  return f.format(new Date(iso));
}

/** A transaction's date cell content: the time over the date (narrower than one "Nov 25, 2026, 9:40 PM" line). */
export function TxnWhen({ iso, timeZone, lang }: { iso: string; timeZone: string; lang: Locale }) {
  return (
    <span className="flex flex-col leading-4">
      <span>{formatClock(iso, timeZone, lang)}</span>
      <span className="text-xs">{formatDate(iso, timeZone, lang)}</span>
    </span>
  );
}

/** PayPal's S / P / D / V status as a badge. */
export function TxnStatusBadge({ status, lang }: { status: string; lang: Locale }) {
  const st = paypalMessages[lang] as Record<string, string>;
  return <Badge tone={PP_STATUS_TONE[status] ?? "neutral"}>{st[`pst_${status}`] ?? (status || "—")}</Badge>;
}

/** The event's label, with the transaction ID (shown in its own line only on wide tables) as its tooltip. */
export function TxnLabel({ txn, lang }: { txn: PaypalTxn; lang: Locale }) {
  const t = paypalMessages[lang];
  return <span title={`${t.transactionId}: ${txn.id} (${txn.code})`}>{eventLabel(txn.code, txn.group, lang)}</span>;
}

/**
 * Under the net while the Gross (from @md) and Fee (from @xl) columns are hidden — both tables hide them at those
 * widths. Only when they tell something: net = gross + fee, so with no fee the gross is the net.
 */
export function NetParts({ txn, lang }: { txn: PaypalTxn; lang: Locale }) {
  const t = paypalMessages[lang];
  return (
    <>
      {txn.gross !== txn.net ? (
        <span className="block text-xs text-subdued @md:hidden">
          {t.gross} <span className="tnum">{formatMoney(txn.gross, txn.currency, lang)}</span>
        </span>
      ) : null}
      {txn.fee !== 0 ? (
        <span className="block text-xs text-subdued @xl:hidden">
          {t.fee} <span className="tnum">{formatMoney(txn.fee, txn.currency, lang)}</span>
        </span>
      ) : null}
    </>
  );
}

/**
 * Columns shown from these widths of the table itself up (container queries on the wrapper: with the sidebar, the
 * viewport says little about the room the table has — a 768px tablet leaves it ~480px, a phone ~358px).
 * Narrow tables keep the event and the net; what the hidden columns hold goes under them: the date and the order
 * (or invoice ID) and the name under the event, the gross and fee under the net. A non-completed status sits next
 * to the event until the Status column shows.
 */
const COL = {
  gross: "hidden @md:table-cell",
  fee: "hidden @xl:table-cell",
  date: "hidden @2xl:table-cell",
  invoice: "hidden @4xl:table-cell",
  status: "hidden @min-[58rem]:table-cell",
  name: "hidden @min-[68rem]:table-cell",
} as const;

function ActivityTable({
  rows,
  ctx,
  orderByInvoice,
  selectable,
}: {
  rows: PaypalTxn[];
  ctx: StoreContext;
  orderByInvoice: Record<string, { id: string; name: string }>;
  selectable: boolean;
}) {
  const t = paypalMessages[ctx.lang];
  // the Date cell (first:pl-4) is hidden on narrow tables: the event is the first column then — unless the checkbox is
  const eventPad = selectable ? undefined : "@max-2xl:pl-4";
  return (
    <div className="@container">
      {selectable ? <SelectionRows ids={rows.map((r) => r.id)} /> : null}
      <Table>
        <thead>
          <tr>
            {selectable ? <SelectAllTh /> : null}
            <Th className={COL.date}>{t.date}</Th>
            <Th className={eventPad}>{t.event}</Th>
            <Th className={COL.status}>{t.status}</Th>
            <Th className={COL.name}>{t.counterparty}</Th>
            <Th className={COL.invoice}>{t.invoice}</Th>
            <Th align="right" className={COL.gross}>
              {t.gross}
            </Th>
            <Th align="right" className={COL.fee}>
              {t.fee}
            </Th>
            <Th align="right">{t.net}</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const order = r.invoiceId ? orderByInvoice[r.invoiceId] : undefined;
            // the Invoice column's content, for the line under the event while that column is hidden; there (phones,
            // narrow tables) the order link stretches over the whole row, like the Orders and Payouts lists
            const ref = order ? (
              <Link href={`${ctx.base}/orders/${order.id}`} className={cx("font-medium text-accent hover:underline", stretchedLink)} title={t.matchHint}>
                {order.name}
              </Link>
            ) : r.invoiceId ? (
              <span className="font-mono [overflow-wrap:anywhere]" title={t.invoice}>
                {r.invoiceId}
              </span>
            ) : null;
            return (
              <tr
                key={`${r.id}-${i}`}
                className={cx(
                  "relative hover:bg-surface-hover [&:last-child>td]:border-b-0",
                  r.group === "withdrawal" && "bg-badge-info/40",
                  selectable && tickedRowClass,
                )}
              >
                {selectable ? (
                  <RowCheckbox
                    id={r.id}
                    label={selectRowLabel(ctx.lang, `${eventLabel(r.code, r.group, ctx.lang)} · ${formatDateTime(r.date, ctx.timeZone, ctx.lang)} · ${formatMoney(r.net, r.currency, ctx.lang)}`)}
                    variant="cell"
                  />
                ) : null}
                <Td className={cx(COL.date, "text-subdued")}>
                  <TxnWhen iso={r.date} timeZone={ctx.timeZone} lang={ctx.lang} />
                </Td>
                <Td wrap className={eventPad}>
                  <span className="flex flex-col leading-4">
                    <span className={cx("text-ink", r.group === "withdrawal" && "font-semibold")}>
                      <TxnLabel txn={r} lang={ctx.lang} />
                      {r.status && r.status !== "S" ? (
                        <span className="ml-1.5 inline-block align-middle @min-[58rem]:hidden">
                          <TxnStatusBadge status={r.status} lang={ctx.lang} />
                        </span>
                      ) : null}
                    </span>
                    <span className="hidden font-mono text-[11px] text-subdued @2xl:block" title={t.transactionId}>
                      {r.code} · {r.id}
                    </span>
                    {/* the hidden Date (below @2xl) and Invoice (below @4xl) columns */}
                    <span className={cx("text-[11px] text-subdued", ref ? "@4xl:hidden" : "@2xl:hidden")}>
                      <span className="@2xl:hidden">{formatDateTime(r.date, ctx.timeZone, ctx.lang)}</span>
                      {ref ? (
                        <>
                          <span className="@2xl:hidden"> · </span>
                          {ref}
                        </>
                      ) : null}
                    </span>
                    {r.name ? (
                      <span className="text-[11px] text-subdued @min-[68rem]:hidden" title={r.item ?? undefined}>
                        {r.name}
                      </span>
                    ) : null}
                  </span>
                </Td>
                <Td className={COL.status}>
                  <TxnStatusBadge status={r.status} lang={ctx.lang} />
                </Td>
                <Td className={COL.name}>
                  <span className="block max-w-48 truncate" title={r.item ?? undefined}>
                    {r.name ?? "—"}
                  </span>
                </Td>
                <Td className={COL.invoice}>
                  {order ? (
                    <span className="flex flex-col leading-4">
                      <Link href={`${ctx.base}/orders/${order.id}`} className="font-medium text-accent hover:underline" title={t.matchHint}>
                        {order.name}
                      </Link>
                      <span className="font-mono text-[11px] text-subdued">{r.invoiceId}</span>
                    </span>
                  ) : (
                    <span className="font-mono text-xs text-subdued">{r.invoiceId ?? "—"}</span>
                  )}
                </Td>
                <Td align="right" className={COL.gross}>
                  <Money value={r.gross} currency={r.currency} lang={ctx.lang} />
                </Td>
                <Td align="right" className={COL.fee}>
                  <Money value={r.fee} currency={r.currency} lang={ctx.lang} muted />
                </Td>
                <Td align="right">
                  <Money value={r.net} currency={r.currency} lang={ctx.lang} strong />
                  <NetParts txn={r} lang={ctx.lang} />
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}

/* ------------------------------------------------------------------ setup instructions (no PayPal credentials) */

/** The SHOPIFY_STORE_<KEY>_ prefix of this store when it is configured from env vars (key name only, never values). */
function envKeyFor(domain: string): string | null {
  for (const [name, value] of Object.entries(process.env)) {
    const m = name.match(/^SHOPIFY_STORE_([A-Z0-9_]+?)_DOMAIN$/);
    if (m && value && normalizeShopDomain(value) === domain) return m[1];
  }
  return null;
}

export function PaypalSetupCard({ ctx }: { ctx: StoreContext }) {
  const t = paypalMessages[ctx.lang];
  const key = (ctx.store.source === "env" && envKeyFor(ctx.store.domain)) || "<KEY>";
  const prefix = `SHOPIFY_STORE_${key}_`;
  return (
    <Card title={t.setupTitle}>
      <div className="flex flex-col gap-3">
        <p>{t.setupIntro}</p>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            {t.setupStep1}{" "}
            <a
              href="https://developer.paypal.com/dashboard/applications/live"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-accent hover:underline"
            >
              developer.paypal.com ↗
            </a>
          </li>
          <li>{t.setupStep2}</li>
          <li>{t.setupStep3}</li>
          <li>{t.setupStep4}</li>
          <li>
            {t.setupStep5}
            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-surface-muted p-3 font-mono text-xs leading-5 text-ink">
              {`${prefix}PAYPAL_CLIENT_ID=…\n${prefix}PAYPAL_CLIENT_SECRET=…\n# ${prefix}PAYPAL_SANDBOX=1` +
                (ctx.store.paypalEmail ? "" : `\n# ${prefix}PAYPAL_EMAIL=…`)}
            </pre>
          </li>
        </ol>
        {key === "<KEY>" ? <p className="text-xs text-subdued">{t.setupKeyNote}</p> : null}
        <p className="text-xs text-subdued">{t.setupDelay}</p>
      </div>
    </Card>
  );
}
