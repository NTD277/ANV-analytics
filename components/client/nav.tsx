"use client";

import { useTransition } from "react";
import { logout } from "@/app/actions";
import { IconLogout } from "@/components/ui/icons";

/**
 * Top-bar log-out button. (The left navigation and the store search live in app-nav.tsx / store-search.tsx since
 * the chrome moved to the (app) layout, 2026-11-26.)
 */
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
