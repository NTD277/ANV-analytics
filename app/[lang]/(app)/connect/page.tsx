import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Badge, Banner, Card, cx, Page, Skeleton, stretchedLink } from "@/components/ui/primitives";
import { hasSuperadmin } from "@/lib/auth/require";
import { fmt, isLocale, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { connectMessages, splitConnectLabels, storesMessages } from "@/lib/i18n/messages/stores";
import { isDemoStore } from "@/lib/shopify/demo";
import { loadAppContext } from "@/lib/store-context";
import { canWriteStores, listStores, normalizeShopDomain, toPublicStore, type PublicStore } from "@/lib/stores/repository";
import { ConnectForm } from "./connect-form";
import { RemoveStoreButton } from "./remove-store-button";
import { SetupGuide } from "./setup-guide";

/**
 * Connect a store: setup guide, credential test (token + scopes + ShopifyQL + PayPal + AppLovin Report Key),
 * ready-to-paste Vercel env block, and — on a writable server — save / remove.
 * URL: ?domain=<shop> prefills the domain (used by "How to fix" links).
 * The AppLovin Report Key (field, test, guide block, badge) is the super admin's only, like the AppLovin report itself
 * (user's request 2026-12-01): everyone else gets no AppLovin text at all (splitConnectLabels).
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
  const superadmin = await hasSuperadmin();
  const labels = splitConnectLabels(t);
  const domainParam = typeof sp.domain === "string" ? sp.domain.slice(0, 200) : "";
  const stores = (await listStores()).map(toPublicStore);
  const canWrite = canWriteStores();
  // "How to fix" links open /connect?domain=…: start from what that store already has (never its secrets)
  const known = domainParam ? stores.find((s) => s.domain === normalizeShopDomain(domainParam)) : undefined;

  return (
    <Page title={t.title} subtitle={t.subtitle} backHref={`/${lang}`}>
      {/* on a writable server, the "stores can be saved here" note sits in the form's footer, next to the secrets note */}
      {canWrite ? null : (
        <Banner tone="info" title={t.readonlyTitle}>
          {t.readonlyBody}
        </Banner>
      )}
      {/* The guide is open only while no store exists. Collapsed, it is a full-width bar above a single-column form
          (max-w-3xl), so no empty column sits beside the form. Opened (from xl; below that, beside the 240px
          sidebar, the form would be too narrow) form + guide go side by side — CSS :has() on the guide's <details>,
          no JS — and the guide sticks under the 56px top bar so it stays beside a long test result. */}
      <div className={formGridClass}>
        <div className="xl:group-has-[#setup-guide[open]]/connect:sticky xl:group-has-[#setup-guide[open]]/connect:top-[72px] xl:group-has-[#setup-guide[open]]/connect:col-start-2 xl:group-has-[#setup-guide[open]]/connect:row-start-1">
          <SetupGuide
            id="setup-guide"
            lang={lang}
            open={stores.length === 0}
            className="xl:max-h-[calc(100dvh-88px)] xl:overflow-y-auto"
            applovin={superadmin}
          />
        </div>
        <div className="max-w-3xl min-w-0 xl:group-has-[#setup-guide[open]]/connect:col-start-1 xl:group-has-[#setup-guide[open]]/connect:row-start-1 xl:group-has-[#setup-guide[open]]/connect:max-w-none">
          <ConnectForm
            key={domainParam}
            lang={lang}
            initialDomain={domainParam}
            initialLabel={known?.label ?? ""}
            initialLoginEmail={known?.loginEmail ?? ""}
            initialPaypalEmail={known?.paypalEmail ?? ""}
            canWrite={canWrite}
            t={labels.base}
            al={superadmin ? labels.applovin : null}
          />
        </div>
      </div>
      {/* full width below the form + guide pair, so the guide column is never a long empty strip beside it */}
      <ConfiguredStores lang={lang} stores={stores} canWrite={canWrite} superadmin={superadmin} />
    </Page>
  );
}

/** One column; two (form | 400px guide) from xl while the setup guide is open. */
const formGridClass = "group/connect grid gap-4 xl:items-start xl:has-[#setup-guide[open]]:grid-cols-[minmax(0,1fr)_400px]";

/** Columns of a store row from xl: name + badges | domain, client ID | login, PayPal emails | actions. */
const storeColumns = "xl:grid xl:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)_minmax(0,1.4fr)_auto] xl:gap-x-4";

function ConfiguredStores({ lang, stores, canWrite, superadmin }: { lang: Locale; stores: PublicStore[]; canWrite: boolean; superadmin: boolean }) {
  const t = connectMessages[lang];
  const sourceTone = (s: PublicStore["source"]) => (s === "env" ? "neutral" : "info");
  const sourceLabel = (s: PublicStore["source"]) => (s === "env" ? t.sourceEnv : t.sourceFile);
  // Every store from the same source (the usual case): say it once in the header instead of on each row
  const shared = new Set(stores.map((s) => s.source)).size === 1 ? stores[0].source : null;
  // "Client ID …{tail}": only the tail is set in monospace
  const [idBefore, idAfter = ""] = t.clientIdTail.split("{tail}");
  return (
    <Card
      title={t.configuredTitle}
      action={shared ? <Badge tone={sourceTone(shared)}>{sourceLabel(shared)}</Badge> : null}
      padded={false}
    >
      {stores.length === 0 ? (
        <p className="px-4 py-4 text-subdued">{t.configuredEmpty}</p>
      ) : (
        // from xl each row is a subgrid of the list's grid, so the columns line up from row to row
        <ul className={`mt-2 divide-y divide-line border-t border-line ${storeColumns}`}>
          {stores.map((s) => {
            const name = s.label ?? s.domain;
            return (
              <li
                key={s.id}
                className="relative flex items-center gap-3 px-4 py-2.5 hover:bg-surface-hover xl:col-span-full xl:grid xl:grid-cols-subgrid xl:gap-x-4"
              >
                <div className="min-w-0 flex-1 xl:contents">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <span className="truncate font-medium text-ink">{name}</span>
                    {isDemoStore(s) ? <Badge tone="info">{common[lang].demo}</Badge> : null}
                    {shared ? null : <Badge tone={sourceTone(s.source)}>{sourceLabel(s.source)}</Badge>}
                    {s.hasPayPal ? <Badge tone="neutral">{s.paypalSandbox ? t.paypalSandboxBadge : t.paypalConfigured}</Badge> : null}
                    {superadmin && s.hasAppLovin ? <Badge tone="neutral">{t.applovinConfigured}</Badge> : null}
                  </div>
                  {/* the domain (when the name is a label) and the client ID tail (which app's credentials the store
                      uses): one line from sm to xl; on phones and in the xl column each on its own line, so the
                      tail never cuts the domain short */}
                  <div className="flex min-w-0 text-xs text-subdued max-sm:flex-col xl:flex-col">
                    {s.label ? <span className="truncate">{s.domain}</span> : null}
                    <span className="truncate sm:shrink-0">
                      {s.label ? <span className="mx-1 max-sm:hidden xl:hidden">·</span> : null}
                      {idBefore}
                      <span className="font-mono">{s.clientIdTail}</span>
                      {idAfter}
                    </span>
                  </div>
                  {/* always rendered: it holds the third column from xl; each email truncates on its own line */}
                  <div className="min-w-0 text-xs text-subdued">
                    {s.loginEmail ? (
                      <p className="truncate">
                        {t.loginShort}: {s.loginEmail}
                      </p>
                    ) : null}
                    {s.paypalEmail ? (
                      <p className="truncate">
                        {t.paypalEmailShort}: {s.paypalEmail}
                      </p>
                    ) : null}
                  </div>
                </div>
                <div className="flex shrink-0 items-center justify-end gap-1 xl:col-start-4">
                  {/* stretched over the whole row: the row is the link; Remove sits above it (z-[1]) */}
                  <Link
                    href={`/${lang}/s/${s.id}/orders`}
                    aria-label={fmt(storesMessages[lang].openStore, { name })}
                    className={cx(
                      stretchedLink,
                      "inline-flex h-7 items-center rounded-lg px-2 text-xs font-medium text-accent outline-none hover:underline max-sm:h-9",
                      "focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-accent",
                    )}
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
            );
          })}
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
      {/* the usual case (stores exist): the collapsed guide bar above the single-column form */}
      <div className={formGridClass}>
        <div>
          <Card>
            <Skeleton className="h-3.5 w-28" />
          </Card>
        </div>
        <div className="max-w-3xl min-w-0">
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
      <Card padded={false}>
        <div className="px-4 pt-4 pb-2">
          <Skeleton className="h-3.5 w-32" />
        </div>
        <ul className="divide-y divide-line border-t border-line">
          {Array.from({ length: 4 }, (_, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-3">
              <div className="min-w-0 flex-1">
                <Skeleton className="h-3 w-32" />
                <Skeleton className="mt-2 h-2.5 w-56 max-w-full" />
              </div>
              <Skeleton className="h-3 w-8" />
            </li>
          ))}
        </ul>
      </Card>
    </Page>
  );
}
