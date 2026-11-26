import { Fragment } from "react";
import { Badge, Card, cx, Skeleton, SkeletonTable, Table, Td, Th } from "@/components/ui/primitives";
import { formatCalendarDate, formatDateTime, formatMoney } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { PAYPAL_ACCOUNT_ZONE, type PaypalAccountContext } from "@/lib/paypal/account";
import { oldestAsOf } from "@/lib/paypal/balance-totals";
import { holdBuckets, type HoldBuckets, type HoldSchedule } from "@/lib/paypal/holds";
import { mapPool } from "@/lib/pool";
import { getPaypalBalances, getPaypalHoldSchedule } from "@/lib/paypal/reporting";
import type { StoreContext } from "@/lib/store-context";
import { AccountName, errorText, MoneyLines, NOTE_ABOVE, NoteRow, NoteText, pageAccounts } from "./balances";

/**
 * Under the balances on the PayPal account page: for every account with money on hold, when it should come back —
 * estimated from its reserve holds and their past releases (lib/paypal/holds.ts) — and the part with no date.
 * Accounts without money on hold aren't read. Sandbox accounts and accounts whose holds can't be read are listed but
 * left out of the total.
 */

/**
 * Columns shown from these widths of the table itself up (container queries on the wrapper: with the sidebar, the
 * viewport says little about the room the table has — a 768px tablet leaves it ~480px). Narrow tables (phones,
 * tablets): the account and its money on hold, with the part that has no date under it; the days are in "Day by
 * day" below.
 */
const SM = "hidden @xl:table-cell"; // next 7 days, no date
const MD = "hidden @3xl:table-cell"; // last estimated release
const LG = "hidden @5xl:table-cell"; // 8–30 days, after 30 days
/**
 * The page edge padding (`last:pr-4`) of the last column shown when the real last one is hidden: "On hold" on narrow
 * tables, "No date" until the "Last estimated release" column shows.
 */
const HELD_EDGE = "@max-xl:pr-4";
const UNDATED_EDGE = "@max-3xl:pr-4";

type Row = {
  account: PaypalAccountContext;
  buckets: HoldBuckets[];
  schedule: (HoldSchedule & { lastRefreshed: string | null }) | null;
  error: string | null;
};

const ZERO = (currency: string): HoldBuckets => ({ currency, held: 0, next7: 0, next30: 0, later: 0, undated: 0, lastDay: null });

/** Each currency's buckets summed over the accounts; the last day is the latest. */
function sumBuckets(lists: HoldBuckets[][]): HoldBuckets[] {
  const map = new Map<string, HoldBuckets>();
  for (const b of lists.flat()) {
    const cur = map.get(b.currency) ?? ZERO(b.currency);
    const r2 = (n: number) => Math.round(n * 100) / 100 || 0;
    map.set(b.currency, {
      currency: b.currency,
      held: r2(cur.held + b.held),
      next7: r2(cur.next7 + b.next7),
      next30: r2(cur.next30 + b.next30),
      later: r2(cur.later + b.later),
      undated: r2(cur.undated + b.undated),
      lastDay: [cur.lastDay, b.lastDay].filter((x): x is string => Boolean(x)).sort().at(-1) ?? null,
    });
  }
  return [...map.values()].sort((a, b) => b.held - a.held || a.currency.localeCompare(b.currency));
}

function DayLines({ items, lang }: { items: HoldBuckets[]; lang: Locale }) {
  return (
    <div className="flex flex-col">
      {items.map((b) => (
        <span key={b.currency} className={cx("tnum", !b.lastDay && "text-faint")}>
          {b.lastDay ? formatCalendarDate(b.lastDay, lang) : "—"}
        </span>
      ))}
    </div>
  );
}

function BucketCells({ items, lang, strong = false }: { items: HoldBuckets[]; lang: Locale; strong?: boolean }) {
  const col = (pick: (b: HoldBuckets) => number, bold = strong) => (
    <MoneyLines items={items} pick={(i) => pick(items[i])} lang={lang} strong={bold} />
  );
  const t = paypalMessages[lang];
  // A bucket whose column is hidden at this width shows its non-zero amounts under a visible cell instead, so the
  // visible figures always add up to the money on hold.
  const sub = (label: string, pick: (b: HoldBuckets) => number, className: string) => {
    const list = items.filter((b) => pick(b) !== 0);
    // one line per currency: "<bucket> <amount>"
    return list.length ? (
      <div className={cx("mt-0.5 text-xs", className)}>
        {list.map((b) => (
          <div key={b.currency}>
            <span className="text-subdued">{label}</span>{" "}
            <span className={cx("tnum", strong ? "font-semibold text-ink" : "text-ink")}>{formatMoney(pick(b), b.currency, lang)}</span>
          </div>
        ))}
      </div>
    ) : null;
  };
  return (
    <>
      <Td align="right" className={HELD_EDGE}>
        {col((b) => b.held, true)}
        {/* narrow tables: every bucket under the money on hold ("No date" first — most of it, often) */}
        {sub(t.holdsUndated, (b) => b.undated, "@xl:hidden")}
        {sub(t.holdsNext7, (b) => b.next7, "@xl:hidden")}
        {sub(t.holdsNext30, (b) => b.next30, "@xl:hidden")}
        {sub(t.holdsLater, (b) => b.later, "@xl:hidden")}
      </Td>
      <Td align="right" className={SM}>
        {col((b) => b.next7)}
        {/* medium tables: the 8–30 days and after 30 days columns are hidden, their amounts go here */}
        {sub(t.holdsNext30, (b) => b.next30, "@5xl:hidden")}
        {sub(t.holdsLater, (b) => b.later, "@5xl:hidden")}
      </Td>
      <Td align="right" className={LG}>
        {col((b) => b.next30)}
      </Td>
      <Td align="right" className={LG}>
        {col((b) => b.later)}
      </Td>
      <Td align="right" className={cx(SM, UNDATED_EDGE)}>
        {col((b) => b.undated)}
      </Td>
      <Td align="right" className={MD}>
        <DayLines items={items} lang={lang} />
      </Td>
    </>
  );
}

export async function PaypalAccountsHolds({ ctx, current, today }: { ctx: StoreContext; current: PaypalAccountContext; today: string }) {
  const t = paypalMessages[ctx.lang];
  const accounts = await pageAccounts(ctx, current);
  // the balances are cached (the card above read them): only accounts holding money are searched for holds
  const held = (
    await Promise.all(
      accounts.map(async (account) => {
        const res = await getPaypalBalances(account.id);
        const withheld = res.ok ? res.data.balances.filter((b) => b.withheld > 0).map((b) => ({ currency: b.currency, amount: b.withheld })) : [];
        return withheld.length ? { account, withheld } : null;
      }),
    )
  ).filter((x) => x !== null);

  if (!held.length) {
    return (
      <Card title={t.holdsTitle}>
        <p className="text-subdued">{t.holdsNone}</p>
      </Card>
    );
  }

  const rows: Row[] = await mapPool(held, 2, async ({ account, withheld }): Promise<Row> => {
    const res = await getPaypalHoldSchedule(account.id);
    if (!res.ok) return { account, buckets: holdBuckets({ days: [] }, withheld, today), schedule: null, error: errorText(ctx.lang, res.error) };
    return { account, buckets: holdBuckets(res.data, withheld, today), schedule: res.data, error: null };
  });
  const counted = rows.filter((r) => r.schedule && !r.account.sandbox);
  const totals = sumBuckets(counted.map((r) => r.buckets));
  const leftOut = rows.filter((r) => !r.schedule || r.account.sandbox).map((r) => r.account.name);
  const asOf = oldestAsOf(counted.map((r) => r.schedule?.lastRefreshed ?? null));

  return (
    <Card title={t.holdsTitle} padded={false}>
      <div className="h-2" />
      <div className="@container">
        <Table>
          <thead>
            <tr>
              <Th>{t.allBalancesAccount}</Th>
              <Th align="right" className={HELD_EDGE}>
                {t.withheld}
              </Th>
              <Th align="right" className={SM}>
                {t.holdsNext7}
              </Th>
              <Th align="right" className={LG}>
                {t.holdsNext30}
              </Th>
              <Th align="right" className={LG}>
                {t.holdsLater}
              </Th>
              <Th align="right" className={cx(SM, UNDATED_EDGE)}>
                {t.holdsUndated}
              </Th>
              <Th align="right" className={MD}>
                {t.holdsLast}
              </Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ account, buckets, schedule, error }) => {
              const failed = error ? fmt(t.holdsFailed, { reason: error }) : null;
              const above = failed === null ? undefined : NOTE_ABOVE;
              return (
                <Fragment key={account.id}>
                  <tr className="align-top">
                    <Td className={above}>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-normal">
                        <AccountName name={account.name} />
                        {account.id === current.id ? <Badge tone="info">{t.allBalancesCurrent}</Badge> : null}
                        {account.sandbox ? <Badge tone="warning">{t.sandbox}</Badge> : null}
                      </div>
                      {schedule ? (
                        <div className="mt-0.5 max-w-72 text-xs whitespace-normal text-subdued">
                          {schedule.periodMs !== null
                            ? fmt(t.holdsPeriod, { days: Math.round(schedule.periodMs / 86_400_000), count: schedule.samples })
                            : t.holdsNoPeriod}
                        </div>
                      ) : null}
                    </Td>
                    {failed !== null ? (
                      <>
                        <Td align="right" className={cx(HELD_EDGE, above)}>
                          <MoneyLines items={buckets} pick={(i) => buckets[i].held} lang={ctx.lang} strong />
                        </Td>
                        {/* the error across the columns each width shows after "On hold"; narrow tables: the row below.
                            The first two are the last cell shown at their widths, not :last-child: their own pr-4 */}
                        <Td colSpan={2} className="hidden pr-4 text-negative @xl:table-cell @3xl:hidden">
                          <NoteText>{failed}</NoteText>
                        </Td>
                        <Td colSpan={3} className="hidden pr-4 text-negative @3xl:table-cell @5xl:hidden">
                          <NoteText>{failed}</NoteText>
                        </Td>
                        <Td colSpan={5} className="hidden text-negative @5xl:table-cell">
                          <NoteText>{failed}</NoteText>
                        </Td>
                      </>
                    ) : (
                      <BucketCells items={buckets} lang={ctx.lang} />
                    )}
                  </tr>
                  {failed === null ? null : (
                    <NoteRow colSpan={2} className="text-negative">
                      {failed}
                    </NoteRow>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          {counted.length > 1 ? (
            <tfoot>
              <tr className="align-top bg-surface-muted">
                <Td wrap className="font-semibold text-ink">
                  {t.holdsTotal}
                </Td>
                <BucketCells items={totals} lang={ctx.lang} strong />
              </tr>
            </tfoot>
          ) : null}
        </Table>
      </div>
      {/* one disclosure for every account's days (not one link-coloured row per account competing with the table) */}
      {rows.some((r) => r.schedule?.days.length) ? (
        <details className="border-t border-line px-4 py-2">
          <summary className="cursor-pointer text-[13px] font-medium text-accent select-none">{t.holdsByDay}</summary>
          <div className="flex flex-col gap-3 pt-2 pb-1 @container">
            {rows.map(({ account, schedule }) =>
              schedule?.days.length ? (
                <div key={account.id}>
                  <h3 className="text-xs font-medium text-ink">
                    <AccountName name={account.name} />
                  </h3>
                  <ul className="mt-1 grid grid-cols-1 gap-x-6 gap-y-1 text-[13px] @md:grid-cols-2 @3xl:grid-cols-4">
                    {schedule.days.map((d) => (
                      <li key={`${d.day}|${d.currency}`} className="flex justify-between gap-3 tnum">
                        <span className={d.day < today ? "text-faint" : "text-subdued"}>{formatCalendarDate(d.day, ctx.lang)}</span>
                        <span className="text-ink">{formatMoney(d.amount, d.currency, ctx.lang)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null,
            )}
          </div>
        </details>
      ) : null}
      <div className="flex flex-col gap-0.5 border-t border-line px-4 py-3 text-xs text-subdued [&>p]:max-w-3xl">
        {leftOut.length ? <p className="text-ink">{fmt(t.allBalancesLeftOut, { accounts: leftOut.join(", ") })}</p> : null}
        <p>{t.holdsHintEstimate}</p>
        <p>{t.holdsHintUndated}</p>
        {asOf ? <p>{fmt(t.holdsAsOf, { time: formatDateTime(asOf, PAYPAL_ACCOUNT_ZONE, ctx.lang) })}</p> : null}
      </div>
    </Card>
  );
}

export function PaypalAccountsHoldsSkeleton() {
  return (
    <Card padded={false}>
      <div className="p-4" aria-busy="true">
        <Skeleton className="h-3.5 w-56" />
      </div>
      <SkeletonTable rows={3} cols={7} />
    </Card>
  );
}
