import { Suspense } from "react";
import { SideNav } from "@/components/client/nav";
import { IconAnalytics, IconOrders, IconPayouts, IconPayPal, IconTransactions } from "@/components/ui/icons";
import { Skeleton } from "@/components/ui/primitives";
import { common } from "@/lib/i18n/messages/common";
import { loadStoreContext } from "@/lib/store-context";

/** Store-scoped chrome: left sidebar (desktop) / tab strip (mobile). */
export default function StoreLayout({ children, params }: LayoutProps<"/[lang]/s/[store]">) {
  return (
    <div className="flex min-h-[calc(100dvh-56px)]">
      <aside className="sticky top-14 hidden h-[calc(100dvh-56px)] w-60 shrink-0 overflow-y-auto bg-sidebar px-2 py-3 md:block">
        <Suspense fallback={<SidebarSkeleton />}>
          <StoreNav params={params} variant="vertical" />
        </Suspense>
      </aside>
      <main className="min-w-0 flex-1">
        <Suspense fallback={<div className="h-12 border-b border-line bg-surface md:hidden" />}>
          <StoreNav params={params} variant="horizontal" />
        </Suspense>
        {children}
      </main>
    </div>
  );
}

async function StoreNav({ params, variant }: { params: LayoutProps<"/[lang]/s/[store]">["params"]; variant: "vertical" | "horizontal" }) {
  const { lang: rawLang, store } = await params;
  const ctx = await loadStoreContext(rawLang, store);
  const t = common[ctx.lang];
  const items = [
    { href: `${ctx.base}/orders`, label: t.orders, icon: <IconOrders /> },
    { href: `${ctx.base}/analytics`, label: t.analytics, icon: <IconAnalytics /> },
    { href: "#finance", label: t.finance, heading: true },
    { href: `${ctx.base}/payouts`, label: t.payouts, icon: <IconPayouts /> },
    { href: `${ctx.base}/payouts/transactions`, label: t.transactions, icon: <IconTransactions /> },
    { href: `${ctx.base}/paypal`, label: t.paypal, icon: <IconPayPal /> },
  ];
  if (variant === "horizontal") return <SideNav items={items} variant="horizontal" />;
  return (
    <>
      <div className="mb-3 px-2">
        <p className="truncate text-[13px] font-semibold text-ink" title={ctx.name}>
          {ctx.name}
        </p>
        <p className="truncate text-xs text-subdued">{ctx.store.domain}</p>
      </div>
      <SideNav items={items} />
    </>
  );
}

function SidebarSkeleton() {
  return (
    <div className="flex flex-col gap-3 px-2">
      <Skeleton className="h-3.5 w-32" />
      <Skeleton className="h-2.5 w-40" />
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-4 w-36" />
      ))}
    </div>
  );
}
