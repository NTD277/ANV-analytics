import Link from "next/link";
import type { ReactNode } from "react";
import { dueParts, gatewayLabel } from "@/components/orders/format";
import { channelLabel, DisputeBadge, enumLabel, PaymentBadge, RiskBadge, TransactionStatusBadge } from "@/components/orders/status";
import { IconExternal, IconOrders } from "@/components/ui/icons";
import { Badge, Card, cx, LinkButton, Table, Td, Th } from "@/components/ui/primitives";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import type { OrdersMessages } from "@/lib/i18n/messages/orders";
import type { Address, Money, OrderDetail, OrderDispute, OrderTransaction } from "@/lib/shopify/orders";

/** Order detail cards (server components). Every customer field is null-safe (PCD redaction / guest / POS). */

type Ctx = { t: OrdersMessages; lang: Locale; tz: string; productHref?: (productId: string) => string };

const isHttpUrl = (u: string | null | undefined): u is string => Boolean(u && /^https?:\/\//i.test(u));
const nonZero = (m: Money | null): m is Money => m != null && Number(m.amount) !== 0;
const money = (m: Money, lang: Locale, sign?: "negative") =>
  formatMoney(sign === "negative" ? -Math.abs(Number(m.amount)) : m.amount, m.currencyCode, lang);

/* ------------------------------------------------------------------ items */

export function ItemsCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t, lang, productHref } = ctx;
  return (
    <Card title={t.itemsCard} padded={false}>
      {/*
        Rows are a grid sized by the card's own width (it is 2/3 of the page from lg, and the app sidebar
        narrows it further): below 32rem  thumb | title, variant, SKU | line total  with "price × qty" under
        the title; from 32rem one line  thumb | title | price × qty | total.
      */}
      <ul className="@container divide-y divide-line px-4 pb-1">
        {order.lineItems.map((li) => {
          const discounted = Number(li.discountedUnitPrice.amount) < Number(li.originalUnitPrice.amount);
          const removed = li.currentQuantity < li.quantity;
          // the read-only product page; a deleted product (or no read_products) has no link
          const href = li.productId && productHref ? productHref(li.productId) : null;
          return (
            <li
              key={li.id}
              className="grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 py-3 @lg:grid-cols-[2.5rem_minmax(0,1fr)_auto_6rem]"
            >
              {href ? (
                <Link href={href} tabIndex={-1} aria-hidden className="row-span-2 rounded-lg hover:opacity-80 @lg:row-span-1">
                  <Thumb src={li.image?.url} alt={li.image?.altText || li.title} />
                </Link>
              ) : (
                <div className="row-span-2 @lg:row-span-1">
                  <Thumb src={li.image?.url} alt={li.image?.altText || li.title} />
                </div>
              )}
              <div className="min-w-0 break-words">
                {href ? (
                  <Link href={href} className="font-medium text-accent hover:underline" title={t.viewProduct}>
                    {li.title}
                  </Link>
                ) : (
                  <p className="font-medium text-ink">{li.title}</p>
                )}
                {li.variantTitle ? (
                  <p className="mt-0.5">
                    <Badge>{li.variantTitle}</Badge>
                  </p>
                ) : null}
                {li.sku ? <p className="mt-0.5 text-xs text-subdued">{fmt(t.sku, { sku: li.sku })}</p> : null}
              </div>
              <div className="col-start-2 row-start-2 text-xs text-subdued tnum @lg:col-start-3 @lg:row-start-1 @lg:text-right @lg:text-[13px] @lg:leading-5 @lg:whitespace-nowrap">
                {discounted ? <s className="mr-1 text-faint">{money(li.originalUnitPrice, lang)}</s> : null}
                {money(li.discountedUnitPrice, lang)} ×{" "}
                {removed ? (
                  <>
                    <s className="text-faint">{li.quantity}</s> {li.currentQuantity}
                  </>
                ) : (
                  li.quantity
                )}
              </div>
              <div className="col-start-3 row-start-1 text-right whitespace-nowrap text-ink tnum @lg:col-start-4">{money(li.total, lang)}</div>
            </li>
          );
        })}
      </ul>
      {order.moreLineItems ? <p className="px-4 pb-3 text-xs text-subdued">{fmt(t.moreItems, { count: 50 })}</p> : null}
    </Card>
  );
}

function Thumb({ src, alt }: { src?: string | null; alt: string }) {
  if (!isHttpUrl(src)) {
    return (
      <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-lg border border-line bg-surface-muted text-faint">
        <IconOrders size={18} />
      </span>
    );
  }
  // next/image isn't configured for the Shopify CDN; the URL is already resized (maxWidth/maxHeight 80).
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} width={40} height={40} loading="lazy" decoding="async" className="size-10 shrink-0 rounded-lg border border-line object-cover" />;
}

/* ------------------------------------------------------------------ fulfillments */

export function FulfillmentsCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t, lang, tz } = ctx;
  return (
    <Card title={t.fulfillmentsCard}>
      {order.shippingTitle ? (
        <p className="mb-3 text-subdued">
          {t.deliveryMethod}: <span className="text-ink">{order.shippingTitle}</span>
        </p>
      ) : null}
      {order.fulfillments.length ? (
        <ul className="flex flex-col gap-3">
          {order.fulfillments.map((f) => (
            <li key={f.id} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-semibold text-ink">{f.name}</p>
                {f.displayStatus ? (
                  <Badge tone={f.displayStatus === "DELIVERED" || f.displayStatus === "PICKED_UP" ? "success" : f.displayStatus === "CANCELED" || f.displayStatus === "FAILURE" ? "critical" : f.displayStatus === "DELAYED" || f.displayStatus === "ATTEMPTED_DELIVERY" ? "warning" : "info"}>
                    {enumLabel(t, "del", f.displayStatus)}
                  </Badge>
                ) : null}
              </div>
              <p className="mt-1 text-xs text-subdued">
                {formatDateTime(f.createdAt, tz, lang)} · {fmt(t.fulfillmentItems, { count: formatNumber(f.totalQuantity, lang) })}
                {f.deliveredAt ? ` · ${fmt(t.deliveredOn, { date: formatDate(f.deliveredAt, tz, lang) })}` : null}
                {!f.deliveredAt && f.estimatedDeliveryAt ? ` · ${fmt(t.estimatedDelivery, { date: formatDate(f.estimatedDeliveryAt, tz, lang) })}` : null}
              </p>
              {f.trackingInfo.length ? (
                <ul className="mt-2 flex flex-col gap-1">
                  {f.trackingInfo.map((ti, i) => (
                    <li key={`${ti.number}-${i}`} className="text-[13px]">
                      <span className="text-subdued">{ti.company ?? t.tracking}: </span>
                      {isHttpUrl(ti.url) ? (
                        <a href={ti.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-accent hover:underline">
                          {ti.number ?? ti.url}
                          <IconExternal size={12} />
                        </a>
                      ) : (
                        <span className="font-medium text-ink">{ti.number ?? "—"}</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : f.status !== "CANCELLED" && order.shippingTitle ? (
                <p className="mt-2 text-xs text-subdued">{t.trackingNone}</p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-subdued">{t.noFulfillments}</p>
      )}
    </Card>
  );
}

/* ------------------------------------------------------------------ payment summary */

function Row({ label, detail, value, strong, muted }: { label: ReactNode; detail?: ReactNode; value: ReactNode; strong?: boolean; muted?: boolean }) {
  return (
    <div className={cx("grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 py-1 sm:grid-cols-[10rem_minmax(0,1fr)_auto]", strong && "font-semibold text-ink", muted && "text-subdued")}>
      <span>{label}</span>
      <span className="hidden truncate text-subdued sm:block">{detail}</span>
      <span className="text-right tnum">{value}</span>
    </div>
  );
}

/**
 * Shopify's `currentSubtotalPriceSet` is AFTER discounts (verified on real orders: $104.89 of items with a
 * −$22.85 code → subtotal 82.04, total 87.03 = 82.04 + 4.99 shipping). The card lists the discount on its own
 * row, so the Subtotal row shows the amount before discounts (like the admin) and the rows add up to Total.
 */
function subtotalBeforeDiscounts(order: OrderDetail): Money | null {
  const { subtotal, discounts } = order;
  if (!subtotal) return null;
  if (!nonZero(discounts) || discounts.currencyCode !== subtotal.currencyCode) return subtotal;
  return { amount: String(Number(subtotal.amount) + Math.abs(Number(discounts.amount))), currencyCode: subtotal.currencyCode };
}

export function PaymentCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t, lang } = ctx;
  const showPresentment = order.presentmentTotal.currencyCode !== order.total.currencyCode;
  const subtotal = subtotalBeforeDiscounts(order);
  return (
    <Card title={t.paymentCard} action={<PaymentBadge status={order.financialStatus} t={t} />}>
      <div className="flex flex-col">
        {subtotal ? (
          <Row label={t.subtotal} detail={fmt(t.subtotalItems, { count: formatNumber(order.itemCount, lang) })} value={money(subtotal, lang)} />
        ) : null}
        {nonZero(order.discounts) ? <Row label={t.discount} detail={order.discountCodes.join(", ")} value={money(order.discounts, lang, "negative")} /> : null}
        {order.shipping && (nonZero(order.shipping) || order.shippingTitle) ? (
          <Row label={t.shipping} detail={order.shippingTitle} value={money(order.shipping, lang)} />
        ) : null}
        {order.tax ? <Row label={order.taxesIncluded ? t.taxesIncluded : t.taxes} value={money(order.tax, lang)} /> : null}
        {nonZero(order.duties) ? <Row label={t.duties} value={money(order.duties, lang)} /> : null}
        {nonZero(order.fees) ? <Row label={t.fees} value={money(order.fees, lang)} /> : null}
        <Row label={t.total} value={money(order.total, lang)} strong />
        {showPresentment ? (
          <p className="pb-1 text-xs text-subdued">
            {fmt(t.presentmentNote, {
              currency: order.presentmentTotal.currencyCode,
              amount: money(order.presentmentTotal, lang),
            })}
          </p>
        ) : null}
        <div className="my-2 border-t border-line" />
        {order.received ? <Row label={t.paidByCustomer} value={money(order.received, lang)} /> : null}
        {nonZero(order.refunded) ? <Row label={t.refunded} value={money(order.refunded, lang, "negative")} /> : null}
        {order.netPayment ? <Row label={t.netPayment} value={money(order.netPayment, lang)} strong /> : null}
        {nonZero(order.outstanding) ? <Row label={t.balance} value={money(order.outstanding, lang)} muted /> : null}
      </div>
    </Card>
  );
}

/* ------------------------------------------------------------------ disputes */

/**
 * "Tranh chấp": the order's chargebacks / inquiries (getOrderDisputes), above the payment summary. Status, type when
 * known (needs read_shopify_payments_disputes), what it means for the store, and the way to answer: this app is
 * read-only, so the button opens the order in Shopify admin, where the evidence is submitted. Nothing without disputes.
 * `due` (a DisputeDueLine, usually streamed in its own Suspense) goes under the dispute that needs a response.
 */
export function DisputeCard({ disputes, ctx, adminUrl, due = null }: { disputes: OrderDispute[]; ctx: Ctx; adminUrl: string; due?: ReactNode }) {
  const { t } = ctx;
  if (!disputes.length) return null;
  const respond = disputes.some((d) => d.status === "NEEDS_RESPONSE");
  return (
    <Card title={t.disputeCard} action={disputes.length === 1 ? <DisputeBadge status={disputes[0].status} t={t} /> : null}>
      <div className="flex flex-col gap-3">
        <ul className="flex flex-col gap-3">
          {disputes.map((d, i) => (
            <li key={`${d.status}-${i}`} className="flex flex-col gap-1">
              {disputes.length > 1 ? (
                <p>
                  <DisputeBadge status={d.status} t={t} />
                </p>
              ) : null}
              {d.initiatedAs ? (
                <p>
                  <span className="text-subdued">{t.disputeType}: </span>
                  <span className="text-ink">{enumLabel(t, "disputeType", d.initiatedAs)}</span>
                </p>
              ) : null}
              {d.status === "NEEDS_RESPONSE" ? due : null}
              <p className="text-ink">{(t as Record<string, string>)[`disputeHint_${d.status}`] ?? enumLabel(t, "dispute", d.status)}</p>
            </li>
          ))}
        </ul>
        <div>
          <LinkButton href={adminUrl} target="_blank" rel="noopener noreferrer" variant={respond ? "primary" : "secondary"}>
            {respond ? t.disputeRespond : t.openInAdmin}
            <IconExternal size={14} />
          </LinkButton>
        </div>
      </div>
    </Card>
  );
}

/**
 * "Hạn phản hồi: 23:00 17 tháng 12, 2026 (còn 10 ngày) — …": the deadline of a dispute that needs a response
 * (evidenceDueBy), as the admin's banner says it ("challenged automatically on …"), counted from the shop's `today`.
 */
export function DisputeDueLine({ iso, ctx, today }: { iso: string; ctx: Ctx; today: string }) {
  const { t } = ctx;
  const due = dueParts(iso, ctx.tz, ctx.lang, today, t);
  return (
    <p>
      <span className="text-subdued">{t.disputeDue}: </span>
      <span className={cx("text-ink", due.days <= 2 && "font-semibold")}>{fmt(t.disputeDueValue, { date: due.long, left: due.left })}</span>
    </p>
  );
}

/* ------------------------------------------------------------------ transactions */

function methodLabel(tx: OrderTransaction): string {
  const d = tx.paymentDetails;
  if (!d) return "";
  if (d.__typename === "CardPaymentDetails" && "company" in d) {
    const wallet = d.wallet ? d.wallet.replace(/_/g, " ").toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) : null;
    return [d.company, d.number ? d.number.replace(/^[•*\s]+/, "•••• ") : null, wallet ? `(${wallet})` : null].filter(Boolean).join(" ");
  }
  if (d.__typename === "PaypalWalletPaymentDetails") return "PayPal";
  return "";
}

/** amountSet is always positive and the kind gives the direction: one sign for the shop AND presentment amount. */
const txSign = (tx: OrderTransaction) => (tx.kind === "REFUND" ? "negative" : undefined);

/**
 * The amount comes right after the type, so it is on screen in a phone-wide card: the date sits under the type and
 * the gateway under the payment method. The Status and Method columns need a 32rem card (the order page's main column
 * on desktop); in a narrower one they are not rendered half off the edge (three nowrap columns overflowed a 360px
 * phone, cutting "Thành công" to "Thành cô") but folded into the type cell as more lines — the method
 * ("Visa •••• 4242 · Shopify Payments") and the status badge — and Amount, then the last visible column, takes the
 * row's right edge padding.
 */
export function TransactionsCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t, lang, tz } = ctx;
  return (
    <Card title={t.transactionsCard} padded={false}>
      {order.transactions.length ? (
        <div className="@container pt-3">
          <Table>
            <thead>
              <tr>
                <Th>{t.txKind}</Th>
                <Th align="right" className="@max-lg:pr-4">
                  {t.txAmount}
                </Th>
                <Th className="hidden @lg:table-cell">{t.txStatus}</Th>
                <Th className="hidden @lg:table-cell">{t.txMethod}</Th>
              </tr>
            </thead>
            <tbody>
              {order.transactions.map((tx) => {
                const at = tx.processedAt ?? tx.createdAt;
                const method = methodLabel(tx);
                const gateway = gatewayLabel(tx.gateway, tx.formattedGateway);
                const methodLine = [method, gateway].filter(Boolean).join(" · ");
                return (
                  <tr key={tx.id} className="[&:last-child>td]:border-b-0">
                    <Td>
                      <span className="inline-flex items-center gap-1.5">
                        {enumLabel(t, "txk", tx.kind)}
                        {tx.test ? <Badge tone="info">{t.test}</Badge> : null}
                      </span>
                      <time dateTime={at} className="block text-xs text-subdued">
                        {formatDateTime(at, tz, lang)}
                      </time>
                      {/* the Method column's content while it is hidden: the method, else the gateway (one short line, full text on hover) */}
                      {methodLine ? (
                        <span className="block max-w-44 truncate text-xs text-subdued @lg:hidden" title={methodLine}>
                          {method || gateway}
                        </span>
                      ) : null}
                      {/* the Status column's content while it is hidden; the error code may wrap */}
                      <span className="mt-1 flex max-w-44 flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-normal @lg:hidden">
                        <TxStatus tx={tx} t={t} />
                      </span>
                    </Td>
                    <Td align="right" className="@max-lg:pr-4">
                      {money(tx.amount, lang, txSign(tx))}
                      {tx.presentmentAmount.currencyCode !== tx.amount.currencyCode ? (
                        <span className="block text-xs text-subdued">{money(tx.presentmentAmount, lang, txSign(tx))}</span>
                      ) : null}
                    </Td>
                    <Td className="hidden @lg:table-cell">
                      <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <TxStatus tx={tx} t={t} />
                      </span>
                    </Td>
                    <Td wrap className="hidden @lg:table-cell">
                      <span className="block">{method || gateway || "—"}</span>
                      {method && gateway ? <span className="block text-xs text-subdued">{gateway}</span> : null}
                    </Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
      ) : (
        <p className="p-4 text-subdued">{t.noTransactions}</p>
      )}
    </Card>
  );
}

/** Status badge + the gateway's error code ("card declined") of a failed attempt. */
function TxStatus({ tx, t }: { tx: OrderTransaction; t: OrdersMessages }) {
  return (
    <>
      <TransactionStatusBadge status={tx.status} t={t} />
      {tx.errorCode ? <span className="text-xs text-subdued">{tx.errorCode.toLowerCase().replace(/_/g, " ")}</span> : null}
    </>
  );
}

/* ------------------------------------------------------------------ sidebar cards */

export function NotesCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t } = ctx;
  return (
    <Card title={t.notesCard}>
      {order.note ? <p className="break-words whitespace-pre-wrap text-ink">{order.note}</p> : <p className="text-subdued">{t.noNotes}</p>}
    </Card>
  );
}

function addressLines(a: Address): string[] {
  const cityLine = [a.zip, a.city, a.province].filter(Boolean).join(" ");
  return [a.name, a.company, a.address1, a.address2, cityLine, a.country, a.phone].filter((x): x is string => Boolean(x && x.trim()));
}

function sameAddress(a: Address | null, b: Address | null): boolean {
  if (!a || !b) return false;
  return addressLines(a).join("|") === addressLines(b).join("|");
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-line pt-3 first:border-t-0 first:pt-0">
      <h3 className="mb-1 text-[13px] font-semibold text-ink">{title}</h3>
      {children}
    </div>
  );
}

export function CustomerCard({ order, ctx, customersScope }: { order: OrderDetail; ctx: Ctx; customersScope: boolean }) {
  const { t, lang } = ctx;
  const c = order.customer;
  const email = order.email ?? c?.email ?? null;
  const phone = order.phone ?? c?.phone ?? null;
  const shipping = order.shippingAddress ? addressLines(order.shippingAddress) : [];
  const billing = order.billingAddress ? addressLines(order.billingAddress) : [];
  return (
    <Card title={t.customerCard}>
      <div className="flex flex-col gap-3">
        <div>
          {c ? (
            <>
              <p className="font-medium text-accent">{c.displayName}</p>
              <p className="text-subdued">
                {c.numberOfOrders === 1 ? t.ordersCountOne : fmt(t.ordersCount, { count: formatNumber(c.numberOfOrders, lang) })}
              </p>
            </>
          ) : (
            <p className="text-subdued">{t.noCustomer}</p>
          )}
        </div>
        <Section title={t.contactInfo}>
          {email ? <p className="break-all text-ink">{email}</p> : <p className="text-subdued">{t.noEmail}</p>}
          {phone ? <p className="text-ink">{phone}</p> : <p className="text-subdued">{t.noPhone}</p>}
        </Section>
        <Section title={t.shippingAddress}>
          {shipping.length ? (
            <address className="text-ink not-italic">
              {shipping.map((l, i) => (
                <span key={i} className="block">
                  {l}
                </span>
              ))}
            </address>
          ) : (
            <p className="text-subdued">{t.noShippingAddress}</p>
          )}
        </Section>
        <Section title={t.billingAddress}>
          {sameAddress(order.shippingAddress, order.billingAddress) ? (
            <p className="text-subdued">{t.sameAsShipping}</p>
          ) : billing.length ? (
            <address className="text-ink not-italic">
              {billing.map((l, i) => (
                <span key={i} className="block">
                  {l}
                </span>
              ))}
            </address>
          ) : (
            <p className="text-subdued">{t.noBillingAddress}</p>
          )}
        </Section>
        {order.customerRedacted || !customersScope ? <p className="text-xs text-subdued">{customersScope ? t.pcdHint : t.customerHidden}</p> : null}
      </div>
    </Card>
  );
}

export function TagsCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t } = ctx;
  return (
    <Card title={t.tagsCard}>
      {order.tags.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {order.tags.map((tag) => (
            <li key={tag}>
              <Badge>{tag}</Badge>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-subdued">{t.noTags}</p>
      )}
    </Card>
  );
}

export function DetailsCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t } = ctx;
  const channel = channelLabel(t, order.channel, order.sourceName);
  const rows: { k: string; v: string }[] = [
    ...(channel ? [{ k: t.channelLabel, v: channel }] : []),
    ...(order.appName && order.appName !== channel ? [{ k: t.sourceLabel, v: order.appName }] : []),
    ...(order.paymentGatewayNames.length ? [{ k: t.gatewaysLabel, v: order.paymentGatewayNames.map((g) => gatewayLabel(g) ?? g).join(", ") }] : []),
    ...(order.discountCodes.length ? [{ k: t.discountCodes, v: order.discountCodes.join(", ") }] : []),
    ...order.customAttributes.map((a) => ({ k: a.key, v: a.value ?? "—" })),
  ];
  return (
    <Card title={t.detailsCard}>
      {rows.length ? (
        <dl className="flex flex-col gap-2">
          {rows.map((r, i) => (
            <div key={`${r.k}-${i}`}>
              <dt className="text-xs text-subdued">{r.k}</dt>
              <dd className="break-words text-ink">{r.v}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-subdued">{t.noAdditionalDetails}</p>
      )}
    </Card>
  );
}

export function RiskCard({ order, ctx }: { order: OrderDetail; ctx: Ctx }) {
  const { t } = ctx;
  const { recommendation, assessments } = order.risk;
  return (
    <Card title={t.riskCard}>
      {assessments.length || (recommendation && recommendation !== "NONE") ? (
        <div className="flex flex-col gap-2">
          {recommendation ? (
            <p>
              <span className="text-subdued">{t.riskRecommendation}: </span>
              <span className="text-ink">{enumLabel(t, "rec", recommendation)}</span>
            </p>
          ) : null}
          <ul className="flex flex-col gap-1.5">
            {assessments.map((a, i) => (
              <li key={i} className="flex items-center justify-between gap-2">
                {/* no provider = Shopify's own fraud analysis */}
                <span className="text-subdued">{a.provider ?? "Shopify"}</span>
                <RiskBadge level={a.riskLevel} t={t} />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-subdued">{t.noRisk}</p>
      )}
    </Card>
  );
}
