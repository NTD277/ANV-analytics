import { defineMessages } from "../config";

/**
 * The AppLovin report's "Customize filters" card (components/applovin/customize-filters.tsx) and its values route
 * (app/[lang]/(app)/s/[store]/applovin/values/route.ts). A copy of the card on AppLovin's Reporting page (user's
 * request, 2026-11-30): row names ("Date range", "Campaign", "Country / Region" …), the "CPP / ROAS" hints and the
 * values themselves stay English like AppLovin's (lib/applovin/params.ts DIMENSIONS); the card's own words — the
 * column heads, operators, buttons, hints and errors — are translated here.
 *
 * Grouping and filters are a DRAFT until ▶ Run (decision 6): `pending` says so while the draft differs from the
 * report on screen; Clear only resets the draft.
 */
export const applovinFiltersMessages = defineMessages({
  en: {
    title: "Customize filters",
    clear: "Clear",
    clearHint: "Reset grouping and filters to the defaults. Press Run to apply.",
    run: "Run",
    runHint: "Apply this grouping and these filters to the report.",
    pending: "Not applied yet — press Run.",
    /** The collapsed header's badge: how many filter rows the report on screen uses. */
    activeFilters: "{count} filtered",
    groupedBy: "Grouped by {dims}",
    notGrouped: "Not grouped (total only)",

    // the grid's column heads, like AppLovin's
    primaryColumns: "Primary columns",
    groupBy: "Group by",
    groupByHint: "A ticked row splits the report: one table row per value (per date, campaign, country …).",
    filterBy: "Filter by",
    /** Accessible names (a screen reader hears the row with the control). */
    groupByRow: "Group by {row}",
    operatorFor: "{row}: condition",
    op_is: "is",
    op_not: "is not",
    op_contains: "contains",

    // the Date range row
    granFor: "Group dates by",
    gran_day: "Day",
    gran_week: "Week",
    gran_month: "Month",
    granHint: "Weeks start on Monday (UTC).",
    hourHint: "Last {days} days only",

    // value picker (is / is not)
    valuesFor: "{row}: values",
    anyValue: "Any",
    selectedCount: "{count} selected",
    searchPlaceholder: "Search…",
    searchLabel: "Search {row}",
    loadingValues: "Loading values from AppLovin…",
    valuesWindow: "Values with AppLovin data in the last {days} days (UTC).",
    noValues: "AppLovin has no {row} values for the last {days} days.",
    noMatches: "Nothing matches “{query}”.",
    moreValues: "Showing {shown} of {total}. Type to narrow the list.",
    maxValues: "At most {max} values per filter.",
    notInWindow: "no data in the last {days} days",
    clearSelection: "Clear selection",
    done: "Done",
    valuesFailed: "Couldn't load the values: {message}",
    valuesFailedGeneric: "Couldn't load the values. Check the connection and try again.",
    retry: "Try again",
    sessionExpired: "Your session has expired. Reload the page to log in again.",
    reload: "Reload page",

    // contains (free text)
    containsFor: "{row}: contains text",
    containsPlaceholder: "Type a text, press Enter",
    containsHint: "Not case-sensitive. A row matches when its name contains any of these texts.",
    removeValue: "Remove {value}",

    /** AppLovin's empty value (e.g. Target event of a campaign that isn't CPE). */
    noneValue: "(none)",
    /** `{names}` = AppLovin's rows a Report Key can't serve, as a list ("Is Dynamic Catalog, … and Destination URL"). */
    hiddenNote: "AppLovin's Reporting API doesn't provide {names}, so those filters aren't listed.",

    // values route errors
    badDimension: "Unknown filter row.",
    badDates: "Invalid dates: use YYYY-MM-DD, the start not after the end.",
    storeNotFound: "This store isn't configured.",
  },
  vi: {
    title: "Customize filters",
    clear: "Xoá",
    clearHint: "Đưa nhóm và bộ lọc về mặc định. Bấm Chạy để áp dụng.",
    run: "Chạy",
    runHint: "Áp dụng cách nhóm và bộ lọc này cho báo cáo.",
    pending: "Chưa áp dụng — bấm Chạy.",
    activeFilters: "{count} bộ lọc",
    groupedBy: "Nhóm theo {dims}",
    notGrouped: "Không nhóm (chỉ dòng tổng)",

    primaryColumns: "Primary columns",
    groupBy: "Group by",
    groupByHint: "Dòng được tích sẽ tách báo cáo: mỗi giá trị một dòng trong bảng (theo ngày, chiến dịch, quốc gia …).",
    filterBy: "Filter by",
    groupByRow: "Group by {row}",
    operatorFor: "{row}: điều kiện",
    op_is: "là",
    op_not: "không là",
    op_contains: "chứa",

    granFor: "Nhóm ngày theo",
    gran_day: "Ngày",
    gran_week: "Tuần",
    gran_month: "Tháng",
    granHint: "Tuần bắt đầu từ thứ Hai (UTC).",
    hourHint: "Chỉ {days} ngày gần nhất",

    valuesFor: "{row}: giá trị",
    anyValue: "Tất cả",
    selectedCount: "Đã chọn {count}",
    searchPlaceholder: "Tìm…",
    searchLabel: "Tìm {row}",
    loadingValues: "Đang tải giá trị từ AppLovin…",
    valuesWindow: "Các giá trị có dữ liệu AppLovin trong {days} ngày gần nhất (UTC).",
    noValues: "AppLovin không có giá trị {row} nào trong {days} ngày gần nhất.",
    noMatches: "Không có giá trị nào khớp “{query}”.",
    moreValues: "Đang hiện {shown}/{total}. Gõ để thu hẹp danh sách.",
    maxValues: "Tối đa {max} giá trị cho mỗi bộ lọc.",
    notInWindow: "không có dữ liệu trong {days} ngày gần nhất",
    clearSelection: "Bỏ chọn tất cả",
    done: "Xong",
    valuesFailed: "Không tải được các giá trị: {message}",
    valuesFailedGeneric: "Không tải được các giá trị. Kiểm tra kết nối rồi thử lại.",
    retry: "Thử lại",
    sessionExpired: "Phiên đăng nhập đã hết hạn. Tải lại trang để đăng nhập lại.",
    reload: "Tải lại trang",

    containsFor: "{row}: chứa đoạn chữ",
    containsPlaceholder: "Gõ đoạn chữ, nhấn Enter",
    containsHint: "Không phân biệt hoa thường. Một dòng khớp khi tên của nó chứa bất kỳ đoạn chữ nào ở đây.",
    removeValue: "Bỏ {value}",

    noneValue: "(trống)",
    hiddenNote: "API báo cáo của AppLovin không cung cấp {names}, nên không có các bộ lọc đó ở đây.",

    badDimension: "Dòng bộ lọc không hợp lệ.",
    badDates: "Ngày không hợp lệ: dùng YYYY-MM-DD, ngày bắt đầu không sau ngày kết thúc.",
    storeNotFound: "Cửa hàng này chưa được cấu hình.",
  },
});

export type ApplovinFiltersMessages = (typeof applovinFiltersMessages)["en"];
