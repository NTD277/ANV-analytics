import type { Metadata } from "next";
import { Suspense } from "react";
import { RefreshButton } from "@/components/client/refresh-button";
import { PendingArea } from "@/components/client/url-state";
import {
  HomeRangeControl,
  HomeRangeControlSkeleton,
  StoreRow,
  StoreRowSkeleton,
  StoreTableHead,
  StoreTotals,
  type HomeRangeParams,
} from "@/components/stores/store-table";
import { IconPlus } from "@/components/ui/icons";
import { Card, EmptyState, LinkButton, Page, Skeleton, SkeletonTable } from "@/components/ui/primitives";
import { rangeParamsFrom } from "@/lib/date-range";
import { fmt, isLocale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { storesMessages } from "@/lib/i18n/messages/stores";
import { loadAppContext } from "@/lib/store-context";
import { listStores, toPublicStore } from "@/lib/stores/repository";

/**
 * Home: every configured store with its eligibility and a side-by-side KPI comparison.
 * URL: ?range=<preset>|custom&from=&to= &compare=<preset>  (default: today vs previous period)
 */

export async function generateMetadata({ params }: PageProps<"/[lang]">): Promise<Metadata> {
  const { lang } = await params;
  return { title: storesMessages[isLocale(lang) ? lang : "en"].metaTitle };
}

export default function StoresPage({ params, searchParams }: PageProps<"/[lang]">) {
  return (
    <Suspense fallback={<StoresPageSkeleton />}>
      <StoresView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const MAX_PARAM = 40;
const clip = (v: string | undefined) => (v ?? "").slice(0, MAX_PARAM);

async function StoresView({ params, searchParams }: Pick<PageProps<"/[lang]">, "params" | "searchParams">) {
  const { lang: rawLang } = await params;
  const sp = await searchParams;
  const { lang } = await loadAppContext(rawLang);
  const t = storesMessages[lang];
  const c = common[lang];

  const stores = (await listStores()).map(toPublicStore);
  const raw = rangeParamsFrom(sp);
  // Bounded primitives only (they become React.cache / 'use cache' keys downstream).
  const rp: HomeRangeParams = { range: clip(raw.range), from: clip(raw.from), to: clip(raw.to), compare: clip(raw.compare) };

  const connect = (
    <LinkButton href={`/${lang}/connect`} variant="primary">
      <IconPlus size={14} />
      {t.connectStore}
    </LinkButton>
  );

  if (!stores.length) {
    return (
      <Page title={t.title} actions={connect}>
        <Card>
          <EmptyState
            title={t.emptyTitle}
            hint={t.emptyHint}
            action={
              <LinkButton href={`/${lang}/connect`} variant="primary">
                {t.emptyAction}
              </LinkButton>
            }
          />
        </Card>
      </Page>
    );
  }

  return (
    <Page
      wide
      title={t.title}
      subtitle={stores.length === 1 ? t.countOne : fmt(t.countMany, { count: stores.length })}
      actions={
        <>
          <Suspense fallback={<HomeRangeControlSkeleton />}>
            <HomeRangeControl lang={lang} storeIds={stores.map((s) => s.id)} rp={rp} />
          </Suspense>
          <RefreshButton label={c.refresh} pendingLabel={c.refreshing} />
          {connect}
        </>
      }
    >
      <PendingArea>
        <Card padded={false}>
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-[13px]" aria-label={t.tableLabel}>
              <StoreTableHead lang={lang} />
              <tbody>
                {stores.map((store) => (
                  <Suspense key={store.id} fallback={<StoreRowSkeleton lang={lang} store={store} />}>
                    <StoreRow lang={lang} store={store} rp={rp} />
                  </Suspense>
                ))}
              </tbody>
              <Suspense fallback={null}>
                <StoreTotals lang={lang} stores={stores} rp={rp} />
              </Suspense>
            </table>
          </div>
        </Card>
      </PendingArea>
    </Page>
  );
}

function StoresPageSkeleton() {
  return (
    <Page
      wide
      title={<span aria-hidden className="skeleton my-1.5 block h-4 w-24" />}
      subtitle={<Skeleton className="mt-1 h-2.5 w-16" />}
      actions={<HomeRangeControlSkeleton />}
    >
      <Card padded={false}>
        <SkeletonTable rows={3} cols={9} />
      </Card>
    </Page>
  );
}
