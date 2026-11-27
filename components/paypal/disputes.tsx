import Link from "next/link";
import type { ReactNode } from "react";
import { IconExternal } from "@/components/ui/icons";
import { Badge, Card, cx, Table, Td, Th, type BadgeTone } from "@/components/ui/primitives";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import type { PaypalDispute } from "@/lib/paypal/disputes";

/**
 * "Open disputes" (lib/paypal/disputes.ts): on a store's PayPal page that store's, on the PayPal account page every
 * account's. One row per dispute, soonest seller deadline first: the deadline ("còn N ngày"), reason and stage, the
 * order (and its store / PayPal account on the account page) and the amount; the first SHOWN rows, the rest behind
 * "Show N more disputes" (the title's count is all of them). Answering happens in PayPal's Resolution Center — the
 * dashboard only reads.
 */

const DAY = 86_400_000;
/** A deadline this close (or passed) is shown in red. */
const URGENT_MS = 3 * DAY;

export type DisputeRow = PaypalDispute & {
  /** The Shopify order the dispute is for, when its invoice ID matched one. */
  order: { href: string; name: string } | null;
  /** The order's store (account page). */
  store?: string | null;
  /** The PayPal account's name (account page). */
  account?: string;
};

/**
 * Columns from these widths of the table itself up (container queries): narrow tables keep the dispute and its
 * amount, the order (· store · account) goes under the reason.
 */
const COL = {
  order: "hidden @xl:table-cell",
  account: "hidden @3xl:table-cell",
} as const;

/**
 * Rows shown before "Show N more disputes". The account page lists every account's (hundreds: 338 on 2026-11-26, a
 * table ~44,000px tall on a phone that buried the account's activity below it).
 */
const SHOWN = 15;

/** Resolution Center of the signed-in PayPal account (sandbox accounts: the sandbox site). */
export function resolutionCenterUrl(sandbox: boolean): string {
  return sandbox ? "https://www.sandbox.paypal.com/resolutioncenter" : "https://www.paypal.com/resolutioncenter";
}

/** "Hạn phản hồi: còn 4 ngày" / "Chờ người mua phản hồi" … and its tone. */
export function disputeDue(d: PaypalDispute, nowMs: number, lang: Locale): { label: string; tone: BadgeTone } {
  const t = paypalMessages[lang] as Record<string, string>;
  if (d.state === "REQUIRED_ACTION" && d.sellerDue) {
    const left = Date.parse(d.sellerDue) - nowMs;
    const days = Math.floor(left / DAY);
    const label =
      left < 0 ? t.disputesOverdue : days < 1 ? t.disputesDueToday : days === 1 ? t.disputesDueDay : fmt(t.disputesDueDays, { count: days });
    return { label, tone: left < URGENT_MS ? "critical" : "warning" };
  }
  return { label: t[`dstate_${d.state}`] ?? d.state, tone: d.state === "REQUIRED_ACTION" ? "warning" : "neutral" };
}

function reasonLabel(d: PaypalDispute, lang: Locale): string {
  const t = paypalMessages[lang] as Record<string, string>;
  const reason = d.reason ? (t[`dreason_${d.reason}`] ?? d.reason) : t.dreason_OTHER;
  const stage = d.stage ? (t[`dstage_${d.stage}`] ?? d.stage) : null;
  return stage ? `${reason} · ${stage}` : reason;
}

export function PaypalDisputesCard({
  lang,
  timeZone,
  nowMs,
  rows,
  hint,
  empty,
  sandbox = false,
  showAccount = false,
  notes,
}: {
  lang: Locale;
  /** Zone of the deadlines' dates: the store's, or UTC on the account page. */
  timeZone: string;
  /** The page's "now" (request time) for "N days left". */
  nowMs: number;
  rows: DisputeRow[];
  hint: string;
  /** Said when there is no row (e.g. "No open disputes"); nothing when omitted. */
  empty?: string;
  sandbox?: boolean;
  /** The account page: a "PayPal account" column and the store next to each order. */
  showAccount?: boolean;
  /** Lines under the table (accounts that couldn't be read, orders that couldn't be matched …). */
  notes?: ReactNode;
}) {
  const t = paypalMessages[lang];
  const center = (
    <a
      href={resolutionCenterUrl(sandbox)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex shrink-0 items-center gap-1 text-[13px] font-medium text-accent hover:underline"
    >
      {t.disputesOpenCenter}
      <IconExternal size={14} />
    </a>
  );
  // the soonest deadlines (the rows come sorted by deadline), the rest behind a native disclosure (no JS) — never a
  // single row: the toggle would take its room
  const shown = rows.length > SHOWN + 1 ? SHOWN : rows.length;
  const row = (d: DisputeRow) => {
    const due = disputeDue(d, nowMs, lang);
    const order = d.order ? (
      <Link href={d.order.href} className="font-medium text-accent hover:underline">
        {d.order.name}
      </Link>
    ) : d.invoiceId ? (
      <span className="font-mono text-xs [overflow-wrap:anywhere]" title={t.invoice}>
        {d.invoiceId}
      </span>
    ) : (
      <span className="text-faint">—</span>
    );
    return (
      <tr key={`${d.account ?? ""}|${d.id}`} className="align-top [&:last-child>td]:border-b-0">
        <Td wrap>
          <span className="flex flex-col items-start gap-0.5">
            <Badge tone={due.tone}>{due.label}</Badge>
            <span className="text-ink">{reasonLabel(d, lang)}</span>
            <span className="text-xs text-subdued">
              <span className="font-mono">{d.id}</span>
              {d.state === "REQUIRED_ACTION" && d.sellerDue ? ` · ${fmt(t.disputesDueOn, { time: formatDateTime(d.sellerDue, timeZone, lang) })}` : ""}
            </span>
            {/* the hidden Order (· store · account) columns */}
            <span className="text-xs text-subdued @xl:hidden">
              {order}
              {showAccount && d.store ? ` · ${d.store}` : ""}
            </span>
            {/* an email has no break opportunity: without this it would widen the column past a 360px phone */}
            {showAccount && d.account ? <span className="text-xs text-subdued [overflow-wrap:anywhere] @3xl:hidden">{d.account}</span> : null}
          </span>
        </Td>
        <Td wrap className={COL.order}>
          <span className="flex flex-col leading-5">
            {order}
            {showAccount && d.store ? <span className="text-xs text-subdued">{d.store}</span> : null}
          </span>
        </Td>
        {showAccount ? (
          <Td wrap className={cx(COL.account, "text-subdued")}>
            <span className="[overflow-wrap:anywhere]">{d.account}</span>
          </Td>
        ) : null}
        <Td align="right">
          <span className="font-semibold text-ink tnum">{formatMoney(d.amount, d.currency, lang)}</span>
        </Td>
      </tr>
    );
  };
  // both parts in the same @container: the same columns at every width
  const table = (list: DisputeRow[]) => (
    <Table>
      <thead>
        <tr>
          <Th>{t.disputesColumn}</Th>
          <Th className={COL.order}>{showAccount ? t.accountOrderStore : t.order}</Th>
          {showAccount ? <Th className={COL.account}>{t.allBalancesAccount}</Th> : null}
          <Th align="right">{t.amount}</Th>
        </tr>
      </thead>
      <tbody>{list.map(row)}</tbody>
    </Table>
  );
  return (
    <Card
      title={
        <span className="inline-flex items-center gap-2">
          {t.disputesTitle}
          {rows.length ? <Badge tone={rows.some((r) => disputeDue(r, nowMs, lang).tone === "critical") ? "critical" : "warning"}>{rows.length}</Badge> : null}
        </span>
      }
      action={rows.length ? center : undefined}
      padded={false}
    >
      <p className="max-w-3xl px-4 pt-1 pb-3 text-xs text-subdued">
        {hint} {rows.length ? t.disputesCenterHint : null}
      </p>
      {rows.length ? (
        <div className="@container border-t border-line">
          {table(rows.slice(0, shown))}
          {shown < rows.length ? (
            <details className="border-t border-line">
              <summary className="cursor-pointer px-4 py-2 text-[13px] font-medium text-accent select-none">
                {fmt(t.disputesMore, { count: formatNumber(rows.length - shown, lang) })}
              </summary>
              <div className="border-t border-line">{table(rows.slice(shown))}</div>
            </details>
          ) : null}
        </div>
      ) : empty ? (
        <p className="px-4 pb-4 text-subdued">{empty}</p>
      ) : null}
      {notes ? <div className="flex flex-col gap-0.5 border-t border-line px-4 py-3 text-xs text-subdued">{notes}</div> : null}
    </Card>
  );
}
