import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Badge, Banner, Card, Page, Skeleton } from "@/components/ui/primitives";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { connectMessages } from "@/lib/i18n/messages/stores";
import { isDemoStore } from "@/lib/shopify/demo";
import { loadAppContext } from "@/lib/store-context";
import { canWriteStores, listStores, normalizeShopDomain, toPublicStore, type PublicStore } from "@/lib/stores/repository";
import { ConnectForm } from "./connect-form";
import { RemoveStoreButton } from "./remove-store-button";
import { SetupGuide } from "./setup-guide";

/**
 * Connect a store: setup guide, credential test (token + scopes + ShopifyQL + PayPal),
 * ready-to-paste Vercel env block, and — on a writable server — save / remove.
 * URL: ?domain=<shop> prefills the domain (used by "How to fix" links).
 */

export async function generateMetadata({ params }: PageProps<"/[lang]/connect">): Promise<Metadata> {
  const { lang } = await params;
  return { title: connectMessages[isLocale(lang) ? lang : "en"].title };
}

export default function ConnectPage({ params, searchParams }: PageProps<"/[lang]/connect">) {
  return (
    <Suspense fallback={<ConnectSkeleton />}>
      <ConnectView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function ConnectView({ params, searchParams }: Pick<PageProps<"/[lang]/connect">, "params" | "searchParams">) {
  const { lang: rawLang } = await params;
  const sp = await searchParams;
  const { lang } = await loadAppContext(rawLang);
  const t = connectMessages[lang];
  const domainParam = typeof sp.domain === "string" ? sp.domain.slice(0, 200) : "";
  const stores = (await listStores()).map(toPublicStore);
  const canWrite = canWriteStores();
  // "How to fix" links open /connect?domain=…: start from what that store already has (never its secrets)
  const known = domainParam ? stores.find((s) => s.domain === normalizeShopDomain(domainParam)) : undefined;

  return (
    <Page title={t.title} subtitle={t.subtitle} backHref={`/${lang}`}>
      {canWrite ? (
        <p className="-mt-2 text-xs text-subdued">{t.writableBody}</p>
      ) : (
        <Banner tone="info" title={t.readonlyTitle}>
          {t.readonlyBody}
        </Banner>
      )}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="lg:col-start-2 lg:row-start-1">
          <SetupGuide lang={lang} open={stores.length === 0} />
        </div>
        <div className="flex min-w-0 flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <ConnectForm
            key={domainParam}
            lang={lang}
            initialDomain={domainParam}
            initialLabel={known?.label ?? ""}
            initialLoginEmail={known?.loginEmail ?? ""}
            initialPaypalEmail={known?.paypalEmail ?? ""}
            canWrite={canWrite}
            t={t}
          />
          <ConfiguredStores lang={lang} stores={stores} canWrite={canWrite} />
        </div>
      </div>
    </Page>
  );
}

function ConfiguredStores({ lang, stores, canWrite }: { lang: Locale; stores: PublicStore[]; canWrite: boolean }) {
  const t = connectMessages[lang];
  return (
    <Card title={t.configuredTitle} padded={false}>
      {stores.length === 0 ? (
        <p className="px-4 py-4 text-subdued">{t.configuredEmpty}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line border-t border-line">
          {stores.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-medium text-ink">{s.label ?? s.domain}</span>
                  {isDemoStore(s) ? <Badge tone="info">{common[lang].demo}</Badge> : null}
                  <Badge tone={s.source === "env" ? "neutral" : "info"}>{s.source === "env" ? t.sourceEnv : t.sourceFile}</Badge>
                  {s.hasPayPal ? <Badge tone="neutral">{s.paypalSandbox ? t.paypalSandboxBadge : t.paypalConfigured}</Badge> : null}
                </div>
                <p className="truncate text-xs text-subdued">
                  {s.label ? `${s.domain} · ` : ""}
                  <span className="font-mono">{fmt(t.clientIdTail, { tail: s.clientIdTail })}</span>
                </p>
                {s.loginEmail || s.paypalEmail ? (
                  <p className="truncate text-xs text-subdued">
                    {[s.loginEmail ? `${t.loginShort}: ${s.loginEmail}` : null, s.paypalEmail ? `${t.paypalEmailShort}: ${s.paypalEmail}` : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
              </div>
              <div className="flex items-center gap-1">
                <Link
                  href={`/${lang}/s/${s.id}/orders`}
                  className="inline-flex h-7 items-center rounded-lg px-2 text-xs font-medium text-accent hover:bg-surface-hover"
                >
                  {t.open}
                </Link>
                {canWrite && s.source === "file" ? (
                  <RemoveStoreButton
                    storeId={s.id}
                    label={t.remove}
                    pendingLabel={t.removing}
                    confirmText={fmt(t.removeConfirm, { domain: s.domain })}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function ConnectSkeleton() {
  return (
    <Page
      title={<span aria-hidden className="skeleton my-1.5 block h-4 w-40" />}
      subtitle={<Skeleton className="mt-1 h-2.5 w-72" />}
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start">
        <div className="lg:col-start-2 lg:row-start-1">
          <Card>
            <Skeleton className="h-3.5 w-28" />
          </Card>
        </div>
        <div className="flex flex-col gap-4 lg:col-start-1 lg:row-start-1">
          <Card>
            <Skeleton className="mb-5 h-3.5 w-36" />
            <div className="grid gap-4 sm:grid-cols-2">
              {Array.from({ length: 4 }, (_, i) => (
                <div key={i} className={i === 0 || i === 3 ? "sm:col-span-2" : undefined}>
                  <Skeleton className="mb-2 h-2.5 w-24" />
                  <div className="skeleton h-8 rounded-lg" />
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </Page>
  );
}
