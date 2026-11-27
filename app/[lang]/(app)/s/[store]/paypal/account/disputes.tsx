import { PaypalDisputesCard, type DisputeRow } from "@/components/paypal/disputes";
import { disputesErrorText, PaypalErrorNote } from "@/components/paypal/error-note";
import { Card, Skeleton } from "@/components/ui/primitives";
import { fmt } from "@/lib/i18n/config";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { PAYPAL_ACCOUNT_ZONE, type PaypalAccountContext } from "@/lib/paypal/account";
import { byDeadline, disputeOwners, getPaypalDisputes } from "@/lib/paypal/disputes";
import { mapPool } from "@/lib/pool";
import type { StoreContext } from "@/lib/store-context";
import { pageAccounts } from "./balances";

/**
 * "Open disputes" of every PayPal account on the PayPal account page (super admin only, like the page): one table,
 * soonest seller deadline first, each dispute with its store and order (its invoice ID looked up in the stores
 * using the account) and its account. Accounts whose app lacks the disputes permission are named under the table
 * with how to enable it. The demo store shows its own fixture account only.
 */

/** Accounts read at once (each: one list per open state, then one detail read per open dispute). */
const ACCOUNTS_POOL = 3;

export async function PaypalAccountsDisputes({
  ctx,
  current,
  nowMs,
}: {
  ctx: StoreContext;
  current: PaypalAccountContext;
  nowMs: number;
}) {
  const t = paypalMessages[ctx.lang];
  const accounts = await pageAccounts(ctx, current);
  const results = await mapPool(accounts, ACCOUNTS_POOL, async (account) => {
    const res = await getPaypalDisputes(account.id);
    if (!res.ok) return { account, error: res.error, rows: [] as DisputeRow[], failedStores: [] as string[] };
    const { owners, failed } = await disputeOwners(account.stores, res.data.disputes);
    const rows = res.data.disputes.map((d): DisputeRow => {
      const owner = d.invoiceId ? owners.get(d.invoiceId) : undefined;
      return {
        ...d,
        order: owner ? { href: `/${ctx.lang}/s/${owner.storeId}/orders/${owner.order.id}`, name: owner.order.name } : null,
        store: owner?.store ?? null,
        account: account.name,
      };
    });
    return { account, error: null, rows, failedStores: failed };
  });

  const rows = results.flatMap((r) => r.rows).sort(byDeadline);
  // accounts that couldn't be read, grouped by why (usually every app still lacks the disputes permission)
  const failedBy = new Map<string, { error: { code: string; message: string }; names: string[] }>();
  for (const r of results) {
    if (!r.error) continue;
    const group = failedBy.get(r.error.code) ?? { error: r.error, names: [] };
    group.names.push(r.account.name);
    failedBy.set(r.error.code, group);
  }
  const failedStores = [...new Set(results.flatMap((r) => r.failedStores))];
  const notes =
    failedBy.size || failedStores.length ? (
      <>
        {[...failedBy.values()].map(({ error, names }) => (
          <p key={error.code} className="text-ink">
            <PaypalErrorNote
              lang={ctx.lang}
              error={error}
              short={fmt(t.disputesLeftOut, { accounts: names.join(", ") })}
              detail={disputesErrorText(ctx.lang, error)}
            />
          </p>
        ))}
        {failedStores.length ? <p>{fmt(t.disputesOwnersFailed, { stores: failedStores.join(", ") })}</p> : null}
      </>
    ) : undefined;

  return (
    <PaypalDisputesCard
      lang={ctx.lang}
      timeZone={PAYPAL_ACCOUNT_ZONE}
      nowMs={nowMs}
      rows={rows}
      hint={t.disputesAllHint}
      // "No open disputes" only when some account could be read
      empty={results.length > 0 && failedBy.size === results.length ? undefined : t.disputesNone}
      sandbox={accounts.length > 0 && accounts.every((a) => a.sandbox)}
      showAccount
      notes={notes}
    />
  );
}

export function PaypalAccountsDisputesSkeleton() {
  return (
    <Card padded={false}>
      <div className="flex flex-col gap-2 p-4" aria-busy="true">
        <Skeleton className="h-3.5 w-40" />
        <Skeleton className="h-2.5 w-full max-w-xl" />
        <Skeleton className="mt-1 h-3 w-48" />
      </div>
    </Card>
  );
}
