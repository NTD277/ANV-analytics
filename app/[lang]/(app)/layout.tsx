import Link from "next/link";
import { Suspense } from "react";
import { LangSwitch } from "@/components/client/lang-switch";
import { LogoutButton, StoreSwitcher } from "@/components/client/nav";
import { IconAnalytics } from "@/components/ui/icons";
import { requireSession } from "@/lib/auth/require";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { listStores } from "@/lib/stores/repository";

/** App chrome: dark top bar like the Shopify admin. Static except the store switcher. */
export default async function AppLayout({ children, params }: LayoutProps<"/[lang]">) {
  const { lang: raw } = await params;
  const lang: Locale = isLocale(raw) ? raw : "en";
  const t = common[lang];
  return (
    <>
      <header className="sticky top-0 z-30 flex h-14 items-center gap-3 bg-nav px-3 sm:px-4">
        <Link href={`/${lang}`} className="flex shrink-0 items-center gap-2 text-white">
          <span className="grid size-8 place-items-center rounded-lg bg-white/10">
            <IconAnalytics size={18} />
          </span>
          <span className="hidden text-sm font-semibold sm:inline">{t.appName}</span>
        </Link>
        <div className="flex min-w-0 flex-1 justify-center">
          <Suspense fallback={<div className="h-8 w-48 rounded-lg bg-white/10" />}>
            <TopBarStores lang={lang} />
          </Suspense>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <LangSwitch current={lang} label={t.language} />
          <LogoutButton lang={lang} label={t.logout} />
        </div>
      </header>
      {children}
    </>
  );
}

async function TopBarStores({ lang }: { lang: Locale }) {
  // The store list is private: check the session here too (proxy.ts is only optimistic). Reading the
  // cookie also keeps the list out of the build-time static shell.
  await requireSession(lang);
  const t = common[lang];
  let stores: { id: string; name: string; domain: string; loginEmail: string | null }[] = [];
  try {
    stores = (await listStores()).map((s) => ({ id: s.id, name: s.label ?? s.id, domain: s.domain, loginEmail: s.loginEmail ?? null }));
  } catch (e) {
    // this layout sits above (app)/error.tsx: never let the switcher take every page down (incl. /connect)
    console.error("[layout] listing stores for the top bar failed", e);
  }
  return <StoreSwitcher lang={lang} stores={stores} label={t.switchStore} allLabel={t.allStores} noEmailLabel={t.noLoginEmail} />;
}
