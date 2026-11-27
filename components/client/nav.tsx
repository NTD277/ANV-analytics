"use client";

import { useTransition } from "react";
import { logout } from "@/app/actions";
import { IconLogout } from "@/components/ui/icons";
import { cx } from "@/components/ui/primitives";
import { navRowClass } from "./app-nav";

/**
 * Log-out button. (The left navigation and the store search live in app-nav.tsx / store-search.tsx since
 * the chrome moved to the (app) layout, 2026-11-26.)
 * - `variant="icon"`: the top bar's icon button, from md up.
 * - `variant="row"`: a labelled row at the bottom of the phone drawer. On phones it is not in the top bar any
 *   more: there it sat 6px from the VI toggle (one mis-tap logged you out) and took room from the store search.
 */
export function LogoutButton({
  lang,
  label,
  variant = "icon",
  className,
}: {
  lang: string;
  label: string;
  variant?: "icon" | "row";
  className?: string;
}) {
  const [pending, start] = useTransition();
  const row = variant === "row";
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={row ? undefined : label}
      title={row ? undefined : label}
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
      className={cx(
        row
          ? cx(navRowClass, "w-full text-left font-semibold text-ink/80 hover:bg-black/5 disabled:opacity-60")
          : "grid size-8 place-items-center rounded-lg text-nav-ink hover:bg-white/10 pointer-coarse:size-10",
        className,
      )}
    >
      <IconLogout />
      {row ? <span className="truncate">{label}</span> : null}
    </button>
  );
}
