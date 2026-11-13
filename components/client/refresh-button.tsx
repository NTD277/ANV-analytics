"use client";

import { useTransition } from "react";
import { refreshAllStores, refreshStore } from "@/app/actions";
import { IconRefresh } from "@/components/ui/icons";

/**
 * Expires the store's cached Shopify data (updateTag) and re-renders the page in the same round-trip.
 * If the action fails (typically an expired session → 401 from proxy.ts), reload instead of throwing
 * into the error boundary: the reload lands on /login?next=<this page>, or simply re-renders.
 */
export function RefreshButton({ storeId, label, pendingLabel }: { storeId?: string; label: string; pendingLabel: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          try {
            await (storeId ? refreshStore(storeId) : refreshAllStores());
          } catch {
            window.location.reload();
          }
        })
      }
      className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-surface px-2.5 text-xs font-medium shadow-[var(--shadow-button)] hover:bg-surface-hover disabled:opacity-60"
      title={label}
    >
      <IconRefresh size={14} className={pending ? "animate-spin" : undefined} />
      <span className="hidden sm:inline">{pending ? pendingLabel : label}</span>
    </button>
  );
}
