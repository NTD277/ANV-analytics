"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { IconAds, IconAnalytics, IconHome, IconMenu, IconOrders, IconPayouts, IconPayPal, IconPlus, IconTransactions, IconX } from "@/components/ui/icons";

/**
 * The app's left navigation, on every page (user's request, 2026-11-26): the home page ("All stores") is its first
 * tab, then the current store's pages. On a page outside a store (home, connect) the store section shows the last
 * store visited (remembered in this browser), so its pages stay one click away. Desktop: a fixed sidebar; phones: the
 * same navigation in a drawer opened from the top bar (MobileNav).
 *
 * `usePathname` needs a Suspense ancestor under cacheComponents: the layout renders these inside <Suspense>.
 *
 * "AppLovin report" sits right under Analytics, only for a store with an AppLovin Report Key (user's decision,
 * 2026-11-30: SHOPIFY_STORE_<KEY>_REPORTING_KEY or the Connect page's field) — and only for the super admin (user's
 * request 2026-12-01: `labels.applovin` and `hasAppLovin` are given to nobody else). Only that boolean reaches this
 * component, never the key.
 */

export type NavStore = {
  id: string;
  name: string;
  domain: string;
  hasPayPal: boolean;
  /** Set (true) for the super admin only, on stores with an AppLovin Report Key; absent for everyone else. */
  hasAppLovin?: boolean;
};

export type AppNavLabels = {
  /** The navigation landmark's name. */
  nav: string;
  home: string;
  storeSection: string;
  pickStore: string;
  orders: string;
  analytics: string;
  /** "AppLovin report": given only to the super admin, like `paypalAccount` (shown for stores with `hasAppLovin`). */
  applovin?: string;
  finance: string;
  payouts: string;
  transactions: string;
  paypal: string;
  /**
   * Given only to the super admin (logged in with APP_PASSWORD_SUPERADMIN): the PayPal account item. For everyone else
   * neither the item nor anything about it reaches the page.
   */
  paypalAccount?: string;
  connect: string;
};

/** The store id in a store-scoped path ("/vi/s/<id>/…"), else null. */
export function storeIdFromPath(pathname: string): string | null {
  return pathname.match(/^\/[a-z]{2}\/s\/([^/]+)/)?.[1] ?? null;
}

/* ------------------------------------------------------------------ last store visited (this browser only) */

const LAST_STORE_KEY = "anv:lastStore";
const LAST_STORE_EVENT = "anv:lastStore";

function readLastStore(): string | null {
  try {
    return window.localStorage.getItem(LAST_STORE_KEY);
  } catch {
    return null; // private mode / blocked storage: the store section just asks to pick a store
  }
}

function subscribeLastStore(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(LAST_STORE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(LAST_STORE_EVENT, onChange);
  };
}

/** `currentId` is remembered only when it is a configured store (a mistyped /s/<id> URL never replaces the last one). */
function useLastStore(currentId: string | null): string | null {
  useEffect(() => {
    if (!currentId) return;
    try {
      if (window.localStorage.getItem(LAST_STORE_KEY) === currentId) return;
      window.localStorage.setItem(LAST_STORE_KEY, currentId);
      window.dispatchEvent(new Event(LAST_STORE_EVENT));
    } catch {
      // storage unavailable: nothing to remember
    }
  }, [currentId]);
  // the server (and the first client render) knows no last store: no hydration mismatch
  return useSyncExternalStore(subscribeLastStore, readLastStore, () => null);
}

/* ------------------------------------------------------------------ the navigation */

type Item = { href: string; label: string; icon?: ReactNode; indent?: boolean; exact?: boolean; also?: string[] };

function isActive(pathname: string, item: Item): boolean {
  if (item.exact) return pathname === item.href;
  return [item.href, ...(item.also ?? [])].some((h) => pathname === h || pathname.startsWith(h + "/"));
}

/** Of the matching items, the one with the longest href (orders/123 → Orders, payouts/transactions → Transactions). */
function activeHref(pathname: string, items: Item[]): string | undefined {
  return items
    .filter((i) => isActive(pathname, i))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
}

function NavLink({ item, active }: { item: Item; active: boolean }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={`${navRowClass} ${item.indent ? "pl-8 font-medium" : "font-semibold"} ${
        active ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink/80 hover:bg-black/5"
      }`}
    >
      {item.icon}
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

/**
 * One row of the navigation (also the drawer's log-out row, components/client/nav.tsx). 32px with a mouse; 44px
 * on touch screens, where 32px rows 2px apart are easy to mis-tap.
 */
export const navRowClass = "flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] transition-colors pointer-coarse:h-11";

/* text-subdued, not faint: 11px uppercase on the #ebebeb sidebar needs the 5.2:1 */
function Heading({ children }: { children: ReactNode }) {
  return <p className="px-2 pt-4 pb-1 text-[11px] font-semibold tracking-wide text-subdued uppercase">{children}</p>;
}

/** Temporarily hidden: set to `true` to show "Connect a store" in the sidebar again (the /connect page still works). */
const SHOW_CONNECT = false;

/** `footer`: extra rows under "Connect a store" (the drawer puts the log-out row there on phones). */
export function AppNav({
  lang,
  stores,
  labels,
  footer,
}: {
  lang: string;
  stores: NavStore[];
  labels: AppNavLabels;
  footer?: ReactNode;
}) {
  const pathname = usePathname();
  const pathId = storeIdFromPath(pathname);
  const currentId = pathId && stores.some((s) => s.id === pathId) ? pathId : null;
  const lastId = useLastStore(currentId);
  const store = stores.find((s) => s.id === (currentId ?? lastId)) ?? null;

  const home: Item = { href: `/${lang}`, label: labels.home, icon: <IconHome />, exact: true };
  const connect: Item = { href: `/${lang}/connect`, label: labels.connect, icon: <IconPlus /> };
  const base = store ? `/${lang}/s/${store.id}` : "";
  // product pages are reached from orders: they keep "Orders" highlighted
  const main: Item[] = store
    ? [
        { href: `${base}/orders`, label: labels.orders, icon: <IconOrders />, also: [`${base}/products`] },
        { href: `${base}/analytics`, label: labels.analytics, icon: <IconAnalytics /> },
        // super admin only (labels.applovin), on stores with a Report Key
        ...(store.hasAppLovin && labels.applovin ? [{ href: `${base}/applovin`, label: labels.applovin, icon: <IconAds /> }] : []),
      ]
    : [];
  const finance: Item[] = store
    ? [
        { href: `${base}/payouts`, label: labels.payouts, icon: <IconPayouts /> },
        { href: `${base}/payouts/transactions`, label: labels.transactions, icon: <IconTransactions /> },
        { href: `${base}/paypal`, label: labels.paypal, icon: <IconPayPal /> },
        // the whole PayPal account (every store using it), under PayPal; super admin only (labels.paypalAccount)
        ...(store.hasPayPal && labels.paypalAccount ? [{ href: `${base}/paypal/account`, label: labels.paypalAccount, indent: true }] : []),
      ]
    : [];
  const active = activeHref(pathname, [home, connect, ...main, ...finance]);

  return (
    <nav aria-label={labels.nav} className="flex min-h-full flex-col gap-0.5">
      <NavLink item={home} active={active === home.href} />

      <Heading>{labels.storeSection}</Heading>
      {store ? (
        <>
          <div className="mb-1 flex items-center gap-2 px-2 py-1">
            <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-md bg-[#36fba1] text-[11px] font-bold text-nav">
              {store.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[13px] font-semibold text-ink" title={store.name}>
                {store.name}
              </span>
              <span className="block truncate text-xs text-subdued" title={store.domain}>
                {store.domain}
              </span>
            </span>
          </div>
          {main.map((i) => (
            <NavLink key={i.href} item={i} active={active === i.href} />
          ))}
          <Heading>{labels.finance}</Heading>
          {finance.map((i) => (
            <NavLink key={i.href} item={i} active={active === i.href} />
          ))}
        </>
      ) : (
        <p className="px-2 py-1 text-xs text-subdued">{labels.pickStore}</p>
      )}

      {(SHOW_CONNECT || footer) && (
        <div className="mt-auto flex flex-col gap-0.5 border-t border-black/10 pt-2">
          {SHOW_CONNECT && <NavLink item={connect} active={active === connect.href} />}
          {footer}
        </div>
      )}
    </nav>
  );
}

/* ------------------------------------------------------------------ phones: the same navigation in a drawer */

export function MobileNav({ openLabel, closeLabel, children }: { openLabel: string; closeLabel: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // a link in the drawer navigated: close it (state adjusted during render, React's pattern for derived resets)
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setOpen(false);
  }

  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);

  // while open: Escape closes, Tab stays inside the drawer, the page behind doesn't scroll; growing past md (where
  // the sidebar shows) closes it. Focus moves into the drawer, and back to the ☰ button when it closes.
  useEffect(() => {
    if (!open) return;
    const button = trigger.current;
    const focusables = () => [...(panel.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])];
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (!list.length) return;
      const first = list[0];
      const last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) {
        e.preventDefault();
        first.focus();
      }
    };
    const wide = window.matchMedia("(min-width: 48rem)");
    const onWide = () => wide.matches && setOpen(false);
    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKey);
    wide.addEventListener("change", onWide);
    return () => {
      document.body.style.overflow = overflow;
      document.removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onWide);
      button?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={openLabel}
        aria-expanded={open}
        className="grid size-8 shrink-0 place-items-center rounded-lg text-nav-ink hover:bg-white/10 md:hidden pointer-coarse:size-10"
      >
        <IconMenu size={18} />
      </button>
      {open ? (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label={openLabel}>
          <button type="button" aria-label={closeLabel} onClick={() => setOpen(false)} className="absolute inset-0 bg-black/40" />
          <div
            ref={panel}
            className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col bg-sidebar shadow-xl"
            // any link closes it, also one to the page already shown (same path: the pathname reset above can't see it)
            onClick={(e) => (e.target as HTMLElement).closest("a[href]") && setOpen(false)}
          >
            <div className="flex h-14 shrink-0 items-center justify-end px-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={closeLabel}
                className="grid size-8 place-items-center rounded-lg text-subdued hover:bg-black/5 pointer-coarse:size-10"
              >
                <IconX size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">{children}</div>
          </div>
        </div>
      ) : null}
    </>
  );
}
