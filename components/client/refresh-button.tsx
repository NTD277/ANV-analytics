"use client";

import { useTransition } from "react";
import { refreshAllStores, refreshStore } from "@/app/actions";
import { IconRefresh } from "@/components/ui/icons";
import { buttonClass, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";

/**
 * Expires the store's cached Shopify data (updateTag) and re-renders the page in the same round-trip.
 * If the action fails (typically an expired session → 401 from proxy.ts), reload instead of throwing
 * into the error boundary: the reload lands on /login?next=<this page>, or simply re-renders.
 * Same look as the header's other buttons; icon-only when the content column is narrow (see iconOnlyBelowSm).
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
      className={cx(buttonClass("secondary"), iconOnlyBelowSm)}
      title={label}
    >
      <IconRefresh size={16} className={pending ? "animate-spin" : undefined} />
      <span className={labelBelowSm}>{pending ? pendingLabel : label}</span>
    </button>
  );
}
