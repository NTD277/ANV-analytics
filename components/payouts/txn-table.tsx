import Link from "next/link";
import { TransitionLink } from "@/components/client/filters";
import { IconArrowDown, IconArrowUp, IconChevronDown } from "@/components/ui/icons";
import { Badge, Table, Td, Th } from "@/components/ui/primitives";
import { formatCalendarDate, formatDate, formatDateTime, formatMoney, formatPercent } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { presentmentFor, showsOrderMoney, type TxnRow } from "@/lib/shopify/transactions";
import { CellPopover, IconInfo, PopoverLine } from "./cell-popover";
import { titleCase, TxnStatusBadge, txnRowLabel } from "./ui";

/** Grey pill used by Shopify for order and payout references ("#SOL 2911", "#147006193888"). */
const chipClass =
  "inline-flex h-6 items-center rounded-lg bg-surface-selected px-2 text-xs font-medium text-ink ring-1 ring-line ring-inset hover:bg-line focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Shopify admin "Order transactions" table (Payouts → transactions, and the transactions inside a payout):
 * Date ↓ | Type (card icon) | Order | Status | Payout | Payout date | Charge ▾ | Fee ▾ | Net.
 * Server component; the charge/fee/payout-date popovers use the HTML Popover API (no client JS).
 */
export function OrderTxnTable({
  rows,
  lang,
  timeZone,
  base,
  sort,
  idPrefix = "tx",
}: {
  rows: TxnRow[];
  lang: Locale;
  timeZone: string;
  /** Store URL prefix, e.g. "/en/s/sol". */
  base: string;
  /** Date header toggles the sort direction (href already points at the other direction). */
  sort?: { href: string; reverse: boolean };
  /** Unique per table on the page (popover ids). */
  idPrefix?: string;
}) {
  const t = payoutsMessages[lang];
  return (
    <Table className="min-w-[1100px]">
      <thead>
        <tr>
          <Th>
            {sort ? (
              <TransitionLink href={sort.href} replace className="inline-flex items-center gap-1 rounded hover:text-ink">
                {t.colDate}
                {sort.reverse ? <IconArrowDown size={12} /> : <IconArrowUp size={12} />}
                <span className="sr-only">{sort.reverse ? t.sortNewest : t.sortOldest}</span>
              </TransitionLink>
            ) : (
              t.colDate
            )}
          </Th>
          <Th>{t.colType}</Th>
          <Th>{t.colOrder}</Th>
          <Th>{t.colStatus}</Th>
          <Th>{t.colPayout}</Th>
          <Th>
            <span className="inline-flex items-center gap-1">
              {t.colPayoutDate}
              <CellPopover id={`${idPrefix}-pdhelp`} label={t.payoutDateHelpLabel} trigger={<IconInfo />} align="start">
                <p className="max-w-72">{t.payoutDateHelp}</p>
              </CellPopover>
            </span>
          </Th>
          <Th align="right">{t.colCharge}</Th>
          <Th align="right">{t.colFee}</Th>
          <Th align="right">{t.colNet}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className="hover:bg-surface-hover [&:last-child>td]:border-b-0">
            <Td className="text-ink">
              <span title={formatDateTime(r.date, timeZone, lang)}>{formatDate(r.date, timeZone, lang)}</span>
            </Td>
            <Td>
              <TypeCell row={r} lang={lang} />
            </Td>
            <Td>
              {r.order ? (
                <Link
                  href={`${base}/orders/${r.order.id}`}
                  title={fmt(t.openOrder, { name: r.order.name })}
                  className={chipClass}
                >
                  {r.order.name}
                </Link>
              ) : null}
            </Td>
            <Td>
              <TxnStatusBadge status={r.payout.status} lang={lang} />
            </Td>
            <Td>
              {r.payout.id ? (
                <Link
                  href={`${base}/payouts/${r.payout.id}`}
                  className={chipClass}
                  title={r.payoutDate ? fmt(t.openPayout, { date: formatCalendarDate(r.payoutDate, lang) }) : undefined}
                >
                  #{r.payout.id}
                </Link>
              ) : null}
            </Td>
            <Td>
              {r.payoutDate ? (
                <span title={r.payoutDateEstimated ? t.estimated : undefined}>{formatCalendarDate(r.payoutDate, lang)}</span>
              ) : null}
            </Td>
            <Td align="right">
              <ChargeCell row={r} lang={lang} id={`${idPrefix}-c-${r.id}`} />
            </Td>
            <Td align="right">
              <FeeCell row={r} lang={lang} id={`${idPrefix}-f-${r.id}`} />
            </Td>
            <Td align="right" className="text-ink">
              <span className="font-semibold">{formatMoney(r.net, r.currency, lang)}</span>{" "}
              <span className="text-subdued">{r.currency}</span>
            </Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

function TypeCell({ row, lang }: { row: TxnRow; lang: Locale }) {
  // the order transaction's card, else the order's card (e.g. "Dispute prevention fee debit")
  const icon = row.info?.isCard ? row.info.icon : row.orderIcon;
  return (
    <span className="inline-flex items-center gap-2 leading-6">
      {icon ? (
        // Shopify's own payment icon (cdn.shopify.com); a plain <img> keeps next.config untouched.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={icon.url}
          alt={icon.alt}
          title={icon.alt}
          width={38}
          height={24}
          loading="lazy"
          decoding="async"
          className="h-6 w-[38px] shrink-0 rounded-[4px] object-contain ring-1 ring-line"
        />
      ) : null}
      {/* long labels ("Dispute prevention fee debit") wrap so the table fits a 1440px screen */}
      <span className="max-w-[170px] whitespace-normal text-ink">{txnRowLabel(row, lang)}</span>
      {row.test ? <Badge tone="warning">{payoutsMessages[lang].testBadge}</Badge> : null}
    </span>
  );
}

const withCode = (amount: number, currency: string, lang: Locale) => `${formatMoney(amount, currency, lang)} ${currency}`;

function ChargeCell({ row, lang, id }: { row: TxnRow; lang: Locale; id: string }) {
  const t = payoutsMessages[lang];
  const amount = formatMoney(row.amount, row.currency, lang);
  // Shopify only offers the charge breakdown on charges (refunds/chargebacks show the plain amount)
  const p = row.type === "CHARGE" ? presentmentFor(row) : null;
  if (!p) return <span className="tnum text-ink">{amount}</span>;
  const rate = row.info?.settlementRate;
  const converted = p.currency !== row.currency;
  return (
    <CellPopover id={id} label={t.chargeDetails} trigger={<ChevronTrigger text={amount} />}>
      <PopoverLine label={t.customerPaid} value={withCode(p.amount, p.currency, lang)} />
      {converted && rate ? (
        <PopoverLine label={t.exchangeRate} value={fmt(t.exchangeRateValue, { from: p.currency, rate, to: row.info?.settlementCurrency ?? row.currency })} />
      ) : null}
      <div className="mt-1 border-t border-line pt-1">
        <PopoverLine label={fmt(t.convertedAmount, { currency: row.currency })} value={withCode(row.amount, row.currency, lang)} strong />
      </div>
    </CellPopover>
  );
}

function FeeCell({ row, lang, id }: { row: TxnRow; lang: Locale; id: string }) {
  const t = payoutsMessages[lang] as Record<string, string>;
  // Shopify admin shows fees as deductions: -HK$40.79 (the API/export use positive numbers)
  const amount = formatMoney(row.fee === 0 ? 0 : -row.fee, row.currency, lang);
  const fees = row.info?.fees ?? [];
  if (!showsOrderMoney(row.type) || !fees.length) {
    return <span className={row.fee === 0 ? "tnum text-subdued" : "tnum text-ink"}>{amount}</span>;
  }
  return (
    <CellPopover id={id} label={t.feeDetails} trigger={<ChevronTrigger text={amount} />}>
      {fees.map((f, i) => {
        const rate = [
          f.rate != null && f.rate > 0 ? formatPercent(f.rate, lang, 2) : null,
          f.flatFee > 0 ? formatMoney(f.flatFee, f.flatFeeCurrency ?? f.currency, lang) : null,
        ]
          .filter(Boolean)
          .join(" + ");
        return (
          <PopoverLine
            key={`${f.type}-${i}`}
            label={t[`fee_${f.type}`] ?? titleCase(f.type)}
            hint={[rate ? `${t.feeRate}: ${rate}` : null, f.tax > 0 ? `${t.feeTax}: ${formatMoney(f.tax, f.currency, lang)}` : null]
              .filter(Boolean)
              .join(" · ")}
            value={withCode(f.amount, f.currency, lang)}
          />
        );
      })}
      <div className="mt-1 border-t border-line pt-1">
        <PopoverLine label={t.totalFees} value={withCode(row.fee, row.currency, lang)} strong />
      </div>
    </CellPopover>
  );
}

function ChevronTrigger({ text }: { text: string }) {
  return (
    <>
      <span className="tnum text-ink">{text}</span>
      <IconChevronDown size={14} className="text-subdued" />
    </>
  );
}
