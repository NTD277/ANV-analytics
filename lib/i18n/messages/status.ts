import { defineMessages } from "../config";

/** Store eligibility explanations, keyed by StoreStatus code. */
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
    unauthorized: "Shopify rejected the access token (app uninstalled or secret rotated).",
    access_denied: "The app is missing an access scope for this data.",
    missing_read_orders:
      "The app doesn't have read_orders. Add the scope to a new app version, release it, then approve it on the store.",
    shop_inactive: "This store is inactive (frozen, paused or closed).",
    throttled: "Shopify is rate limiting requests. Try again in a moment.",
    store_not_found: "This store isn't configured.",
    generic: "Shopify returned an error: {message}",
    missingScopesTitle: "Some features are off",
    missingScopesHint: "Grant these scopes to enable them: {scopes}",
    featureOrdersHistory: "Orders older than 60 days need read_all_orders.",
    featureReports: "Analytics needs the read_reports scope.",
    featurePaymentsScopes: "Payouts need read_shopify_payments_payouts and read_shopify_payments_accounts.",
    featurePaymentsInactive: "Shopify Payments isn't active on this store.",
    howToFix: "How to fix",
    shopifyql_denied:
      "Shopify refused the analytics (ShopifyQL) query. Besides read_reports, ShopifyQL needs access to protected customer data (Level 2), which may not be available for this app or on this store's plan. Shopify said: {message}",
  },
  vi: {
    ready: "Sẵn sàng",
    notReady: "Chưa sẵn sàng",
    checking: "Đang kiểm tra…",
    shop_not_permitted:
      "App và store không cùng một tổ chức Shopify. Hãy tạo app từ admin của chính store này (Settings → Apps → Develop apps → Build apps in Dev Dashboard) rồi dùng Client ID / secret của app đó.",
    app_not_installed:
      "App chưa được cài vào store này, hoặc domain bị sai. Cài app từ thẻ Installs trong Dev Dashboard.",
    application_cannot_be_found: "Shopify không tìm thấy app với Client ID này. Kiểm tra lại giá trị CLIENT_ID.",
    invalid_client: "Shopify từ chối client secret. Kiểm tra lại CLIENT_SECRET (secret đổi khi bạn rotate).",
    shop_not_found: "Không có store nào ở domain này. Dùng domain xxx.myshopify.com (Settings → Domains).",
    network_or_redirect:
      "Không kết nối được Admin API của store. Kiểm tra DOMAIN phải là xxx.myshopify.com, không phải tên miền riêng.",
    unauthorized: "Shopify từ chối access token (app đã bị gỡ hoặc secret đã đổi).",
    access_denied: "App thiếu quyền (scope) để đọc dữ liệu này.",
    missing_read_orders:
      "App chưa có quyền read_orders. Thêm scope vào version mới của app, release, rồi duyệt trên store.",
    shop_inactive: "Store đang không hoạt động (bị khoá, tạm dừng hoặc đã đóng).",
    throttled: "Shopify đang giới hạn tốc độ. Thử lại sau giây lát.",
    store_not_found: "Cửa hàng này chưa được cấu hình.",
    generic: "Shopify báo lỗi: {message}",
    missingScopesTitle: "Một số tính năng đang tắt",
    missingScopesHint: "Cấp thêm các quyền sau để bật: {scopes}",
    featureOrdersHistory: "Đơn hàng cũ hơn 60 ngày cần quyền read_all_orders.",
    featureReports: "Trang Phân tích cần quyền read_reports.",
    featurePaymentsScopes: "Trang Thanh toán cần quyền read_shopify_payments_payouts và read_shopify_payments_accounts.",
    featurePaymentsInactive: "Store này chưa bật Shopify Payments.",
    howToFix: "Cách khắc phục",
    shopifyql_denied:
      "Shopify từ chối truy vấn phân tích (ShopifyQL). Ngoài quyền read_reports, ShopifyQL còn cần quyền truy cập dữ liệu khách hàng được bảo vệ (Level 2), có thể app này hoặc gói của store chưa có. Shopify báo: {message}",
  },
});
