/**
 * A page of the store's own Shopify admin, where everything this read-only app can't do happens (fulfil, refund,
 * answer a chargeback, edit a product). Built on the store's myshopify domain (`ctx.store.domain`), which redirects
 * to admin.shopify.com/store/<handle>/… — no handle needed.
 *
 * @example shopifyAdminUrl(ctx.store.domain, `orders/${order.id}`) // https://sol.myshopify.com/admin/orders/5240…
 */
export function shopifyAdminUrl(domain: string, path = ""): string {
  return `https://${domain}/admin${path ? `/${path.replace(/^\/+/, "")}` : ""}`;
}
