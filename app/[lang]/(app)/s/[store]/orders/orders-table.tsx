import Link from "next/link";
import { ClearFilters } from "@/components/client/filters";
import { listQueryString, orderHref } from "@/components/orders/back-link";
import { formatOrderDate } from "@/components/orders/format";
import { OrdersPagination } from "@/components/orders/pagination";
import { channelLabel, enumLabel, FulfillmentBadge, PaymentBadge, ReturnBadge } from "@/components/orders/status";
import { DataError } from "@/components/store-gate";
import { hrefWith } from "@/components/ui/nav";
import { Badge, cx, EmptyState, rowClass, Skeleton, SkeletonTable, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import { formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { ordersMessages, type OrdersMessages } from "@/lib/i18n/messages/orders";
import { ORDER_FILTER_PARAMS, type ListOrdersArgs, type OrderCount, type OrderRow, type OrdersPage } from "@/lib/shopify/orders";
import type { DataResult } from "@/lib/shopify/result";

type SearchParams = Record<string, string | string[] | undefined>;

/*
 * Layout follows the width of the list itself (container queries), not the viewport: the app sidebar takes
 * 240px from md up, so a 1024px tablet has a ~740px card and a 1440px desktop a ~1135px one.
 *   < 48rem   stacked list (order · total / customer · date / channel · delivery method · tags / status badges),
 *             like the Shopify admin on phones
 *   ≥ 48rem   table; the channel is a line under the date until the Channel column fits: from 70rem
 *             (a 1440px window), or from 80rem when the page also has a Tags column (~140px more)
 */
const LIST = "@3xl:hidden";
const TABLE = "hidden @3xl:block";
// full literals (Tailwind only generates classes it finds in the source)
const CHANNEL_COL = { plain: "hidden @min-[70rem]:table-cell", withTags: "hidden @min-[80rem]:table-cell" };
const CHANNEL_SUBLINE = { plain: "@min-[70rem]:hidden", withTags: "@min-[80rem]:hidden" };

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
  const itemsLabel = (n: number) => (n === 1 ? t.itemsCountOne : fmt(t.itemsCount, { count: formatNumber(n, lang) }));
  const dateLabel = (o: OrderRow) => formatOrderDate(o.createdAt, timeZone, lang, today, t);
  // A Tags column only when an order on this page has tags: an all-empty column only costs the room the
  // Channel column needs on a 1440px desktop.
  const hasTags = page.orders.some((o) => o.tags.length > 0);
  const channelCol = hasTags ? CHANNEL_COL.withTags : CHANNEL_COL.plain;
  const channelSubline = hasTags ? CHANNEL_SUBLINE.withTags : CHANNEL_SUBLINE.plain;

  return (
    <>
      <div className="@container">
        {page.orders.length ? (
          <ul aria-label={t.title} className={cx("divide-y divide-line", LIST)}>
            {page.orders.map((o) => {
              const canceled = o.cancelledAt != null;
              // the table's Channel, Delivery method and Tags columns, as one line that wraps (nothing cut off)
              const meta = [
                channelLabel(t, o.channel, o.sourceName),
                o.deliveryMethod,
                o.tags.length ? fmt(t.listTags, { tags: o.tags.join(", ") }) : null,
              ].filter(Boolean);
              return (
                <li key={o.id} className={cx("relative px-4 py-3 hover:bg-surface-hover", canceled && "text-subdued")}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="inline-flex min-w-0 items-center gap-1.5">
                      <OrderLink order={o} href={orderHref(base, o.id, listQs)} t={t} />
                      {o.test ? <Badge tone="info">{t.test}</Badge> : null}
                    </span>
                    <span className={cx("shrink-0 tnum", canceled ? "line-through" : "font-medium text-ink")}>
                      {formatMoney(o.total.amount, o.total.currencyCode, lang)}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-baseline justify-between gap-3 text-xs text-subdued">
                    <Customer order={o} hidden={customerHidden} t={t} className="min-w-0" />
                    <time dateTime={o.createdAt} className="shrink-0">
                      {dateLabel(o)}
                    </time>
                  </div>
                  {meta.length ? <p className="mt-0.5 text-xs break-words text-subdued">{meta.join(" · ")}</p> : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-1">
                    <PaymentBadge status={o.financialStatus} t={t} />
                    <FulfillmentBadge status={o.fulfillmentStatus} t={t} />
                    <ReturnBadge status={o.returnStatus} t={t} />
                    {o.deliveryStatus ? <Badge>{enumLabel(t, "del", o.deliveryStatus)}</Badge> : null}
                    <span className="ml-1 text-xs text-subdued tnum">{itemsLabel(o.itemCount)}</span>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className={TABLE}>
          <Table>
            <caption className="sr-only">{t.title}</caption>
            <thead>
              <tr>
                <Th>{t.colOrder}</Th>
                <Th>{t.colDate}</Th>
                <Th>{t.colCustomer}</Th>
                <Th className={channelCol}>{t.colChannel}</Th>
                <Th align="right">{t.colTotal}</Th>
                <Th>{t.colPayment}</Th>
                <Th>{t.colFulfillment}</Th>
                <Th>{t.colItems}</Th>
                {/* the long label ("Phương thức giao hàng") may take two lines of the 36px header instead of
                    setting the column's width: the values ("Shipping") are much shorter */}
                <Th>
                  <span className="block whitespace-normal text-balance">{t.colDeliveryMethod}</span>
                </Th>
                {hasTags ? <Th>{t.colTags}</Th> : null}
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
                        <OrderLink order={o} href={orderHref(base, o.id, listQs)} t={t} />
                        {o.test ? <Badge tone="info">{t.test}</Badge> : null}
                      </span>
                    </Td>
                    <Td className="text-subdued">
                      <time dateTime={o.createdAt} className="block">
                        {dateLabel(o)}
                      </time>
                      {/* the Channel column's value while that column is hidden (wraps rather than truncates: the
                          row's stretched link covers any title tooltip) */}
                      {channel ? <span className={cx("block max-w-36 text-xs whitespace-normal", channelSubline)}>{channel}</span> : null}
                    </Td>
                    <Td>
                      <Customer order={o} hidden={customerHidden} t={t} className="max-w-40" />
                    </Td>
                    <Td className={cx("text-subdued", channelCol)}>
                      <span className="block max-w-32 truncate" title={channel ?? undefined}>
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
                    <Td className="text-subdued tnum">{itemsLabel(o.itemCount)}</Td>
                    {/* delivery status sits under the method (its own column was mostly empty and pushed Tags off the card) */}
                    <Td className="text-subdued">
                      <span className="flex flex-col items-start gap-0.5">
                        {o.deliveryMethod ? (
                          <span className="block max-w-32 truncate" title={o.deliveryMethod}>
                            {o.deliveryMethod}
                          </span>
                        ) : null}
                        {o.deliveryStatus ? <Badge>{enumLabel(t, "del", o.deliveryStatus)}</Badge> : null}
                      </span>
                    </Td>
                    {hasTags ? (
                      <Td>
                        {o.tags.length ? (
                          <span className="block max-w-28 truncate text-subdued" title={o.tags.join(", ")}>
                            {o.tags.join(", ")}
                          </span>
                        ) : null}
                      </Td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      </div>
      {!page.orders.length ? <EmptyState title={c.noResults} /> : null}
      <OrdersPagination prevHref={prevHref} nextHref={nextHref} prevLabel={c.previous} nextLabel={c.next} count={count} lang={lang} />
    </>
  );
}

/** Order number; its ::after stretches over the whole row / list item (both are `relative`). */
function OrderLink({ order, href, t }: { order: OrderRow; href: string; t: OrdersMessages }) {
  const canceled = order.cancelledAt != null;
  return (
    <Link
      href={href}
      className={cx(
        "font-semibold focus-visible:outline-none",
        "focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-accent focus-visible:after:ring-inset",
        canceled ? "text-subdued line-through" : "text-ink",
        stretchedLink,
      )}
      aria-label={canceled ? `${order.name} (${t.canceled})` : undefined}
    >
      {order.name}
    </Link>
  );
}

function Customer({ order, hidden, t, className }: { order: OrderRow; hidden: boolean; t: OrdersMessages; className?: string }) {
  if (hidden && !order.customer) {
    return (
      <span className="text-faint" title={t.customerHidden}>
        —
      </span>
    );
  }
  if (order.customer) {
    return (
      <span className={cx("block truncate", className)} title={order.customer}>
        {order.customer}
      </span>
    );
  }
  return <span className="text-subdued">{t.noCustomer}</span>;
}

/** Suspense fallback shaped like what streams in: list rows on narrow cards, the table on wide ones. */
export function OrdersTableSkeleton() {
  return (
    <div className="@container">
      <div aria-busy="true" className={cx("divide-y divide-line", LIST)}>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-2 px-4 py-3">
            <div className="flex justify-between gap-3">
              <Skeleton className="h-3.5 w-20" />
              <Skeleton className="h-3.5 w-16" />
            </div>
            <div className="flex justify-between gap-3">
              <Skeleton className="h-2.5 w-28" />
              <Skeleton className="h-2.5 w-24" />
            </div>
            <Skeleton className="h-2.5 w-40" />
            <div className="flex gap-1">
              <Skeleton className="h-5 w-24 rounded-lg" />
              <Skeleton className="h-5 w-20 rounded-lg" />
            </div>
          </div>
        ))}
      </div>
      <div className={TABLE}>
        <SkeletonTable rows={12} cols={9} />
      </div>
    </div>
  );
}
