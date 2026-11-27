"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";
import { refreshStore } from "@/app/actions";
import { IconRefresh } from "@/components/ui/icons";
import { buttonClass } from "@/components/ui/primitives";

/**
 * "Try again" under a failed card or table (DataError).
 *  - Without `storeId`: re-renders the page (router.refresh). Cached data that is still valid is reused, so only the
 *    failed parts ask Shopify again — once their failure entry has expired. `waitMs` covers that: a throttled
 *    failure is cached for 5 s (THROTTLED_RETRY_MS), so a click sooner waits for the rest of it (spinner meanwhile).
 *  - With `storeId`: expires the store's cached data first (refreshStore, like the Refresh button), for failures
 *    cached longer than a click is worth waiting for.
 * If the action fails (typically an expired session → 401 from proxy.ts), reload instead (→ /login?next=…).
 */
export function RetryButton({
  label,
  pendingLabel,
  storeId,
  waitMs = 0,
}: {
  label: string;
  pendingLabel: string;
  storeId?: string;
  waitMs?: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // when the failure was shown ≈ when its cache entry was written; set after mount (no clock read during render)
  const shownAt = useRef(0);
  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const left = waitMs - (Date.now() - shownAt.current);
          if (left > 0) await new Promise((resolve) => setTimeout(resolve, left));
          try {
            if (storeId) await refreshStore(storeId);
            else router.refresh();
          } catch {
            window.location.reload();
          }
        })
      }
      className={buttonClass("secondary", "sm")}
    >
      <IconRefresh size={14} className={pending ? "animate-spin" : undefined} />
      {pending ? pendingLabel : label}
    </button>
  );
}
