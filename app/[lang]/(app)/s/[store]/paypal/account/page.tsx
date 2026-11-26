import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import { DateRangeControl } from "@/components/date-range-control";
import type { SP } from "@/components/payouts/params";
import { FiltersSkeleton, PageSkeleton } from "@/components/payouts/ui";
import { StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { Card, Page, Skeleton, SkeletonTable } from "@/components/ui/primitives";
import { hasSuperadmin } from "@/lib/auth/require";
import { rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { loadPaypalAccount } from "@/lib/paypal/account";
import { isDemoStore } from "@/lib/shopify/demo";
import { loadStoreContext } from "@/lib/store-context";
import { getStore } from "@/lib/stores/repository";
import { PaypalSetupCard } from "../account-section";
import { PaypalAccountActivity } from "./activity";
import { PaypalAccountsBalances, PaypalAccountsBalancesSkeleton } from "./balances";
import { PaypalAccountsHolds, PaypalAccountsHoldsSkeleton } from "./holds";
import { PaypalAccountExportAction, PaypalAccountExportActionSkeleton } from "./export-action";

/**
 * PayPal account (under PayPal in the store menu): first every PayPal account's balance and their total (balances.tsx)
 * and when their money on hold should come back (holds.tsx),
 * then the whole PayPal account this store uses — every balance-affecting
 * transaction, whichever store it belongs to, with that store and the balance after it — and its exports (CSV, the
 * account's one Google Sheets tab "<account email>", all accounts). On a PayPal account shared by several stores
 * every one of them shows the same page. Dates are UTC (every PayPal account's).
 * Super admin only (user's request 2026-11-26): it exists only after logging in with APP_PASSWORD_SUPERADMIN. With the
 * normal password there is no trace of it — no menu item, the URL goes to the PayPal page (proxy.ts), exports are 404.
 * URL: ?range=…|from/to (default last_30_days) &event=withdrawal… &page=N
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/paypal/account">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => paypalMessages[l].accountTitle) };
}

const tableSkeleton = (
  <Card padded={false}>
    <div className="flex flex-col gap-2 p-4" aria-busy="true">
      <Skeleton className="h-3.5 w-40" />
      <Skeleton className="h-2.5 w-full max-w-xl" />
    </div>
    <FiltersSkeleton />
    <SkeletonTable rows={10} cols={10} />
  </Card>
);

export default function PaypalAccountPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/paypal/account">) {
  return (
    <Suspense
      fallback={
        <PageSkeleton actions={5}>
          <PaypalAccountsBalancesSkeleton />
          <PaypalAccountsHoldsSkeleton />
          {tableSkeleton}
        </PageSkeleton>
      }
    >
      <AccountView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AccountView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/paypal/account">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  // only for the super admin (logged in with APP_PASSWORD_SUPERADMIN); proxy.ts already sends everyone else away
  if (!(await hasSuperadmin())) redirect(`${ctx.base}/paypal`);
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.accountTitle} />;

  const config = await getStore(ctx.storeId);
  const account = config ? await loadPaypalAccount(config) : null;
  if (!account) {
    return (
      <Page title={t.accountTitle} subtitle={ctx.name}>
        <PaypalSetupCard ctx={ctx} />
      </Page>
    );
  }

  // the account's dates are UTC, the same on every store using it
  const now = new Date();
  const today = todayInZone(account.timeZone, now);
  const range = resolveRange(rangeParamsFrom(sp), account.timeZone, now, { range: "last_30_days", compare: "none" });

  return (
    <Page
      title={t.accountTitle}
      subtitle={account.name}
      actions={
        <>
          <DateRangeControl lang={ctx.lang} range={range} today={today} />
          <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
          {/* exports need the PayPal API; the demo store's fixtures never go to the real spreadsheet */}
          {isDemoStore(ctx.store) ? null : (
            <Suspense fallback={<PaypalAccountExportActionSkeleton lang={ctx.lang} />}>
              <PaypalAccountExportAction ctx={ctx} account={account} sp={sp} range={range} today={today} />
            </Suspense>
          )}
        </>
      }
    >
      {/* every account's balance and their total (not tied to the date range) */}
      <Suspense fallback={<PaypalAccountsBalancesSkeleton />}>
        <PaypalAccountsBalances ctx={ctx} current={account} />
      </Suspense>
      {/* when the money on hold should come back (estimated from the accounts' reserve holds and past releases) */}
      <Suspense fallback={<PaypalAccountsHoldsSkeleton />}>
        <PaypalAccountsHolds ctx={ctx} current={account} today={today} />
      </Suspense>
      {/* the transactions: a titled card like the two above (its intro — what it lists, the stores, UTC — is inside) */}
      <PendingArea className="flex flex-col gap-4">
        <Suspense fallback={tableSkeleton}>
          <PaypalAccountActivity ctx={ctx} account={account} sp={sp} range={range} />
        </Suspense>
      </PendingArea>
    </Page>
  );
}
