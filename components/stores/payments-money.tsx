import Link from "next/link";
import { Fragment } from "react";
import { Card, cx, Table, Td, Th } from "@/components/ui/primitives";
import { hasSuperadmin } from "@/lib/auth/require";
import { formatDate, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { storesMoneyMessages } from "@/lib/i18n/messages/stores";
import { loadStatus } from "@/lib/shopify/overview";
import { getPaymentsAccount, listPayouts, signedNet } from "@/lib/shopify/payouts";
import type { PublicStore } from "@/lib/stores/repository";

/**
 * Home page, super admin only: every store's Shopify Payments money in one place — its balance and its scheduled
 * payouts (count, amount, next date), and their totals per currency, never converted (like the PayPal account page's
 * "Balances of all PayPal accounts"). Money across stores is the super admin's view (user's rule, 2026-11-26): with
 * the normal password this renders nothing at all — no heading, no skeleton (the page's Suspense fallback is null).
 * Reads the per-store cached getPaymentsAccount / listPayouts the store's Payouts page uses; read-only.
 */

type Money = { currency: string; amount: number };
type Row = {
  store: PublicStore;
  name: string;
  timeZone: string;
  balance: Money[] | null;
  scheduled: { count: number; total: Money[]; next: string | null } | null;
  error: string | null;
};

const cents = (n: number) => Math.round(n * 100) / 100 || 0;

/** Amounts summed per currency (rounded to cents), the most common currency first. */
function sumByCurrency(lists: Money[][]): Money[] {
  const map = new Map<string, { amount: number; n: number }>();
  for (const list of lists) {
    for (const m of list) {
      const cur = map.get(m.currency) ?? { amount: 0, n: 0 };
      cur.amount += m.amount;
      cur.n += 1;
      map.set(m.currency, cur);
    }
  }
  return [...map]
    .sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))
    .map(([currency, v]) => ({ currency, amount: cents(v.amount) }));
}

async function loadRow(store: PublicStore, lang: Locale): Promise<Row | null> {
  const t = storesMoneyMessages[lang];
  const status = await loadStatus(store.id);
  if (!status.ok || !status.features.payments) return null;
  const name = store.label ?? status.shop.name;
  const timeZone = status.shop.ianaTimezone;
  const [account, payouts] = await Promise.all([
    getPaymentsAccount(store.id),
    listPayouts(store.id, { statuses: ["SCHEDULED"], from: null, toExclusive: null, after: null, before: null }),
  ]);
  const balance = account.ok ? account.data.balance.map((b) => ({ currency: b.currency, amount: b.amount })) : null;
  // a scheduled WITHDRAWAL takes money from the bank account: it counts against the payouts (the Payouts page's rule)
  const scheduled = payouts.ok
    ? {
        count: payouts.data.rows.length,
        total: sumByCurrency(payouts.data.rows.map((p) => [{ currency: p.currency, amount: signedNet(p) }])),
        next: payouts.data.rows.map((p) => p.issuedAt).sort()[0] ?? null,
      }
    : null;
  const failed = !account.ok ? account.error : !payouts.ok ? payouts.error : null;
  return { store, name, timeZone, balance, scheduled, error: failed ? fmt(t.failed, { message: failed.message }) : null };
}

function Lines({ items, lang, strong = false }: { items: Money[]; lang: Locale; strong?: boolean }) {
  if (!items.length) return <span className="text-faint">—</span>;
  return (
    <div className="flex flex-col">
      {items.map((m) => (
        <span key={m.currency} className={cx("tnum", strong ? "font-semibold text-ink" : m.amount === 0 ? "text-faint" : "text-ink")}>
          {formatMoney(m.amount, m.currency, lang)}
        </span>
      ))}
    </div>
  );
}

/*
 * Columns follow the card's width (container queries), not the viewport: the sidebar takes 240px from md up, so a
 * 768–844px tablet has a 480–556px card. Full literals (Tailwind only generates classes it finds in the source).
 *   ≥ @xl (36rem)  Store | Balance | Scheduled payouts | Next payout
 *   ≥ @md (28rem)  the next payout date moves under the store
 *   <  @md         phones: the scheduled payouts move under the balance too, so no amount is cut at the card edge
 */
const NEXT_COL = "@max-xl:hidden";
const NEXT_LINE = "@xl:hidden";
const SCHEDULED_COL = "@max-md:hidden";
const SCHEDULED_LINE = "@md:hidden";

function countLabel(count: number, lang: Locale): string {
  const t = storesMoneyMessages[lang];
  return count === 1 ? t.scheduledOne : fmt(t.scheduledMany, { count: formatNumber(count, lang) });
}

/** Narrow cards: "Scheduled payouts: $790.63 · 2 payouts" under the balance (null `items` = couldn't be loaded). */
function ScheduledLine({ items, count, lang, strong = false }: { items: Money[] | null; count: number; lang: Locale; strong?: boolean }) {
  return (
    <p className={cx("mt-1 text-xs whitespace-normal text-subdued", SCHEDULED_LINE)}>
      {storesMoneyMessages[lang].colScheduled}:{" "}
      {items?.length ? (
        items.map((m, i) => (
          <Fragment key={m.currency}>
            {i ? ", " : null}
            <span className={cx("whitespace-nowrap tnum text-ink", strong && "font-semibold")}>{formatMoney(m.amount, m.currency, lang)}</span>
          </Fragment>
        ))
      ) : (
        <span className="text-faint">—</span>
      )}
      {count ? <span className="whitespace-nowrap"> · {countLabel(count, lang)}</span> : null}
    </p>
  );
}

export async function StoresPaymentsMoney({ lang, stores }: { lang: Locale; stores: PublicStore[] }) {
  // super admin only, checked inside the page's Suspense (reads cookies); nothing at all for everyone else
  if (!(await hasSuperadmin())) return null;
  const t = storesMoneyMessages[lang];
  const loaded = await Promise.all(stores.map((s) => loadRow(s, lang)));
  const rows = loaded.filter((r): r is Row => r !== null).sort((a, b) => a.name.localeCompare(b.name));
  const notListed = stores.filter((_, i) => loaded[i] === null).map((s) => s.label ?? s.domain);
  const balanceTotal = sumByCurrency(rows.map((r) => r.balance ?? []));
  const scheduledTotal = sumByCurrency(rows.map((r) => r.scheduled?.total ?? []));
  const scheduledCount = rows.reduce((n, r) => n + (r.scheduled?.count ?? 0), 0);
  const counted = rows.filter((r) => r.balance).length;

  return (
    <Card title={t.title} padded={false}>
      <p className="px-4 pt-1 pb-3 text-xs text-subdued">
        {t.hint} {t.onlySuperadmin}
      </p>
      {rows.length ? (
        <div className="@container">
          <Table>
            <thead>
              <tr>
                <Th>{t.colStore}</Th>
                <Th align="right">{t.colBalance}</Th>
                <Th align="right" className={SCHEDULED_COL}>
                  {/* the long header wraps rather than widening the column past the card */}
                  <span className="whitespace-normal">{t.colScheduled}</span>
                </Th>
                <Th align="right" className={NEXT_COL}>
                  {t.colNext}
                </Th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.store.id} className="align-top">
                  <Td wrap>
                    <Link href={`/${lang}/s/${r.store.id}/payouts`} className="font-medium text-ink hover:underline">
                      {r.name}
                    </Link>
                    {r.error ? <p className="mt-0.5 text-xs text-negative">{r.error}</p> : null}
                    {/* narrow card: the next payout date moves under the store */}
                    {r.scheduled?.next ? (
                      <p className={cx("mt-0.5 text-xs text-subdued", NEXT_LINE)}>
                        {t.colNext}: {formatDate(r.scheduled.next, r.timeZone, lang)}
                      </p>
                    ) : null}
                  </Td>
                  <Td align="right">
                    {r.balance ? <Lines items={r.balance} lang={lang} /> : <span className="text-faint">—</span>}
                    <ScheduledLine items={r.scheduled?.total ?? null} count={r.scheduled?.count ?? 0} lang={lang} />
                  </Td>
                  <Td align="right" className={SCHEDULED_COL}>
                    {r.scheduled ? (
                      <>
                        <Lines items={r.scheduled.total} lang={lang} />
                        {r.scheduled.count ? <span className="text-xs text-subdued">{countLabel(r.scheduled.count, lang)}</span> : null}
                      </>
                    ) : (
                      <span className="text-faint">—</span>
                    )}
                  </Td>
                  <Td align="right" className={NEXT_COL}>
                    {r.scheduled?.next ? formatDate(r.scheduled.next, r.timeZone, lang) : <span className="text-faint">—</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="align-top bg-surface-muted">
                <Td wrap className="border-t border-line-strong">
                  <span className="font-semibold text-ink">{t.total}</span>
                  <span className="ml-2 text-xs text-subdued">{fmt(t.totalStores, { count: formatNumber(counted, lang) })}</span>
                </Td>
                <Td align="right" className="border-t border-line-strong">
                  <Lines items={balanceTotal} lang={lang} strong />
                  <ScheduledLine items={scheduledTotal} count={scheduledCount} lang={lang} strong />
                </Td>
                <Td align="right" className={cx("border-t border-line-strong", SCHEDULED_COL)}>
                  <Lines items={scheduledTotal} lang={lang} strong />
                  {scheduledCount ? <span className="text-xs text-subdued">{countLabel(scheduledCount, lang)}</span> : null}
                </Td>
                <Td className={cx("border-t border-line-strong", NEXT_COL)} />
              </tr>
            </tfoot>
          </Table>
        </div>
      ) : (
        <p className="px-4 pb-4 text-subdued">{t.none}</p>
      )}
      {notListed.length ? (
        <p className="border-t border-line px-4 py-3 text-xs text-subdued">{fmt(t.notListed, { stores: notListed.join(", ") })}</p>
      ) : null}
    </Card>
  );
}
