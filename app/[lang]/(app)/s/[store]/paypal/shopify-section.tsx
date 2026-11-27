import { gatewayLabel } from "@/components/orders/format";
import { DataError, errorMessage } from "@/components/store-gate";
import { cursors, pageHrefs, type SP } from "@/components/payouts/params";
import { Money, OrderLink, StatStrip, titleCase } from "@/components/payouts/ui";
import { InfoTip } from "@/components/ui/info-tip";
import { CursorPagination, pageRangeLabel } from "@/components/ui/nav";
import { Badge, Card, cx, EmptyState, Table, Td, Th, type BadgeTone } from "@/components/ui/primitives";
import type { ResolvedRange } from "@/lib/date-range";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { getPaypalPaymentTotals, listPaypalOrderTransactions, ORDERS_PAGE, summarizeOrderTxns } from "@/lib/shopify/paypal-orders";
import type { StoreContext } from "@/lib/store-context";

/** Section (a): PayPal payments recorded on Shopify orders (gateway "paypal"). */

const STATUS_TONE: Record<string, BadgeTone> = {
  SUCCESS: "success",
  PENDING: "attention",
  AWAITING_RESPONSE: "attention",
  FAILURE: "critical",
  ERROR: "critical",
  UNKNOWN: "neutral",
};

/** Kinds that move money (counted in totals). AUTHORIZATION only reserves funds; its CAPTURE is counted. */
const COUNTED = new Set(["SALE", "CAPTURE", "REFUND"]);

/**
 * Whole-period totals from ShopifyQL `FROM payments … WHERE payment_method = 'PayPal' GROUP BY payment_gateway`.
 * Real store: gross_payments = capture + sale (authorizations excluded), refunded_payments negative.
 */
export async function ShopifyPaypalTotals({ ctx, range }: { ctx: StoreContext; range: ResolvedRange }) {
  const t = paypalMessages[ctx.lang];
  const res = await getPaypalPaymentTotals(ctx.storeId, range.from, range.to, range.qlRange, range.includesToday);
  if (!res.ok) {
    return (
      <Card>
        <p className="text-xs text-subdued">{fmt(t.totalsUnavailable, { reason: errorMessage(res.error, ctx.lang) })}</p>
      </Card>
    );
  }
  const rows = res.data;
  const cur = ctx.currency;
  const sum = rows.reduce(
    (a, r) => ({ gross: a.gross + r.gross, refunds: a.refunds + r.refunds, net: a.net + r.net, n: a.n + r.transactions }),
    { gross: 0, refunds: 0, net: 0, n: 0 },
  );
  return (
    <Card padded={false}>
      <StatStrip
        caption={`${t.totalsFromReports} ${t.countedNote}`}
        items={[
          { label: t.grossSales, value: formatMoney(sum.gross, cur, ctx.lang) },
          { label: t.refunds, value: formatMoney(sum.refunds, cur, ctx.lang) },
          { label: t.net, value: formatMoney(sum.net, cur, ctx.lang) },
          { label: t.transactions, value: formatNumber(sum.n, ctx.lang) },
        ]}
      />
      {rows.length > 1 ? (
        <Table>
          <thead>
            <tr>
              <Th>{t.gateway}</Th>
              <Th align="right">{t.grossSales}</Th>
              <Th align="right">{t.refunds}</Th>
              <Th align="right">{t.net}</Th>
              <Th align="right">{t.transactions}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.gateway} className="[&:last-child>td]:border-b-0">
                <Td>{gatewayLabel(r.gateway) ?? r.gateway}</Td>
                <Td align="right">{formatMoney(r.gross, cur, ctx.lang)}</Td>
                <Td align="right">{formatMoney(r.refunds, cur, ctx.lang)}</Td>
                <Td align="right">{formatMoney(r.net, cur, ctx.lang)}</Td>
                <Td align="right">{formatNumber(r.transactions, ctx.lang)}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : null}
    </Card>
  );
}

export async function ShopifyPaypalTable({
  ctx,
  sp,
  range,
  showPageTotals,
}: {
  ctx: StoreContext;
  sp: SP;
  range: ResolvedRange;
  showPageTotals: boolean;
}) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  const { after, before } = cursors(sp);
  const res = await listPaypalOrderTransactions(ctx.storeId, range.searchFrom, range.searchToExclusive, after, before);
  if (!res.ok) return <DataError error={res.error} lang={ctx.lang} storeId={ctx.storeId} />;
  const { rows, pageInfo } = res.data;
  const { prevHref, nextHref, page } = pageHrefs(`${ctx.base}/paypal`, sp, pageInfo);
  // the cursor pages through orders (a page's orders can hold more or fewer PayPal transactions): the range counts orders
  const pagination =
    prevHref || nextHref ? (
      <CursorPagination
        prevHref={prevHref}
        nextHref={nextHref}
        label={pageRangeLabel(ctx.lang, { page, pageSize: ORDERS_PAGE, rows: res.data.orders })}
        prevLabel={c.previous}
        nextLabel={c.next}
      />
    ) : null;

  if (!rows.length && !pagination) return <EmptyState title={t.noShopifyTxns} hint={t.noShopifyTxnsHint} />;

  const totals = summarizeOrderTxns(rows);
  const cur = rows[0]?.currency || ctx.currency;
  const kinds = t as Record<string, string>;
  return (
    <>
      {showPageTotals && rows.length ? (
        <StatStrip
          caption={`${t.totalsPageOnly} ${t.countedNote}`}
          items={[
            { label: t.grossSales, value: formatMoney(totals.gross, cur, ctx.lang) },
            { label: t.refunds, value: formatMoney(totals.refunds, cur, ctx.lang) },
            { label: t.net, value: formatMoney(totals.net, cur, ctx.lang) },
            { label: t.transactions, value: formatNumber(totals.count, ctx.lang) },
          ]}
        />
      ) : null}
      {rows.length ? (
        <Table>
          <thead>
            <tr>
              <Th>{t.date}</Th>
              <Th>{t.order}</Th>
              <Th>{t.kind}</Th>
              <Th>{t.status}</Th>
              <Th>{t.paymentId}</Th>
              <Th align="right">{t.amount}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={cx(
                  "hover:bg-surface-hover [&:last-child>td]:border-b-0",
                  (!COUNTED.has(r.kind) || r.status !== "SUCCESS" || r.test) && "text-subdued",
                )}
              >
                <Td className="text-subdued">{formatDateTime(r.date, ctx.timeZone, ctx.lang)}</Td>
                <Td>
                  <OrderLink base={ctx.base} order={{ id: r.orderId, name: r.orderName }} />
                </Td>
                <Td>
                  <span className="inline-flex items-center gap-1.5">
                    {kinds[`kind_${r.kind}`] ?? titleCase(r.kind)}
                    {/* why an authorization isn't counted: a tap / keyboard popover, not a hover-only title */}
                    {r.kind === "AUTHORIZATION" ? <InfoTip label={`${t.errorDetails}: ${kinds.kind_AUTHORIZATION}`}>{t.authorizationHint}</InfoTip> : null}
                    {r.test ? <Badge tone="warning">{c.test}</Badge> : null}
                  </span>
                </Td>
                <Td>
                  <Badge tone={STATUS_TONE[r.status] ?? "neutral"}>{kinds[`st_${r.status}`] ?? titleCase(r.status)}</Badge>
                </Td>
                <Td className="font-mono text-xs text-subdued">{r.paymentId ?? "—"}</Td>
                <Td align="right">
                  <Money
                    value={r.amount}
                    currency={r.currency || ctx.currency}
                    lang={ctx.lang}
                    strong={COUNTED.has(r.kind) && r.status === "SUCCESS" && !r.test}
                  />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      ) : (
        <p className="px-4 py-6 text-center text-subdued">{t.emptyPage}</p>
      )}
      {pagination}
    </>
  );
}
