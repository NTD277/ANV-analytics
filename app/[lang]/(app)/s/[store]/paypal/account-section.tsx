import Link from "next/link";
import { ClearFilters, FilterPill } from "@/components/client/filters";
import { one, pageNumber, pickMany, type SP } from "@/components/payouts/params";
import { Money, PaypalErrorBanner, totalsByCurrency } from "@/components/payouts/ui";
import { CursorPagination, hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, cx, EmptyState, Table, Td, Th, type BadgeTone } from "@/components/ui/primitives";
import type { ResolvedRange } from "@/lib/date-range";
import { formatDate, formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { getStorePaypalActivity, listStorePaypalPayments, ordersSince, ownTransactions, parsePaypalView } from "@/lib/paypal/attribution";
import { EVENT_GROUPS } from "@/lib/paypal/events";
import { eventLabel } from "@/lib/paypal/labels";
import { getPaypalBalances, getPaypalTransactions, MAX_PAYPAL_ROWS, type PaypalTxn } from "@/lib/paypal/reporting";
import { findOrdersByPaymentIds, isPaymentIdLike } from "@/lib/shopify/paypal-orders";
import type { StoreContext } from "@/lib/store-context";
import { listStores, normalizeShopDomain } from "@/lib/stores/repository";

/** Section (b): the PayPal account itself, through PayPal's Reporting API (Transaction Search + Balances). */

const PAGE_SIZE = 50;

const PP_STATUS_TONE: Record<string, BadgeTone> = { S: "success", P: "attention", D: "critical", V: "warning" };

/* ------------------------------------------------------------------ balances */

export async function PaypalBalancesCard({ ctx }: { ctx: StoreContext }) {
  const t = paypalMessages[ctx.lang];
  const res = await getPaypalBalances(ctx.store.paypalSource);
  if (!res.ok) {
    return (
      <Card title={t.balances} padded={false}>
        <PaypalErrorBanner error={res.error} lang={ctx.lang} />
      </Card>
    );
  }
  const { asOf } = res.data;
  // currencies the account holds nothing in (0.00 AU$, 0.00 €, …) are left out; the primary one always shows
  const balances = res.data.balances.filter((b) => b.primary || b.total !== 0 || b.available !== 0 || b.withheld !== 0);
  const shared = ctx.store.paypalSharedWith;
  return (
    <Card title={shared ? fmt(t.balancesShared, { count: shared.length }) : t.balances}>
      {balances.length ? (
        <ul className="flex flex-col gap-3">
          {balances.map((b) => (
            <li key={b.currency} className="flex flex-col gap-1">
              <p className="flex items-baseline gap-2">
                <span className="text-2xl leading-8 font-semibold text-ink tnum">{formatMoney(b.available, b.currency, ctx.lang)}</span>
                <span className="text-xs text-subdued">{t.available}</span>
                {b.primary && balances.length > 1 ? <Badge>{t.primary}</Badge> : null}
              </p>
              <p className="text-xs text-subdued tnum">
                {t.withheld}: {formatMoney(b.withheld, b.currency, ctx.lang)} · {t.totalBalance}: {formatMoney(b.total, b.currency, ctx.lang)}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-subdued">{t.noBalances}</p>
      )}
      {asOf ? <p className="mt-3 text-xs text-faint">{fmt(t.asOf, { time: formatDateTime(asOf, ctx.timeZone, ctx.lang) })}</p> : null}
    </Card>
  );
}

/* ------------------------------------------------------------------ withdrawals to bank (PayPal "payouts") */

/** Account-level: on a shared account it shows in the "whole account" view only (no store owns a withdrawal). */
export async function PaypalWithdrawalsCard({ ctx, range }: { ctx: StoreContext; range: ResolvedRange }) {
  const t = paypalMessages[ctx.lang];
  const res = await getPaypalTransactions(ctx.store.paypalSource, range.from, range.to, ctx.timeZone);
  if (!res.ok) return null; // the activity card below explains the error
  const withdrawals = res.data.rows.filter((r) => r.group === "withdrawal" && r.status !== "D");
  const totals = totalsByCurrency(withdrawals, (r) => ({ amount: -r.gross, fee: -r.fee, net: -r.net }));
  const last = withdrawals[0];
  return (
    <Card title={t.withdrawalsTitle} className="ring-1 ring-accent/30">
      {withdrawals.length ? (
        <>
          <div className="flex flex-wrap items-baseline gap-x-5">
            {totals.map((x) => (
              <p key={x.currency} className="text-2xl leading-8 font-semibold text-ink tnum">
                {formatMoney(x.amount, x.currency, ctx.lang)}
              </p>
            ))}
          </div>
          <p className="text-xs text-subdued">
            {fmt(t.withdrawalsCount, { count: formatNumber(withdrawals.length, ctx.lang) })}
            {last ? ` · ${fmt(t.lastWithdrawal, { date: formatDate(last.date, ctx.timeZone, ctx.lang) })}` : ""}
          </p>
        </>
      ) : (
        <p className="text-subdued">{t.noWithdrawals}</p>
      )}
      <p className="mt-3 text-xs text-subdued">{t.withdrawalsHint}</p>
    </Card>
  );
}

/* ------------------------------------------------------------------ activity: summary + table */

export async function PaypalActivity({ ctx, sp, range }: { ctx: StoreContext; sp: SP; range: ResolvedRange }) {
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  // a shared PayPal account: only this store's transactions unless ?view=account
  const res = await getStorePaypalActivity(ctx.storeId, range.from, range.to, ctx.timeZone, parsePaypalView(one(sp.view)));
  if (!res.ok) {
    return (
      <Card padded={false}>
        <PaypalErrorBanner error={res.error} lang={ctx.lang} />
      </Card>
    );
  }
  const { rows, truncated, lastRefreshed } = res.data;
  const events = pickMany(sp.event, EVENT_GROUPS);
  const filtered = events.length ? rows.filter((r) => events.includes(r.group)) : rows;
  const pages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const page = Math.min(pageNumber(sp.page), pages);
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // PayPal invoice id = Shopify payment id (Express Checkout) → link the Shopify order when it matches.
  let orderByInvoice: Record<string, { id: string; name: string }> = res.data.orders ?? {};
  if (!res.data.orders) {
    const ids = [...new Set(pageRows.map((r) => r.invoiceId).filter(isPaymentIdLike))].sort();
    const matches = ids.length ? await findOrdersByPaymentIds(ctx.storeId, ids) : null;
    orderByInvoice = matches?.ok ? matches.data : {};
  }

  const path = `${ctx.base}/paypal`;
  const pageHref = (p: number) => hrefWith(path, sp, { page: p > 1 ? String(p) : null });

  return (
    <>
      {/* "Activity by event" (PaypalSummaryCard) is hidden at the user's request (2026-11-16) */}
      <Card padded={false}>
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-2">
          <FilterPill
            label={t.filterEvent}
            param="event"
            options={EVENT_GROUPS.map((g) => ({ value: g, label: t[`ev_${g}`] }))}
            selected={events}
            clearLabel={c.clear}
          />
          {events.length ? <ClearFilters params={["event"]} label={c.clearAll} /> : null}
          <span className="ml-auto px-1 text-xs text-subdued">
            {t.latency}
            {lastRefreshed ? ` · ${fmt(t.asOf, { time: formatDateTime(lastRefreshed, ctx.timeZone, ctx.lang) })}` : ""}
          </span>
        </div>
        {truncated ? (
          <div className="p-3">
            <Banner tone="warning" title={fmt(t.truncated, { count: formatNumber(MAX_PAYPAL_ROWS, ctx.lang) })} />
          </div>
        ) : null}
        {pageRows.length ? (
          <ActivityTable rows={pageRows} ctx={ctx} orderByInvoice={orderByInvoice} />
        ) : events.length ? (
          <EmptyState title={c.noResults} hint={c.noResultsHint} />
        ) : (
          <EmptyState title={t.noAccountTxns} hint={t.noAccountTxnsHint} />
        )}
        {pages > 1 ? (
          <CursorPagination
            prevHref={page > 1 ? pageHref(page - 1) : null}
            nextHref={page < pages ? pageHref(page + 1) : null}
            label={fmt(t.pageOf, { page, pages })}
            prevLabel={c.previous}
            nextLabel={c.next}
          />
        ) : null}
      </Card>
    </>
  );
}

/* ------------------------------------------------------------------ shared account: money per store */

type SplitRow = {
  id: string;
  name: string;
  currency: string;
  payments: number;
  paid: number;
  fees: number;
  refunds: number;
  held: number;
  net: number;
};

/**
 * One PayPal account used by several stores: each store's share of the selected dates — its transactions are those
 * whose invoice ID is one of its PayPal orders' payment IDs. Transactions of no store (withdrawals, conversions,
 * payments from elsewhere) are left out.
 */
export async function PaypalStoreSplit({ ctx, sp, range }: { ctx: StoreContext; sp: SP; range: ResolvedRange }) {
  const t = paypalMessages[ctx.lang];
  const shared = ctx.store.paypalSharedWith;
  if (!shared) return null;
  const [res, stores] = await Promise.all([
    getPaypalTransactions(ctx.store.paypalSource, range.from, range.to, ctx.timeZone),
    listStores(),
  ]);
  if (!res.ok) return null; // the activity card explains the error
  const since = ordersSince(range.from);
  const perStore = await Promise.all(
    shared.map(async (id) => ({ id, own: await listStorePaypalPayments(id, since) })),
  );
  const rows: SplitRow[] = [];
  const failed: string[] = [];
  for (const { id, own } of perStore) {
    const name = stores.find((s) => s.id === id)?.label ?? id;
    if (!own.ok) {
      failed.push(name);
      continue;
    }
    const mine = ownTransactions(res.data.rows, own.data.payments).filter((r) => r.status !== "D");
    const currencies = [...new Set(mine.map((r) => r.currency))].sort();
    for (const currency of currencies.length ? currencies : [""]) {
      const x = mine.filter((r) => r.currency === currency);
      const sum = (pick: (r: PaypalTxn) => number, only?: (r: PaypalTxn) => boolean) =>
        Math.round(x.filter((r) => !only || only(r)).reduce((n, r) => n + pick(r), 0) * 100) / 100;
      rows.push({
        id,
        name,
        currency,
        payments: x.filter((r) => r.group === "payment").length,
        paid: sum((r) => r.gross, (r) => r.group === "payment"),
        fees: sum((r) => r.fee),
        refunds: sum((r) => r.gross, (r) => r.group === "refund"),
        held: sum((r) => r.net, (r) => r.group === "hold"),
        net: sum((r) => r.net),
      });
    }
  }
  rows.sort((a, b) => b.net - a.net || a.name.localeCompare(b.name));
  const money = (v: number, currency: string, opts?: { muted?: boolean; strong?: boolean }) =>
    currency ? <Money value={v} currency={currency} lang={ctx.lang} {...opts} /> : <span className="text-faint">—</span>;
  return (
    <Card title={t.splitTitle} padded={false}>
      <p className="px-4 pt-1 text-xs text-subdued">{t.splitHint}</p>
      <div className="mt-3">
        <Table>
          <thead>
            <tr>
              <Th>{t.splitStore}</Th>
              <Th align="right">{t.splitPayments}</Th>
              <Th align="right">{t.gross}</Th>
              <Th align="right">{t.fee}</Th>
              <Th align="right">{t.ev_refund}</Th>
              <Th align="right">{t.splitHeld}</Th>
              <Th align="right">{t.net}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const current = r.id === ctx.storeId;
              return (
                <tr
                  key={`${r.id}-${r.currency}`}
                  className={cx("[&:last-child>td]:border-b-0", current && "bg-badge-info/40")}
                  aria-current={current ? "true" : undefined}
                >
                  <Td>
                    <Link
                      href={hrefWith(`/${ctx.lang}/s/${r.id}/paypal`, sp, { page: null, view: null })}
                      className={cx("hover:underline", current ? "font-semibold text-ink" : "text-accent")}
                    >
                      {r.name}
                    </Link>
                    {r.currency && rows.some((x) => x.currency !== r.currency) ? (
                      <span className="ml-1 text-xs text-subdued">{r.currency}</span>
                    ) : null}
                  </Td>
                  <Td align="right">{formatNumber(r.payments, ctx.lang)}</Td>
                  <Td align="right">{money(r.paid, r.currency)}</Td>
                  <Td align="right">{money(r.fees, r.currency, { muted: true })}</Td>
                  <Td align="right">{money(r.refunds, r.currency)}</Td>
                  <Td align="right">{money(r.held, r.currency)}</Td>
                  <Td align="right">{money(r.net, r.currency, { strong: true })}</Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      </div>
      {failed.length ? (
        <p className="px-4 py-3 text-xs text-negative">{fmt(t.splitFailed, { stores: failed.join(", ") })}</p>
      ) : null}
    </Card>
  );
}

/** "Activity by event": totals per event group. Not shown at the moment (see PaypalActivity). */
export function PaypalSummaryCard({ rows, lang }: { rows: PaypalTxn[]; lang: Locale }) {
  const t = paypalMessages[lang];
  const groups = EVENT_GROUPS.flatMap((g) =>
    totalsByCurrency(
      rows.filter((r) => r.group === g && r.status !== "D"),
      (r) => ({ amount: r.gross, fee: r.fee, net: r.net }),
    ).map((x) => ({ group: g, ...x })),
  );
  if (!groups.length) return null;
  return (
    <Card title={t.summaryTitle} padded={false}>
      <div className="mt-3">
        <Table>
          <thead>
            <tr>
              <Th>{t.event}</Th>
              <Th align="right">{t.count}</Th>
              <Th align="right">{t.gross}</Th>
              <Th align="right">{t.fee}</Th>
              <Th align="right">{t.net}</Th>
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => (
              <tr
                key={`${g.group}-${g.currency}`}
                className={cx("[&:last-child>td]:border-b-0", g.group === "withdrawal" && "bg-badge-info/40 font-medium")}
              >
                <Td>
                  {t[`ev_${g.group}`]}
                  {groups.some((x) => x.currency !== g.currency) ? <span className="ml-1 text-xs text-subdued">{g.currency}</span> : null}
                </Td>
                <Td align="right">{formatNumber(g.count, lang)}</Td>
                <Td align="right">
                  <Money value={g.amount} currency={g.currency} lang={lang} />
                </Td>
                <Td align="right">
                  <Money value={g.fee} currency={g.currency} lang={lang} muted />
                </Td>
                <Td align="right">
                  <Money value={g.net} currency={g.currency} lang={lang} strong />
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
    </Card>
  );
}

function ActivityTable({
  rows,
  ctx,
  orderByInvoice,
}: {
  rows: PaypalTxn[];
  ctx: StoreContext;
  orderByInvoice: Record<string, { id: string; name: string }>;
}) {
  const t = paypalMessages[ctx.lang];
  const st = t as Record<string, string>;
  return (
    <Table>
      <thead>
        <tr>
          <Th>{t.date}</Th>
          <Th>{t.event}</Th>
          <Th>{t.status}</Th>
          <Th>{t.counterparty}</Th>
          <Th>{t.invoice}</Th>
          <Th align="right">{t.gross}</Th>
          <Th align="right">{t.fee}</Th>
          <Th align="right">{t.net}</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => {
          const order = r.invoiceId ? orderByInvoice[r.invoiceId] : undefined;
          return (
            <tr
              key={`${r.id}-${i}`}
              className={cx("hover:bg-surface-hover [&:last-child>td]:border-b-0", r.group === "withdrawal" && "bg-badge-info/40")}
            >
              <Td className="text-subdued">{formatDateTime(r.date, ctx.timeZone, ctx.lang)}</Td>
              <Td>
                <span className="flex flex-col leading-4">
                  <span className={cx("text-ink", r.group === "withdrawal" && "font-semibold")}>{eventLabel(r.code, r.group, ctx.lang)}</span>
                  <span className="font-mono text-[11px] text-faint" title={t.transactionId}>
                    {r.code} · {r.id}
                  </span>
                </span>
              </Td>
              <Td>
                <Badge tone={PP_STATUS_TONE[r.status] ?? "neutral"}>{st[`pst_${r.status}`] ?? (r.status || "—")}</Badge>
              </Td>
              <Td className="max-w-56 truncate">
                <span title={r.item ?? undefined}>{r.name ?? "—"}</span>
              </Td>
              <Td>
                {order ? (
                  <span className="flex flex-col leading-4">
                    <Link href={`${ctx.base}/orders/${order.id}`} className="font-medium text-accent hover:underline" title={t.matchHint}>
                      {order.name}
                    </Link>
                    <span className="font-mono text-[11px] text-faint">{r.invoiceId}</span>
                  </span>
                ) : (
                  <span className="font-mono text-xs text-subdued">{r.invoiceId ?? "—"}</span>
                )}
              </Td>
              <Td align="right">
                <Money value={r.gross} currency={r.currency} lang={ctx.lang} />
              </Td>
              <Td align="right">
                <Money value={r.fee} currency={r.currency} lang={ctx.lang} muted />
              </Td>
              <Td align="right">
                <Money value={r.net} currency={r.currency} lang={ctx.lang} strong />
              </Td>
            </tr>
          );
        })}
      </tbody>
    </Table>
  );
}

/* ------------------------------------------------------------------ setup instructions (no PayPal credentials) */

/** The SHOPIFY_STORE_<KEY>_ prefix of this store when it is configured from env vars (key name only, never values). */
function envKeyFor(domain: string): string | null {
  for (const [name, value] of Object.entries(process.env)) {
    const m = name.match(/^SHOPIFY_STORE_([A-Z0-9_]+?)_DOMAIN$/);
    if (m && value && normalizeShopDomain(value) === domain) return m[1];
  }
  return null;
}

export function PaypalSetupCard({ ctx }: { ctx: StoreContext }) {
  const t = paypalMessages[ctx.lang];
  const key = (ctx.store.source === "env" && envKeyFor(ctx.store.domain)) || "<KEY>";
  const prefix = `SHOPIFY_STORE_${key}_`;
  return (
    <Card title={t.setupTitle}>
      <div className="flex flex-col gap-3">
        <p>{t.setupIntro}</p>
        <ol className="flex list-decimal flex-col gap-1.5 pl-5">
          <li>
            {t.setupStep1}{" "}
            <a
              href="https://developer.paypal.com/dashboard/applications/live"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-accent hover:underline"
            >
              developer.paypal.com ↗
            </a>
          </li>
          <li>{t.setupStep2}</li>
          <li>{t.setupStep3}</li>
          <li>{t.setupStep4}</li>
          <li>
            {t.setupStep5}
            <pre className="mt-1.5 overflow-x-auto rounded-lg bg-surface-muted p-3 font-mono text-xs leading-5 text-ink">
              {`${prefix}PAYPAL_CLIENT_ID=…\n${prefix}PAYPAL_CLIENT_SECRET=…\n# ${prefix}PAYPAL_SANDBOX=1` +
                (ctx.store.paypalEmail ? "" : `\n# ${prefix}PAYPAL_EMAIL=…`)}
            </pre>
          </li>
        </ol>
        {key === "<KEY>" ? <p className="text-xs text-subdued">{t.setupKeyNote}</p> : null}
        <p className="text-xs text-subdued">{t.setupDelay}</p>
      </div>
    </Card>
  );
}
