import { defineMessages } from "../config";

/** Home page: list of stores + side-by-side KPI comparison. */
export const storesMessages = defineMessages({
  en: {
    title: "Stores",
    metaTitle: "Stores",
    countOne: "1 store",
    countMany: "{count} stores",
    /** A login email group's count with ?hide=idle when some of its stores are hidden. */
    countShown: "{shown} of {count} stores",
    connectStore: "Connect store",
    colStore: "Store",
    colStatus: "Status",
    colPlan: "Plan",
    colCurrency: "Currency",
    colTimeZone: "Time zone",
    colTotalSales: "Total sales",
    colOrders: "Orders",
    colAov: "Average order value",
    /** The KPI label in the narrow (card) layout of the stores table, where "Average order value" doesn't fit. */
    colAovShort: "AOV",
    colSessions: "Sessions",
    colConversion: "Conversion rate",
    tableLabel: "Stores and key metrics for the selected period",
    loginEmail: "Login email",
    paypalEmail: "PayPal account",
    loginUnknown: "No login email set",
    loginUnknownHint: "set SHOPIFY_STORE_<KEY>_LOGIN_EMAIL (or the login email field on the Connect page) to group these stores",
    previousValue: "Previous period: {value}",
    previousPeriod: "Previous period",
    comparedWith: "Compared with {range}",
    /** After the comparison dates when the period runs to today: ShopifyQL compares up to the same time of day. */
    sameTime: "(up to the same time)",
    sortBy: "Sort by",
    sortedBy: "Sorted by {column}, {dir}",
    sortDesc: "highest first",
    sortAsc: "lowest first",
    groupByEmail: "Group by login email",
    hideIdle: "Hide stores with no orders",
    showIdle: "Show stores with no orders",
    idleHiddenOne: "1 store with no orders in this period is hidden.",
    idleHiddenMany: "{count} stores with no orders in this period are hidden.",
    attention: "Needs attention",
    disputesOne: "1 dispute",
    disputesMany: "{count} disputes",
    disputesHint: "Orders with a chargeback waiting for a response or under review. Opens them in the orders list.",
    staleOne: "1 late order",
    staleMany: "{count} late orders",
    staleHint:
      "Paid orders not shipped {days} days after they were placed (oldest from {date}). Opens them in the orders list, oldest first.",
    disputeRate: "{rate} disputed",
    disputeRateLabel: "Dispute rate, last {days} days",
    disputeRateHint:
      "{disputed} of the {orders} orders placed in the last {days} days were disputed (a chargeback in any status — open, under review, won, lost, accepted or refunded). Amber from {amber}, red from {red}. Recent orders can still be disputed, so the real rate may be higher.",
    attentionFailed: "Disputes not checked",
    attentionFailedHint: "Couldn't count disputes and late orders: {message}",
    summaryTitle: "All stores",
    summaryReady: "{ready} of {count} stores ready",
    notReadyOne: "1 store not ready",
    notReadyMany: "{count} stores not ready",
    disputesTotalHint: "Open disputes by store:",
    staleTotalHint: "Late orders by store:",
    highRateOne: "1 store with a dispute rate from {amber}",
    highRateMany: "{count} stores with a dispute rate from {amber}",
    highRateHint: "Dispute rate of the last 90 days (60 without the read_all_orders scope), from {amber}:",
    highRateLine: "{rate} ({disputed} of {orders} orders, {days} days)",
    nothingToHandle: "No open disputes or late orders",
    /** Closes the strip's breakdowns: stores whose counts failed, so the totals are "at least" (+). */
    attentionUnchecked: "Couldn't be checked, so not counted: {stores}",
    lateStores: "Stores that hadn't answered after a few seconds ({count}) aren't in these totals yet. Reload to include them.",
    devStore: "Development",
    plus: "Plus",
    missingScope: "Scope not granted: {scope}",
    moreScopes: "+{count}",
    needsReports: "Needs the read_reports scope",
    ordersFromApi: "Counted with the Orders API because ShopifyQL is unavailable for this store",
    ordersAtLeast: "At least {count} orders",
    qlFailed: "ShopifyQL failed: {message}",
    qlBasicHint:
      "On the Basic plan, custom apps may not get the protected customer data access that ShopifyQL needs.",
    sessionsFailed: "Sessions unavailable: {message}",
    loadFailed: "Couldn't load figures: {message}",
    openStore: "Open {name}",
    totalFor: "Total · {currency}",
    totalStores: "{count} stores",
    partialTotal: "Some stores have no data for this column and are left out of the total.",
    partialMark: "Incomplete total",
    tzNote: "Each store's figures follow its own time zone, shown under the store's name (\"Today\" starts at a different moment for each).",
    emptyTitle: "No stores connected yet",
    emptyHint:
      "Each store is configured with three environment variables: SHOPIFY_STORE_<KEY>_DOMAIN, SHOPIFY_STORE_<KEY>_CLIENT_ID and SHOPIFY_STORE_<KEY>_CLIENT_SECRET. Test a store's credentials on the Connect page — it generates the variables for you.",
    emptyAction: "Connect a store",
  },
  vi: {
    title: "Cửa hàng",
    metaTitle: "Cửa hàng",
    countOne: "1 cửa hàng",
    countMany: "{count} cửa hàng",
    countShown: "{shown}/{count} cửa hàng",
    connectStore: "Kết nối cửa hàng",
    colStore: "Cửa hàng",
    colStatus: "Trạng thái",
    colPlan: "Gói",
    colCurrency: "Tiền tệ",
    colTimeZone: "Múi giờ",
    colTotalSales: "Tổng doanh số",
    colOrders: "Đơn hàng",
    colAov: "Giá trị đơn hàng trung bình",
    colAovShort: "Giá trị đơn TB",
    colSessions: "Phiên truy cập",
    colConversion: "Tỷ lệ chuyển đổi",
    tableLabel: "Danh sách cửa hàng và chỉ số chính trong khoảng thời gian đã chọn",
    loginEmail: "Email đăng nhập",
    paypalEmail: "Tài khoản PayPal",
    loginUnknown: "Chưa khai báo email đăng nhập",
    loginUnknownHint:
      "khai báo SHOPIFY_STORE_<KEY>_LOGIN_EMAIL (hoặc ô Email đăng nhập ở trang Kết nối) để nhóm các cửa hàng này",
    previousValue: "Kỳ trước: {value}",
    previousPeriod: "Kỳ trước",
    comparedWith: "So với {range}",
    sameTime: "(đến cùng giờ)",
    sortBy: "Sắp xếp theo",
    sortedBy: "Đang sắp xếp theo {column}, {dir}",
    sortDesc: "cao xuống thấp",
    sortAsc: "thấp lên cao",
    groupByEmail: "Nhóm theo email đăng nhập",
    hideIdle: "Ẩn cửa hàng không có đơn",
    showIdle: "Hiện cửa hàng không có đơn",
    idleHiddenOne: "Đang ẩn 1 cửa hàng không có đơn trong khoảng thời gian này.",
    idleHiddenMany: "Đang ẩn {count} cửa hàng không có đơn trong khoảng thời gian này.",
    attention: "Cần xử lý",
    disputesOne: "1 tranh chấp",
    disputesMany: "{count} tranh chấp",
    disputesHint: "Đơn hàng bị bồi hoàn (chargeback) đang chờ phản hồi hoặc đang được xem xét. Mở danh sách các đơn này.",
    staleOne: "1 đơn chậm giao",
    staleMany: "{count} đơn chậm giao",
    staleHint:
      "Đơn đã thanh toán nhưng chưa giao sau {days} ngày kể từ khi đặt (cũ nhất từ {date}). Mở danh sách các đơn này, đơn cũ nhất trước.",
    disputeRate: "{rate} tranh chấp",
    disputeRateLabel: "Tỷ lệ tranh chấp {days} ngày",
    disputeRateHint:
      "{disputed}/{orders} đơn đặt trong {days} ngày qua bị tranh chấp (đơn có chargeback ở bất kỳ trạng thái nào — đang mở, đang xem xét, thắng, thua, đã chấp nhận hoặc đã hoàn tiền). Vàng từ {amber}, đỏ từ {red}. Đơn gần đây vẫn có thể bị tranh chấp thêm, nên tỷ lệ thật có thể cao hơn.",
    attentionFailed: "Chưa kiểm tra được tranh chấp",
    attentionFailedHint: "Không đếm được tranh chấp và đơn chậm giao: {message}",
    summaryTitle: "Tất cả cửa hàng",
    summaryReady: "{ready}/{count} cửa hàng sẵn sàng",
    notReadyOne: "1 cửa hàng chưa sẵn sàng",
    notReadyMany: "{count} cửa hàng chưa sẵn sàng",
    disputesTotalHint: "Tranh chấp đang mở theo cửa hàng:",
    staleTotalHint: "Đơn chậm giao theo cửa hàng:",
    highRateOne: "1 cửa hàng có tỷ lệ tranh chấp từ {amber}",
    highRateMany: "{count} cửa hàng có tỷ lệ tranh chấp từ {amber}",
    highRateHint: "Tỷ lệ tranh chấp 90 ngày qua (60 ngày nếu thiếu quyền read_all_orders), từ {amber}:",
    highRateLine: "{rate} ({disputed}/{orders} đơn, {days} ngày)",
    nothingToHandle: "Không có tranh chấp đang mở hay đơn chậm giao",
    attentionUnchecked: "Không kiểm tra được nên chưa cộng: {stores}",
    lateStores: "Các cửa hàng chưa trả lời sau vài giây ({count}) chưa được cộng vào tổng này. Tải lại trang để cộng đủ.",
    devStore: "Development",
    plus: "Plus",
    missingScope: "Chưa được cấp quyền: {scope}",
    moreScopes: "+{count}",
    needsReports: "Cần quyền read_reports",
    ordersFromApi: "Đếm bằng Orders API vì cửa hàng này không dùng được ShopifyQL",
    ordersAtLeast: "Ít nhất {count} đơn hàng",
    qlFailed: "ShopifyQL lỗi: {message}",
    qlBasicHint:
      "Với gói Basic, app tuỳ chỉnh có thể không được cấp quyền dữ liệu khách hàng được bảo vệ mà ShopifyQL yêu cầu.",
    sessionsFailed: "Không lấy được số phiên truy cập: {message}",
    loadFailed: "Không tải được số liệu: {message}",
    openStore: "Mở {name}",
    totalFor: "Tổng · {currency}",
    totalStores: "{count} cửa hàng",
    partialTotal: "Một số cửa hàng không có dữ liệu ở cột này nên không được cộng vào tổng.",
    partialMark: "Tổng chưa đủ",
    tzNote: "Số liệu của mỗi cửa hàng tính theo múi giờ riêng của cửa hàng đó, ghi dưới tên cửa hàng (“Hôm nay” bắt đầu ở thời điểm khác nhau cho mỗi cửa hàng).",
    emptyTitle: "Chưa kết nối cửa hàng nào",
    emptyHint:
      "Mỗi cửa hàng được cấu hình bằng ba biến môi trường: SHOPIFY_STORE_<KEY>_DOMAIN, SHOPIFY_STORE_<KEY>_CLIENT_ID và SHOPIFY_STORE_<KEY>_CLIENT_SECRET. Hãy kiểm tra thông tin đăng nhập của cửa hàng ở trang Kết nối — trang này sẽ tạo sẵn các biến cho bạn.",
    emptyAction: "Kết nối cửa hàng",
  },
});

/**
 * Home page, super admin only: Shopify Payments money of every store (components/stores/payments-money.tsx).
 * A bundle of its own so these labels never travel with the home page's other messages.
 */
export const storesMoneyMessages = defineMessages({
  en: {
    title: "Shopify Payments money across stores",
    onlySuperadmin: "Only the super admin sees this section.",
    hint: "Each store's Shopify Payments balance and its scheduled payouts. Amounts are added up per currency, never converted.",
    colStore: "Store",
    colBalance: "Balance",
    colScheduled: "Scheduled payouts",
    colNext: "Next payout",
    scheduledOne: "1 payout",
    scheduledMany: "{count} payouts",
    total: "Total",
    totalStores: "{count} stores",
    failed: "Couldn't load: {message}",
    notListed: "Not listed (Shopify Payments off, its scopes not granted, or the store not ready): {stores}.",
    none: "No store has Shopify Payments set up.",
  },
  vi: {
    title: "Tiền Shopify Payments các cửa hàng",
    onlySuperadmin: "Chỉ super admin thấy mục này.",
    hint: "Số dư Shopify Payments và các khoản thanh toán đã lên lịch của từng cửa hàng. Số tiền được cộng theo từng loại tiền, không quy đổi.",
    colStore: "Cửa hàng",
    colBalance: "Số dư",
    colScheduled: "Khoản thanh toán đã lên lịch",
    colNext: "Ngày chuyển kế tiếp",
    scheduledOne: "1 khoản",
    scheduledMany: "{count} khoản",
    total: "Tổng",
    totalStores: "{count} cửa hàng",
    failed: "Không tải được: {message}",
    notListed: "Không liệt kê (chưa bật Shopify Payments, chưa cấp quyền, hoặc cửa hàng chưa sẵn sàng): {stores}.",
    none: "Chưa cửa hàng nào dùng Shopify Payments.",
  },
});

/** "Connect a store" page: setup guide, credential test, env block, save/remove. */
export const connectMessages = defineMessages({
  en: {
    title: "Connect a store",
    subtitle: "Test a store's app credentials, then add the store to the dashboard.",
    readonlyTitle: "Stores are configured with environment variables",
    readonlyBody:
      "This deployment can't save files (Vercel), so stores can't be saved from here. Test the credentials below, copy the generated variables into your Vercel project, then redeploy.",
    writableBody:
      "Stores can be saved on this server (secrets are encrypted with APP_SECRET) or configured with environment variables.",

    guideTitle: "Setup guide",
    guideIntro:
      "Each store needs its own app, created from that store's own admin — the app and the store must belong to the same Shopify organization.",
    step1Title: "Open the Dev Dashboard from the store's admin",
    step1Body:
      "In the store's Shopify admin, go to Settings → Apps → Develop apps → Build apps in Dev Dashboard. You need the App developer permission (the store owner has it).",
    step2Title: "Create the app",
    step2Body: "In the Dev Dashboard, click Apps → Create app and give it a name, for example “Store Analytics”.",
    step3Title: "Create a version with read-only scopes",
    step3Body: "Create a version, set the App URL to the address below and add these scopes:",
    step3Warn:
      "Don't add read_shopify_payments — it needs Shopify's approval and makes the version fail to create. Write scopes aren't needed.",
    step3Release: "Then click Release.",
    step4Title: "Install the app on the store",
    step4Body: "Open the app, click Install app on the Installs card, pick the store and approve the scopes.",
    step5Title: "Copy the credentials",
    step5Body: "In the app's Settings, copy the Client ID and the Client secret into the form.",
    step6Title: "Use the myshopify domain",
    step6Body:
      "Enter the store's xxx.myshopify.com domain (Settings → Domains), not its custom domain. A link like admin.shopify.com/store/xxx works too.",
    step7Title: "Changing scopes later",
    step7Body:
      "Release a new version with the new scopes, then approve them on the store (click Install app again on the Installs card).",
    appUrl: "App URL",
    scopesLabel: "Scopes",
    paypalGuideTitle: "Optional: PayPal",
    paypalGuideBody:
      "Go to developer.paypal.com and log in with the PayPal Business account connected to this store. Open Apps & Credentials, switch to Live and click Create App. In the app's features, turn on “Transaction search”, then copy the Client ID and Secret.",
    paypalGuideNote:
      "PayPal can take a while to apply feature changes. If Transaction search still shows as off right after you enable it, test again later.",
    applovinGuideTitle: "Optional: AppLovin",
    applovinGuideBody:
      "Log in to ads.applovin.com with the AppLovin account that advertises this store. Click the account name at the top right → Keys, and copy the “Report Key” — not the Conversion API key or the Event key. It can only read reports. With it, the store gets the “AppLovin report” page.",
    applovinGuideNote:
      "On Vercel, add it as SHOPIFY_STORE_<KEY>_REPORTING_KEY (mark it Sensitive), then redeploy. AppLovin's API only goes back 88 days.",

    formTitle: "Store credentials",
    domain: "Store domain",
    domainHelp:
      "your-store, your-store.myshopify.com or an admin.shopify.com/store/your-store link — not a custom domain.",
    domainPlaceholder: "your-store.myshopify.com",
    clientId: "Client ID",
    clientSecret: "Client secret",
    show: "Show",
    hide: "Hide",
    label: "Display name",
    optional: "optional",
    labelHelp: "Shown instead of the Shopify store name.",
    loginEmail: "Owner's Shopify login email",
    loginEmailHelp:
      "The email the store owner signs in to Shopify with. The home page, the store switcher and Export all stores group the stores by it. The app can't get it from Shopify (Shopify only shares the account owner with apps on Plus or Advanced plans), so enter it here.",
    paypalSection: "PayPal",
    paypalSectionHelp: "PayPal account email (shown on the home page) and API credentials for the PayPal page.",
    paypalEmail: "PayPal account email",
    paypalEmailHelp:
      "The email of the PayPal account this store's PayPal payments and payouts go to — often not the Shopify login email. Shown on the home page and the PayPal page. PayPal's API doesn't return it, so enter it here.",
    paypalClientId: "PayPal client ID",
    paypalSecret: "PayPal secret",
    paypalSandbox: "Sandbox credentials (for testing)",
    /** The section's name; the AppLovin report's setup card points to it (applovinMessages.setupStep3File). */
    applovinSection: "AppLovin Report Key",
    applovinSectionHelp: "The read-only key behind this store's “AppLovin report” page.",
    applovinKey: "Report Key",
    applovinKeyHelp:
      "In ads.applovin.com, click the account name (top right) → Keys, and copy the “Report Key” — not the Conversion API key or the Event key. It can only read reports. For a store already saved on this server, leave it empty to keep the saved key.",
    test: "Test connection",
    testing: "Testing…",
    secretsNote: "Credentials are only used for this test and are never logged.",

    invalidDomain: "Enter the store's myshopify domain, for example your-store.myshopify.com.",
    requiredClientId: "Enter the Client ID.",
    requiredClientSecret: "Enter the Client secret.",
    invalidLoginEmail: "Enter an email address, for example owner@example.com, or leave it empty.",
    invalidPaypalEmail: "Enter the PayPal account's email address, for example payouts@example.com, or leave it empty.",
    paypalIncomplete: "Enter both the PayPal client ID and secret, or leave both empty.",
    applovinKeyInvalid: "The Report Key can't contain spaces or line breaks — copy it again from AppLovin.",
    sessionExpired: "Your session has expired. Log in again, then retry.",

    eligibleTitle: "Ready — this store can be displayed",
    notEligibleTitle: "Not ready — this store can't be displayed yet",
    connectFailedTitle: "Couldn't connect to the store",
    shopifySaid: "Shopify said: {message}",
    badCredentials: "Shopify rejected these credentials. Check the Client ID and the Client secret.",
    http402: "This store is frozen (an unpaid Shopify bill). Shopify blocks API access until it's resolved.",
    http403:
      "Shopify refused access: the app's IP allowlist blocks this server, or the store has been flagged.",
    http423: "This store is locked, so Shopify blocks API access.",

    shopDetails: "Store details",
    shopName: "Name",
    myshopifyDomain: "Domain",
    primaryDomain: "Primary domain",
    plan: "Plan",
    currency: "Currency",
    timezone: "Time zone",
    payments: "Shopify Payments",
    paymentsActive: "Active",
    paymentsInactive: "Not active",
    paymentsNoScope: "Unknown — payments scopes not granted",
    devStore: "Development store",

    scopesTitle: "Access scopes",
    granted: "Granted",
    notGranted: "Not granted",
    scope_read_orders: "Orders from the last 60 days (required)",
    scope_read_all_orders: "Order history older than 60 days",
    scope_read_customers: "Customer names and details",
    scope_read_reports: "Analytics and the store comparison (ShopifyQL)",
    scope_read_shopify_payments_accounts: "Shopify Payments account and balance",
    scope_read_shopify_payments_payouts: "Payouts and balance transactions",
    scope_read_products: "Compare-at prices in the orders export",
    scope_read_payment_terms: "Payment terms in the orders export (B2B)",
    writeScopes:
      "The app also has write access ({scopes}). The dashboard only reads data, so you can remove write scopes in a new version.",

    qlTitle: "Analytics (ShopifyQL)",
    qlOk: "ShopifyQL works.",
    qlFailed: "ShopifyQL failed: {message}",
    qlBasic:
      "On the Basic plan, custom apps may not get the protected customer data (Level 2) access that ShopifyQL requires. Orders, payouts and order counts still work.",
    qlSkipped: "Skipped — read_reports isn't granted.",

    paypalTitle: "PayPal",
    paypalOk: "Credentials are valid ({env}).",
    paypalLive: "Live",
    paypalSandboxEnv: "Sandbox",
    paypalSearchOn: "Transaction search is enabled.",
    paypalSearchOff:
      "Transaction search is NOT enabled for this PayPal app. Turn it on in the app's features at developer.paypal.com.",
    paypalInvalid: "PayPal rejected these credentials ({message}). Check the client ID, the secret and the Live/Sandbox setting.",
    paypalUnreachable: "Couldn't reach PayPal: {message}",

    applovinTitle: "AppLovin",
    applovinOk: "The Report Key works: AppLovin returned yesterday's report (UTC).",
    applovinInvalid: "AppLovin rejected this key ({message}). Copy the Report Key again — not the Conversion API key or the Event key.",
    applovinFailed: "AppLovin couldn't check the key right now ({message}). Try again in a minute.",
    applovinUnreachable: "Couldn't reach AppLovin: {message}",
    applovinTimeout: "no answer within 15 seconds",

    alreadyEnv: "This store is already configured with environment variables. Change the values in Vercel to update it.",
    alreadyFile:
      "This store is already saved on this server. Saving again replaces its credentials, display name, login email and PayPal settings with what is in the form.",
    /** After alreadyFile, for the super admin only (the AppLovin section is theirs). */
    applovinAlreadyFile: "An empty AppLovin Report Key keeps the saved one.",
    planBlocked: "The store's plan is “{plan}” — Shopify may block API access.",

    envTitle: "Environment variables",
    envHelp:
      "In Vercel, open the project → Settings → Environment Variables → Add Environment Variable, and paste this block into the Key field — Vercel splits it into separate variables.",
    envSensitive: "Mark the *_SECRET variables as Sensitive, save, then Redeploy so the new variables take effect.",
    /** envSensitive for the super admin (whose env block may hold the AppLovin Report Key). */
    applovinEnvSensitive:
      "Mark the *_SECRET and *_REPORTING_KEY variables as Sensitive, save, then Redeploy so the new variables take effect.",
    maskedNote: "Secrets are hidden on screen. Copy includes the full values.",
    copy: "Copy",
    copied: "Copied",
    copyFailed: "Couldn't copy — select the text and copy it manually.",
    staleValues: "The form changed after the test. Test again to update the variables.",

    saveTitle: "Save to this server",
    saveHelp: "Secrets are encrypted with APP_SECRET and stored in data/stores.json on this server.",
    save: "Save and open store",
    saving: "Saving…",
    saveReadonly: "This server can't save stores (read-only file system).",
    saveEnvManaged: "This store is configured with environment variables, so it can't be saved here.",
    saveNoAppSecret: "APP_SECRET is missing or shorter than 32 characters, so secrets can't be encrypted.",
    saveFailed: "Couldn't save the store: {message}",
    /** Save card, a store saved here with a Report Key while the form's field is empty (empty = keep). */
    applovinRemove: "Remove the saved AppLovin Report Key (an empty field keeps it)",

    configuredTitle: "Configured stores",
    configuredEmpty: "No stores are configured yet.",
    sourceEnv: "Environment variables",
    sourceFile: "Saved on this server",
    clientIdTail: "Client ID …{tail}",
    loginShort: "Login",
    paypalEmailShort: "PayPal",
    paypalConfigured: "PayPal",
    paypalSandboxBadge: "PayPal sandbox",
    /** Badge of a store that has an AppLovin Report Key. */
    applovinConfigured: "AppLovin",
    open: "Open",
    remove: "Remove",
    removing: "Removing…",
    removeConfirm: "Remove {domain} from this server? Its saved credentials will be deleted.",
  },
  vi: {
    title: "Kết nối cửa hàng",
    subtitle: "Kiểm tra thông tin đăng nhập app của cửa hàng, rồi thêm cửa hàng vào dashboard.",
    readonlyTitle: "Cửa hàng được cấu hình bằng biến môi trường",
    readonlyBody:
      "Bản triển khai này không ghi được file (Vercel), nên không thể lưu cửa hàng tại đây. Hãy kiểm tra thông tin đăng nhập bên dưới, sao chép các biến được tạo vào project Vercel, rồi Redeploy.",
    writableBody:
      "Có thể lưu cửa hàng trên server này (secret được mã hoá bằng APP_SECRET) hoặc cấu hình bằng biến môi trường.",

    guideTitle: "Hướng dẫn thiết lập",
    guideIntro:
      "Mỗi cửa hàng cần một app riêng, tạo từ chính trang admin của cửa hàng đó — app và cửa hàng phải thuộc cùng một tổ chức Shopify.",
    step1Title: "Mở Dev Dashboard từ admin của cửa hàng",
    step1Body:
      "Trong Shopify admin của cửa hàng, vào Settings → Apps → Develop apps → Build apps in Dev Dashboard. Bạn cần quyền App developer (chủ cửa hàng có sẵn quyền này).",
    step2Title: "Tạo app",
    step2Body: "Trong Dev Dashboard, bấm Apps → Create app và đặt tên, ví dụ “Store Analytics”.",
    step3Title: "Tạo version chỉ với quyền đọc",
    step3Body: "Tạo một version, đặt App URL là địa chỉ bên dưới và thêm các scope sau:",
    step3Warn:
      "Không thêm read_shopify_payments — scope này cần Shopify duyệt và khiến việc tạo version bị lỗi. Không cần scope ghi (write).",
    step3Release: "Sau đó bấm Release.",
    step4Title: "Cài app vào cửa hàng",
    step4Body: "Mở app, bấm Install app ở thẻ Installs, chọn cửa hàng và chấp thuận các scope.",
    step5Title: "Sao chép thông tin đăng nhập",
    step5Body: "Trong Settings của app, sao chép Client ID và Client secret vào form.",
    step6Title: "Dùng domain myshopify",
    step6Body:
      "Nhập domain xxx.myshopify.com của cửa hàng (Settings → Domains), không dùng tên miền riêng. Đường dẫn dạng admin.shopify.com/store/xxx cũng được.",
    step7Title: "Đổi scope về sau",
    step7Body:
      "Release một version mới với các scope mới, rồi chấp thuận chúng trên cửa hàng (bấm Install app lần nữa ở thẻ Installs).",
    appUrl: "App URL",
    scopesLabel: "Scope",
    paypalGuideTitle: "Tuỳ chọn: PayPal",
    paypalGuideBody:
      "Vào developer.paypal.com và đăng nhập bằng tài khoản PayPal Business đang kết nối với cửa hàng. Mở Apps & Credentials, chuyển sang Live và bấm Create App. Trong phần tính năng của app, bật “Transaction search”, rồi sao chép Client ID và Secret.",
    paypalGuideNote:
      "PayPal có thể mất một lúc để áp dụng thay đổi tính năng. Nếu Transaction search vẫn báo tắt ngay sau khi bật, hãy kiểm tra lại sau.",
    applovinGuideTitle: "Tuỳ chọn: AppLovin",
    applovinGuideBody:
      "Đăng nhập ads.applovin.com bằng tài khoản AppLovin đang chạy quảng cáo cho cửa hàng này. Bấm tên tài khoản ở góc trên bên phải → Keys, rồi sao chép “Report Key” — không phải Conversion API key hay Event key. Key này chỉ đọc được báo cáo. Có key, cửa hàng có thêm trang “Báo cáo AppLovin”.",
    applovinGuideNote:
      "Trên Vercel, thêm key dưới tên SHOPIFY_STORE_<KEY>_REPORTING_KEY (đánh dấu Sensitive), rồi Redeploy. API của AppLovin chỉ có dữ liệu 88 ngày gần nhất.",

    formTitle: "Thông tin đăng nhập cửa hàng",
    domain: "Domain cửa hàng",
    domainHelp:
      "your-store, your-store.myshopify.com hoặc đường dẫn admin.shopify.com/store/your-store — không dùng tên miền riêng.",
    domainPlaceholder: "your-store.myshopify.com",
    clientId: "Client ID",
    clientSecret: "Client secret",
    show: "Hiện",
    hide: "Ẩn",
    label: "Tên hiển thị",
    optional: "không bắt buộc",
    labelHelp: "Hiển thị thay cho tên cửa hàng trên Shopify.",
    loginEmail: "Email đăng nhập Shopify của chủ cửa hàng",
    loginEmailHelp:
      "Email chủ cửa hàng dùng để đăng nhập Shopify. Trang chủ, menu chọn cửa hàng và Xuất tất cả cửa hàng nhóm các cửa hàng theo email này. App không tự lấy được email này từ Shopify (Shopify chỉ cho app đọc chủ tài khoản ở gói Plus hoặc Advanced) nên cần nhập tay.",
    paypalSection: "PayPal",
    paypalSectionHelp: "Email tài khoản PayPal (hiện ở trang chủ) và thông tin API cho trang PayPal.",
    paypalEmail: "Email tài khoản PayPal",
    paypalEmailHelp:
      "Email của tài khoản PayPal nhận tiền PayPal và các khoản rút tiền của cửa hàng này — thường khác email đăng nhập Shopify. Hiện ở trang chủ và trang PayPal. API của PayPal không trả về email này nên cần nhập tay.",
    paypalClientId: "PayPal client ID",
    paypalSecret: "PayPal secret",
    paypalSandbox: "Thông tin đăng nhập sandbox (để thử nghiệm)",
    applovinSection: "Report Key AppLovin",
    applovinSectionHelp: "Key chỉ đọc dùng cho trang “Báo cáo AppLovin” của cửa hàng này.",
    applovinKey: "Report Key",
    applovinKeyHelp:
      "Trên ads.applovin.com, bấm tên tài khoản (góc trên bên phải) → Keys, rồi sao chép “Report Key” — không phải Conversion API key hay Event key. Key này chỉ đọc được báo cáo. Với cửa hàng đã lưu trên server này, để trống để giữ key đã lưu.",
    test: "Kiểm tra kết nối",
    testing: "Đang kiểm tra…",
    secretsNote: "Thông tin đăng nhập chỉ dùng cho lần kiểm tra này và không bao giờ được ghi log.",

    invalidDomain: "Nhập domain myshopify của cửa hàng, ví dụ your-store.myshopify.com.",
    requiredClientId: "Nhập Client ID.",
    requiredClientSecret: "Nhập Client secret.",
    invalidLoginEmail: "Nhập một địa chỉ email, ví dụ owner@example.com, hoặc để trống.",
    invalidPaypalEmail: "Nhập email của tài khoản PayPal, ví dụ payouts@example.com, hoặc để trống.",
    paypalIncomplete: "Nhập đủ cả PayPal client ID và secret, hoặc để trống cả hai.",
    applovinKeyInvalid: "Report Key không được chứa dấu cách hay xuống dòng — hãy sao chép lại từ AppLovin.",
    sessionExpired: "Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại rồi thử lại.",

    eligibleTitle: "Sẵn sàng — có thể hiển thị cửa hàng này",
    notEligibleTitle: "Chưa sẵn sàng — chưa thể hiển thị cửa hàng này",
    connectFailedTitle: "Không kết nối được với cửa hàng",
    shopifySaid: "Shopify báo: {message}",
    badCredentials: "Shopify từ chối thông tin đăng nhập này. Kiểm tra lại Client ID và Client secret.",
    http402: "Cửa hàng đang bị đóng băng (chưa thanh toán hoá đơn Shopify). Shopify chặn truy cập API cho đến khi xử lý xong.",
    http403:
      "Shopify từ chối truy cập: danh sách IP cho phép (IP allowlist) của app chặn server này, hoặc cửa hàng đang bị gắn cờ.",
    http423: "Cửa hàng đang bị khoá nên Shopify chặn truy cập API.",

    shopDetails: "Thông tin cửa hàng",
    shopName: "Tên",
    myshopifyDomain: "Domain",
    primaryDomain: "Tên miền chính",
    plan: "Gói",
    currency: "Tiền tệ",
    timezone: "Múi giờ",
    payments: "Shopify Payments",
    paymentsActive: "Đang bật",
    paymentsInactive: "Chưa bật",
    paymentsNoScope: "Chưa rõ — chưa được cấp quyền Shopify Payments",
    devStore: "Cửa hàng phát triển (development)",

    scopesTitle: "Quyền truy cập (scope)",
    granted: "Đã cấp",
    notGranted: "Chưa cấp",
    scope_read_orders: "Đơn hàng trong 60 ngày gần nhất (bắt buộc)",
    scope_read_all_orders: "Lịch sử đơn hàng cũ hơn 60 ngày",
    scope_read_customers: "Tên và thông tin khách hàng",
    scope_read_reports: "Phân tích và so sánh cửa hàng (ShopifyQL)",
    scope_read_shopify_payments_accounts: "Tài khoản và số dư Shopify Payments",
    scope_read_shopify_payments_payouts: "Các khoản thanh toán (payout) và giao dịch số dư",
    scope_read_products: "Giá so sánh (compare at price) trong file export đơn hàng",
    scope_read_payment_terms: "Điều khoản thanh toán trong file export đơn hàng (B2B)",
    writeScopes:
      "App còn có quyền ghi ({scopes}). Dashboard chỉ đọc dữ liệu, nên bạn có thể bỏ các scope ghi trong version mới.",

    qlTitle: "Phân tích (ShopifyQL)",
    qlOk: "ShopifyQL hoạt động.",
    qlFailed: "ShopifyQL lỗi: {message}",
    qlBasic:
      "Với gói Basic, app tuỳ chỉnh có thể không được cấp quyền dữ liệu khách hàng được bảo vệ (Level 2) mà ShopifyQL yêu cầu. Đơn hàng, khoản thanh toán và số đơn vẫn hoạt động.",
    qlSkipped: "Bỏ qua — chưa được cấp read_reports.",

    paypalTitle: "PayPal",
    paypalOk: "Thông tin đăng nhập hợp lệ ({env}).",
    paypalLive: "Live",
    paypalSandboxEnv: "Sandbox",
    paypalSearchOn: "Transaction search đã được bật.",
    paypalSearchOff:
      "Transaction search CHƯA được bật cho app PayPal này. Hãy bật trong phần tính năng của app tại developer.paypal.com.",
    paypalInvalid: "PayPal từ chối thông tin đăng nhập này ({message}). Kiểm tra lại client ID, secret và chế độ Live/Sandbox.",
    paypalUnreachable: "Không kết nối được PayPal: {message}",

    applovinTitle: "AppLovin",
    applovinOk: "Report Key hoạt động: AppLovin đã trả về báo cáo của hôm qua (UTC).",
    applovinInvalid: "AppLovin từ chối key này ({message}). Hãy sao chép lại Report Key — không phải Conversion API key hay Event key.",
    applovinFailed: "AppLovin chưa kiểm tra được key lúc này ({message}). Hãy thử lại sau một phút.",
    applovinUnreachable: "Không kết nối được AppLovin: {message}",
    applovinTimeout: "không có phản hồi sau 15 giây",

    alreadyEnv: "Cửa hàng này đã được cấu hình bằng biến môi trường. Đổi giá trị trên Vercel để cập nhật.",
    alreadyFile:
      "Cửa hàng này đã được lưu trên server. Lưu lại sẽ thay thông tin đăng nhập, tên hiển thị, email đăng nhập và PayPal cũ bằng nội dung trong form.",
    applovinAlreadyFile: "Để trống Report Key AppLovin thì key đã lưu được giữ nguyên.",
    planBlocked: "Gói của cửa hàng là “{plan}” — Shopify có thể chặn truy cập API.",

    envTitle: "Biến môi trường",
    envHelp:
      "Trên Vercel, mở project → Settings → Environment Variables → Add Environment Variable, rồi dán cả khối này vào ô Key — Vercel sẽ tự tách thành từng biến.",
    envSensitive: "Đánh dấu các biến *_SECRET là Sensitive, lưu lại, rồi Redeploy để biến mới có hiệu lực.",
    applovinEnvSensitive: "Đánh dấu các biến *_SECRET và *_REPORTING_KEY là Sensitive, lưu lại, rồi Redeploy để biến mới có hiệu lực.",
    maskedNote: "Secret được ẩn trên màn hình. Nút Sao chép sẽ chép đầy đủ giá trị.",
    copy: "Sao chép",
    copied: "Đã sao chép",
    copyFailed: "Không sao chép được — hãy chọn đoạn văn bản và sao chép thủ công.",
    staleValues: "Form đã thay đổi sau lần kiểm tra. Hãy kiểm tra lại để cập nhật các biến.",

    saveTitle: "Lưu trên server này",
    saveHelp: "Secret được mã hoá bằng APP_SECRET và lưu trong data/stores.json trên server này.",
    save: "Lưu và mở cửa hàng",
    saving: "Đang lưu…",
    saveReadonly: "Server này không lưu được cửa hàng (hệ thống file chỉ đọc).",
    saveEnvManaged: "Cửa hàng này được cấu hình bằng biến môi trường nên không thể lưu tại đây.",
    saveNoAppSecret: "Thiếu APP_SECRET hoặc ngắn hơn 32 ký tự, nên không mã hoá được secret.",
    saveFailed: "Không lưu được cửa hàng: {message}",
    applovinRemove: "Xoá Report Key AppLovin đã lưu (để trống ô thì key được giữ nguyên)",

    configuredTitle: "Cửa hàng đã cấu hình",
    configuredEmpty: "Chưa có cửa hàng nào được cấu hình.",
    sourceEnv: "Biến môi trường",
    sourceFile: "Lưu trên server",
    clientIdTail: "Client ID …{tail}",
    loginShort: "Email đăng nhập",
    paypalEmailShort: "PayPal",
    paypalConfigured: "PayPal",
    paypalSandboxBadge: "PayPal sandbox",
    applovinConfigured: "AppLovin",
    open: "Mở",
    remove: "Xoá",
    removing: "Đang xoá…",
    removeConfirm: "Xoá {domain} khỏi server này? Thông tin đăng nhập đã lưu sẽ bị xoá.",
  },
});

export type ConnectLabels = (typeof connectMessages)["en"];

/**
 * The AppLovin texts of the Connect page (every key starting with "applovin"). The AppLovin report is super admin
 * only (user's request 2026-12-01), so its Connect section is too: the page hands the client `ConnectBaseLabels`
 * (these keys removed) and the AppLovin labels only to the super admin — nobody else gets a word of it.
 */
type ConnectAppLovinKey = Extract<keyof ConnectLabels, `applovin${string}`>;
export type ConnectAppLovinLabels = Pick<ConnectLabels, ConnectAppLovinKey>;
export type ConnectBaseLabels = Omit<ConnectLabels, ConnectAppLovinKey>;

export function splitConnectLabels(t: ConnectLabels): { base: ConnectBaseLabels; applovin: ConnectAppLovinLabels } {
  const base: Record<string, string> = {};
  const applovin: Record<string, string> = {};
  for (const [k, v] of Object.entries(t)) (k.startsWith("applovin") ? applovin : base)[k] = v;
  return { base: base as ConnectBaseLabels, applovin: applovin as ConnectAppLovinLabels };
}
