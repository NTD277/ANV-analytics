"use client";

import { useTransition } from "react";
import { refreshStore } from "@/app/actions";
import { IconRefresh } from "@/components/ui/icons";
import { buttonClass, cx, iconOnlyBelowSm, labelBelowSm } from "@/components/ui/primitives";

/**
 * The PayPal account page's Refresh: like the store's RefreshButton (components/client/refresh-button.tsx, same
 * look and failure handling), plus every PayPal account's balance, money on hold and open disputes — the page's
 * cards over all accounts, which no other page's Refresh expires (app/actions.ts refreshStore `paypalAccounts`).
 */
export function PaypalAccountsRefreshButton({ storeId, label, pendingLabel }: { storeId: string; label: string; pendingLabel: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          try {
            await refreshStore(storeId, { paypalAccounts: true });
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
