import { Fragment, type ReactNode } from "react";
import { PaypalErrorNote } from "@/components/paypal/error-note";
import { Badge, Card, cx, Skeleton, SkeletonTable, Table, Td, Th } from "@/components/ui/primitives";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { listPaypalAccounts, PAYPAL_ACCOUNT_ZONE, type PaypalAccountContext } from "@/lib/paypal/account";
import { oldestAsOf, shownBalances, sumBalances } from "@/lib/paypal/balance-totals";
import { getPaypalBalances, type PaypalBalance } from "@/lib/paypal/reporting";
import { isDemoStore } from "@/lib/shopify/demo";
import type { StoreContext } from "@/lib/store-context";

/**
 * Top of the PayPal account page: every PayPal account's balance (the stores' accounts and those configured on
 * their own), and the total of all of them per currency — available first (the money that can be used), then on
 * hold, then the total. The demo store shows its own fixture account only.
 * Sandbox accounts and accounts whose balance can't be read are listed but left out of the total; a row that
 * can't be read says so in one line, with the explanation (often how to fix it) in a popover.
 */

/** Stores listed by name in an account's row before "+N more". */
const STORES_SHOWN = 3;
/**
 * Columns shown from these widths of the table itself up (container queries on the wrapper: with the sidebar, the
 * viewport says little about the room the table has — a 768px tablet leaves it ~480px). Narrow tables (phones,
 * tablets) get the account (its stores below it) and its total only.
 */
const AMOUNTS = "hidden @xl:table-cell";
const STORES = "hidden @4xl:table-cell";

type Row = {
  account: PaypalAccountContext;
  balances: PaypalBalance[] | null;
  asOf: string | null;
  error: { code: string; message: string } | null;
};

/**
 * An account's name (mostly its email) that, when it must wrap, wraps before the "@" — not at any letter. Any
 * letter stays the last resort for a part longer than the column (`breakAnywhere`, the default for table cells);
 * a full-width line (`breakAnywhere={false}`) only wraps at the "@".
 */
export function AccountName({ name, breakAnywhere = true }: { name: string; breakAnywhere?: boolean }) {
  const at = name.lastIndexOf("@");
  return (
    <span className={cx("font-medium text-ink", breakAnywhere ? "[overflow-wrap:anywhere]" : "break-words")}>
      {at > 0 ? (
        <>
          {name.slice(0, at)}
          <wbr />
          {name.slice(at)}
        </>
      ) : (
        name
      )}
    </span>
  );
}

/**
 * A note (an error, "no balances") in place of a row's money: in a cell spanning those columns on wide tables, in a
 * full-width row of its own under the account on narrow ones. It never widens the columns it spans
 * (contain-inline-size): it wraps within the room the other rows give them.
 */
export function NoteText({ children }: { children: ReactNode }) {
  return <span className="block whitespace-normal contain-inline-size">{children}</span>;
}

/** The narrow tables' full-width note row (the row above it drops its bottom border: `NOTE_ABOVE`). */
export function NoteRow({ colSpan, className, children }: { colSpan: number; className?: string; children: ReactNode }) {
  return (
    <tr className="@xl:hidden">
      <td colSpan={colSpan} className={cx("border-b border-line px-4 pb-3 text-xs", className)}>
        <NoteText>{children}</NoteText>
      </td>
    </tr>
  );
}

/** On the cells of a row followed by a `NoteRow`: no border between the two on narrow tables. */
export const NOTE_ABOVE = "@max-xl:border-b-0";

/**
 * Narrow tables have no Available / On hold columns: their amounts in a full-width row under the account (or the
 * total), one line per currency — "Available X · On hold Y".
 */
function SplitRow({
  items,
  lang,
  strong = false,
}: {
  items: { currency: string; available: number; withheld: number }[];
  lang: Locale;
  strong?: boolean;
}) {
  const t = paypalMessages[lang];
  const amount = (v: number, currency: string) => (
    <span className={cx("tnum", strong ? "font-semibold text-ink" : v === 0 ? "text-faint" : "text-ink")}>
      {formatMoney(v, currency, lang)}
    </span>
  );
  return (
    <NoteRow colSpan={2} className={cx("text-subdued", strong && "bg-surface-muted")}>
      {items.map((b) => (
        // two chunks that wrap as wholes (no separator left dangling at a line end)
        <span key={b.currency} className="flex flex-wrap gap-x-3">
          <span className="whitespace-nowrap">
            {t.available} {amount(b.available, b.currency)}
          </span>
          <span className="whitespace-nowrap">
            {t.withheld} {amount(b.withheld, b.currency)}
          </span>
        </span>
      ))}
    </NoteRow>
  );
}

/** One line per currency, in the same order in every money column of the row. */
export function MoneyLines({ items, pick, lang, strong = false }: { items: { currency: string }[]; pick: (i: number) => number; lang: Locale; strong?: boolean }) {
  return (
    <div className="flex flex-col">
      {items.map((b, i) => (
        <span key={b.currency} className={cx("tnum", strong && "font-semibold text-ink", !strong && pick(i) === 0 && "text-faint")}>
          {formatMoney(pick(i), b.currency, lang)}
        </span>
      ))}
    </div>
  );
}

/** The accounts this page lists, by name: every PayPal account — the demo store's fixture account alone on the demo store. */
export async function pageAccounts(ctx: StoreContext, current: PaypalAccountContext): Promise<PaypalAccountContext[]> {
  // the demo store's fixtures never mix with the real accounts
  const accounts = isDemoStore(ctx.store) ? [current] : await listPaypalAccounts();
  return [...accounts].sort((a, b) => a.name.localeCompare(b.name));
}

export async function PaypalAccountsBalances({ ctx, current }: { ctx: StoreContext; current: PaypalAccountContext }) {
  const t = paypalMessages[ctx.lang];
  const rows: Row[] = await Promise.all(
    (await pageAccounts(ctx, current))
      .map(async (account): Promise<Row> => {
        const res = await getPaypalBalances(account.id);
        return res.ok
          ? { account, balances: shownBalances(res.data.balances), asOf: res.data.asOf, error: null }
          : { account, balances: null, asOf: null, error: res.error };
      }),
  );
  const counted = rows.filter((r) => r.balances && !r.account.sandbox);
  const totals = sumBalances(counted.map((r) => r.balances ?? []));
  const leftOut = rows.filter((r) => !r.balances || r.account.sandbox).map((r) => r.account.name);
  const asOf = oldestAsOf(counted.map((r) => r.asOf));

  if (!rows.length) {
    return (
      <Card title={t.allBalancesTitle}>
        <p className="text-subdued">{t.allBalancesNone}</p>
      </Card>
    );
  }

  return (
    <Card title={t.allBalancesTitle} padded={false}>
      {/* all accounts: available (usable now) first, then on hold and the total — the held part is often most of it.
          Side by side from sm, wrapping to the next line when the card is narrower than the three (a tablet with the
          sidebar leaves it ~480px): never cut off by the card */}
      <div className="px-4 pt-2 pb-4">
        <p className="text-xs text-subdued">{t.allBalancesGrand}</p>
        <dl className="mt-1 flex flex-col gap-y-2 sm:flex-row sm:flex-wrap sm:gap-x-8">
          {(
            [
              [t.available, (x: (typeof totals)[number]) => x.available, "text-2xl"],
              [t.withheld, (x: (typeof totals)[number]) => x.withheld, "text-lg"],
              [t.totalBalance, (x: (typeof totals)[number]) => x.total, "text-lg"],
            ] as const
          ).map(([label, pick, size]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-subdued">{label}</dt>
              {totals.length ? (
                totals.map((x) => (
                  <dd key={x.currency} className={cx(size, "leading-8 font-semibold text-ink tnum")}>
                    {formatMoney(pick(x), x.currency, ctx.lang)}
                  </dd>
                ))
              ) : (
                <dd className={cx(size, "leading-8 font-semibold text-faint")}>—</dd>
              )}
            </div>
          ))}
        </dl>
      </div>
      {/* narrow: account (stores below it) + total, available / on hold in a row under them; ≥@xl their own
          columns; ≥@4xl the stores column */}
      <div className="@container">
        <Table>
          <thead>
            <tr>
              <Th>{t.allBalancesAccount}</Th>
              <Th className={STORES}>{t.allBalancesStores}</Th>
              <Th align="right" className={AMOUNTS}>
                {t.available}
              </Th>
              <Th align="right" className={AMOUNTS}>
                {t.withheld}
              </Th>
              <Th align="right">{t.totalBalance}</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ account, balances, error }) => {
              const names = account.stores.map((s) => s.name);
              const stores = names.length ? (
                <span title={names.length > STORES_SHOWN ? names.join(", ") : undefined}>
                  {names.slice(0, STORES_SHOWN).join(", ")}
                  {names.length > STORES_SHOWN ? ` ${fmt(t.allBalancesMore, { count: names.length - STORES_SHOWN })}` : ""}
                </span>
              ) : (
                <span className="text-subdued">{t.allBalancesNoStore}</span>
              );
              // no money to show: a note across the three money columns, or under the account on narrow tables —
              // a failure in one line ("Couldn't read the balance (403)"), its explanation in a popover. A new element
              // for each of the two places (like holds.tsx's failure()): one element rendered twice is rendered once,
              // so both copies would get the same popover id and the narrow one's button would open the hidden copy
              const note = () =>
                balances ? (
                  balances.length ? null : t.noBalances
                ) : error ? (
                  <PaypalErrorNote lang={ctx.lang} error={error} short={t.allBalancesFailedShort} />
                ) : null;
              const tone = balances ? "text-subdued" : "text-negative";
              // narrow tables follow every account row with a full-width one (its note, or available / on hold)
              const above = NOTE_ABOVE;
              return (
                <Fragment key={account.id}>
                  <tr className="align-top">
                    <Td className={above}>
                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 whitespace-normal">
                        <AccountName name={account.name} />
                        {account.id === current.id ? <Badge tone="info">{t.allBalancesCurrent}</Badge> : null}
                        {account.sandbox ? <Badge tone="warning">{t.sandbox}</Badge> : null}
                      </div>
                      <div className="mt-0.5 text-xs whitespace-normal text-subdued @4xl:hidden">{stores}</div>
                    </Td>
                    <Td wrap className={cx(STORES, "text-subdued")}>
                      {stores}
                    </Td>
                    {balances?.length ? (
                      <>
                        <Td align="right" className={AMOUNTS}>
                          <MoneyLines items={balances} pick={(i) => balances[i].available} lang={ctx.lang} />
                        </Td>
                        <Td align="right" className={AMOUNTS}>
                          <MoneyLines items={balances} pick={(i) => balances[i].withheld} lang={ctx.lang} />
                        </Td>
                        <Td align="right" className={above}>
                          <MoneyLines items={balances} pick={(i) => balances[i].total} lang={ctx.lang} strong />
                        </Td>
                      </>
                    ) : (
                      <>
                        {/* narrow tables only, where it is the last column shown (the hidden note cell is :last-child) */}
                        <Td align="right" className={cx("pr-4 text-faint @xl:hidden", above)}>
                          —
                        </Td>
                        <Td colSpan={3} className={cx(AMOUNTS, tone)}>
                          <NoteText>{note()}</NoteText>
                        </Td>
                      </>
                    )}
                  </tr>
                  {balances?.length ? (
                    <SplitRow items={balances} lang={ctx.lang} />
                  ) : (
                    <NoteRow colSpan={2} className={tone}>
                      {note()}
                    </NoteRow>
                  )}
                </Fragment>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="align-top bg-surface-muted">
              <Td className={totals.length ? NOTE_ABOVE : undefined}>
                <div className="font-semibold whitespace-normal text-ink">{t.allBalancesGrand}</div>
                <div className="mt-0.5 text-xs text-subdued @4xl:hidden">
                  {fmt(t.allBalancesCount, { count: formatNumber(counted.length, ctx.lang) })}
                </div>
              </Td>
              <Td className={cx(STORES, "text-subdued")}>{fmt(t.allBalancesCount, { count: formatNumber(counted.length, ctx.lang) })}</Td>
              <Td align="right" className={AMOUNTS}>
                <MoneyLines items={totals} pick={(i) => totals[i].available} lang={ctx.lang} strong />
              </Td>
              <Td align="right" className={AMOUNTS}>
                <MoneyLines items={totals} pick={(i) => totals[i].withheld} lang={ctx.lang} strong />
              </Td>
              <Td align="right" className={totals.length ? NOTE_ABOVE : undefined}>
                <MoneyLines items={totals} pick={(i) => totals[i].total} lang={ctx.lang} strong />
              </Td>
            </tr>
            {totals.length ? <SplitRow items={totals} lang={ctx.lang} strong /> : null}
          </tfoot>
        </Table>
      </div>
      <div className="flex flex-col gap-0.5 px-4 py-3 text-xs text-subdued">
        {leftOut.length ? <p className="text-ink">{fmt(t.allBalancesLeftOut, { accounts: leftOut.join(", ") })}</p> : null}
        <p>{t.allBalancesHint}</p>
        {asOf ? <p>{fmt(t.allBalancesAsOf, { time: formatDateTime(asOf, PAYPAL_ACCOUNT_ZONE, ctx.lang) })}</p> : null}
      </div>
    </Card>
  );
}

/**
 * The card while it loads, shaped like it: title, the three headline figures (`currencies` 32px lines each, like
 * the real ones — one line per currency; the page can't know how many without calling PayPal, so the usual count),
 * a row per account plus the total, and the notes. `rows` = the configured accounts + 1 (the page knows them
 * without calling PayPal). The real table's rows grow with the number of currencies (a line each, plus a second
 * row on narrow cards), so on a cold load the card can still grow a little when the balances arrive.
 */
export function PaypalAccountsBalancesSkeleton({ rows = 4, currencies = 4 }: { rows?: number; currencies?: number }) {
  return (
    <Card padded={false}>
      <div className="flex flex-col gap-2 px-4 pt-4 pb-4" aria-busy="true">
        <Skeleton className="h-3.5 w-48" />
        <Skeleton className="mt-1 h-2.5 w-32" />
        {/* wraps like the real figures (about as wide as one currency's amounts) */}
        <div className="flex flex-col gap-y-2 sm:flex-row sm:flex-wrap sm:gap-x-8">
          {[0, 1, 2].map((i) => (
            <div key={i} className="flex flex-col gap-1.5">
              <Skeleton className="h-2.5 w-16" />
              <div className="flex flex-col">
                {Array.from({ length: currencies }, (_, j) => (
                  <div key={j} className="flex h-8 items-center">
                    <Skeleton className={i ? "h-5 w-36" : "h-6 w-48"} />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
      <SkeletonTable rows={rows} cols={5} />
      <div className="flex flex-col gap-1.5 px-4 py-3">
        <Skeleton className="h-2.5 w-full max-w-md" />
        <Skeleton className="h-2.5 w-full max-w-sm" />
      </div>
    </Card>
  );
}
