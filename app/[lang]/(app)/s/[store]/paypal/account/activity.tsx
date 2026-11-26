import Link from "next/link";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { pageNumber, pickMany, type SP } from "@/components/payouts/params";
import { Money, PaypalErrorBanner } from "@/components/payouts/ui";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, cx, EmptyState, Table, Td, Th } from "@/components/ui/primitives";
import type { ResolvedRange } from "@/lib/date-range";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { accountOwners, type AccountOwner, type PaypalAccountContext } from "@/lib/paypal/account";
import { ordersSince } from "@/lib/paypal/attribution";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { PAYPAL_PAGE_SIZE } from "@/lib/paypal/export";
import { getPaypalTransactions, MAX_PAYPAL_ROWS, type PaypalTxn } from "@/lib/paypal/reporting";
import type { StoreContext } from "@/lib/store-context";
import { NetParts, TxnLabel, TxnStatusBadge, TxnWhen } from "../account-section";

/** The PayPal account page's table: every transaction of the account, with its store and the balance after it. */

export async function PaypalAccountActivity({
  ctx,
  account,
  sp,
  range,
}: {
  ctx: StoreContext;
  account: PaypalAccountContext;
  sp: SP;
  range: ResolvedRange;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const sandbox = ctx.store.paypalSandbox ? <Badge tone="warning">{t.sandbox}</Badge> : undefined;
  const res = await getPaypalTransactions(account.id, range.from, range.to, account.timeZone);
  if (!res.ok) {
    return (
      <Card title={t.accountActivityTitle} action={sandbox} padded={false}>
        <PaypalErrorBanner error={res.error} lang={ctx.lang} />
      </Card>
    );
  }
  const { rows, truncated, lastRefreshed } = res.data;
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
      <div className="flex flex-wrap items-center gap-2 border-y border-line p-2">
        <FilterPill
          label={t.filterEvent}
          param="event"
          options={EVENT_GROUPS.map((g) => ({ value: g, label: t[`ev_${g}`] }))}
          selected={events}
          clearLabel={c.clear}
        />
        {events.length ? <ClearFilters params={["event"]} label={c.clearAll} /> : null}
        <span className="ml-auto px-1 text-xs text-subdued">
          {t.latency}
          {lastRefreshed ? ` · ${fmt(t.asOf, { time: formatDateTime(lastRefreshed, account.timeZone, ctx.lang) })}` : ""}
        </span>
      </div>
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
        <AccountTable rows={pageRows} ctx={ctx} timeZone={account.timeZone} owners={owners} />
      ) : events.length ? (
        <EmptyState title={c.noResults} hint={c.noResultsHint} />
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
}: {
  rows: PaypalTxn[];
  ctx: StoreContext;
  timeZone: string;
  owners: Map<string, AccountOwner>;
}) {
  const t = paypalMessages[ctx.lang];
  return (
    <div className="@container">
      <Table>
        <thead>
          <tr>
            <Th className={COL.wide}>{t.date}</Th>
            {/* the Date cell (first:pl-4) is hidden on narrow tables: the event is the first column then */}
            <Th className="@max-[58rem]:pl-4">{t.event}</Th>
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
                className={cx("hover:bg-surface-hover [&:last-child>td]:border-b-0", r.group === "withdrawal" && "bg-badge-info/40")}
              >
                <Td className={cx(COL.wide, "text-subdued")}>
                  <TxnWhen iso={r.date} timeZone={timeZone} lang={ctx.lang} />
                </Td>
                <Td wrap className="@max-[58rem]:pl-4">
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
                    {/* the hidden Date and "Order · Store" columns */}
                    <span className="text-[11px] text-subdued @min-[58rem]:hidden">
                      {when}
                      {owner ? (
                        <>
                          {" · "}
                          <Link href={orderHref} className="font-medium text-accent hover:underline" title={orderTitle}>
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
