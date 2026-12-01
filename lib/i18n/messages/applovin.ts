import { defineMessages } from "../config";

/**
 * "AppLovin report" page (user's request, 2026-11-30): a copy of the Reporting page of the AppLovin dashboard, read
 * through the store's Report Key (lib/applovin/*). Column, metric and dimension names stay English in BOTH languages,
 * like AppLovin's own UI (Impressions, Spend, D0 ROAS, Campaign, Country / Region …: lib/applovin/columns.ts and
 * params.ts hold them); everything around them — buttons, notes, errors, empty states, the title — is translated here.
 * The "Customize filters" card's texts live in applovin-filters.ts, the Connect page's in stores.ts (connectMessages).
 *
 * `def_*` are the metrics' InfoTip definitions. The English ones are AppLovin's own tooltips from its dashboard bundle
 * (checked 2026-11-30); `{window}` is one of the `win_*` texts.
 */
export const applovinMessages = defineMessages({
  en: {
    title: "AppLovin report",
    /** The date control's prefix, like the dashboard ("UTC  Today: 2026-11-30 - 2026-11-30"). */
    utc: "UTC",
    utcHint:
      "AppLovin reports in UTC: days, hours and “Today” follow UTC, not the store's time zone — the same as the AppLovin dashboard.",
    /** The date button: "{preset}: {from} - {to}" (ISO dates, like the dashboard). */
    rangeLabel: "{preset}: {from} - {to}",
    /** AppLovin's names of two presets (dates.week_to_date / month_to_date elsewhere). */
    thisWeek: "This week",
    thisMonth: "This month",
    clampedLookback: "AppLovin's API keeps the last {days} days only: the report starts on {from}.",
    clampedHourly: "Hourly data (Hour (UTC)) covers the last {days} days only: the report starts on {from}.",
    /** The whole asked-for range is older than AppLovin keeps: nothing is read (lib/applovin/params.ts `outside`). */
    outsideLookback: "AppLovin's API keeps the last {days} days only (from {oldest}), so {from} - {to} has no data. Pick a later date range.",
    outsideHourly:
      "Hourly data (Hour (UTC)) covers the last {days} days only (from {oldest}), so {from} - {to} has no hourly data. Pick a later date range, or take Hour (UTC) out of Group by and Filter by.",
    usd: "Amounts in USD, as AppLovin reports them.",

    // header actions
    saveReport: "Save report",
    savedReports: "Saved reports",
    reportName: "Report name",
    reportNamePlaceholder: "e.g. Campaigns – last 7 days",
    saveReportHint: "Saved in this browser only, for this store. Other people and other devices don't see it.",
    saveReportDone: "Report saved",
    saveReportReplace: "A saved report has this name: saving replaces it.",
    noSavedReports: "No saved reports yet.",
    openReport: "Open",
    deleteReport: "Delete “{name}”",
    /** Next to the saved report whose link is the page's (the one being viewed). */
    currentReport: "Viewing",
    saveReportFailed: "Couldn't save: this browser blocks storage for this site (private window?).",
    share: "Share",
    shareHint: "Copies the link of this report (dates, filters, columns). Whoever opens it must log in to the app.",
    linkCopied: "Link copied",
    copyFailed: "Couldn't copy the link. Copy it from the address bar.",

    // results toolbar
    attribution: "Attribution reporting",
    attr_click_and_view: "Clicks and views",
    attr_click: "Clicks",
    attributionHint:
      "Clicks and views: purchases after a click, or within one day of viewing an ad. Clicks: purchases after a click only. Switching only changes the report, not how ads are optimized or billed.",
    columns: "Columns",
    columnsHint: "Selected columns appear in the report. Filters apply even when their column isn't shown.",
    columnsReset: "Default columns",
    cohort: "Cohort",
    realtime: "Real time",
    cohortHint: "Conversions are tied to when the ad was shown and will keep updating. Use this view to analyze returns over time.",
    realtimeHint: "Conversions are reported in real time as they occur. Use this view to know actual spend.",
    reportMode: "Report mode",
    export: "Export CSV",
    exportHint: "Download the whole table — every page, the visible columns — as a CSV file.",
    exporting: "Exporting…",
    exportFailed: "The export failed: {message}",

    // table
    /** The results card's heading (screen readers; the card shows the toolbar and the table). */
    results: "Results",
    /** The table's caption (screen readers). */
    tableCaption: "AppLovin report, {from} - {to} (UTC)",
    /** InfoTip label of a column header's definition. */
    aboutColumn: "About {column}",
    total: "Total",
    rowsPerPage: "Rows per page",
    pageOf: "Page {page} of {pages}",
    rowCount: "{count} rows",
    rowCountOne: "1 row",
    sortBy: "Sort by {column}",
    noData: "No AppLovin data",
    noDataHint: "Nothing matches these dates and filters. Try a longer date range or fewer filters.",
    totalOnly: "Nothing is grouped: only the total is shown. Tick “Group by” on a row of Customize filters to split it.",
    notTotaled: "Can't be added up across rows: shown only for rows that are a single AppLovin row.",
    /** Under the Columns chooser (the Customize filters card has its own note for the filter rows: applovin-filters.ts). */
    unavailableNote: "AppLovin's Reporting API doesn't provide View product, Add to cart or Initiate checkout, so those columns aren't listed.",
    emptyValue: "—",

    // columns chooser groups
    group_delivery: "Delivery",
    group_purchases: "Purchases",
    group_revenue: "Purchase revenue",
    group_roas: "ROAS",
    group_cpp: "Cost per purchase",
    group_new_customers: "New customers",
    group_other: "Other",

    // setup (no Report Key for this store)
    setupTitle: "Connect AppLovin to see this store's ad report",
    setupIntro: "The report reads AppLovin's Reporting API with the account's Report Key (read-only).",
    setupStep1: "In the AppLovin dashboard (ads.applovin.com), open the account menu (top right) → Keys.",
    setupStep2: "Copy the “Report Key” — not the Conversion API key or the Event key.",
    setupStep3: "Add it to the server as {name}, then redeploy (on Vercel: mark it Sensitive).",
    setupStep3File: "Or enter it on the Connect page, in the “AppLovin Report Key” section.",

    // errors (`{detail}` = AppLovin's own message, the key masked)
    errorTitle: "Couldn't load the AppLovin report",
    err_not_configured: "No AppLovin Report Key is configured for this store.",
    err_unauthorized:
      "AppLovin rejected the Report Key (Authentication Failed). Check SHOPIFY_STORE_…_REPORTING_KEY: it must be the account's Report Key.",
    err_invalid_request: "AppLovin refused the request: {detail}",
    err_rate_limited: "AppLovin is rate limiting requests. Try again in a minute.",
    err_timeout: "AppLovin didn't answer in time. Try again, or choose a shorter date range.",
    err_network: "Couldn't reach AppLovin ({detail}).",
    err_server: "AppLovin had a server error ({detail}). Try again later.",
    err_generic: "AppLovin returned an error: {detail}",

    // attribution windows used in the definitions
    win_0: "24h",
    win_1: "48h",
    win_3: "96h",
    win_7: "192h",
    win_14: "14-day",
    win_28: "28-day",

    // metric definitions (InfoTips)
    def_impressions: "The total number of times your ad was shown to users.",
    def_clicks: "The total number of times users clicked on your ad.",
    def_ctr: "Click-Through Rate. Percentage of impressions that resulted in a click.",
    def_spend:
      "The total amount of money spent on delivering your campaign. This is an approximation of billing data due to rounding differences.",
    def_cpm: "Average cost per thousand impressions.",
    def_cpc: "Average cost per click.",
    def_purchases: "The total number of purchases measured within a {window} attribution window.",
    def_purchase_rev: "Total revenue measured within a {window} attribution window.",
    def_roas: "Return on Ad Spend (ROAS): purchase revenue within a {window} attribution window divided by spend.",
    def_cpp: "Cost per purchase: spend divided by purchases within a {window} attribution window.",
    def_aov: "Average order value per D0 purchase. D0 purchase revenue divided by D0 purchases.",
    def_nc_purchases: "Number of purchases made by new customers within a {window} attribution window.",
    def_nc_pct_purchases: "Percentage of purchases ({window} window) generated by new customers.",
    def_nc_purchase_rev: "Total revenue from new customers measured within a {window} attribution window.",
    def_nc_pct_purchase_rev: "Percentage of purchase revenue ({window} window) generated by new customers.",
    def_nc_roas: "New customer purchase revenue ({window} window) divided by spend.",
    def_nc_cpp: "Spend divided by new customer purchases ({window} window).",
    def_nc_aov: "Average order value per D0 purchase from new customers. NC D0 purchase revenue divided by NC D0 purchases.",
    def_nv_rate:
      "Percentage of visits to your website that are from new visitors. It can't be added up across rows: the Total and merged rows (weeks, months, hour filters) show “—”.",
  },
  vi: {
    title: "Báo cáo AppLovin",
    utc: "UTC",
    utcHint:
      "AppLovin báo cáo theo giờ UTC: ngày, giờ và “Hôm nay” tính theo UTC, không theo múi giờ của cửa hàng — giống dashboard AppLovin.",
    rangeLabel: "{preset}: {from} - {to}",
    thisWeek: "Tuần này",
    thisMonth: "Tháng này",
    clampedLookback: "API của AppLovin chỉ giữ {days} ngày gần nhất: báo cáo bắt đầu từ {from}.",
    clampedHourly: "Dữ liệu theo giờ (Hour (UTC)) chỉ có trong {days} ngày gần nhất: báo cáo bắt đầu từ {from}.",
    outsideLookback: "API của AppLovin chỉ giữ {days} ngày gần nhất (từ {oldest}), nên {from} - {to} không có dữ liệu. Hãy chọn khoảng ngày gần đây hơn.",
    outsideHourly:
      "Dữ liệu theo giờ (Hour (UTC)) chỉ có trong {days} ngày gần nhất (từ {oldest}), nên {from} - {to} không có dữ liệu theo giờ. Hãy chọn khoảng ngày gần đây hơn, hoặc bỏ Hour (UTC) khỏi Group by và Filter by.",
    usd: "Số tiền theo USD, như AppLovin báo cáo.",

    saveReport: "Lưu báo cáo",
    savedReports: "Báo cáo đã lưu",
    reportName: "Tên báo cáo",
    reportNamePlaceholder: "VD: Chiến dịch – 7 ngày qua",
    saveReportHint: "Chỉ lưu trên trình duyệt này, cho cửa hàng này. Người khác và thiết bị khác không thấy.",
    saveReportDone: "Đã lưu báo cáo",
    saveReportReplace: "Đã có báo cáo trùng tên: lưu sẽ thay thế báo cáo đó.",
    noSavedReports: "Chưa có báo cáo nào được lưu.",
    openReport: "Mở",
    deleteReport: "Xoá “{name}”",
    currentReport: "Đang xem",
    saveReportFailed: "Không lưu được: trình duyệt này chặn lưu trữ cho trang (cửa sổ ẩn danh?).",
    share: "Chia sẻ",
    shareHint: "Sao chép link của báo cáo này (ngày, bộ lọc, cột). Người mở link phải đăng nhập vào app.",
    linkCopied: "Đã copy link",
    copyFailed: "Không sao chép được link. Hãy copy từ thanh địa chỉ.",

    attribution: "Attribution reporting",
    attr_click_and_view: "Clicks and views",
    attr_click: "Clicks",
    attributionHint:
      "Clicks and views: lượt mua sau một click, hoặc trong vòng một ngày sau khi xem quảng cáo. Clicks: chỉ lượt mua sau click. Chuyển đổi chỉ đổi cách báo cáo, không đổi cách tối ưu hay tính tiền quảng cáo.",
    columns: "Cột",
    columnsHint: "Các cột được chọn sẽ hiện trong báo cáo. Bộ lọc vẫn áp dụng kể cả khi cột của nó không hiện.",
    columnsReset: "Cột mặc định",
    cohort: "Cohort",
    realtime: "Real time",
    cohortHint: "Chuyển đổi được tính theo ngày quảng cáo hiển thị và sẽ tiếp tục cập nhật. Dùng để phân tích lợi nhuận theo thời gian.",
    realtimeHint: "Chuyển đổi được báo cáo theo thời gian thực khi chúng xảy ra. Dùng để biết chi tiêu thực tế.",
    reportMode: "Chế độ báo cáo",
    export: "Xuất CSV",
    exportHint: "Tải toàn bộ bảng — mọi trang, các cột đang hiện — thành file CSV.",
    exporting: "Đang xuất…",
    exportFailed: "Xuất file thất bại: {message}",

    results: "Kết quả",
    tableCaption: "Báo cáo AppLovin, {from} - {to} (UTC)",
    aboutColumn: "Giải thích {column}",
    total: "Tổng",
    rowsPerPage: "Số dòng mỗi trang",
    pageOf: "Trang {page}/{pages}",
    rowCount: "{count} dòng",
    rowCountOne: "1 dòng",
    sortBy: "Sắp xếp theo {column}",
    noData: "Không có dữ liệu AppLovin",
    noDataHint: "Không có gì khớp với ngày và bộ lọc này. Hãy chọn khoảng ngày dài hơn hoặc bớt bộ lọc.",
    totalOnly: "Chưa nhóm theo cột nào: chỉ hiện dòng tổng. Tích “Group by” ở một dòng của Customize filters để tách ra.",
    notTotaled: "Không cộng dồn được qua các dòng: chỉ hiện ở dòng tương ứng đúng một dòng dữ liệu của AppLovin.",
    unavailableNote: "API báo cáo của AppLovin không cung cấp View product, Add to cart và Initiate checkout, nên không có các cột đó ở đây.",
    emptyValue: "—",

    group_delivery: "Phân phối",
    group_purchases: "Lượt mua",
    group_revenue: "Doanh thu mua hàng",
    group_roas: "ROAS",
    group_cpp: "Chi phí mỗi lượt mua",
    group_new_customers: "Khách hàng mới",
    group_other: "Khác",

    setupTitle: "Kết nối AppLovin để xem báo cáo quảng cáo của cửa hàng này",
    setupIntro: "Báo cáo đọc API Reporting của AppLovin bằng Report Key của tài khoản (chỉ đọc).",
    setupStep1: "Trên dashboard AppLovin (ads.applovin.com), mở menu tài khoản (góc trên bên phải) → Keys.",
    setupStep2: "Sao chép “Report Key” — không phải Conversion API key hay Event key.",
    setupStep3: "Thêm vào máy chủ dưới tên {name}, rồi deploy lại (trên Vercel: đánh dấu Sensitive).",
    setupStep3File: "Hoặc nhập ở trang Kết nối cửa hàng, mục “Report Key AppLovin”.",

    errorTitle: "Không tải được báo cáo AppLovin",
    err_not_configured: "Cửa hàng này chưa cấu hình Report Key AppLovin.",
    err_unauthorized:
      "AppLovin từ chối Report Key (Authentication Failed). Hãy kiểm tra SHOPIFY_STORE_…_REPORTING_KEY: phải là Report Key của tài khoản.",
    err_invalid_request: "AppLovin từ chối yêu cầu: {detail}",
    err_rate_limited: "AppLovin đang giới hạn tốc độ. Thử lại sau một phút.",
    err_timeout: "AppLovin không trả lời kịp. Hãy thử lại, hoặc chọn khoảng ngày ngắn hơn.",
    err_network: "Không kết nối được AppLovin ({detail}).",
    err_server: "Máy chủ AppLovin bị lỗi ({detail}). Thử lại sau.",
    err_generic: "AppLovin báo lỗi: {detail}",

    win_0: "24 giờ",
    win_1: "48 giờ",
    win_3: "96 giờ",
    win_7: "192 giờ",
    win_14: "14 ngày",
    win_28: "28 ngày",

    def_impressions: "Tổng số lần quảng cáo được hiển thị cho người dùng.",
    def_clicks: "Tổng số lần người dùng click vào quảng cáo.",
    def_ctr: "Tỷ lệ click (Click-Through Rate): phần trăm lượt hiển thị dẫn đến một click.",
    def_spend: "Tổng số tiền đã chi để phân phối chiến dịch. Là số gần đúng của dữ liệu tính tiền do chênh lệch làm tròn.",
    def_cpm: "Chi phí trung bình cho mỗi nghìn lượt hiển thị.",
    def_cpc: "Chi phí trung bình cho mỗi click.",
    def_purchases: "Tổng số lượt mua được ghi nhận trong khung phân bổ {window}.",
    def_purchase_rev: "Tổng doanh thu được ghi nhận trong khung phân bổ {window}.",
    def_roas: "Lợi nhuận trên chi phí quảng cáo (ROAS): doanh thu mua hàng trong khung phân bổ {window} chia cho chi tiêu.",
    def_cpp: "Chi phí mỗi lượt mua: chi tiêu chia cho số lượt mua trong khung phân bổ {window}.",
    def_aov: "Giá trị đơn hàng trung bình của mỗi lượt mua D0: doanh thu D0 chia cho số lượt mua D0.",
    def_nc_purchases: "Số lượt mua của khách hàng mới trong khung phân bổ {window}.",
    def_nc_pct_purchases: "Phần trăm lượt mua (khung {window}) đến từ khách hàng mới.",
    def_nc_purchase_rev: "Tổng doanh thu từ khách hàng mới trong khung phân bổ {window}.",
    def_nc_pct_purchase_rev: "Phần trăm doanh thu mua hàng (khung {window}) đến từ khách hàng mới.",
    def_nc_roas: "Doanh thu từ khách hàng mới (khung {window}) chia cho chi tiêu.",
    def_nc_cpp: "Chi tiêu chia cho số lượt mua của khách hàng mới (khung {window}).",
    def_nc_aov: "Giá trị đơn hàng trung bình của lượt mua D0 từ khách hàng mới: doanh thu NC D0 chia cho số lượt mua NC D0.",
    def_nv_rate:
      "Phần trăm lượt truy cập website đến từ khách mới. Không cộng dồn được qua các dòng: dòng Tổng và các dòng gộp (tuần, tháng, lọc theo giờ) hiện “—”.",
  },
});

export type AppLovinMessages = (typeof applovinMessages)["en"];
