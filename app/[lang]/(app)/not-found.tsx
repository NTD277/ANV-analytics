import Link from "next/link";
import { lang as rootLang } from "next/root-params";
import { Suspense } from "react";
import { NotFoundStoreLink } from "@/components/client/not-found-store-link";
import { buttonClass, Card, Page } from "@/components/ui/primitives";
import { requireSession } from "@/lib/auth/require";
import { isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { statusMessages } from "@/lib/i18n/messages/status";
import { listStores } from "@/lib/stores/repository";

/**
 * The app's 404, inside the (app) layout (top bar and sidebar stay): notFound() from a page (malformed or unknown
 * order / product / payout id, a store that is no longer configured — loadStoreContext) and every URL under /<lang>/
 * that matches no page ([...missing]/page.tsx). Same look as the products / payouts "not found" states.
 * not-found.js gets no props: the language is the root param (static, so the 404 needs no request data), the
 * store link reads the URL on its own and is offered only for a configured store (StoreLink).
 */
export default async function NotFound() {
  const raw = await rootLang();
  const lang: Locale = isLocale(raw) ? raw : "en";
  const t = statusMessages[lang];
  return (
    <Page title={t.notFoundTitle}>
      <Card>
        <p className="text-subdued">{t.notFoundHint}</p>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Link href={`/${lang}`} className={buttonClass("secondary")}>
            {common[lang].allStores}
          </Link>
          <Suspense fallback={null}>
            <StoreLink lang={lang} label={t.notFoundStoreLink} />
          </Suspense>
        </div>
      </Card>
    </Page>
  );
}

/**
 * "This store's orders", given the configured store ids so it never links to an unknown store (another 404). The
 * store list is private: the session is checked first, like the layout's chrome (requireSession reads the cookie,
 * which also keeps the list out of the prerendered shell). A listing failure just means no link.
 */
async function StoreLink({ lang, label }: { lang: Locale; label: string }) {
  await requireSession(lang);
  const storeIds = await listStores().then(
    (stores) => stores.map((s) => s.id),
    () => [],
  );
  return <NotFoundStoreLink lang={lang} storeIds={storeIds} label={label} className={buttonClass("plain")} />;
}
