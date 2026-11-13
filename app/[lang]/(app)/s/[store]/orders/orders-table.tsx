import Link from "next/link";
import { ClearFilters } from "@/components/client/filters";
import { listQueryString, orderHref } from "@/components/orders/back-link";
import { formatOrderDate } from "@/components/orders/format";
import { OrdersPagination } from "@/components/orders/pagination";
import { channelLabel, enumLabel, FulfillmentBadge, PaymentBadge, ReturnBadge } from "@/components/orders/status";
import { DataError } from "@/components/store-gate";
import { hrefWith } from "@/components/ui/nav";
import { Badge, cx, EmptyState, rowClass, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import { formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { ordersMessages } from "@/lib/i18n/messages/orders";
import { ORDER_FILTER_PARAMS, type ListOrdersArgs, type OrderCount, type OrdersPage } from "@/lib/shopify/orders";
import type { DataResult } from "@/lib/shopify/result";

type SearchParams = Record<string, string | string[] | undefined>;

/**
 * Orders index table. `list` and `count` are promises started by the page in parallel (with the
 * metrics strip): the rows render as soon as the list arrives, the count streams into the footer.
 */
export async function OrdersTable({
  list,
  count,
  lang,
  timeZone,
  today,
  base,
  searchParams,
  args,
  filtered,
}: {
  list: Promise<DataResult<OrdersPage>>;
  count: Promise<DataResult<OrderCount>>;
  lang: Locale;
  timeZone: string;
  today: string;
  base: string;
  searchParams: SearchParams;
  args: ListOrdersArgs;
  filtered: boolean;
}) {
  const t = ordersMessages[lang];
  const c = common[lang];

  const res = await list;
  if (!res.ok) return <DataError error={res.error} lang={lang} />;
  const page = res.data;
  const paged = Boolean(args.after || args.before);

  if (!page.orders.length && !paged) {
    return filtered ? (
      <EmptyState
        title={t.emptyFilteredTitle}
        hint={t.emptyFilteredHint}
        action={<ClearFilters params={[...ORDER_FILTER_PARAMS]} label={t.clearAll} />}
      />
    ) : (
      <EmptyState title={t.emptyTitle} hint={t.emptyHint} />
    );
  }

  const path = `${base}/orders`;
  const listQs = listQueryString(searchParams);
  const hasPrev = page.pageInfo.hasPreviousPage || Boolean(args.after);
  const hasNext = page.pageInfo.hasNextPage || Boolean(args.before);
  const prevHref = hasPrev && page.pageInfo.startCursor ? hrefWith(path, searchParams, { before: page.pageInfo.startCursor, after: null }) : null;
  const nextHref = hasNext && page.pageInfo.endCursor ? hrefWith(path, searchParams, { after: page.pageInfo.endCursor, before: null }) : null;
  const customerHidden = !args.withCustomer || page.customerRedacted;

  return (
    <>
      <Table>
        <caption className="sr-only">{t.title}</caption>
        <thead>
          <tr>
            <Th>{t.colOrder}</Th>
            <Th>{t.colDate}</Th>
            <Th>{t.colCustomer}</Th>
            <Th>{t.colChannel}</Th>
            <Th align="right">{t.colTotal}</Th>
            <Th>{t.colPayment}</Th>
            <Th>{t.colFulfillment}</Th>
            <Th>{t.colItems}</Th>
            <Th>{t.colDeliveryStatus}</Th>
            <Th>{t.colDeliveryMethod}</Th>
            <Th>{t.colTags}</Th>
          </tr>
        </thead>
        <tbody>
          {page.orders.map((o) => {
            const canceled = o.cancelledAt != null;
            const channel = channelLabel(t, o.channel, o.sourceName);
            return (
              <tr key={o.id} className={cx(rowClass, canceled && "text-subdued")}>
                <Td>
                  <span className="inline-flex items-center gap-1.5">
                    <Link
                      href={orderHref(base, o.id, listQs)}
                      className={cx(
                        "font-semibold focus-visible:outline-none",
                        "focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset",
                        canceled ? "text-subdued line-through" : "text-ink",
                        stretchedLink,
                      )}
                      aria-label={canceled ? `${o.name} (${t.canceled})` : undefined}
                    >
                      {o.name}
                    </Link>
                    {o.test ? <Badge tone="info">{t.test}</Badge> : null}
                  </span>
                </Td>
                <Td className="text-subdued">
                  <time dateTime={o.createdAt}>{formatOrderDate(o.createdAt, timeZone, lang, today, t)}</time>
                </Td>
                <Td>
                  {customerHidden && !o.customer ? (
                    <span className="text-faint" title={t.customerHidden}>
                      —
                    </span>
                  ) : o.customer ? (
                    <span className="block max-w-52 truncate" title={o.customer}>
                      {o.customer}
                    </span>
                  ) : (
                    <span className="text-subdued">{t.noCustomer}</span>
                  )}
                </Td>
                <Td className="text-subdued">
                  <span className="block max-w-40 truncate" title={channel ?? undefined}>
                    {channel ?? "—"}
                  </span>
                </Td>
                <Td align="right" className={canceled ? "line-through" : undefined}>
                  {formatMoney(o.total.amount, o.total.currencyCode, lang)}
                </Td>
                <Td>
                  <PaymentBadge status={o.financialStatus} t={t} />
                </Td>
                <Td>
                  <span className="inline-flex items-center gap-1">
                    <FulfillmentBadge status={o.fulfillmentStatus} t={t} />
                    <ReturnBadge status={o.returnStatus} t={t} />
                  </span>
                </Td>
                <Td className="text-subdued tnum">
                  {o.itemCount === 1 ? t.itemsCountOne : fmt(t.itemsCount, { count: formatNumber(o.itemCount, lang) })}
                </Td>
                <Td className="text-subdued">{o.deliveryStatus ? enumLabel(t, "del", o.deliveryStatus) : ""}</Td>
                <Td className="text-subdued">
                  <span className="block max-w-44 truncate" title={o.deliveryMethod ?? undefined}>
                    {o.deliveryMethod ?? ""}
                  </span>
                </Td>
                <Td>
                  {o.tags.length ? (
                    <span className="block max-w-48 truncate text-subdued" title={o.tags.join(", ")}>
                      {o.tags.join(", ")}
                    </span>
                  ) : null}
                </Td>
              </tr>
            );
          })}
        </tbody>
      </Table>
      {!page.orders.length ? <EmptyState title={c.noResults} /> : null}
      <OrdersPagination prevHref={prevHref} nextHref={nextHref} prevLabel={c.previous} nextLabel={c.next} count={count} lang={lang} />
    </>
  );
}

