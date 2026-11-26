import Link from "next/link";
import type { ReactNode } from "react";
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
 *
 * The 9 columns need ~1050-1110px (1440px screen next to the sidebar: the card is ~1150px). Narrower cards
 * (phones, tablets, laptops below ~1376px) get a stacked list instead (date + order / type + net /
 * status + payout date + payout / charge ▾ + fee ▾) rather than a sideways-scrolling table that hides the
 * amounts. The list keeps every column and both popovers. A container query picks the view, so it follows
 * the card's width rather than the viewport's.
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
  const dateHeader = sort ? (
    <TransitionLink href={sort.href} replace className="inline-flex items-center gap-1 rounded hover:text-ink">
      {t.colDate}
      {sort.reverse ? <IconArrowDown size={12} /> : <IconArrowUp size={12} />}
      <span className="sr-only">{sort.reverse ? t.sortNewest : t.sortOldest}</span>
    </TransitionLink>
  ) : (
    t.colDate
  );
  return (
    <div className="@container">
      <div className="hidden @min-[68rem]:block">
        <DesktopTable rows={rows} lang={lang} timeZone={timeZone} base={base} idPrefix={idPrefix} dateHeader={dateHeader} />
      </div>
      <TxnList
        rows={rows}
        lang={lang}
        timeZone={timeZone}
        base={base}
        idPrefix={idPrefix}
        dateHeader={dateHeader}
        className="@min-[68rem]:hidden"
      />
    </div>
  );
}

type ViewProps = {
  rows: TxnRow[];
  lang: Locale;
  timeZone: string;
  base: string;
  /** Each view needs its own popover ids: both are in the DOM, one of them display:none. */
  idPrefix: string;
  dateHeader: ReactNode;
};

function DesktopTable({ rows, lang, timeZone, base, idPrefix, dateHeader }: ViewProps) {
  const t = payoutsMessages[lang];
  return (
    // 10px cell padding instead of 12px (first/last keep 16px): 9 columns are tight on a 1440px screen
    // next to the sidebar, and the Type column gets the ~30px back so long labels wrap at most once.
    // min-w = the container width at which OrderTxnTable switches from the list to this table.
    <Table className="min-w-[68rem] [&_td]:px-2.5 [&_th]:px-2.5">
      <thead>
        <tr>
          <Th>{dateHeader}</Th>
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
              <PayoutChip row={r} lang={lang} base={base} />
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

/**
 * Stacked rows for narrow cards, with everything the table shows:
 *   date ………………………………………… order
 *   type ………………………………………… net
 *   status · payout date · #payout …… charge ▾ · fee ▾
 * The last line wraps on phones: the amounts then get their own right-aligned line under the status. The
 * charge is left out only when it reads the same as the net and has no breakdown (fee-less adjustments).
 */
function TxnList({ rows, lang, timeZone, base, idPrefix, dateHeader, className }: ViewProps & { className?: string }) {
  const t = payoutsMessages[lang];
  return (
    <div className={className}>
      <div className="flex h-9 items-center justify-between gap-3 border-b border-line bg-surface-muted px-4 text-xs font-medium whitespace-nowrap text-subdued">
        <span className="flex min-w-0 items-center gap-1.5">
          {dateHeader}
          <span aria-hidden>·</span>
          {/* same help as the table's Payout date header */}
          <span className="inline-flex items-center gap-1">
            {t.colPayoutDate}
            <CellPopover id={`${idPrefix}-lpdhelp`} label={t.payoutDateHelpLabel} trigger={<IconInfo />} align="start">
              <p className="max-w-72">{t.payoutDateHelp}</p>
            </CellPopover>
          </span>
        </span>
        <span>{t.colNet}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const payoutDate = r.payoutDate ? formatCalendarDate(r.payoutDate, lang) : null;
          const showCharge =
            chargePresentment(r) != null || formatMoney(r.amount, r.currency, lang) !== formatMoney(r.net, r.currency, lang);
          const showFee = r.fee !== 0 || feeLines(r).length > 0;
          return (
            <li key={r.id} className="flex flex-col gap-1 px-4 py-2.5">
              <div className="flex min-h-6 items-center justify-between gap-3">
                <span className="text-xs text-subdued" title={formatDateTime(r.date, timeZone, lang)}>
                  {formatDate(r.date, timeZone, lang)}
                </span>
                {r.order ? (
                  <Link href={`${base}/orders/${r.order.id}`} title={fmt(t.openOrder, { name: r.order.name })} className={chipClass}>
                    {r.order.name}
                  </Link>
                ) : null}
              </div>
              <div className="flex items-start justify-between gap-3">
                <span className="flex min-w-0 flex-1 items-start gap-2">
                  <TypeIcon row={r} />
                  <span className="min-w-0 py-0.5 leading-5 break-words text-balance text-ink">{txnRowLabel(r, lang)}</span>
                  {r.test ? (
                    <span className="shrink-0 py-0.5">
                      <Badge tone="warning">{t.testBadge}</Badge>
                    </span>
                  ) : null}
                </span>
                {/* title: the table's currency code next to the net */}
                <span className="shrink-0 leading-6 font-semibold whitespace-nowrap text-ink tnum" title={withCode(r.net, r.currency, lang)}>
                  {formatMoney(r.net, r.currency, lang)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <TxnStatusBadge status={r.payout.status} lang={lang} />
                  {payoutDate ? (
                    <span className="text-xs whitespace-nowrap text-subdued" title={t.colPayoutDate}>
                      {r.payoutDateEstimated ? `${t.estimated} ${payoutDate}` : payoutDate}
                    </span>
                  ) : null}
                  {/* also when the payout's date couldn't be looked up */}
                  <PayoutChip row={r} lang={lang} base={base} />
                </span>
                {showCharge || showFee ? (
                  // ml-auto: stays on the right edge, also when it wraps onto its own line
                  <span className="ml-auto flex flex-wrap items-center justify-end gap-x-3 gap-y-1 text-xs whitespace-nowrap">
                    {showCharge ? (
                      <ChargeCell row={r} lang={lang} id={`${idPrefix}-lc-${r.id}`} label={t.listCharge} buttonClassName="min-h-6" />
                    ) : null}
                    {showFee ? (
                      <FeeCell row={r} lang={lang} id={`${idPrefix}-lf-${r.id}`} label={t.colFee} buttonClassName="min-h-6" />
                    ) : null}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The order transaction's card, else the order's card (e.g. "Dispute prevention fee debit"). */
function TypeIcon({ row }: { row: TxnRow }) {
  const icon = row.info?.isCard ? row.info.icon : row.orderIcon;
  // rows without a card ("Reserved funds") keep their label on the same left edge as the others
  if (!icon) return <span className="h-6 w-[38px] shrink-0" aria-hidden />;
  return (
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
  );
}

function TypeCell({ row, lang }: { row: TxnRow; lang: Locale }) {
  return (
    <span className="inline-flex items-center gap-2 align-middle leading-6">
      <TypeIcon row={row} />
      {/* long labels ("Dispute prevention fee debit") wrap so the table fits a 1440px screen */}
      <span className="max-w-[170px] whitespace-normal text-balance text-ink">{txnRowLabel(row, lang)}</span>
      {row.test ? <Badge tone="warning">{payoutsMessages[lang].testBadge}</Badge> : null}
    </span>
  );
}

/** "#147006193888" chip linking to the payout (whenever the row has a payout id, with or without its date). */
function PayoutChip({ row, lang, base }: { row: TxnRow; lang: Locale; base: string }) {
  if (!row.payout.id) return null;
  const t = payoutsMessages[lang];
  return (
    <Link
      href={`${base}/payouts/${row.payout.id}`}
      className={chipClass}
      title={
        row.payoutDate
          ? fmt(t.openPayout, { date: formatCalendarDate(row.payoutDate, lang) })
          : fmt(t.payoutId, { id: row.payout.id })
      }
    >
      #{row.payout.id}
    </Link>
  );
}

const withCode = (amount: number, currency: string, lang: Locale) => `${formatMoney(amount, currency, lang)} ${currency}`;

/** Customer-paid amount behind a charge, or null: Shopify only offers the breakdown on charges (refunds/chargebacks show the plain amount). */
function chargePresentment(row: TxnRow) {
  return row.type === "CHARGE" ? presentmentFor(row) : null;
}

/** Per-fee breakdown, only on rows whose fee is the order transaction's own fee. */
function feeLines(row: TxnRow) {
  return showsOrderMoney(row.type) ? row.info?.fees ?? [] : [];
}

type AmountCellProps = {
  row: TxnRow;
  lang: Locale;
  id: string;
  /** Shown before the amount (list rows have no column header); part of the popover button when there is one. */
  label?: string;
  buttonClassName?: string;
};

/** Plain amount; pr-4 = the chevron (14px + 2px gap) of the popover cells, so every amount in a column ends on one edge. */
function PlainAmount({ text, label, muted = false }: { text: string; label?: string; muted?: boolean }) {
  return (
    <span className="pr-4 whitespace-nowrap">
      {label ? <span className="mr-1.5 text-subdued">{label}</span> : null}
      <span className={muted ? "tnum text-subdued" : "tnum text-ink"}>{text}</span>
    </span>
  );
}

function ChargeCell({ row, lang, id, label, buttonClassName }: AmountCellProps) {
  const t = payoutsMessages[lang];
  const amount = formatMoney(row.amount, row.currency, lang);
  const p = chargePresentment(row);
  if (!p) return <PlainAmount text={amount} label={label} />;
  const rate = row.info?.settlementRate;
  const converted = p.currency !== row.currency;
  return (
    <CellPopover id={id} label={t.chargeDetails} trigger={<ChevronTrigger text={amount} label={label} />} className={buttonClassName}>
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

function FeeCell({ row, lang, id, label, buttonClassName }: AmountCellProps) {
  const t = payoutsMessages[lang] as Record<string, string>;
  // Shopify admin shows fees as deductions: -HK$40.79 (the API/export use positive numbers)
  const amount = formatMoney(row.fee === 0 ? 0 : -row.fee, row.currency, lang);
  const fees = feeLines(row);
  if (!fees.length) return <PlainAmount text={amount} label={label} muted={row.fee === 0} />;
  return (
    <CellPopover id={id} label={t.feeDetails} trigger={<ChevronTrigger text={amount} label={label} />} className={buttonClassName}>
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

function ChevronTrigger({ text, label }: { text: string; label?: string }) {
  return (
    <>
      {/* mr-1 + the button's 2px gap = PlainAmount's mr-1.5 */}
      {label ? <span className="mr-1 text-subdued">{label}</span> : null}
      <span className="tnum text-ink">{text}</span>
      <IconChevronDown size={14} className="text-subdued" />
    </>
  );
}
