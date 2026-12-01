import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { CustomizeFilters } from "@/components/applovin/customize-filters";
import { AppLovinDateRange } from "@/components/applovin/date-range";
import { ReportTable } from "@/components/applovin/report-table";
import { ReportToolbar } from "@/components/applovin/report-toolbar";
import { SavedReports } from "@/components/applovin/saved-reports";
import { AppLovinSetupCard } from "@/components/applovin/setup-card";
import { ShareButton } from "@/components/applovin/share-button";
import { RefreshButton } from "@/components/client/refresh-button";
import { UpdatedAt } from "@/components/client/updated-at";
import { PendingArea } from "@/components/client/url-state";
import { storeTitle } from "@/components/stores/metadata";
import { Badge, Card, EmptyState, Page, Skeleton, SkeletonTable } from "@/components/ui/primitives";
import { hasSuperadmin } from "@/lib/auth/require";
import { DEFAULT_COLS } from "@/lib/applovin/columns";
import { apiQueryOf, HOURLY_LOOKBACK_DAYS, LOOKBACK_DAYS, parseAppLovinQuery, type SP } from "@/lib/applovin/params";
import { getAppLovinReport, type AppLovinReport } from "@/lib/applovin/report";
import { addDays } from "@/lib/date-range";
import { fmt, type Locale } from "@/lib/i18n/config";
import { applovinMessages } from "@/lib/i18n/messages/applovin";
import { common } from "@/lib/i18n/messages/common";
import { isDemoStore } from "@/lib/shopify/demo";
import type { DataResult } from "@/lib/shopify/result";
import { loadStoreContext } from "@/lib/store-context";
import { columnGroups, dateRangeProps, savedReportsLabels, toolbarLabels } from "./labels";

/**
 * "AppLovin report" / "Báo cáo AppLovin" (user's request, 2026-11-30): AppLovin's Reporting page for this store, read
 * through its Report Key (SHOPIFY_STORE_<KEY>_REPORTING_KEY, or the Connect page) — lib/applovin/*. Laid out like
 * AppLovin's own page:
 *  - header: the title, "<store> · Updated 3 minutes ago", the UTC date control ("UTC  Today: 2026-11-30 - 2026-11-30",
 *    AppLovin's presets, back to its 89-day lookback) and Refresh (expires the store's cache: AppLovin is read again);
 *  - "Save report" + "Saved reports" (this browser, this store) on the left, "Share" (copy the link) on the right;
 *  - "Customize filters" (components/applovin/customize-filters.tsx: group by + filter by, applied on ▶ Run);
 *  - the results card: Attribution reporting, Columns, Cohort | Real time, CSV export — then the table, a shaded Total
 *    row, "Rows per page" and ‹ page ›.
 *
 * The URL is the single source of truth (lib/applovin/params.ts: dates, mode, attribution, grouping, filters, columns,
 * sort, page, page size), so Share and saved reports are links. One AppLovin read per distinct date / mode /
 * attribution / grouping / server-side filter (`getAppLovinReport`, cached 60 s when the range includes today, 15 min
 * otherwise); columns, sort, pages, week / month and the code-side filters are applied to the cached rows, so they
 * never call AppLovin again. That one promise feeds both the header's "Updated …" and the table.
 *
 * Shopify isn't needed (AppLovin's days are UTC, its money USD), so a store whose Shopify is down still shows its
 * report (the PayPal page's precedent). A store without a Report Key gets the setup card, which names its env var —
 * never a value; the sidebar only lists the report for stores that have a key (decision 1).
 *
 * Super admin only (user's request 2026-12-01, like the PayPal account page): it exists only after logging in with
 * APP_PASSWORD_SUPERADMIN. With the normal password there is no trace of it — no menu item, the URL goes to the
 * store's Analytics page (proxy.ts, and again here), the export / values routes answer 404, and the Connect page has
 * no AppLovin section.
 *
 * Sync shell + <Suspense>: params, the session and the store load inside AppLovinView.
 */
export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/applovin">): Promise<Metadata> {
  const { lang, store } = await params;
  return { title: await storeTitle(lang, store, (l) => applovinMessages[l].title) };
}

export default function AppLovinPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/applovin">) {
  return (
    <Suspense fallback={<AppLovinSkeleton />}>
      <AppLovinView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AppLovinView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/applovin">, "params" | "searchParams">) {
  const { lang, store } = await params;
  const sp = (await searchParams) as SP;
  const ctx = await loadStoreContext(lang, store);
  // only for the super admin (logged in with APP_PASSWORD_SUPERADMIN); proxy.ts already sends everyone else away
  if (!(await hasSuperadmin())) redirect(`${ctx.base}/analytics`);
  const t = applovinMessages[ctx.lang];
  const c = common[ctx.lang];
  if (!ctx.store.hasAppLovin) {
    return (
      <Page title={t.title}>
        <AppLovinSetupCard ctx={ctx} />
      </Page>
    );
  }

  // AppLovin's calendar is UTC (allowed here: loadStoreContext → requireSession already made this render dynamic)
  const today = new Date().toISOString().slice(0, 10);
  const query = parseAppLovinQuery(sp, today);
  const path = `${ctx.base}/applovin`;
  // one read for the header's "Updated …" and the table (never rejects: failures are a DataResult) — none when the
  // whole range is older than AppLovin keeps (`outside`: explained in place of the table, no other period shown)
  const data = query.outside ? null : getAppLovinReport(ctx.storeId, apiQueryOf(query));
  const windowDays = query.clamped === "hourly" ? HOURLY_LOOKBACK_DAYS : LOOKBACK_DAYS;
  const clampNote =
    query.clamped && !query.outside
      ? fmt(query.clamped === "hourly" ? t.clampedHourly : t.clampedLookback, { days: windowDays + 1, from: query.from })
      : null;
  const outsideNote = query.outside
    ? fmt(query.clamped === "hourly" ? t.outsideHourly : t.outsideLookback, {
        days: windowDays + 1,
        oldest: addDays(query.today, -windowDays),
        from: query.from,
        to: query.to,
      })
    : null;

  return (
    <Page
      wide
      title={t.title}
      subtitle={
        <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <span className="min-w-0 truncate">{ctx.name}</span>
          {isDemoStore(ctx.store) ? <Badge>{c.demo}</Badge> : null}
          {data ? (
            <Suspense fallback={null}>
              <ReportUpdatedAt data={data} lang={ctx.lang} />
            </Suspense>
          ) : null}
        </span>
      }
      actions={
        // one row: on a phone the date's label truncates rather than pushing Refresh onto a line of its own
        <div className="flex max-w-full min-w-0 items-center gap-2">
          <AppLovinDateRange {...dateRangeProps(ctx.lang, query)} />
          {/* shrink-0: only the date's label gives up width (Refresh stays a 32px square) */}
          <div className="shrink-0">
            <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />
          </div>
        </div>
      }
    >
      {/* AppLovin's second header line: Save report on the left, Share on the right. Its own `page` container, so the
          buttons go icon-only by this row's width (iconOnlyBelowSm), like the header's. */}
      <div className="@container/page -mt-1 flex flex-wrap items-center gap-2">
        <SavedReports storeId={ctx.storeId} path={path} labels={savedReportsLabels(ctx.lang)} />
        <div className="ml-auto">
          <ShareButton label={t.share} copiedLabel={t.linkCopied} failedLabel={t.copyFailed} hint={t.shareHint} />
        </div>
      </div>
      {clampNote ? (
        <p role="status" className="-mt-2 text-xs text-subdued">
          {clampNote}
        </p>
      ) : null}

      <CustomizeFilters lang={ctx.lang} storeId={ctx.storeId} path={path} query={query} today={query.today} />

      <PendingArea>
        <section aria-label={t.results} className="overflow-hidden rounded-[var(--radius-card)] bg-surface shadow-[var(--shadow-card)]">
          <ReportToolbar
            attribution={query.attribution}
            mode={query.mode}
            cols={query.cols}
            defaultCols={[...DEFAULT_COLS]}
            columnGroups={columnGroups(ctx.lang)}
            exportHref={`${path}/export`}
            labels={toolbarLabels(ctx.lang)}
          />
          {data ? (
            <Suspense fallback={<SkeletonTable rows={8} cols={Math.min(8, query.group.length + query.cols.length)} />}>
              <ReportTable data={data} query={query} lang={ctx.lang} path={path} storeId={ctx.storeId} domain={ctx.store.domain} />
            </Suspense>
          ) : (
            <div role="status">
              <EmptyState title={t.noData} hint={outsideNote} />
            </div>
          )}
        </section>
      </PendingArea>
    </Page>
  );
}

/**
 * "· Updated 3 minutes ago" after the store name: when AppLovin was read (the cache entry's `fetchedAt`, never the
 * render clock), in UTC like the rest of the page. Nothing when the read failed (the table says why).
 */
async function ReportUpdatedAt({ data, lang }: { data: Promise<DataResult<AppLovinReport>>; lang: Locale }) {
  const res = await data;
  if (!res.ok) return null;
  return (
    <>
      <span aria-hidden>·</span>
      <UpdatedAt at={res.data.fetchedAt} lang={lang} timeZone="UTC" />
    </>
  );
}

/** The page while the session, the store and the params load: header, the button row, the filters card, the table. */
function AppLovinSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1400px] px-4 py-5 sm:px-6" aria-busy="true">
      <div className="mb-4 flex flex-wrap items-start gap-3">
        <div className="flex-auto">
          <Skeleton className="mb-2 h-6 w-44" />
          <Skeleton className="h-3 w-56" />
        </div>
        <Skeleton className="h-8 w-64 rounded-lg" />
        <Skeleton className="h-8 w-24 rounded-lg" />
      </div>
      <div className="flex flex-col gap-4">
        <div className="flex gap-2">
          <Skeleton className="h-8 w-28 rounded-lg" />
          <Skeleton className="h-8 w-32 rounded-lg" />
          <div className="flex-1" />
          <Skeleton className="h-8 w-20 rounded-lg" />
        </div>
        <Card>
          <Skeleton className="h-4 w-36" />
        </Card>
        <Card padded={false}>
          <div className="flex justify-end gap-2 border-b border-line px-3 py-2">
            <Skeleton className="h-8 w-48 rounded-lg" />
            <Skeleton className="h-8 w-24 rounded-lg" />
            <Skeleton className="h-8 w-36 rounded-lg" />
            <Skeleton className="h-8 w-8 rounded-lg" />
          </div>
          <SkeletonTable rows={8} cols={8} />
        </Card>
      </div>
    </div>
  );
}
