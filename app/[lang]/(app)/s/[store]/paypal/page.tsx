import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { SelectionProvider } from "@/components/client/selection";
import { PendingArea } from "@/components/client/url-state";
import { one, type SP } from "@/components/payouts/params";
import { SheetsMenu } from "@/components/payouts/sheets-menu";
import { FiltersSkeleton, PageSkeleton } from "@/components/payouts/ui";
import { selectionKey, selectionLabels } from "@/components/selection-labels";
import { StatusRemedy, statusExplanation, StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { hrefWith } from "@/components/ui/nav";
import { Badge, Banner, Card, Page, SkeletonTable } from "@/components/ui/primitives";
import { hasSuperadmin } from "@/lib/auth/require";
import { rangeParamsFrom, resolveRange, todayInZone } from "@/lib/date-range";
import { fmt, intlLocale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { paypalMessages } from "@/lib/i18n/messages/paypal";
import { isDemoStore } from "@/lib/shopify/demo";
import { loadStoreContext } from "@/lib/store-context";
import { listStores } from "@/lib/stores/repository";
import { PaypalActivity, PaypalSetupCard } from "./account-section";
import { PaypalExportAction, PaypalExportActionSkeleton } from "./export-action";

/**
 * PayPal: the PayPal account via PayPal's REST Reporting API (withdrawals, activity) and Disputes API (open disputes).
 * The "PayPal payments in Shopify orders" section (./shopify-section.tsx) is hidden at the user's request (2026-11-16);
 * its components are kept, so it can come back by rendering ShopifyPaypalTotals / ShopifyPaypalTable again. So are
 * the balance, "Money by store" and "Activity by event" cards (./account-section.tsx).
 * The page is the activity card (date range and event filter in its bar), with the open disputes and the withdrawals
 * above it when there are any; the subtitle names the PayPal account (its email).
 * Shopify unreadable (frozen store, 403 …): PayPal needs no Shopify call, so the page still shows the PayPal side —
 * under a warning, without order links, dates in UTC (the store's zone comes from Shopify) and without exports.
 * URL: ?range=…|from/to (default last_30_days) &event=withdrawal… &page=N (PayPal table)
 *      ?view=account (formerly: a shared account's every transaction) → the PayPal account page (./account).
 * Export all stores / Export to Sheets / Export (./export-action.tsx) → ./export, ./sheet, /[lang]/export-sheets.
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/paypal">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => paypalMessages[l].title) };
}

/** The activity card while it loads: its filter bar (date range, event) over the table. */
const activitySkeleton = (
  <Card padded={false}>
    <FiltersSkeleton />
    <SkeletonTable rows={10} cols={8} />
  </Card>
);

export default function PaypalPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/paypal">) {
  return (
    <Suspense fallback={<PageSkeleton actions={4}>{activitySkeleton}</PageSkeleton>}>
      <PaypalView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function PaypalView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/paypal">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  const t = paypalMessages[ctx.lang];
  const c = common[ctx.lang];
  // PayPal is read without Shopify: a store whose Shopify fails still shows its PayPal (below a warning)
  if (!ctx.status.ok && !ctx.store.hasPayPal) return <StoreNotReady ctx={ctx} title={t.title} />;
  const shopify = ctx.status.ok;
  // the whole PayPal account has its own page now (with each transaction's store and the balance) — for the super admin
  // only: for anyone else this page never mentions it
  const superadmin = await hasSuperadmin();
  if (one(sp.view) === "account" && ctx.store.hasPayPal && superadmin) redirect(hrefWith(`${ctx.base}/paypal/account`, sp, { view: null, page: null }));

  const now = new Date();
  const today = todayInZone(ctx.timeZone, now);
  const range = resolveRange(rangeParamsFrom(sp), ctx.timeZone, now, { range: "last_30_days", compare: "none" });
  // one PayPal account for several stores: this store's transactions only (the whole account: ./account)
  const shared = ctx.store.paypalSharedWith;
  const sharedNames = shared
    ? await listStores().then((all) => shared.map((id) => all.find((s) => s.id === id)?.label ?? id).sort((a, b) => a.localeCompare(b)))
    : [];

  // the subtitle is the page's meta: which PayPal account this is (the store's name is in the switcher and the menu)
  const subtitle =
    ctx.store.hasPayPal && (ctx.store.paypalEmail || ctx.store.paypalSandbox) ? (
      <span className="flex min-w-0 items-center gap-2">
        {ctx.store.paypalEmail ? (
          // SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL: PayPal's API doesn't return the account's own email
          <span className="min-w-0 truncate">
            <span className="sr-only">{t.accountEmail}: </span>
            {ctx.store.paypalEmail}
          </span>
        ) : null}
        {ctx.store.paypalSandbox ? <Badge tone="warning">{t.sandbox}</Badge> : null}
      </span>
    ) : null;
  // Shopify-style row checkboxes go with the exports they feed (2026-12-01)
  const selectable = ctx.store.hasPayPal && shopify && !isDemoStore(ctx.store);

  const content = (
    <Page
      title={t.title}
      subtitle={subtitle}
      actions={
        <>
          <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
          {/* exports need the PayPal API and the store's Shopify (time zone, orders); the demo store's fixtures never
              go to the real spreadsheet */}
          {ctx.store.hasPayPal && shopify && !isDemoStore(ctx.store) ? (
            // phones: the two Sheets exports are one "Sheets" menu
            <SheetsMenu label={c.sheetsMenu} menuLabel={c.sheetsMenuLabel}>
              <Suspense fallback={<PaypalExportActionSkeleton lang={ctx.lang} />}>
                <PaypalExportAction ctx={ctx} sp={sp} range={range} today={today} />
              </Suspense>
            </SheetsMenu>
          ) : null}
        </>
      }
    >
      <PendingArea className="flex flex-col gap-4">
        {!ctx.status.ok ? (
          <Banner tone="warning" title={t.shopifyDownTitle}>
            <p>{statusExplanation(ctx.status, ctx.lang)}</p>
            <p className="mt-1">{t.shopifyDownHint}</p>
            <StatusRemedy lang={ctx.lang} code={ctx.status.code} storeId={ctx.storeId} domain={ctx.store.domain} className="mt-2" />
          </Banner>
        ) : null}
        {ctx.store.hasPayPal ? (
          <>
            {shared ? (
              <Banner tone="info" title={fmt(t.sharedTitle, { count: shared.length })}>
                <p>{fmt(t.sharedStoreView, { store: ctx.name, stores: sharedNames.join(", ") })}</p>
                {shopify && !ctx.status.features.allOrders ? <p className="mt-1">{t.sharedHistory}</p> : null}
                {superadmin ? (
                  <Link
                    href={hrefWith(`${ctx.base}/paypal/account`, sp, { view: null, page: null })}
                    className="mt-1 inline-block font-medium text-accent hover:underline"
                  >
                    {t.viewAccount} →
                  </Link>
                ) : null}
              </Banner>
            ) : null}
            {/*
              Hidden at the user's request (2026-11-16): the PayPal balance (PaypalBalancesCard), "Money by store"
              (PaypalStoreSplit) and "Activity by event" (PaypalSummaryCard) — the components are kept.
              The open disputes and the withdrawals to bank come with the activity (one read, no card popping in
              above the table); withdrawals belong to the account, so a shared account shows them on ./account only.
            */}
            <Suspense fallback={activitySkeleton}>
              <PaypalActivity ctx={ctx} sp={sp} range={range} today={today} nowMs={now.getTime()} selectable={selectable} />
            </Suspense>
          </>
        ) : (
          <PaypalSetupCard ctx={ctx} />
        )}
      </PendingArea>
    </Page>
  );
  return selectable ? (
    <SelectionProvider resetKey={selectionKey(ctx.storeId, sp)} labels={selectionLabels(ctx.lang, t)} locale={intlLocale[ctx.lang]}>
      {content}
    </SelectionProvider>
  ) : (
    content
  );
}
