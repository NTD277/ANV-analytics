import Link from "next/link";
import { Suspense } from "react";
import { AppNav, MobileNav, type AppNavLabels, type NavStore } from "@/components/client/app-nav";
import { LangSwitch } from "@/components/client/lang-switch";
import { LogoutButton } from "@/components/client/nav";
import { StoreSearch, type SearchStore } from "@/components/client/store-search";
import { IconAnalytics, IconMenu } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/primitives";
import { hasSuperadmin, requireSession } from "@/lib/auth/require";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { superadminNavMessages } from "@/lib/i18n/messages/superadmin";
import { listStores, type StoreConfig } from "@/lib/stores/repository";

/**
 * App chrome, on every page (user's request, 2026-11-26): a dark top bar like the Shopify admin (logo, store search,
 * language, log out) and the left navigation — a sidebar from md up, a drawer from the ☰ button on phones. The
 * navigation's first tab is the home page (all stores), then the current (or last visited) store's pages.
 * The parts that list stores read the session cookie, so they render inside <Suspense>.
 *
 * Phones (below md): the top bar is ☰, the store search and EN|VI. The logo (the drawer's first item is the same
 * "All stores") and the log-out button (a labelled row at the bottom of the drawer) leave it, so the search gets
 * the room and a one-tap logout no longer sits next to the language toggle. A skip link comes first in the Tab
 * order, before the 13 stops of the top bar and the sidebar.
 */
export default async function AppLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang: raw } = await params;
  const lang: Locale = isLocale(raw) ? raw : "en";
  const t = common[lang];
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:font-semibold focus:text-ink focus:shadow-[var(--shadow-popover)] focus:outline-2 focus:outline-accent"
      >
        {t.skipToContent}
      </a>
      {/* data-app-bar: popovers that open upwards stop under it (components/client/filters.tsx Popover) */}
      <header data-app-bar className="sticky top-0 z-30 flex h-14 items-center gap-2 bg-nav px-3 sm:gap-3 sm:px-4">
        <Suspense
          fallback={
            <span className="grid size-8 shrink-0 place-items-center text-nav-ink md:hidden pointer-coarse:size-10">
              <IconMenu size={18} />
            </span>
          }
        >
          <DrawerNav lang={lang} />
        </Suspense>
        <Link href={`/${lang}`} aria-label={t.appName} className="flex shrink-0 items-center gap-2 text-white max-md:hidden md:w-52">
          <span className="grid size-8 place-items-center rounded-lg bg-white/10">
            <IconAnalytics size={18} />
          </span>
          <span className="hidden text-sm font-semibold lg:inline">{t.appName}</span>
        </Link>
        <div className="flex min-w-0 flex-1 justify-center">
          <Suspense fallback={<div className="h-8 w-full max-w-xl rounded-lg bg-white/10 pointer-coarse:h-10" />}>
            <TopBarSearch lang={lang} />
          </Suspense>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <LangSwitch current={lang} label={t.language} />
          <LogoutButton lang={lang} label={t.logout} className="max-md:hidden" />
        </div>
      </header>
      <div className="flex min-h-[calc(100dvh-56px)]">
        <aside className="sticky top-14 hidden h-[calc(100dvh-56px)] w-60 shrink-0 overflow-y-auto bg-sidebar px-2 py-3 md:block">
          <Suspense fallback={<SidebarSkeleton />}>
            <SideNavigation lang={lang} />
          </Suspense>
        </aside>
        {/* the skip link's target: focusable from script / the #main link only (no Tab stop, no focus ring) */}
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 outline-none">
          {children}
        </main>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ data for the chrome */

const storeName = (s: StoreConfig) => s.label?.trim() || s.domain.replace(/\.myshopify\.com$/, "");

/**
 * The stores, for the chrome. The store list is private: check the session here too (proxy.ts is only optimistic);
 * reading the cookie also keeps the list out of the build-time static shell. This layout sits above
 * (app)/error.tsx: a failure never takes every page down — the chrome just lists no store.
 */
async function chromeStores(lang: Locale): Promise<StoreConfig[]> {
  await requireSession(lang);
  try {
    return await listStores();
  } catch (e) {
    console.error("[layout] listing stores for the app chrome failed", e);
    return [];
  }
}

/**
 * `superadmin`: the labels of the PayPal account and AppLovin report items are given only to the super admin (no
 * trace of them for anyone else: they come from the server-only superadmin.ts, not from `common`, which ships to
 * every browser).
 */
function navLabels(lang: Locale, superadmin: boolean): AppNavLabels {
  const t = common[lang];
  const sa = superadminNavMessages[lang];
  return {
    nav: t.navigation,
    home: t.allStores,
    storeSection: t.storeSection,
    pickStore: t.pickStore,
    orders: t.orders,
    analytics: t.analytics,
    ...(superadmin ? { applovin: sa.applovin } : {}),
    finance: t.finance,
    payouts: t.payouts,
    transactions: t.transactions,
    paypal: t.paypal,
    ...(superadmin ? { paypalAccount: sa.paypalAccount } : {}),
    connect: t.connectStore,
  };
}

/**
 * Only booleans about credentials cross to the client. `hasAppLovin` (the AppLovin report item, for stores with a
 * Report Key) is set for the super admin only: for everyone else the key is absent, not false.
 */
const navStores = (stores: StoreConfig[], superadmin: boolean): NavStore[] =>
  stores.map((s) => ({
    id: s.id,
    name: storeName(s),
    domain: s.domain,
    hasPayPal: Boolean(s.paypal),
    ...(superadmin && s.applovin?.reportKey ? { hasAppLovin: true } : {}),
  }));

async function SideNavigation({ lang }: { lang: Locale }) {
  const configs = await chromeStores(lang);
  const superadmin = await hasSuperadmin();
  return <AppNav lang={lang} stores={navStores(configs, superadmin)} labels={navLabels(lang, superadmin)} />;
}

async function DrawerNav({ lang }: { lang: Locale }) {
  const t = common[lang];
  const configs = await chromeStores(lang);
  const superadmin = await hasSuperadmin();
  return (
    <MobileNav openLabel={t.openMenu} closeLabel={t.closeMenu}>
      <AppNav
        lang={lang}
        stores={navStores(configs, superadmin)}
        labels={navLabels(lang, superadmin)}
        // on phones log-out lives here, under "Connect a store", not in the top bar
        footer={<LogoutButton lang={lang} label={t.logout} variant="row" />}
      />
    </MobileNav>
  );
}

async function TopBarSearch({ lang }: { lang: Locale }) {
  const t = common[lang];
  const stores: SearchStore[] = (await chromeStores(lang)).map((s) => ({
    id: s.id,
    name: storeName(s),
    domain: s.domain,
    loginEmail: s.loginEmail ?? null,
    paypalEmail: s.paypalAccount?.email ?? s.paypalEmail?.toLowerCase() ?? null,
  }));
  return (
    <StoreSearch
      lang={lang}
      stores={stores}
      labels={{ placeholder: t.searchStores, label: t.searchStoresLabel, noResults: t.noResults, noEmail: t.noLoginEmail, current: t.currentStore, clear: t.clear }}
    />
  );
}

function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-2">
      <Skeleton className="h-4 w-36" />
      <Skeleton className="mt-3 h-2.5 w-16" />
      <Skeleton className="h-3.5 w-32" />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-4 w-36" />
      ))}
    </div>
  );
}
