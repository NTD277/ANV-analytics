import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { UpdatedAt } from "@/components/client/updated-at";
import { shopifyAdminUrl } from "@/components/orders/admin-url";
import { backToListHref, productHref } from "@/components/orders/back-link";
import { channelLabel, DisputeBadge, enumLabel, FulfillmentBadge, PaymentBadge, ReturnBadge } from "@/components/orders/status";
import { DataError, StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { IconExternal } from "@/components/ui/icons";
import { Badge, Banner, Card, LinkButton, Page, Skeleton, SkeletonCard } from "@/components/ui/primitives";
import { StoreTimeZone } from "@/components/ui/time-zone";
import { formatDateTime } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { ordersMessages, type OrdersMessages } from "@/lib/i18n/messages/orders";
import { todayInZone } from "@/lib/date-range";
import { DISPUTES_SCOPE, getOpenDisputes, getOrder, getOrderDisputes, ORDER_NOT_FOUND, type OrderDispute } from "@/lib/shopify/orders";
import type { DataResult } from "@/lib/shopify/result";
import { hasScope } from "@/lib/shopify/status";
import { loadStoreContext } from "@/lib/store-context";
import {
  CustomerCard,
  DetailsCard,
  DisputeCard,
  DisputeDueLine,
  FulfillmentsCard,
  ItemsCard,
  NotesCard,
  PaymentCard,
  RiskCard,
  TagsCard,
  TransactionsCard,
} from "./order-cards";

/**
 * "#1234 · <store>". Same cached getOrder call (same args) as the page — 'use cache' shares the
 * in-flight request, so the title costs no extra Shopify call.
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/orders/[id]">): Promise<Metadata> {
  const { lang, store, id } = await params;
  const title = await storeTitle(
    lang,
    store,
    (l) => ordersMessages[l].orderTitle,
    async (ctx) => {
      if (!ctx.status.ok || !/^\d{1,20}$/.test(id)) return null;
      const res = await getOrder(ctx.storeId, id, ctx.status.features.customers, Boolean(ctx.status.features.products));
      return res.ok ? res.data.name : null;
    },
  );
  return { title };
}

/**
 * Order detail (like Shopify admin → Orders → #1001).
 *   /[lang]/s/[store]/orders/<numeric order id>?back=<urlencoded list query>
 * Unknown / malformed ids → notFound(). `back` restores the list's view, filters and page.
 * The header links to the same order in Shopify admin (fulfil, refund, answer a chargeback: this app only reads).
 * Disputes come from their own tolerant query (getOrderDisputes), streamed into a header badge and a card.
 */
export default function OrderPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/orders/[id]">) {
  return (
    <Suspense fallback={<OrderDetailSkeleton />}>
      <OrderView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function OrderView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/orders/[id]">, "params" | "searchParams">) {
  const { lang: rawLang, store, id } = await params;
  const sp = await searchParams;
  const ctx = await loadStoreContext(rawLang, store);
  const { lang } = ctx;
  const t = ordersMessages[lang];
  const c = common[lang];
  const status = ctx.status;
  if (!status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;
  if (!/^\d{1,20}$/.test(id)) notFound();

  const backHref = backToListHref(ctx.base, sp.back);
  const adminUrl = shopifyAdminUrl(ctx.store.domain, `orders/${id}`);
  const actions = (
    <>
      <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
      <LinkButton href={adminUrl} target="_blank" rel="noopener noreferrer" variant="primary">
        {t.openInAdmin}
        <IconExternal size={14} />
      </LinkButton>
    </>
  );

  // in parallel with the order; a failure only hides the dispute badge and card
  const withDisputesScope = hasScope(status.scopes, DISPUTES_SCOPE);
  const disputes = getOrderDisputes(ctx.storeId, id, withDisputesScope).catch(
    (e: unknown): DataResult<OrderDispute[]> => ({ ok: false, error: { code: "http_error", message: e instanceof Error ? e.message : String(e) } }),
  );
  const res = await getOrder(ctx.storeId, id, status.features.customers, Boolean(status.features.products));
  if (!res.ok) {
    if (res.error.code === ORDER_NOT_FOUND) notFound();
    return (
      <Page title={t.title} backHref={backHref} actions={actions}>
        <Card padded={false}>
          <DataError error={res.error} lang={lang} storeId={ctx.storeId} />
        </Card>
      </Page>
    );
  }
  const order = res.data;

  // line items open the (read-only) product page, which comes back here
  const cardCtx = { t, lang, tz: ctx.timeZone, productHref: (productId: string) => productHref(ctx.base, productId, id, sp.back) };
  const channel = channelLabel(t, order.channel, order.sourceName);

  return (
    <Page
      title={order.name}
      backHref={backHref}
      actions={actions}
      subtitle={
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <PaymentBadge status={order.financialStatus} t={t} />
          <Suspense fallback={null}>
            <DisputeHeaderBadge disputes={disputes} t={t} />
          </Suspense>
          <FulfillmentBadge status={order.fulfillmentStatus} t={t} />
          <ReturnBadge status={order.returnStatus} t={t} />
          {order.cancelledAt ? <Badge tone="critical">{t.canceled}</Badge> : null}
          {order.closed && !order.cancelledAt ? <Badge>{t.archived}</Badge> : null}
          {order.test ? <Badge tone="info">{t.test}</Badge> : null}
          <span className="text-subdued">
            <time dateTime={order.createdAt}>{formatDateTime(order.createdAt, ctx.timeZone, lang)}</time>
            {channel ? ` ${fmt(t.fromChannel, { channel })}` : null}
          </span>
          <StoreTimeZone timeZone={ctx.timeZone} lang={lang} at={order.createdAt} />
          {/* how old this read of the order is (cache fill), next to Refresh */}
          <UpdatedAt at={order.fetchedAt} lang={lang} timeZone={ctx.timeZone} className="text-xs" />
        </div>
      }
    >
      {order.cancelledAt ? (
        <Banner tone="warning" title={t.canceledBannerTitle}>
          {fmt(t.canceledBannerBody, {
            date: formatDateTime(order.cancelledAt, ctx.timeZone, lang),
            reason: enumLabel(t, "cancel", order.cancelReason),
          })}
        </Banner>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <ItemsCard order={order} ctx={cardCtx} />
          <FulfillmentsCard order={order} ctx={cardCtx} />
          <Suspense fallback={null}>
            <DisputeSection
              disputes={disputes}
              ctx={cardCtx}
              adminUrl={adminUrl}
              due={{ storeId: ctx.storeId, orderId: id, withScope: withDisputesScope, today: todayInZone(ctx.timeZone, new Date()) }}
            />
          </Suspense>
          <PaymentCard order={order} ctx={cardCtx} />
          <TransactionsCard order={order} ctx={cardCtx} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <NotesCard order={order} ctx={cardCtx} />
          <CustomerCard order={order} ctx={cardCtx} customersScope={status.features.customers} />
          <TagsCard order={order} ctx={cardCtx} />
          <DetailsCard order={order} ctx={cardCtx} />
          <RiskCard order={order} ctx={cardCtx} />
          {order.closedAt && !order.cancelledAt ? (
            <p className="px-1 text-xs text-subdued">{fmt(t.archivedOn, { date: formatDateTime(order.closedAt, ctx.timeZone, lang) })}</p>
          ) : null}
        </div>
      </div>
    </Page>
  );
}

/** The most urgent dispute as a badge next to the payment status ("Tranh chấp: Cần phản hồi"); nothing without one. */
async function DisputeHeaderBadge({ disputes, t }: { disputes: Promise<DataResult<OrderDispute[]>>; t: OrdersMessages }) {
  const res = await disputes;
  return res.ok && res.data.length ? <DisputeBadge status={res.data[0].status} t={t} /> : null;
}

/**
 * The dispute card, as soon as the order's disputes are known. A dispute that needs a response also gets its deadline
 * ("Hạn phản hồi: …", the admin banner's date) from the store's open disputes — the list's cached read, so usually no
 * extra request — streamed into the card on its own, so a slow read never holds the card back. Without the disputes
 * scope, or if that read fails, the card has no date.
 */
async function DisputeSection({
  disputes,
  ctx,
  adminUrl,
  due,
}: {
  disputes: Promise<DataResult<OrderDispute[]>>;
  ctx: Parameters<typeof DisputeCard>[0]["ctx"];
  adminUrl: string;
  due: { storeId: string; orderId: string; withScope: boolean; today: string };
}) {
  const res = await disputes;
  if (!res.ok) return null;
  const line =
    due.withScope && res.data.some((d) => d.status === "NEEDS_RESPONSE") ? (
      <Suspense fallback={null}>
        <DisputeDue {...due} ctx={ctx} />
      </Suspense>
    ) : null;
  return <DisputeCard disputes={res.data} ctx={ctx} adminUrl={adminUrl} due={line} />;
}

async function DisputeDue({ storeId, orderId, today, ctx }: { storeId: string; orderId: string; today: string; ctx: Parameters<typeof DisputeCard>[0]["ctx"] }) {
  const open = await getOpenDisputes(storeId, true).catch(() => null);
  const iso = open?.ok ? open.data.dueBy?.[orderId] : undefined;
  return iso ? <DisputeDueLine iso={iso} ctx={ctx} today={today} /> : null;
}

function OrderDetailSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6" aria-busy="true">
      <div className="mb-4 flex items-center gap-3">
        <Skeleton className="size-7 rounded-lg" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-3 w-64" />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <SkeletonCard height={160} />
          <SkeletonCard height={120} />
          <SkeletonCard height={200} />
        </div>
        <div className="flex flex-col gap-4">
          <SkeletonCard height={60} />
          <SkeletonCard height={220} />
          <SkeletonCard height={60} />
        </div>
      </div>
    </div>
  );
}
