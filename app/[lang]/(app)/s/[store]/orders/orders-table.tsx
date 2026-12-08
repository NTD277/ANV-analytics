import Link from "next/link";
import { ClearFilters } from "@/components/client/filters";
import { RowCheckbox, SelectAllControl, SelectAllTh, SelectionRows } from "@/components/client/selection";
import { selectRowLabel, tickedRowClass } from "@/components/selection-labels";
import { listQueryString, orderHref } from "@/components/orders/back-link";
import { dueParts, formatOrderDate } from "@/components/orders/format";
import { OrdersPagination } from "@/components/orders/pagination";
import { channelLabel, DisputeBadge, enumLabel, FulfillmentBadge, PaymentBadge, ReturnBadge } from "@/components/orders/status";
import { DataError, RetryFailed } from "@/components/store-gate";
import { BadCursor } from "@/components/ui/bad-cursor";
import { cursorPageHrefs, hrefWith, numberPageHrefs } from "@/components/ui/nav";
import { Badge, Banner, cx, EmptyState, rowClass, Skeleton, SkeletonTable, stretchedLink, Table, Td, Th } from "@/components/ui/primitives";
import { diffDays, todayInZone } from "@/lib/date-range";
import { formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { ordersMessages, type OrdersMessages } from "@/lib/i18n/messages/orders";
import {
  ORDER_FILTER_PARAMS,
  ORDERS_PAGE_SIZE,
  STALE_UNFULFILLED_DAYS,
  type ListOrdersArgs,
  type OpenDisputes,
  type OpenDisputeStatus,
  type OrderCount,
  type OrderRow,
  type OrdersPage,
} from "@/lib/shopify/orders";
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

/** How long the rows wait for the dispute badges once the list is there; after that they render without them. */
const DISPUTE_FLAGS_WAIT_MS = 1500;

/**
 * Orders index table. `list`, `count` and `disputes` are promises started by the page in parallel (with the
 * metrics strip): the rows render as soon as the list arrives, the count streams into the footer, and the open
 * disputes (a separate, tolerant query) add their badges if they are there in time.
 */
export async function OrdersTable({
  list,
  count,
  disputes,
  storeId,
  lang,
  timeZone,
  today,
  base,
  searchParams,
  args,
  filtered,
  selectable = false,
}: {
  list: Promise<DataResult<OrdersPage>>;
  count: Promise<DataResult<OrderCount>>;
  /** Every open dispute of the store (getOpenDisputes); a failure only means no dispute badges. */
  disputes?: Promise<DataResult<OpenDisputes>>;
  storeId?: string;
  lang: Locale;
  timeZone: string;
  today: string;
  base: string;
  searchParams: SearchParams;
  /** The page's cursor + customer flag (the search and sort went into `list`; a number-paged list has no cursor). */
  args: Pick<ListOrdersArgs, "after" | "before" | "withCustomer">;
  filtered: boolean;
  /** Shopify-style row checkboxes (inside a SelectionProvider: the page's exports act on the ticked orders). */
  selectable?: boolean;
}) {
  const t = ordersMessages[lang];
  const c = common[lang];
  const path = `${base}/orders`;
  const cursorPaged = Boolean(args.after || args.before);

  const res = await list;
  if (!res.ok) {
    // a hand-edited or truncated ?after= / ?before= link: say so in words and offer page 1, not Shopify's raw text
    if (cursorPaged && /cursor/i.test(res.error.message)) return <BadCursor href={hrefWith(path, searchParams, { after: null, before: null })} t={t} />;
    return <DataError error={res.error} lang={lang} storeId={storeId} />;
  }
  const page = res.data;
  // paged by number (the due sort: `?p=`) or by cursor
  const offset = page.offsetPage ?? null;
  const paged = offset != null ? offset > 1 : cursorPaged;
  const flags = disputes ? await within(disputes, DISPUTE_FLAGS_WAIT_MS) : null;
  const disputeOf = (o: OrderRow): OpenDisputeStatus | undefined => (flags?.ok ? flags.data.byOrder[o.id] : undefined);
  // the response deadline of a dispute that needs a response (known with the disputes scope)
  const dueOf = (o: OrderRow): string | undefined => (flags?.ok && disputeOf(o) === "NEEDS_RESPONSE" ? flags.data.dueBy?.[o.id] : undefined);
  const due = (o: OrderRow) => <DueChip iso={dueOf(o)} timeZone={timeZone} today={today} lang={lang} t={t} />;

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

  const listQs = listQueryString(searchParams);
  const hasPrev = page.pageInfo.hasPreviousPage || Boolean(args.after);
  const hasNext = page.pageInfo.hasNextPage || Boolean(args.before);
  // the links carry the page number (`p`): the footer says "51–100", and previous from page 2 is the plain list URL
  const { prevHref, nextHref, page: pageNo } =
    offset != null
      ? numberPageHrefs(path, searchParams, offset, page.pageInfo.hasNextPage)
      : cursorPageHrefs(path, searchParams, {
          hasNextPage: hasNext,
          hasPreviousPage: hasPrev,
          startCursor: page.pageInfo.startCursor,
          endCursor: page.pageInfo.endCursor,
        });
  const customerHidden = !args.withCustomer || page.customerRedacted;
  const itemsLabel = (n: number) => (n === 1 ? t.itemsCountOne : fmt(t.itemsCount, { count: formatNumber(n, lang) }));
  const dateLabel = (o: OrderRow) => formatOrderDate(o.createdAt, timeZone, lang, today, t);
  const waiting = (o: OrderRow) => waitingDays(o, timeZone, today);
  // A Tags column only when an order on this page has tags: an all-empty column only costs the room the
  // Channel column needs on a 1440px desktop.
  const hasTags = page.orders.some((o) => o.tags.length > 0);
  const channelCol = hasTags ? CHANNEL_COL.withTags : CHANNEL_COL.plain;
  const channelSubline = hasTags ? CHANNEL_SUBLINE.withTags : CHANNEL_SUBLINE.plain;

  return (
    <>
      {/* the due sort without due dates this time: say the order is newest first, with Try again (re-reads them) */}
      {page.dueUnknown ? (
        <div className="border-b border-line p-3">
          <Banner tone="warning" title={t.dueSortUnknown}>
            <RetryFailed error={{ code: "due_dates_unavailable" }} lang={lang} storeId={storeId} />
          </Banner>
        </div>
      ) : null}
      <div className="@container">
        {selectable && page.orders.length ? <SelectionRows ids={page.orders.map((o) => o.id)} /> : null}
        {page.orders.length ? (
          <div className={LIST}>
            {/* the stacked list's header row: the select-all checkbox (the selection bar covers this row) */}
            {selectable ? (
              <div className="relative flex h-9 items-center gap-3 border-b border-line bg-surface-muted px-4 text-xs font-medium whitespace-nowrap text-subdued">
                <SelectAllControl />
                <span>{t.colOrder}</span>
                <span className="ml-auto">{t.colTotal}</span>
              </div>
            ) : null}
            <ul aria-label={t.title} className="divide-y divide-line">
              {page.orders.map((o) => {
                const canceled = o.cancelledAt != null;
                // the table's Channel, Delivery method and Tags columns, as one line that wraps (nothing cut off)
                const meta = [
                  channelLabel(t, o.channel, o.sourceName),
                  o.deliveryMethod,
                  o.tags.length ? fmt(t.listTags, { tags: o.tags.join(", ") }) : null,
                ].filter(Boolean);
                return (
                  <li
                    key={o.id}
                    className={cx(
                      "relative px-4 py-3 hover:bg-surface-hover",
                      selectable && cx("flex gap-3", tickedRowClass),
                      canceled && "text-subdued",
                    )}
                  >
                    {selectable ? <RowCheckbox id={o.id} label={selectRowLabel(lang, o.name)} variant="inline" /> : null}
                    <div className={selectable ? "min-w-0 flex-1" : undefined}>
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
                        <DisputeFlag status={disputeOf(o)} t={t} />
                        {due(o)}
                        <FulfillmentBadge status={o.fulfillmentStatus} t={t} />
                        <AgeChip days={waiting(o)} t={t} lang={lang} />
                        <ReturnBadge status={o.returnStatus} t={t} />
                        {o.deliveryStatus ? <Badge>{enumLabel(t, "del", o.deliveryStatus)}</Badge> : null}
                        <span className="ml-1 text-xs text-subdued tnum">{itemsLabel(o.itemCount)}</span>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
        <div className={TABLE}>
          <Table>
            <caption className="sr-only">{t.title}</caption>
            <thead>
              <tr>
                {selectable ? <SelectAllTh /> : null}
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
                  <tr key={o.id} className={cx(rowClass, selectable && tickedRowClass, canceled && "text-subdued")}>
                    {selectable ? <RowCheckbox id={o.id} label={selectRowLabel(lang, o.name)} variant="cell" /> : null}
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
                      {waiting(o) != null ? (
                        <span className="mt-0.5 block">
                          <AgeChip days={waiting(o)} t={t} lang={lang} />
                        </span>
                      ) : null}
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
                      <span className="flex flex-col items-start gap-0.5">
                        <PaymentBadge status={o.financialStatus} t={t} />
                        <DisputeFlag status={disputeOf(o)} t={t} />
                        {due(o)}
                      </span>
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
      <OrdersPagination
        prevHref={prevHref}
        nextHref={nextHref}
        prevLabel={c.previous}
        nextLabel={c.next}
        count={count}
        lang={lang}
        page={pageNo}
        pageSize={ORDERS_PAGE_SIZE}
        rows={page.orders.length}
      />
    </>
  );
}

/** A side result that may come late: itself when it settles within `ms`, else null (the caller renders without it). */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}

function DisputeFlag({ status, t }: { status: OpenDisputeStatus | undefined; t: OrdersMessages }) {
  return status ? <DisputeBadge status={status} t={t} /> : null;
}

/**
 * "Hạn 17 thg 12" under a dispute that needs a response: red from 2 days before (today, tomorrow, the day after),
 * amber within the week, grey before. Screen readers get the whole deadline (date, time, days left).
 */
function DueChip({ iso, timeZone, today, lang, t }: { iso: string | undefined; timeZone: string; today: string; lang: Locale; t: OrdersMessages }) {
  if (!iso) return null;
  const d = dueParts(iso, timeZone, lang, today, t);
  return (
    <Badge tone={d.days <= 2 ? "critical" : d.days <= 6 ? "warning" : "neutral"}>
      <span aria-hidden>{d.short}</span>
      <span className="sr-only">{d.full}</span>
    </Badge>
  );
}

/** Fulfillment statuses of an order still waiting to ship (what the Unfulfilled tab lists; on hold included). */
const AWAITING_FULFILLMENT = new Set(["UNFULFILLED", "PARTIALLY_FULFILLED", "ON_HOLD"]);

/**
 * Shop-local calendar days a paid, open order has been waiting for fulfillment (null when it isn't waiting, or was
 * placed today). Same rule as getStaleUnfulfilled, the Unfulfilled tab's banner.
 */
function waitingDays(o: OrderRow, timeZone: string, today: string): number | null {
  if (o.cancelledAt || o.closed || o.financialStatus !== "PAID" || !AWAITING_FULFILLMENT.has(o.fulfillmentStatus)) return null;
  const days = diffDays(todayInZone(timeZone, new Date(o.createdAt)), today);
  return days >= 1 ? days : null;
}

/** "12 ngày" for a paid order that hasn't shipped: grey, amber from STALE_UNFULFILLED_DAYS days, red from a week. */
function AgeChip({ days, t, lang }: { days: number | null; t: OrdersMessages; lang: Locale }) {
  if (days == null) return null;
  return (
    <Badge tone={days >= 7 ? "critical" : days >= STALE_UNFULFILLED_DAYS ? "warning" : "neutral"}>
      {days === 1 ? t.ageDaysOne : fmt(t.ageDays, { count: formatNumber(days, lang) })}
      <span className="sr-only"> {t.ageUnfulfilled}</span>
    </Badge>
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
