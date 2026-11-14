"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTransition, type ReactNode } from "react";
import { logout } from "@/app/actions";
import { IconChevronDown, IconLogout } from "@/components/ui/icons";
import { groupByAdmin, hasAdminEmails } from "@/lib/admin-groups";
import { Popover } from "./filters";

/**
 * Sidebar links. `usePathname` requires a Suspense ancestor under cacheComponents —
 * these are always rendered inside the store layout's <Suspense>.
 * The active item is the longest href that prefixes the current path.
 */
export function SideNav({
  items,
  variant = "vertical",
}: {
  items: { href: string; label: string; icon?: ReactNode; indent?: boolean; heading?: boolean }[];
  variant?: "vertical" | "horizontal";
}) {
  const pathname = usePathname();
  const active = items
    .filter((i) => !i.heading && (pathname === i.href || pathname.startsWith(i.href + "/")))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  if (variant === "horizontal") {
    return (
      <nav className="flex gap-1 overflow-x-auto border-b border-line bg-surface px-3 py-2 md:hidden">
        {items
          .filter((i) => !i.heading)
          .map((i) => (
            <Link
              key={i.href}
              href={i.href}
              aria-current={active === i.href ? "page" : undefined}
              className={`inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium ${
                active === i.href ? "bg-surface-selected text-ink" : "text-subdued"
              }`}
            >
              {i.icon}
              {i.label}
            </Link>
          ))}
      </nav>
    );
  }

  return (
    <nav className="flex flex-col gap-0.5">
      {items.map((i) =>
        i.heading ? (
          <p key={`h-${i.label}`} className="px-2 pt-3 pb-1 text-[11px] font-semibold tracking-wide text-faint uppercase">
            {i.label}
          </p>
        ) : (
          <Link
            key={i.href}
            href={i.href}
            aria-current={active === i.href ? "page" : undefined}
            className={`flex h-8 items-center gap-2 rounded-lg px-2 text-[13px] font-semibold transition-colors ${
              i.indent ? "pl-8 font-medium" : ""
            } ${active === i.href ? "bg-surface text-ink shadow-[var(--shadow-card)]" : "text-ink/80 hover:bg-black/5"}`}
          >
            {i.icon}
            {i.label}
          </Link>
        ),
      )}
    </nav>
  );
}

/** Top-bar store picker. Highlights the store in the current URL; stores grouped by the owner's login email. */
export function StoreSwitcher({
  lang,
  stores,
  label,
  allLabel,
  noEmailLabel,
}: {
  lang: string;
  stores: { id: string; name: string; domain: string; loginEmail: string | null }[];
  label: string;
  allLabel: string;
  /** Heading of the stores without a login email. */
  noEmailLabel: string;
}) {
  const pathname = usePathname();
  const currentId = pathname.match(/^\/[a-z]{2}\/s\/([^/]+)/)?.[1];
  const current = stores.find((s) => s.id === currentId);
  // keep the same section when switching (orders → orders)
  const section = pathname.match(/^\/[a-z]{2}\/s\/[^/]+\/([^/]+)/)?.[1] ?? "orders";
  const groups = groupByAdmin(stores, (s) => s.loginEmail);
  const headed = hasAdminEmails(groups);

  return (
    <Popover
      width={300}
      trigger={({ open, toggle, id }) => (
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls={id}
          aria-label={label}
          className="inline-flex h-8 max-w-[52vw] items-center gap-1.5 rounded-lg bg-white/10 px-2.5 text-[13px] font-medium text-white hover:bg-white/15 sm:max-w-80"
        >
          <span className="grid size-5 shrink-0 place-items-center rounded bg-[#36fba1] text-[11px] font-bold text-nav">
            {(current?.name ?? allLabel).slice(0, 1).toUpperCase()}
          </span>
          <span className="truncate">{current?.name ?? allLabel}</span>
          <IconChevronDown size={14} className="shrink-0" />
        </button>
      )}
    >
      {(close) => (
        <div className="flex flex-col">
          <Link
            href={`/${lang}`}
            onClick={close}
            className={`rounded-lg px-2 py-1.5 text-[13px] hover:bg-surface-hover ${!current ? "bg-surface-selected font-semibold" : ""}`}
          >
            {allLabel}
          </Link>
          <div className="my-1 border-t border-line" />
          {groups.map((g) => (
            <div
              key={g.email?.toLowerCase() ?? ""}
              role={headed ? "group" : undefined}
              aria-label={headed ? (g.email ?? noEmailLabel) : undefined}
              className="flex flex-col"
            >
              {headed ? (
                <p aria-hidden className="truncate px-2 pt-2 pb-0.5 text-[11px] font-semibold text-subdued" title={g.email ?? undefined}>
                  {g.email ?? noEmailLabel}
                </p>
              ) : null}
              {g.items.map((s) => (
                <Link
                  key={s.id}
                  href={`/${lang}/s/${s.id}/${section}`}
                  onClick={close}
                  aria-current={s.id === currentId ? "page" : undefined}
                  className={`flex flex-col rounded-lg px-2 py-1.5 hover:bg-surface-hover ${s.id === currentId ? "bg-surface-selected" : ""}`}
                >
                  <span className="truncate text-[13px] font-medium">{s.name}</span>
                  <span className="truncate text-xs text-subdued">{s.domain}</span>
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}
    </Popover>
  );
}

export function LogoutButton({ lang, label }: { lang: string; label: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={label}
      title={label}
      onClick={() =>
        start(async () => {
          try {
            await logout();
          } catch {
            // session already expired / logged out elsewhere (proxy answers 401): nothing left to clear
          }
          // full reload drops router cache and <Activity>-preserved state (intentional hard navigation)
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination
          window.location.href = `/${lang}/login`;
        })
      }
      className="grid size-8 place-items-center rounded-lg text-nav-ink hover:bg-white/10"
    >
      <IconLogout />
    </button>
  );
}
