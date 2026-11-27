import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { ProductGallery } from "@/components/client/product-gallery";
import { RefreshButton } from "@/components/client/refresh-button";
import { UpdatedAt } from "@/components/client/updated-at";
import { shopifyAdminUrl } from "@/components/orders/admin-url";
import { backFromProductHref } from "@/components/orders/back-link";
import { DataError, StoreNotReady } from "@/components/store-gate";
import { storeTitle } from "@/components/stores/metadata";
import { IconExternal } from "@/components/ui/icons";
import { Badge, Banner, Card, cx, iconOnlyBelowSm, labelBelowSm, LinkButton, Page, Skeleton, SkeletonCard, Td, Th, type BadgeTone } from "@/components/ui/primitives";
import { StoreTimeZone } from "@/components/ui/time-zone";
import { formatDateTime, formatMoney, formatNumber } from "@/lib/format";
import { fmt, type Locale } from "@/lib/i18n/config";
import { common } from "@/lib/i18n/messages/common";
import { productsMessages } from "@/lib/i18n/messages/products";
import { getProduct, PRODUCT_NOT_FOUND, type ProductDetail, type ProductVariant } from "@/lib/shopify/products";
import { loadStoreContext } from "@/lib/store-context";

/**
 * Product detail, read-only (user's request, 2026-11-26): opened from an order's line items, no product list and no
 * sidebar entry. Like Shopify admin's product page without the editing: images, description, variants (price,
 * compare-at, stock), status, organization, SEO.
 *   /[lang]/s/[store]/products/<numeric product id>?order=<order id>&back=<the order page's back>
 * The back arrow returns to that order (keeping the order list's state), else to the orders list.
 */

export async function generateMetadata({ params }: PageProps<"/[lang]/s/[store]/products/[id]">): Promise<Metadata> {
  const { lang, store, id } = await params;
  const title = await storeTitle(
    lang,
    store,
    (l) => productsMessages[l].title,
    async (ctx) => {
      // no Shopify call when the scope is known to be missing
      if (!ctx.status.ok || ctx.status.features.products === false || !/^\d{1,20}$/.test(id)) return null;
      const res = await getProduct(ctx.storeId, id);
      return res.ok ? res.data.title : null;
    },
  );
  return { title };
}

export default function ProductPage({ params, searchParams }: PageProps<"/[lang]/s/[store]/products/[id]">) {
  return (
    <Suspense fallback={<ProductSkeleton />}>
      <ProductView params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const STATUS_TONE: Record<string, BadgeTone> = { ACTIVE: "success", DRAFT: "info", ARCHIVED: "neutral", UNLISTED: "attention" };

async function ProductView({ params, searchParams }: Pick<PageProps<"/[lang]/s/[store]/products/[id]">, "params" | "searchParams">) {
  const { lang: rawLang, store, id } = await params;
  const sp = await searchParams;
  const ctx = await loadStoreContext(rawLang, store);
  const { lang } = ctx;
  const t = productsMessages[lang];
  const c = common[lang];
  if (!ctx.status.ok) return <StoreNotReady ctx={ctx} title={t.title} />;
  if (!/^\d{1,20}$/.test(id)) notFound();

  const backHref = backFromProductHref(ctx.base, sp.order, sp.back);
  const refresh = <RefreshButton storeId={ctx.storeId} label={c.refresh} pendingLabel={c.refreshing} />;
  // statuses cached before the flag existed have no `products`: only a definite "no" shows the scope message
  if (ctx.status.features.products === false) {
    return (
      // Refresh re-probes the store's scopes (the status is cached for up to an hour)
      <Page title={t.title} backHref={backHref} actions={refresh}>
        <Banner tone="warning" title={t.title}>
          {t.noScope}
        </Banner>
      </Page>
    );
  }

  const res = await getProduct(ctx.storeId, id);
  if (!res.ok) {
    if (res.error.code === PRODUCT_NOT_FOUND) {
      return (
        <Page title={t.notFoundTitle} backHref={backHref}>
          <Card>
            <p className="text-subdued">{t.notFoundHint}</p>
          </Card>
        </Page>
      );
    }
    return (
      <Page title={t.title} backHref={backHref} actions={refresh}>
        <Card padded={false}>
          <DataError error={res.error} lang={lang} storeId={ctx.storeId} />
        </Card>
      </Page>
    );
  }
  const p = res.data;
  const adminUrl = shopifyAdminUrl(ctx.store.domain, `products/${p.id}`);

  return (
    <Page
      // long product names wrap onto a second line instead of being cut
      title={<span className="line-clamp-2 whitespace-normal break-words">{p.title}</span>}
      backHref={backHref}
      subtitle={
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Badge tone={STATUS_TONE[p.status] ?? "neutral"}>{statusLabel(t, p.status)}</Badge>
          {[p.vendor, p.productType].filter(Boolean).length ? <span>{[p.vendor, p.productType].filter(Boolean).join(" · ")}</span> : null}
          <span className="text-subdued">{t.readOnly}</span>
          {/* created / updated / published below are in the store's time zone */}
          <StoreTimeZone timeZone={ctx.timeZone} lang={lang} at={p.updatedAt} />
          {/* how old this read of the product is (cache fill), next to Refresh */}
          <UpdatedAt at={p.fetchedAt} lang={lang} timeZone={ctx.timeZone} className="text-xs" />
        </div>
      }
      actions={
        <>
          {refresh}
          {p.onlineStoreUrl ? (
            // phones: icon only, so the primary admin link stays on the first row
            <LinkButton href={p.onlineStoreUrl} target="_blank" rel="noopener noreferrer" title={t.viewInStore} className={iconOnlyBelowSm}>
              <span className={labelBelowSm}>{t.viewInStore}</span>
              <IconExternal size={14} />
            </LinkButton>
          ) : null}
          <LinkButton href={adminUrl} target="_blank" rel="noopener noreferrer" variant="primary">
            {t.viewInAdmin}
            <IconExternal size={14} />
          </LinkButton>
        </>
      }
    >
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t.media}>
            <ProductGallery media={p.media} title={p.title} labels={{ noMedia: t.noMedia, imageOf: t.imageOf }} />
          </Card>
          <Card title={t.description}>
            {p.description ? <Description text={p.description} more={t.showMore} less={t.showLess} /> : <p className="text-subdued">{t.noDescription}</p>}
          </Card>
          <VariantsCard p={p} lang={lang} />
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card title={t.status}>
            <div className="flex flex-col gap-1.5">
              <p>
                <Badge tone={STATUS_TONE[p.status] ?? "neutral"}>{statusLabel(t, p.status)}</Badge>
              </p>
              <p className="text-subdued">
                {p.publishedAt ? fmt(t.published, { date: formatDateTime(p.publishedAt, ctx.timeZone, lang) }) : t.notPublished}
              </p>
            </div>
          </Card>
          <Card title={t.pricing}>
            <Facts>
              <Fact label={t.priceRange}>{priceRange(p, lang)}</Fact>
              <Fact label={t.inventory}>{inventoryLine(p, lang)}</Fact>
            </Facts>
          </Card>
          <Card title={t.organization}>
            <Facts>
              <Fact label={t.category}>{p.category ?? t.none}</Fact>
              <Fact label={t.productType}>{p.productType ?? t.none}</Fact>
              <Fact label={t.vendor}>{p.vendor ?? t.none}</Fact>
              <Fact label={t.collections}>{p.collections.length ? <Chips items={p.collections} /> : t.none}</Fact>
              <Fact label={t.tags}>{p.tags.length ? <Chips items={p.tags} /> : t.none}</Fact>
            </Facts>
          </Card>
          <Card title={t.seo}>
            <div className="flex flex-col gap-1 break-words">
              <p className="font-medium text-[#1a0dab]">{p.seoTitle ?? p.title}</p>
              {p.onlineStoreUrl ? <p className="text-xs text-[#006621]">{p.onlineStoreUrl}</p> : null}
              {p.seoDescription ? <p className="text-subdued">{p.seoDescription}</p> : null}
            </div>
          </Card>
          <Card title={t.details}>
            <Facts>
              <Fact label={t.productId}>
                <span className="tnum">{p.id}</span>
              </Fact>
              <Fact label={t.handle}>
                <span className="break-all">{p.handle}</span>
              </Fact>
              <Fact label={t.created}>{formatDateTime(p.createdAt, ctx.timeZone, lang)}</Fact>
              <Fact label={t.updated}>{formatDateTime(p.updatedAt, ctx.timeZone, lang)}</Fact>
            </Facts>
          </Card>
        </div>
      </div>
    </Page>
  );
}

type T = (typeof productsMessages)["en"];

function statusLabel(t: T, status: string): string {
  return (t as Record<string, string>)[`status_${status}`] ?? status;
}

function priceRange(p: ProductDetail, lang: Locale): string {
  if (!p.priceMin) return "—";
  const min = formatMoney(p.priceMin.amount, p.priceMin.currencyCode, lang);
  if (!p.priceMax || Number(p.priceMax.amount) === Number(p.priceMin.amount)) return min;
  return `${min} – ${formatMoney(p.priceMax.amount, p.priceMax.currencyCode, lang)}`;
}

function inventoryLine(p: ProductDetail, lang: Locale): ReactNode {
  const t = productsMessages[lang];
  if (!p.tracksInventory || p.totalInventory == null) return t.inventoryNotTracked;
  const count = formatNumber(p.totalInventory, lang);
  const out = p.variants.filter((v) => v.tracked !== false && v.inventoryQuantity != null && v.inventoryQuantity <= 0).length;
  return (
    <>
      {p.hasOnlyDefaultVariant ? fmt(t.inStock, { count }) : fmt(t.inStockAcross, { count, variants: formatNumber(p.variantsCount, lang) })}
      {out ? <span className="block text-xs text-subdued">{fmt(t.outOfStock, { count: formatNumber(out, lang) })}</span> : null}
    </>
  );
}

function Facts({ children }: { children: ReactNode }) {
  return <dl className="flex flex-col gap-2.5">{children}</dl>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-xs text-subdued">{label}</dt>
      <dd className="text-ink">{children}</dd>
    </div>
  );
}

function Chips({ items }: { items: string[] }) {
  return (
    <span className="flex flex-wrap gap-1">
      {items.map((x, i) => (
        // titles aren't unique (two collections can share one)
        <Badge key={`${i}:${x}`}>{x}</Badge>
      ))}
    </span>
  );
}

/**
 * A "show more / show less" switch without client JS: a visually hidden checkbox in a label; the parent group reacts
 * to it with `group-has-[:checked]/<name>:`. Keyboard: Tab reaches the checkbox, Space toggles it.
 */
function ToggleLabel({ group, more, less, className }: { group: "desc" | "variants"; more: string; less: string; className?: string }) {
  return (
    <label
      className={cx(
        "cursor-pointer text-[13px] font-medium text-accent hover:underline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent",
        className,
      )}
    >
      <input type="checkbox" className="sr-only" />
      {group === "desc" ? (
        <>
          <span className="group-has-[:checked]/desc:hidden">{more}</span>
          <span className="hidden group-has-[:checked]/desc:inline">{less}</span>
        </>
      ) : (
        <>
          <span className="group-has-[:checked]/variants:hidden">{more}</span>
          <span className="hidden group-has-[:checked]/variants:inline">{less}</span>
        </>
      )}
    </label>
  );
}

/**
 * The description; a long one shows its first ~12 lines (288px) fading out until "show more". "Long" counts wrapped
 * lines at ~110 characters a line (the widest column), so the toggle never shows for text that already fits.
 */
function Description({ text, more, less }: { text: string; more: string; less: string }) {
  const lines = text.split("\n").reduce((n, l) => n + Math.max(1, Math.ceil(l.length / 110)), 0);
  if (lines <= 12) return <p className="leading-6 break-words whitespace-pre-line text-ink">{text}</p>;
  return (
    <div className="group/desc">
      <p className="max-h-72 overflow-hidden leading-6 break-words whitespace-pre-line text-ink [mask-image:linear-gradient(to_bottom,#000_70%,transparent)] group-has-[:checked]/desc:max-h-none group-has-[:checked]/desc:[mask-image:none]">
        {text}
      </p>
      <ToggleLabel group="desc" more={more} less={less} className="mt-2 inline-block" />
    </div>
  );
}

/**
 * Variants shown before "show all" (fewer on phones, where each row is taller and the status / price cards come
 * after this one): the page scrolls normally, no nested scroller trapping the swipe.
 */
const VARIANTS_SHOWN = 30;
const VARIANTS_SHOWN_PHONE = 10;

function VariantsCard({ p, lang }: { p: ProductDetail; lang: Locale }) {
  const t = productsMessages[lang];
  const currency = p.priceMin?.currencyCode ?? "USD";
  const money = (v: string | null) => (v == null ? "—" : formatMoney(v, currency, lang));
  const stock = (v: ProductVariant) => {
    if (v.tracked === false || v.inventoryQuantity == null) return <span className="text-subdued">{t.notTracked}</span>;
    if (v.inventoryQuantity <= 0) return <span className="text-negative">{formatNumber(v.inventoryQuantity, lang)}</span>;
    return formatNumber(v.inventoryQuantity, lang);
  };
  const more = p.variants.length > VARIANTS_SHOWN;
  const morePhone = p.variants.length > VARIANTS_SHOWN_PHONE;
  return (
    <Card title={`${t.variants} · ${formatNumber(p.variantsCount, lang)}`} padded={false}>
      {p.options.length ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-4 pt-2 pb-3 text-xs text-subdued">
          {p.options.map((o) => (
            <span key={o.name} title={o.values.join(", ")}>
              <span className="font-medium text-ink">{o.name}</span> ({formatNumber(o.values.length, lang)}): {o.values.slice(0, 6).join(", ")}
              {/* a no-break space keeps the ellipsis on the last value's line */}
              {o.values.length > 6 ? ", …" : ""}
            </span>
          ))}
        </div>
      ) : null}
      <div className="group/variants">
        <div className="relative overflow-x-auto border-t border-line">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr>
                <Th>{t.variant}</Th>
                <Th className="hidden sm:table-cell">{t.sku}</Th>
                <Th align="right">{t.price}</Th>
                <Th align="right" className="hidden md:table-cell">
                  {t.compareAt}
                </Th>
                <Th align="right">{t.available}</Th>
              </tr>
            </thead>
            <tbody>
              {p.variants.map((v, i) => (
                <tr
                  key={v.id}
                  className={cx(
                    "align-middle",
                    i >= VARIANTS_SHOWN
                      ? "hidden group-has-[:checked]/variants:table-row"
                      : i >= VARIANTS_SHOWN_PHONE && "max-sm:hidden max-sm:group-has-[:checked]/variants:table-row",
                  )}
                >
                  <Td>
                    <span className="flex items-center gap-2.5">
                      {v.image ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={v.image} alt="" width={32} height={32} loading="lazy" decoding="async" className="size-8 shrink-0 rounded-md border border-line object-cover" />
                      ) : null}
                      <span className="min-w-0 whitespace-normal">
                        <span className={cx("block text-ink", !v.availableForSale && "text-subdued")}>{p.hasOnlyDefaultVariant ? p.title : v.title}</span>
                        {v.sku ? <span className="block text-xs text-subdued sm:hidden">{v.sku}</span> : null}
                      </span>
                    </span>
                  </Td>
                  <Td className="hidden text-subdued sm:table-cell">{v.sku ?? "—"}</Td>
                  <Td align="right">
                    {money(v.price)}
                    {/* the compare-at column is hidden below md: its price sits under the price */}
                    {v.compareAtPrice ? (
                      <s className="block text-xs text-subdued md:hidden" title={t.compareAt}>
                        {money(v.compareAtPrice)}
                      </s>
                    ) : null}
                  </Td>
                  <Td align="right" className="hidden text-subdued md:table-cell">
                    {v.compareAtPrice ? <s>{money(v.compareAtPrice)}</s> : "—"}
                  </Td>
                  <Td align="right">{stock(v)}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {morePhone ? (
          // phones need the toggle from 10 variants, wider screens from 30
          <div className={cx("border-t border-line px-4 py-2.5 text-center", !more && "sm:hidden")}>
            <ToggleLabel group="variants" more={fmt(t.showAllVariants, { count: formatNumber(p.variants.length, lang) })} less={t.showLess} />
          </div>
        ) : null}
      </div>
      {p.variantsCount > p.variants.length ? (
        <p className="border-t border-line px-4 py-2.5 text-xs text-subdued">
          {fmt(t.variantsShown, { shown: formatNumber(p.variants.length, lang), total: formatNumber(p.variantsCount, lang) })}
        </p>
      ) : null}
    </Card>
  );
}

function ProductSkeleton() {
  return (
    <div className="mx-auto w-full max-w-[1200px] px-4 py-5 sm:px-6" aria-busy="true">
      <div className="mb-4 flex items-center gap-3">
        <Skeleton className="size-7 rounded-lg" />
        <div className="flex flex-1 flex-col gap-2">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-3 w-40" />
        </div>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-4">
          <SkeletonCard height={360} />
          <SkeletonCard height={120} />
          <SkeletonCard height={240} />
        </div>
        <div className="flex flex-col gap-4">
          <SkeletonCard height={60} />
          <SkeletonCard height={90} />
          <SkeletonCard height={180} />
        </div>
      </div>
    </div>
  );
}
