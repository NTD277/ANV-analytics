import "server-only";
import { cacheTag } from "next/cache";
import { adminGraphql } from "./client";
import { settle, toDataError, type DataResult } from "./result";

/**
 * One product, read-only (user's request, 2026-11-26: a product detail page reached from an order's line items —
 * view only, no editing, no product list). Needs read_products (every connected store had it on 2026-11-26).
 * Validated against API 2026-10 on a real store: a 240-variant product costs ~60–150 points.
 */

export const PRODUCT_NOT_FOUND = "product_not_found";

/** Variants read per product (GraphQL max per page); the page says when a product has more. */
export const PRODUCT_VARIANTS_MAX = 250;

type Money = { amount: string; currencyCode: string };

export type ProductMedia = { id: string; type: string; url: string; thumb: string; alt: string | null; width: number | null; height: number | null };

export type ProductVariant = {
  id: string;
  title: string;
  sku: string | null;
  barcode: string | null;
  price: string;
  compareAtPrice: string | null;
  inventoryQuantity: number | null;
  availableForSale: boolean;
  tracked: boolean | null;
  options: { name: string; value: string }[];
  image: string | null;
};

export type ProductDetail = {
  id: string;
  title: string;
  handle: string;
  status: string; // ACTIVE | DRAFT | ARCHIVED | UNLISTED
  vendor: string | null;
  productType: string | null;
  category: string | null;
  tags: string[];
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  /** The description as plain text with its paragraphs / line breaks / list items kept (never rendered as HTML). */
  description: string;
  onlineStoreUrl: string | null;
  totalInventory: number | null;
  tracksInventory: boolean;
  hasOnlyDefaultVariant: boolean;
  priceMin: Money | null;
  priceMax: Money | null;
  options: { name: string; values: string[] }[];
  media: ProductMedia[];
  collections: string[];
  seoTitle: string | null;
  seoDescription: string | null;
  variantsCount: number;
  variants: ProductVariant[];
  /** When this cache entry was filled (ISO): "Cập nhật 3 phút trước" in the page header. */
  fetchedAt: string;
};

const PRODUCT_DETAIL_QUERY = /* GraphQL */ `
  query ProductDetail($id: ID!, $variants: Int!) {
    product(id: $id) {
      id
      legacyResourceId
      title
      handle
      status
      vendor
      productType
      tags
      createdAt
      updatedAt
      publishedAt
      descriptionHtml
      onlineStoreUrl
      totalInventory
      tracksInventory
      hasOnlyDefaultVariant
      category { fullName }
      priceRangeV2 { minVariantPrice { amount currencyCode } maxVariantPrice { amount currencyCode } }
      options { name optionValues { name } }
      media(first: 40) {
        nodes {
          id
          mediaContentType
          alt
          preview { image { url(transform: { maxWidth: 1200, maxHeight: 1200 }) thumb: url(transform: { maxWidth: 160, maxHeight: 160 }) width height } }
        }
      }
      collections(first: 20) { nodes { title } }
      seo { title description }
      variantsCount { count }
      variants(first: $variants) {
        nodes {
          id
          legacyResourceId
          title
          sku
          barcode
          price
          compareAtPrice
          inventoryQuantity
          availableForSale
          selectedOptions { name value }
          image { url(transform: { maxWidth: 96, maxHeight: 96 }) }
          inventoryItem { tracked }
        }
      }
    }
  }
`;

type RawProduct = {
  product: {
    id: string;
    legacyResourceId: string;
    title: string;
    handle: string;
    status: string;
    vendor: string | null;
    productType: string | null;
    tags: string[];
    createdAt: string;
    updatedAt: string;
    publishedAt: string | null;
    descriptionHtml: string | null;
    onlineStoreUrl: string | null;
    totalInventory: number | null;
    tracksInventory: boolean;
    hasOnlyDefaultVariant: boolean;
    category: { fullName: string } | null;
    priceRangeV2: { minVariantPrice: Money; maxVariantPrice: Money } | null;
    options: { name: string; optionValues: { name: string }[] }[];
    media: { nodes: { id: string; mediaContentType: string; alt: string | null; preview: { image: { url: string; thumb: string | null; width: number | null; height: number | null } | null } | null }[] };
    collections: { nodes: { title: string }[] };
    seo: { title: string | null; description: string | null } | null;
    variantsCount: { count: number } | null;
    variants: {
      nodes: {
        id: string;
        legacyResourceId: string;
        title: string;
        sku: string | null;
        barcode: string | null;
        price: string;
        compareAtPrice: string | null;
        inventoryQuantity: number | null;
        availableForSale: boolean;
        selectedOptions: { name: string; value: string }[];
        image: { url: string } | null;
        inventoryItem: { tracked: boolean } | null;
      }[];
    };
  } | null;
};

/** Named entities seen in product descriptions; anything else stays as written (still plain text, never HTML). */
const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ensp: " ", emsp: " ", thinsp: " ",
  ndash: "–", mdash: "—", hellip: "…", bull: "•", middot: "·", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”",
  laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™", deg: "°", times: "×", divide: "÷", plusmn: "±",
  frac12: "½", frac14: "¼", frac34: "¾", sup2: "²", sup3: "³", micro: "µ", euro: "€", pound: "£", yen: "¥", cent: "¢",
  rarr: "→", larr: "←", check: "✓", hearts: "♥", star: "☆",
};

/**
 * Shopify's product description HTML → readable plain text: block ends and <br> become line breaks, list items get a
 * bullet, every tag is dropped, entities decoded, blank runs collapsed. The result is rendered as text (escaped by
 * React), so nothing in the merchant's HTML can run on this page.
 */
export function descriptionText(html: string | null | undefined): string {
  if (!html) return "";
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(/<(script|style|iframe|noscript|template)\b[\s\S]*?<\/\1\s*>/gi, "")
    // line breaks in the HTML source are just whitespace; only the markup below makes lines
    .replace(/\s*[\r\n]+\s*/g, " ")
    .replace(/<br\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    // table cells and definition lists (size charts, specs): keep the cells apart
    .replace(/<\/(td|th)\s*>/gi, " | ")
    .replace(/<\/dt\s*>/gi, ": ")
    .replace(/<\/(p|div|h[1-6]|li|ul|ol|tr|table|section|blockquote|dd|dl)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/ ?\| ?(\n|$)/g, "$1") // no separator after a table row's last cell
    // "<li><p>text</p></li>": the bullet and its text on one line, list items without blank lines between them
    .replace(/•\n+/g, "• ")
    .replace(/\n{2,}•/g, "\n•")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const isHttpUrl = (u: string | null | undefined): u is string => Boolean(u && /^https?:\/\//i.test(u));

function toProduct(p: NonNullable<RawProduct["product"]>): Omit<ProductDetail, "fetchedAt"> {
  return {
    id: String(p.legacyResourceId),
    title: p.title,
    handle: p.handle,
    status: p.status,
    vendor: p.vendor?.trim() || null,
    productType: p.productType?.trim() || null,
    category: p.category?.fullName ?? null,
    tags: p.tags ?? [],
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    publishedAt: p.publishedAt,
    description: descriptionText(p.descriptionHtml),
    onlineStoreUrl: isHttpUrl(p.onlineStoreUrl) ? p.onlineStoreUrl : null,
    totalInventory: p.totalInventory,
    tracksInventory: p.tracksInventory,
    hasOnlyDefaultVariant: p.hasOnlyDefaultVariant,
    priceMin: p.priceRangeV2?.minVariantPrice ?? null,
    priceMax: p.priceRangeV2?.maxVariantPrice ?? null,
    options: p.hasOnlyDefaultVariant ? [] : p.options.map((o) => ({ name: o.name, values: o.optionValues.map((v) => v.name) })),
    media: p.media.nodes
      .filter((m) => isHttpUrl(m.preview?.image?.url))
      .map((m) => ({
        id: m.id,
        type: m.mediaContentType,
        url: m.preview!.image!.url,
        thumb: isHttpUrl(m.preview?.image?.thumb) ? m.preview!.image!.thumb! : m.preview!.image!.url,
        alt: m.alt?.trim() || null,
        width: m.preview?.image?.width ?? null,
        height: m.preview?.image?.height ?? null,
      })),
    collections: p.collections.nodes.map((c) => c.title),
    seoTitle: p.seo?.title?.trim() || null,
    seoDescription: p.seo?.description?.trim() || null,
    variantsCount: p.variantsCount?.count ?? p.variants.nodes.length,
    variants: p.variants.nodes.map((v) => ({
      id: String(v.legacyResourceId),
      title: v.title,
      sku: v.sku?.trim() || null,
      barcode: v.barcode?.trim() || null,
      price: v.price,
      compareAtPrice: v.compareAtPrice && Number(v.compareAtPrice) > 0 ? v.compareAtPrice : null,
      inventoryQuantity: v.inventoryQuantity,
      availableForSale: v.availableForSale,
      tracked: v.inventoryItem?.tracked ?? null,
      options: v.selectedOptions,
      image: isHttpUrl(v.image?.url) ? v.image?.url ?? null : null,
    })),
  };
}

/** A product by numeric id; a missing (deleted) one is `{ ok: false, error: { code: PRODUCT_NOT_FOUND } }`. */
export async function getProduct(storeId: string, id: string): Promise<DataResult<ProductDetail>> {
  "use cache";
  cacheTag(`store:${storeId}`, `product:${storeId}:${id}`);
  let result: DataResult<ProductDetail>;
  try {
    if (!/^\d{1,20}$/.test(id)) {
      result = { ok: false, error: { code: PRODUCT_NOT_FOUND, message: `Product ${id} was not found.` } };
    } else {
      const { data, errors } = await adminGraphql<RawProduct>(storeId, PRODUCT_DETAIL_QUERY, { id: `gid://shopify/Product/${id}`, variants: PRODUCT_VARIANTS_MAX });
      if (data.product) result = { ok: true, data: { ...toProduct(data.product), fetchedAt: new Date().toISOString() } };
      // a null product WITH an error (e.g. ACCESS_DENIED) is that error, not a deleted product
      else if (errors.length) {
        const e = errors[0];
        result = { ok: false, error: { code: String(e.extensions?.code ?? "graphql_error").toLowerCase(), message: e.message } };
      } else result = { ok: false, error: { code: PRODUCT_NOT_FOUND, message: `Product ${id} was not found.` } };
    }
  } catch (e) {
    result = { ok: false, error: toDataError(e) };
  }
  return settle(result, "shopifyLive");
}
