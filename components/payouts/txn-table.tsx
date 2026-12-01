import Link from "next/link";
import type { ReactNode } from "react";
import { TransitionLink } from "@/components/client/filters";
import { RowCheckbox, SelectAllControl, SelectAllTh, SelectionRows } from "@/components/client/selection";
import { selectRowLabel, tickedRowClass } from "@/components/selection-labels";
import { IconArrowDown, IconArrowUp, IconChevronDown } from "@/components/ui/icons";
import { Badge, cx, Table, Td, Th } from "@/components/ui/primitives";
import { formatCalendarDate, formatDate, formatDateTime, formatMoney, formatPercent } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { payoutsMessages } from "@/lib/i18n/messages/payouts";
import { presentmentFor, showsOrderMoney, type TxnRow } from "@/lib/shopify/transactions";
import { CellPopover, IconInfo, PopoverLine } from "./cell-popover";
import { payoutHref } from "./params";
import { titleCase, TxnStatusBadge, txnRowLabel } from "./ui";

/** Grey pill used by Shopify for order and payout references ("#SOL 2911", "#147006193888"). */
const chipClass =
  "inline-flex h-6 items-center rounded-lg bg-surface-selected px-2 text-xs font-medium text-ink ring-1 ring-line ring-inset hover:bg-line focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Width at which each layout switches from the stacked list to the table; also the table's min-width.
 * Literal class names (Tailwind only sees whole strings). Order transactions: 8 columns, ~950px at their narrowest
 * (the Type labels wrap), so a 1280px laptop (card ≈ 975–992px) and a 1366px one (≈ 1078px) keep the table.
 * Inside a payout: 6 columns, ~743px (46rem, measured).
 */
const LAYOUT = {
  all: { table: "hidden @min-[60rem]:block", list: "@min-[60rem]:hidden", minW: "min-w-[60rem]" },
  inPayout: { table: "hidden @min-[46rem]:block", list: "@min-[46rem]:hidden", minW: "min-w-[46rem]" },
} as const;

/**
 * Shopify admin "Order transactions" table (Payouts → transactions, and the transactions inside a payout):
 * Date ↓ | Type (card icon) | Order | Status | Payout (+ payout date under it) | Charge ▾ | Fee ▾ | Net.
 * Inside a payout (`inPayout`) Status and Payout are left out — every row has the payout's own status, id and
 * date, which the page header already shows — as on Shopify's payout detail.
 * Server component; the charge/fee/payout-date popovers use the HTML Popover API (no client JS).
 *
 * Narrower cards (phones, tablets) get a stacked list instead (date + order / type + net / status + payout date +
 * payout / charge ▾ + fee ▾) rather than a sideways-scrolling table that hides the amounts. The list keeps every
 * column and both popovers. A container query picks the view, so it follows the card's width rather than the
 * viewport's (see LAYOUT).
 */
export function OrderTxnTable({
  rows,
  lang,
  timeZone,
  base,
  sort,
  idPrefix = "tx",
  inPayout = false,
  payoutBack = "",
  selectable = false,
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
  /** The rows all belong to the payout this page shows: leave out its status, id and date. */
  inPayout?: boolean;
  /** `?back=` for the payout links (payoutBack in ./params), so the payout page returns to this list. */
  payoutBack?: string;
  /** Shopify-style row checkboxes (inside a SelectionProvider: the page's exports act on the ticked rows). */
  selectable?: boolean;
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
  const layout = inPayout ? LAYOUT.inPayout : LAYOUT.all;
  const view = { rows, lang, timeZone, base, idPrefix, dateHeader, inPayout, payoutBack, selectable };
  return (
    <div className="@container">
      {selectable ? <SelectionRows ids={rows.map((r) => r.id)} /> : null}
      <div className={layout.table}>
        <DesktopTable {...view} className={layout.minW} />
      </div>
      <TxnList {...view} className={layout.list} />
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
  inPayout: boolean;
  payoutBack: string;
  selectable: boolean;
  className?: string;
};

/** A row checkbox's name: "Select Charge · #SOL 2911 · Nov 12, 2026 · $39.90". */
function rowLabel(r: TxnRow, lang: Locale, timeZone: string): string {
  return selectRowLabel(lang, [txnRowLabel(r, lang), r.order?.name, formatDate(r.date, timeZone, lang), formatMoney(r.net, r.currency, lang)].filter(Boolean).join(" · "));
}

/** Help popover for payout dates (estimated while a transaction is pending). */
function PayoutDateHelp({ id, lang }: { id: string; lang: Locale }) {
  const t = payoutsMessages[lang];
  return (
    <CellPopover id={id} label={t.payoutDateHelpLabel} trigger={<IconInfo />} align="start">
      <p className="max-w-72">{t.payoutDateHelp}</p>
    </CellPopover>
  );
}

function DesktopTable({ rows, lang, timeZone, base, idPrefix, dateHeader, inPayout, payoutBack, selectable, className }: ViewProps) {
  const t = payoutsMessages[lang];
  return (
    // 8px cell padding instead of 12px (first/last keep 16px): the columns are tight on a laptop next to the
    // sidebar, and the Type column gets the room back so long labels wrap at most once.
    // min-w (className) = the container width at which OrderTxnTable switches from the list to this table.
    <Table className={cx(className, "[&_td]:px-2 [&_th]:px-2")}>
      <thead>
        <tr>
          {selectable ? <SelectAllTh /> : null}
          <Th>{dateHeader}</Th>
          <Th>{t.colType}</Th>
          <Th>{t.colOrder}</Th>
          {inPayout ? null : (
            <>
              <Th>{t.colStatus}</Th>
              <Th>
                <span className="inline-flex items-center gap-1">
                  {t.colPayout}
                  <PayoutDateHelp id={`${idPrefix}-pdhelp`} lang={lang} />
                </span>
              </Th>
            </>
          )}
          <Th align="right">{t.colCharge}</Th>
          <Th align="right">{t.colFee}</Th>
          <Th align="right">{t.colNet}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={cx("hover:bg-surface-hover [&:last-child>td]:border-b-0", selectable && tickedRowClass)}>
            {selectable ? <RowCheckbox id={r.id} label={rowLabel(r, lang, timeZone)} variant="cell" /> : null}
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
            {inPayout ? null : (
              <>
                <Td>
                  <TxnStatusBadge status={r.payout.status} lang={lang} />
                </Td>
                <Td>
                  {/* the payout and its date in one cell: 8 columns fit a 1280px laptop */}
                  <span className="flex flex-col items-start gap-0.5">
                    <PayoutChip row={r} lang={lang} base={base} back={payoutBack} />
                    <PayoutDate row={r} lang={lang} />
                  </span>
                </Td>
              </>
            )}
            <Td align="right">
              <ChargeCell row={r} lang={lang} id={`${idPrefix}-c-${r.id}`} />
            </Td>
            <Td align="right">
              <FeeCell row={r} lang={lang} id={`${idPrefix}-f-${r.id}`} />
            </Td>
            <Td align="right" className="text-ink">
              {/* with the checkbox column, a 1280px laptop's table (card ≈ 975px) only fits without the currency code:
                  below 64rem it moves into the amount's tooltip, as in the stacked list */}
              <span className="font-semibold" title={selectable ? withCode(r.net, r.currency, lang) : undefined}>
                {formatMoney(r.net, r.currency, lang)}
              </span>
              <span className={cx("text-subdued", selectable && "@max-[64rem]:hidden")}> {r.currency}</span>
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
 * Inside a payout (`inPayout`) the last line has only the amounts.
 */
function TxnList({ rows, lang, timeZone, base, idPrefix, dateHeader, inPayout, payoutBack, selectable, className }: ViewProps) {
  const t = payoutsMessages[lang];
  return (
    <div className={className}>
      {/* relative: the selection bar covers this header row */}
      <div className="relative flex h-9 items-center justify-between gap-3 border-b border-line bg-surface-muted px-4 text-xs font-medium whitespace-nowrap text-subdued">
        <span className="flex min-w-0 items-center gap-1.5">
          {selectable ? (
            <span className="mr-1.5 flex">
              <SelectAllControl />
            </span>
          ) : null}
          {dateHeader}
          {inPayout ? null : (
            <>
              <span aria-hidden>·</span>
              {/* same help as the table's Payout header */}
              <span className="inline-flex items-center gap-1">
                {t.colPayoutDate}
                <PayoutDateHelp id={`${idPrefix}-lpdhelp`} lang={lang} />
              </span>
            </>
          )}
        </span>
        <span>{t.colNet}</span>
      </div>
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const showCharge =
            chargePresentment(r) != null || formatMoney(r.amount, r.currency, lang) !== formatMoney(r.net, r.currency, lang);
          const showFee = r.fee !== 0 || feeLines(r).length > 0;
          const body = (
            <>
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
              {inPayout && !showCharge && !showFee ? null : (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  {inPayout ? null : (
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <TxnStatusBadge status={r.payout.status} lang={lang} />
                      <PayoutDate row={r} lang={lang} />
                      {/* also when the payout's date couldn't be looked up */}
                      <PayoutChip row={r} lang={lang} base={base} back={payoutBack} />
                    </span>
                  )}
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
              )}
            </>
          );
          return selectable ? (
            <li key={r.id} className={cx("flex gap-3 px-4 py-2.5", tickedRowClass)}>
              <RowCheckbox id={r.id} label={rowLabel(r, lang, timeZone)} variant="inline" />
              <div className="flex min-w-0 flex-1 flex-col gap-1">{body}</div>
            </li>
          ) : (
            <li key={r.id} className="flex flex-col gap-1 px-4 py-2.5">
              {body}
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
      {/* long labels ("Dispute prevention fee debit") wrap so the table fits a laptop screen */}
      <span className="max-w-[170px] whitespace-normal text-balance text-ink">{txnRowLabel(row, lang)}</span>
      {row.test ? <Badge tone="warning">{payoutsMessages[lang].testBadge}</Badge> : null}
    </span>
  );
}

/** Payout date under the payout chip; "Estimated 28 Nov 2026" while the transaction is pending. */
function PayoutDate({ row, lang }: { row: TxnRow; lang: Locale }) {
  if (!row.payoutDate) return null;
  const t = payoutsMessages[lang];
  const date = formatCalendarDate(row.payoutDate, lang);
  return (
    <span className="text-xs whitespace-nowrap text-subdued" title={t.colPayoutDate}>
      {row.payoutDateEstimated ? `${t.estimated} ${date}` : date}
    </span>
  );
}

/** "#147006193888" chip linking to the payout (whenever the row has a payout id, with or without its date). */
function PayoutChip({ row, lang, base, back }: { row: TxnRow; lang: Locale; base: string; back: string }) {
  if (!row.payout.id) return null;
  const t = payoutsMessages[lang];
  return (
    <Link
      href={payoutHref(base, row.payout.id, back)}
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
