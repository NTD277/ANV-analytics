import { defineMessages } from "../config";

/**
 * Store eligibility explanations, keyed by StoreStatus / DataError code (lib/shopify/error-codes.ts), plus the
 * shared failure and "page not found" UI.
 */
export const statusMessages = defineMessages({
  en: {
    ready: "Ready",
    notReady: "Not ready",
    checking: "Checking…",
    shop_not_permitted:
      "The app and this store are not in the same Shopify organization. Create the app from this store's admin (Settings → Apps → Develop apps → Build apps in Dev Dashboard) and use its Client ID / secret.",
    app_not_installed:
      "The app is not installed on this store, or the domain is wrong. Install it from the app's Installs card in the Dev Dashboard.",
    application_cannot_be_found: "Shopify can't find an app with this Client ID. Check the CLIENT_ID value.",
    invalid_client: "Shopify rejected the client secret. Check the CLIENT_SECRET value (it changes when you rotate it).",
    shop_not_found: "No store exists at this domain. Use the xxx.myshopify.com domain (Settings → Domains).",
    network_or_redirect:
      "Couldn't reach the store's Admin API. Make sure DOMAIN is the xxx.myshopify.com domain, not the custom domain.",
    shop_redirected:
      "Shopify redirected the request although DOMAIN already is a xxx.myshopify.com domain: the store may have been closed or renamed.",
    network_timeout: "Shopify didn't respond in time (or the network dropped). Click Refresh to retry.",
    unauthorized: "Shopify rejected the access token (app uninstalled or secret rotated).",
    access_denied: "The app is missing an access scope for this data.",
    missing_read_orders:
      "The app doesn't have read_orders. Add the scope to a new app version, release it, then approve it on the store.",
    shop_inactive:
      "This store is inactive (frozen for an unpaid bill, locked, paused or closed), so Shopify blocks API access. The store owner can check it in the Shopify admin.",
    shop_forbidden:
      "Shopify refused access (HTTP 403): the store may be locked or flagged, or the app is blocked (uninstalled, IP allowlist).",
    throttled: "Shopify is rate limiting requests. Try again in a moment.",
    store_not_found: "This store isn't configured.",
    /** the orders list's response-due filter: Shopify's disputes read failed this time (the store has the scope) */
    due_dates_unavailable: "Shopify didn't return the disputes' response due dates this time, so the Response due filter can't be applied. Try again.",
    generic: "Shopify returned an error: {message}",
    missingScopesTitle: "Some features are off",
    missingScopesHint: "Grant these scopes to enable them: {scopes}",
    featureOrdersHistory: "Orders older than 60 days need read_all_orders.",
    featureReports: "Analytics needs the read_reports scope.",
    featurePaymentsScopes: "Payouts need read_shopify_payments_payouts and read_shopify_payments_accounts.",
    featurePaymentsInactive: "Shopify Payments isn't active on this store.",
    howToFix: "How to fix",
    openShopifyAdmin: "Open the store's Shopify admin",
    retrying: "Retrying…",
    shopifyql_denied:
      "Shopify refused the analytics (ShopifyQL) query. Besides read_reports, ShopifyQL needs access to protected customer data (Level 2), which may not be available for this app or on this store's plan. Shopify said: {message}",
    notFoundTitle: "Page not found",
    notFoundHint:
      "The link may be outdated or mistyped: this page or item doesn't exist, was deleted, or the store is no longer connected.",
    notFoundStoreLink: "This store's orders",
  },
  vi: {
    ready: "Sẵn sàng",
    notReady: "Chưa sẵn sàng",
    checking: "Đang kiểm tra…",
    shop_not_permitted:
      "App và cửa hàng không cùng một tổ chức Shopify. Hãy tạo app từ trang quản trị của chính cửa hàng này (Settings → Apps → Develop apps → Build apps in Dev Dashboard) rồi dùng Client ID / secret của app đó.",
    app_not_installed:
      "App chưa được cài vào cửa hàng này, hoặc domain bị sai. Cài app từ thẻ Installs trong Dev Dashboard.",
    application_cannot_be_found: "Shopify không tìm thấy app với Client ID này. Kiểm tra lại giá trị CLIENT_ID.",
    invalid_client: "Shopify từ chối client secret. Kiểm tra lại CLIENT_SECRET (secret đổi khi bạn rotate).",
    shop_not_found: "Không có cửa hàng nào ở domain này. Dùng domain xxx.myshopify.com (Settings → Domains).",
    network_or_redirect:
      "Không kết nối được Admin API của cửa hàng. Kiểm tra DOMAIN phải là xxx.myshopify.com, không phải tên miền riêng.",
    shop_redirected:
      "Shopify chuyển hướng yêu cầu dù DOMAIN đã là xxx.myshopify.com: cửa hàng có thể đã đóng hoặc đổi tên.",
    network_timeout: "Shopify không phản hồi kịp (hoặc mạng bị gián đoạn). Bấm Làm mới để thử lại.",
    unauthorized: "Shopify từ chối access token (app đã bị gỡ hoặc secret đã đổi).",
    access_denied: "App thiếu quyền (scope) để đọc dữ liệu này.",
    missing_read_orders:
      "App chưa có quyền read_orders. Thêm scope vào version mới của app, release, rồi duyệt trên cửa hàng.",
    shop_inactive:
      "Cửa hàng đang không hoạt động (bị đóng băng do chưa thanh toán hoá đơn, bị khoá, tạm dừng hoặc đã đóng) nên Shopify chặn truy cập API. Chủ cửa hàng có thể kiểm tra trong trang quản trị Shopify.",
    shop_forbidden:
      "Shopify từ chối truy cập (HTTP 403): cửa hàng có thể đang bị khoá hoặc bị gắn cờ, hoặc app bị chặn (đã gỡ, danh sách IP cho phép).",
    throttled: "Shopify đang giới hạn tốc độ. Thử lại sau giây lát.",
    store_not_found: "Cửa hàng này chưa được cấu hình.",
    due_dates_unavailable: "Lần này Shopify không trả về hạn phản hồi của các tranh chấp nên chưa lọc được theo Hạn phản hồi. Hãy thử lại.",
    generic: "Shopify báo lỗi: {message}",
    missingScopesTitle: "Một số tính năng đang tắt",
    missingScopesHint: "Cấp thêm các quyền sau để bật: {scopes}",
    featureOrdersHistory: "Đơn hàng cũ hơn 60 ngày cần quyền read_all_orders.",
    featureReports: "Trang Phân tích cần quyền read_reports.",
    featurePaymentsScopes: "Trang Khoản thanh toán cần quyền read_shopify_payments_payouts và read_shopify_payments_accounts.",
    featurePaymentsInactive: "Cửa hàng này chưa bật Shopify Payments.",
    howToFix: "Cách khắc phục",
    openShopifyAdmin: "Mở trang quản trị Shopify của cửa hàng",
    retrying: "Đang thử lại…",
    shopifyql_denied:
      "Shopify từ chối truy vấn phân tích (ShopifyQL). Ngoài quyền read_reports, ShopifyQL còn cần quyền truy cập dữ liệu khách hàng được bảo vệ (Level 2), có thể app này hoặc gói của cửa hàng chưa có. Shopify báo: {message}",
    notFoundTitle: "Không tìm thấy trang",
    notFoundHint:
      "Đường dẫn có thể đã cũ hoặc bị gõ sai: trang hoặc mục này không tồn tại, đã bị xoá, hoặc cửa hàng không còn được kết nối.",
    notFoundStoreLink: "Đơn hàng của cửa hàng này",
  },
});
