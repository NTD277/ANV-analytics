"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useOptimistic,
  useRef,
  useTransition,
  type ReactNode,
} from "react";

/**
 * URL is the single source of truth for every filter (shareable, back/forward works, server renders it).
 * Updates run inside a transition so the current content stays on screen (dimmed) while the
 * server streams the new result — no skeleton flash on filter changes.
 *
 * History: a discrete change (a view tab, a filter pill, the date range, the month, "Clear all", a page) PUSHES
 * an entry, so Back undoes it. Changes where an entry per change would only be noise pass `replace: true`:
 * the debounced search box, the language switch, the granularity select and sort controls.
 *
 * We read the current URL from `window.location` at event time instead of `useSearchParams()`
 * so these client islands never force a Suspense boundary / client-side bailout.
 *
 * Rapid changes: the address bar (and the server-sent `selected` props) only update when the new
 * content COMMITS, which can take a Shopify round trip. So every change is built on top of the
 * URL that is still loading (`currentUrl()`), not the committed one — a second filter click while
 * the first is in flight adds to it instead of silently replacing it. `pendingSearch` exposes the
 * same in-flight URL at render time so pills/tags/sort can show the new selection immediately.
 */

type NavigateOptions = { replace?: boolean; scroll?: boolean };
type Ctx = {
  isPending: boolean;
  navigate: (href: string, opts?: NavigateOptions) => void;
  /** Event-time read: the URL being navigated to on this page if a navigation is in flight, else the current one. */
  currentUrl: () => URL;
  /** Render-time read: search params of the in-flight navigation on this page (optimistic), null when idle. */
  pendingSearch: URLSearchParams | null;
};

const NavCtx = createContext<Ctx | null>(null);

/** Same page = same path once the locale segment is ignored (a pending EN→VI switch keeps its filters). */
function samePage(a: string, b: string): boolean {
  return a.replace(/^\/[^/]*/, "") === b.replace(/^\/[^/]*/, "");
}

export function NavigationProvider({ children }: { children: ReactNode }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  // Latest href handed to the router; set synchronously so even back-to-back calls build on each other.
  const pendingHref = useRef<string | null>(null);
  // Same value as React state: shown while the transition is pending, discarded when it commits.
  const [optimisticHref, setOptimisticHref] = useOptimistic<string | null>(null);

  // The transition has committed (URL and server props are now current) or was abandoned.
  useEffect(() => {
    if (!isPending) pendingHref.current = null;
  }, [isPending]);

  const navigate = useCallback(
    (href: string, { replace = false, scroll = false }: NavigateOptions = {}) => {
      pendingHref.current = href;
      startTransition(() => {
        setOptimisticHref(href);
        if (replace) router.replace(href, { scroll });
        else router.push(href, { scroll });
      });
    },
    [router, setOptimisticHref],
  );

  const currentUrl = useCallback((): URL => {
    const here = new URL(window.location.href);
    const href = pendingHref.current;
    if (!href) return here;
    const next = new URL(href, here.origin);
    // A navigation to another page is in flight: this page's controls still act on this page.
    return samePage(next.pathname, here.pathname) ? next : here;
  }, []);

  const pendingSearch = useMemo(() => {
    // optimisticHref is only ever non-null on the client (it is set inside a click-driven transition).
    if (optimisticHref == null || typeof window === "undefined") return null;
    const next = new URL(optimisticHref, window.location.origin);
    return samePage(next.pathname, window.location.pathname) ? next.searchParams : null;
  }, [optimisticHref]);

  const value = useMemo(
    () => ({ isPending, navigate, currentUrl, pendingSearch }),
    [isPending, navigate, currentUrl, pendingSearch],
  );
  return (
    <NavCtx value={value}>
      <div
        aria-hidden
        className={`pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 overflow-hidden transition-opacity ${
          isPending ? "sa-progress opacity-100" : "opacity-0"
        }`}
      />
      {children}
    </NavCtx>
  );
}

export type ParamUpdates = Record<string, string | string[] | null | undefined>;

/**
 * Keys removed whenever another filter changes (pagination must restart): the cursors, the cursor list's page
 * number (`p`, PAGE_INDEX_PARAM in components/ui/nav.tsx) and the PayPal list's `page`.
 */
export const PAGINATION_KEYS = ["after", "before", "p", "page"];

export function useUrlState() {
  const ctx = use(NavCtx);
  if (!ctx) throw new Error("useUrlState must be used inside <NavigationProvider>");
  const { isPending, navigate, currentUrl, pendingSearch } = ctx;

  const hrefWith = useCallback(
    (updates: ParamUpdates, resetPage = true): string => {
      const url = currentUrl();
      for (const [key, value] of Object.entries(updates)) {
        url.searchParams.delete(key);
        if (value == null || value === "") continue;
        if (Array.isArray(value)) value.forEach((v) => url.searchParams.append(key, v));
        else url.searchParams.set(key, value);
      }
      if (resetPage) PAGINATION_KEYS.forEach((k) => !(k in updates) && url.searchParams.delete(k));
      return url.pathname + url.search;
    },
    [currentUrl],
  );

  /** Pushes a history entry unless `replace: true` (see the note on history above). */
  const setParams = useCallback(
    (updates: ParamUpdates, opts: NavigateOptions & { resetPage?: boolean } = {}) => {
      navigate(hrefWith(updates, opts.resetPage ?? true), { replace: opts.replace ?? false, scroll: opts.scroll });
    },
    [navigate, hrefWith],
  );

  /** Every value of `key` in the URL the user is heading to (in-flight navigation included). Event-time only. */
  const getAll = useCallback((key: string) => currentUrl().searchParams.getAll(key), [currentUrl]);

  return { isPending, navigate, setParams, getAll, currentUrl, pendingSearch };
}

/** Dims its children while a URL transition is in flight. */
export function PendingArea({ children, className }: { children: ReactNode; className?: string }) {
  const ctx = use(NavCtx);
  return (
    <div
      className={`transition-opacity duration-150 ${ctx?.isPending ? "opacity-60" : ""} ${className ?? ""}`}
      aria-busy={ctx?.isPending || undefined}
    >
      {children}
    </div>
  );
}
