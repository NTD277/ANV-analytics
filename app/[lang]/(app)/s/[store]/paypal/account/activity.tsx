import Link from "next/link";
import type { ReactNode } from "react";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { RowCheckbox, SelectAllTh, SelectionRows } from "@/components/client/selection";
import { UpdatedAt } from "@/components/client/updated-at";
import { DateRangeControl } from "@/components/date-range-control";
import { pageNumber, pickMany, type SP } from "@/components/payouts/params";
import { Money, PaypalErrorBanner } from "@/components/payouts/ui";
import { selectRowLabel, tickedRowClass } from "@/components/selection-labels";
import { IconGlobe } from "@/components/ui/icons";
import { InfoTip } from "@/components/ui/info-tip";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, cx, EmptyState, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import type { ResolvedRange } from "@/lib/date-range";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { accountOwners, type AccountOwner, type PaypalAccountContext } from "@/lib/paypal/account";
import { ordersSince } from "@/lib/paypal/attribution";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { PAYPAL_PAGE_SIZE } from "@/lib/paypal/export";
import { eventLabel } from "@/lib/paypal/labels";
import { getPaypalTransactions, MAX_PAYPAL_ROWS, type PaypalTxn } from "@/lib/paypal/reporting";
import type { StoreContext } from "@/lib/store-context";
import { NetParts, TxnLabel, TxnStatusBadge, TxnWhen } from "../account-section";

/** The PayPal account page's table: every transaction of the account, with its store and the balance after it. */

/**
 * The table's bar, like the store PayPal page's: the date range (UTC: every PayPal account's dates — said next to it,
 * not "store time"), the event filter, and on the right when the data was read and how fresh PayPal's data is.
 */
function AccountActivityBar({
  ctx,
  account,
  sp,
  range,
  today,
  meta,
}: {
  ctx: StoreContext;
  account: PaypalAccountContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
  meta?: ReactNode;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const events = pickMany(sp.event, EVENT_GROUPS);
  return (
    <div className="flex flex-wrap items-center gap-2 border-y border-line p-2">
      <DateRangeControl lang={ctx.lang} range={range} today={today} />
      <span className="inline-flex h-8 items-center gap-1 text-xs whitespace-nowrap text-subdued max-sm:order-last">
        <IconGlobe size={14} className="shrink-0" />
        <InfoTip label={t.accountZoneShort} trigger={t.accountZoneShort}>
          {t.accountZone} ({account.timeZone})
        </InfoTip>
      </span>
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

export async function PaypalAccountActivity({
  ctx,
  account,
  sp,
  range,
  today,
  selectable = false,
}: {
  ctx: StoreContext;
  account: PaypalAccountContext;
  sp: SP;
  range: ResolvedRange;
  today: string;
  /** Shopify-style row checkboxes (inside a SelectionProvider: the page's exports act on the ticked rows). */
  selectable?: boolean;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const sandbox = ctx.store.paypalSandbox ? <Badge tone="warning">{t.sandbox}</Badge> : undefined;
  const res = await getPaypalTransactions(account.id, range.from, range.to, account.timeZone);
  if (!res.ok) {
    return (
      <Card title={t.accountActivityTitle} action={sandbox} padded={false}>
        <div className="h-3" />
        <AccountActivityBar ctx={ctx} account={account} sp={sp} range={range} today={today} />
        <PaypalErrorBanner error={res.error} lang={ctx.lang} />
      </Card>
    );
  }
  const { rows, truncated, lastRefreshed, fetchedAt } = res.data;
  const events = pickMany(sp.event, EVENT_GROUPS);
  const filtered = events.length ? rows.filter((r) => events.includes(r.group)) : rows;
  const pages = Math.max(1, Math.ceil(filtered.length / PAYPAL_PAGE_SIZE));
  const page = Math.min(pageNumber(sp.page), pages);
  const pageRows = filtered.slice((page - 1) * PAYPAL_PAGE_SIZE, page * PAYPAL_PAGE_SIZE);
  const { owners, failed } = await accountOwners(account, pageRows, ordersSince(range.from));

  const path = `${ctx.base}/paypal/account`;
  const pageHref = (p: number) => hrefWith(path, sp, { page: p > 1 ? String(p) : null });

  return (
    <Card title={t.accountActivityTitle} action={sandbox} padded={false}>
      <p className="max-w-3xl px-4 pt-1 pb-3 text-xs text-subdued">
        {t.accountIntro}
        {account.shared ? ` ${fmt(t.accountStores, { stores: account.stores.map((s) => s.name).join(", ") })}` : ""} {t.accountZone}
      </p>
      <AccountActivityBar
        ctx={ctx}
        account={account}
        sp={sp}
        range={range}
        today={today}
        meta={
          <>
            <UpdatedAt at={fetchedAt} lang={ctx.lang} timeZone={account.timeZone} />
            <span aria-hidden>·</span>
            <InfoTip
              label={t.aboutData}
              align="end"
              trigger={lastRefreshed ? fmt(t.dataAsOf, { time: formatDateTime(lastRefreshed, account.timeZone, ctx.lang) }) : undefined}
            >
              {t.latency}
            </InfoTip>
          </>
        }
      />
      {truncated ? (
        <div className="p-3">
          <Banner tone="warning" title={fmt(t.truncated, { count: formatNumber(MAX_PAYPAL_ROWS, ctx.lang) })} />
        </div>
      ) : null}
      {failed.length ? (
        <div className="p-3">
          <Banner tone="warning" title={fmt(t.accountOwnersFailed, { stores: failed.join(", ") })} />
        </div>
      ) : null}
      {pageRows.length ? (
        <AccountTable rows={pageRows} ctx={ctx} timeZone={account.timeZone} owners={owners} selectable={selectable} />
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
  );
}

/**
 * Columns shown from these widths of the table itself up (container queries on the wrapper: with the sidebar, the
 * viewport says little about the room the table has — a 768px tablet leaves it ~480px, a phone ~358px).
 * Narrow tables keep the event and the net; what the hidden columns hold goes under them: the date, the order and
 * its store (or the invoice ID) and the name under the event, the balance, gross and fee under the net. The status
 * shows next to the event when it isn't "Completed" (nearly every row is), so it needs no column of its own.
 */
const COL = {
  gross: "hidden @md:table-cell",
  fee: "hidden @xl:table-cell",
  balance: "hidden @2xl:table-cell",
  /** the Date and "Order · Store" columns */
  wide: "hidden @min-[58rem]:table-cell",
  name: "hidden @min-[68rem]:table-cell",
} as const;

function AccountTable({
  rows,
  ctx,
  timeZone,
  owners,
  selectable,
}: {
  rows: PaypalTxn[];
  ctx: StoreContext;
  timeZone: string;
  owners: Map<string, AccountOwner>;
  selectable: boolean;
}) {
  const t = paypalMessages[ctx.lang];
  // the Date cell (first:pl-4) is hidden on narrow tables: the event is the first column then — unless the checkbox is
  const eventPad = selectable ? undefined : "@max-[58rem]:pl-4";
  return (
    <div className="@container">
      {selectable ? <SelectionRows ids={rows.map((r) => r.id)} /> : null}
      <Table>
        <thead>
          <tr>
            {selectable ? <SelectAllTh /> : null}
            <Th className={COL.wide}>{t.date}</Th>
            <Th className={eventPad}>{t.event}</Th>
            <Th className={COL.name}>{t.counterparty}</Th>
            <Th className={COL.wide}>
              <span title={t.accountStoreHint}>{t.accountOrderStore}</span>
            </Th>
            <Th align="right" className={COL.gross}>
              {t.gross}
            </Th>
            <Th align="right" className={COL.fee}>
              {t.fee}
            </Th>
            {/* the Balance cell (last:pr-4) is hidden on narrow tables: the net is the last column then */}
            <Th align="right" className="@max-2xl:pr-4">
              {t.net}
              <span className="block @2xl:hidden">
                <span title={t.balanceHint}>{t.balance}</span>
              </span>
            </Th>
            <Th align="right" className={COL.balance}>
              <span title={t.balanceHint}>{t.balance}</span>
            </Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const owner = r.invoiceId ? owners.get(r.invoiceId) : undefined;
            const when = formatDateTime(r.date, timeZone, ctx.lang);
            const orderHref = owner ? `/${ctx.lang}/s/${owner.storeId}/orders/${owner.order.id}` : "";
            const orderTitle = `${t.invoice}: ${r.invoiceId}\n${t.matchHint}`;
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
                    label={selectRowLabel(ctx.lang, `${eventLabel(r.code, r.group, ctx.lang)} · ${when} · ${formatMoney(r.net, r.currency, ctx.lang)}`)}
                    variant="cell"
                  />
                ) : null}
                <Td className={cx(COL.wide, "text-subdued")}>
                  <TxnWhen iso={r.date} timeZone={timeZone} lang={ctx.lang} />
                </Td>
                <Td wrap className={eventPad}>
                  <span className="flex flex-col leading-4">
                    <span className={cx("text-ink", r.group === "withdrawal" && "font-semibold")}>
                      <TxnLabel txn={r} lang={ctx.lang} />
                      {r.status && r.status !== "S" ? (
                        <span className="ml-1.5 inline-block align-middle">
                          <TxnStatusBadge status={r.status} lang={ctx.lang} />
                        </span>
                      ) : null}
                    </span>
                    <span className="hidden font-mono text-[11px] text-subdued @min-[58rem]:block" title={t.transactionId}>
                      {r.code} · {r.id}
                    </span>
                    {/* the hidden Date and "Order · Store" columns; the order link then stretches over the whole row */}
                    <span className="text-[11px] text-subdued @min-[58rem]:hidden">
                      {when}
                      {owner ? (
                        <>
                          {" · "}
                          <Link href={orderHref} className={cx("font-medium text-accent hover:underline", stretchedLink)} title={orderTitle}>
                            {owner.order.name}
                          </Link>
                          {` · ${owner.store}`}
                        </>
                      ) : r.invoiceId ? (
                        <>
                          {" · "}
                          <span className="font-mono [overflow-wrap:anywhere]" title={t.invoice}>
                            {r.invoiceId}
                          </span>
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
                <Td className={COL.name}>
                  <span className="block max-w-48 truncate" title={r.item ?? undefined}>
                    {r.name ?? "—"}
                  </span>
                </Td>
                <Td className={COL.wide}>
                  {owner ? (
                    <span className="flex flex-col leading-4">
                      <Link href={orderHref} className="font-medium text-accent hover:underline" title={orderTitle}>
                        {owner.order.name}
                      </Link>
                      <span className="max-w-40 truncate text-xs text-subdued">{owner.store}</span>
                    </span>
                  ) : r.invoiceId ? (
                    // no store's order: the bare invoice ID, cut short (the full one in the tooltip and the exports)
                    <span className="block max-w-32 truncate font-mono text-xs text-subdued" title={r.invoiceId}>
                      {r.invoiceId}
                    </span>
                  ) : (
                    <span className="font-mono text-xs text-subdued">—</span>
                  )}
                </Td>
                <Td align="right" className={COL.gross}>
                  <Money value={r.gross} currency={r.currency} lang={ctx.lang} />
                </Td>
                <Td align="right" className={COL.fee}>
                  <Money value={r.fee} currency={r.currency} lang={ctx.lang} muted />
                </Td>
                <Td align="right" className="@max-2xl:pr-4">
                  <Money value={r.net} currency={r.currency} lang={ctx.lang} strong />
                  {/* the balance first: the second line of this column's header names it */}
                  {r.balance == null ? null : (
                    <span className="block text-xs text-subdued @2xl:hidden">{formatMoney(r.balance, r.currency, ctx.lang)}</span>
                  )}
                  <NetParts txn={r} lang={ctx.lang} />
                </Td>
                <Td align="right" className={COL.balance}>
                  {r.balance == null ? <span className="text-faint">—</span> : <Money value={r.balance} currency={r.currency} lang={ctx.lang} />}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
    </div>
  );
}
