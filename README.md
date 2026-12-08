# Store Analytics

Dashboard nội bộ cho nhiều store Shopify: danh sách store + so sánh KPI, Orders, Analytics (ShopifyQL), Báo cáo AppLovin (quảng cáo), Payouts / Order transactions (Shopify Payments, có Export CSV như Shopify), PayPal. Giao diện EN / VI.

Next.js 16.4 (Cache Components + Partial Prefetching), không cần database: thông tin store nằm trong biến môi trường.

## Biến môi trường

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `APP_PASSWORD` | ✅ | Mật khẩu đăng nhập app, **tối thiểu 12 ký tự** — nên là chuỗi ngẫu nhiên dài (cùng lệnh tạo như `APP_SECRET`), không phải tên store + năm. Ngắn hơn → đăng nhập bị tắt. Đổi mật khẩu + redeploy = đăng xuất mọi người. Vercel: đánh dấu **Sensitive** |
| `APP_PASSWORD_SUPERADMIN` | | Mật khẩu super admin, nhập ở **cùng ô đăng nhập**: đăng nhập bằng mật khẩu này mới thấy mục **Tài khoản PayPal** và **Báo cáo AppLovin**; đăng nhập bằng `APP_PASSWORD` thì hai mục này bị ẩn hoàn toàn. **Tối thiểu 12 ký tự** và **khác** `APP_PASSWORD`; chưa đặt / ngắn hơn / trùng → không ai thấy hai mục này. Xem [Mật khẩu super admin](#mật-khẩu-super-admin-mục-tài-khoản-paypal). Vercel: **Sensitive** |
| `APP_SECRET` | ✅ | Chuỗi ngẫu nhiên **tối thiểu 32 ký tự**: ký cookie đăng nhập **và** mã hoá `data/stores.json` (store lưu từ trang Connect, chỉ local / VPS). Ngắn hơn → đăng nhập bị tắt. Đừng đổi chỉ để đăng xuất mọi người (xem [Bảo mật đăng nhập](#bảo-mật-đăng-nhập)). Tạo: `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"` |
| `SESSION_VERSION` | | Tuỳ chọn (mặc định `1`). Tăng lên (`2`, `3`, …) rồi redeploy để đăng xuất mọi phiên đang mở mà không phải đổi mật khẩu |
| `SHOPIFY_STORE_<KEY>_DOMAIN` | ✅ / store | Domain `xxx.myshopify.com` (không dùng tên miền riêng) |
| `SHOPIFY_STORE_<KEY>_CLIENT_ID` | ✅ / store | Dev Dashboard → app → Settings |
| `SHOPIFY_STORE_<KEY>_CLIENT_SECRET` | ✅ / store | Sensitive |
| `SHOPIFY_STORE_<KEY>_LABEL` | | Tên hiển thị |
| `SHOPIFY_STORE_<KEY>_LOGIN_EMAIL` | | Email chủ store dùng để đăng nhập Shopify. Dùng để nhóm store (trang chủ, menu chọn store, Xuất tất cả store). App không tự lấy email này từ Shopify ở bất kỳ gói nào, nên muốn nhóm store thì phải khai báo |
| `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL` | | Email của tài khoản PayPal nhận tiền PayPal / payout của store (thường khác `LOGIN_EMAIL`). Hiện dưới tên store ở trang chủ và cạnh tiêu đề "Tài khoản PayPal" ở trang PayPal. API PayPal không trả về email này nên phải khai báo; không cần Client ID / Secret |
| `SHOPIFY_STORE_<KEY>_PAYPAL_CLIENT_ID` / `_PAYPAL_CLIENT_SECRET` | | PayPal REST app (Live) của tài khoản PayPal Business gắn với store, bật **Transaction search** |
| `SHOPIFY_STORE_<KEY>_PAYPAL_SANDBOX` | | `1` nếu dùng sandbox |
| `SHOPIFY_STORE_<KEY>_REPORTING_KEY` | | **Report Key** của tài khoản AppLovin chạy quảng cáo cho store: ads.applovin.com → bấm tên tài khoản (góc trên bên phải) → **Keys** → **Report Key** (không phải Conversion API key hay Event key). Chỉ đọc được báo cáo. **Sensitive**. Có key thì store có mục **Báo cáo AppLovin** trên thanh bên (chỉ super admin thấy). Xem [Báo cáo AppLovin](#báo-cáo-applovin) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | cho Export to Sheets | Toàn bộ nội dung file JSON key của Google service account (hoặc chuỗi base64 của nó). Sensitive. Xem [Export to Google Sheets](#export-to-google-sheets) |
| `GOOGLE_SHEET_ID` | cho Export to Sheets | ID hoặc nguyên link của Google Sheet nhận dữ liệu (dùng chung cho mọi store) |
| `SHOPIFY_STORE_<KEY>_SHEET_ID` | | Tuỳ chọn: sheet riêng cho store này (ghi đè `GOOGLE_SHEET_ID`) |
| `SHOPIFY_STORE_<KEY>_SHEET_TAB` | | Tuỳ chọn: tên tab. Mặc định = `LABEL` của store (vd. `SOL Footwear`); tab tháng = tên này + ` MM/YY` |
| `CRON_SECRET` | cho export tự động | Chuỗi ngẫu nhiên ≥ 16 ký tự (Sensitive). Bật export tự động theo tháng lúc 00:00 UTC |
| `SHOPIFY_STORE_<KEY>_SHEET_MONTHLY` | | `0` = không export tự động store này |
| `GOOGLE_ORDERS_SHEET_ID` | cho Xuất đơn hàng ra Sheets | ID hoặc link của **một Google Sheet riêng cho đơn hàng** (share quyền Editor cho service account). Xem [Xuất đơn hàng](#xuất-đơn-hàng-orders) |
| `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_ID` | | Tuỳ chọn: file Sheet đơn hàng riêng cho store này (ghi đè `GOOGLE_ORDERS_SHEET_ID`) |
| `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_MONTHLY` | | `0` = không tự động xuất đơn hàng của store này |
| `GOOGLE_PAYPAL_SHEET_ID` | cho Xuất PayPal ra Sheets | ID hoặc link của **một Google Sheet riêng cho PayPal** (share quyền Editor cho service account). Xem [Xuất giao dịch PayPal](#xuất-giao-dịch-paypal) |
| `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID` | | Tuỳ chọn: file Sheet PayPal riêng cho store này (ghi đè `GOOGLE_PAYPAL_SHEET_ID`) |
| `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_MONTHLY` | | `0` = không tự động xuất PayPal của store này |
| `SHOPIFY_STORE_<KEY>_PAYPAL_ACCOUNT_SHEET_MONTHLY` | | `0` = không tự động xuất tab của **tài khoản PayPal** mà store này dùng (đặt ở bất kỳ store nào dùng tài khoản đó). Xem [Tài khoản PayPal](#tài-khoản-paypal-toàn-bộ-giao-dịch-của-tài-khoản) |
| `PAYPAL_ACCOUNT_<KEY>_EMAIL` / `_CLIENT_ID` / `_CLIENT_SECRET` | | Một **tài khoản PayPal khai báo riêng, không cần gắn store Shopify**. Xem [Thêm tài khoản PayPal không gắn store](#thêm-tài-khoản-paypal-không-gắn-store) |
| `PAYPAL_ACCOUNT_<KEY>_SANDBOX` / `_SHEET_ID` / `_SHEET_MONTHLY` | | Tuỳ chọn: `1` nếu sandbox / file Sheet riêng cho tài khoản này / `0` = không tự động xuất |
| `GOOGLE_SHEET_MONTH_FORMAT` | | `MM/YY` hoặc `MM/YYYY` cho tab tháng mới (mặc định: theo các tab tháng đang có) |
| `DEMO_STORE` | | `1` = thêm "Demo store" dữ liệu giả (chỉ dùng local, **không** đặt trên Vercel) |

`<KEY>` là tên tuỳ ý (chữ, số, `_`), ví dụ `SOL`. Xem [.env.example](.env.example).

Trên Vercel: Settings → Environment Variables → dán cả khối `.env` → Save → **Redeploy** (biến mới chỉ có hiệu lực sau khi deploy lại).

## Tạo Shopify app cho mỗi store

1. Vào admin của **chính store đó** → Settings → Apps → Develop apps → **Build apps in Dev Dashboard** (app và store phải cùng tổ chức, nếu không sẽ lỗi `shop_not_permitted`).
2. Create app → tạo **Version** với các scope (chỉ cần quyền đọc):
   `read_orders`, `read_all_orders`, `read_customers`, `read_reports`, `read_shopify_payments_accounts`, `read_shopify_payments_payouts`, `read_products`, `read_payment_terms` (2 quyền cuối chỉ dùng cho cột Lineitem compare at price và Payment Terms của file export đơn hàng; thiếu thì các cột đó để trống).
   ⚠️ **Không** thêm `read_shopify_payments` (cần Shopify duyệt → tạo version bị lỗi).
   App URL có thể để `https://shopify.dev/apps/default-app-home`. Release.
3. Installs → Install app → chọn store.
4. Đổi scope sau này = release version mới **và** duyệt lại trên store.

Trang **Connect store** (`/en/connect`) kiểm tra domain + Client ID + secret (không lưu) và tạo sẵn khối biến môi trường để dán vào Vercel. Hai mục tuỳ chọn được kiểm tra cùng lúc: **PayPal** (lấy token) và **Report Key AppLovin** (chỉ hiện khi đăng nhập bằng mật khẩu super admin; gọi thử báo cáo của hôm qua, chỉ đọc; key sai → "AppLovin từ chối key này (403 Authentication Failed)"). Khối biến môi trường có thêm `SHOPIFY_STORE_<KEY>_REPORTING_KEY` khi nhập key. Store đã có biến môi trường thì khối dùng đúng `<KEY>` đang có (vd. `SOL`). Trên local / VPS, key được lưu mã hoá trong `data/stores.json`; lưu lại mà để trống ô Report Key thì key cũ được giữ, muốn xoá thì tick "Xoá Report Key AppLovin đã lưu" ở thẻ Lưu. Danh sách store ở cuối trang có nhãn **AppLovin** cho store đã có key. Đăng nhập bằng mật khẩu thường thì trang này không có gì về AppLovin (không ô, không nhãn, không hướng dẫn) và lưu lại store không đụng tới key đã lưu.

Trang chủ (**Tất cả cửa hàng**), menu chọn store trên thanh trên cùng và hộp thoại **Xuất tất cả cửa hàng** nhóm các store theo **email đăng nhập Shopify của chủ store** — khai báo bằng `SHOPIFY_STORE_<KEY>_LOGIN_EMAIL` (hoặc ô "Email đăng nhập Shopify của chủ cửa hàng" ở trang Kết nối cửa hàng). App không tự lấy email này từ Shopify (ở mọi gói): Shopify chỉ cho app đọc chủ tài khoản (`shop.accountOwner`, cần scope `read_users`) ở store gói **Plus / Advanced**, các store hiện tại đều không đọc được; "Store email" trong Settings → General là email liên hệ, không phải email login, nên không dùng. Nhóm xếp theo email; store chưa khai báo nằm cuối, nhóm "Chưa khai báo email đăng nhập". Chưa store nào khai báo thì không hiện nhóm.

Email tài khoản **PayPal** nhận tiền / payout của store thường khác email login, nên khai báo riêng bằng `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL` (hoặc ô "Email tài khoản PayPal" trong mục PayPal ở trang Connect). Email này hiện dưới tên store ở trang chủ, cạnh tiêu đề "Tài khoản PayPal" ở trang PayPal và trong danh sách store ở trang Connect; không dùng để nhóm store.

## Export to Google Sheets

Nút **Export to Sheets** ở trang Order transactions ghi giao dịch vào một tab của Google Sheet (cùng các lựa chọn phạm vi như Export CSV: trang hiện tại / tất cả / theo bộ lọc / theo khoảng ngày):

- **Xuất tất cả cửa hàng** (cạnh Xuất ra Sheets): chọn tháng → danh sách mọi store đang kết nối (tab đích `<tên store> MM/YY`, "tab mới" nếu chưa có, hoặc lý do không xuất được: chưa sẵn sàng, chưa bật Shopify Payments, tháng chưa tới…) → tick store (hoặc tick ô của cả nhóm email đăng nhập) → Xuất. Các store chạy song song, mỗi store hiện tiến độ và kết quả riêng; tab thiếu thì tự tạo. Huỷ = dừng các store còn đang đọc Shopify (không tạo / ghi tab).
- **Bộ lọc Tháng** (cạnh bộ lọc ngày): chọn 1 tháng → danh sách, Xuất file và Xuất ra Sheets đều theo tháng đó; hai hộp thoại tự chọn "N mục khớp với bộ lọc", Xuất ra Sheets tự chọn tab của tháng (vd. `SOL Footwear 10/26`, chưa có thì tạo). "Tháng trước" / "Từ đầu tháng" trong bộ lọc ngày cũng tính là chọn tháng.
- **Chọn tab** ngay trong hộp thoại (danh sách tab lấy trực tiếp từ sheet, nhớ lựa chọn cuối cho từng store). Mặc định là tab trùng `LABEL` của store; nếu sheet chưa có tab đó thì app tự tạo.
- Tab trống → ghi 17 cột của file Export CSV Shopify + cột cuối **Transaction ID** (dùng để nhận ra giao dịch đã có).
- Tab đã có dữ liệu → cột được **khớp theo tên ở dòng 1** (không phân biệt hoa/thường), nên có thể đổi thứ tự cột hoặc chèn cột riêng (vd. `Ads fees`): cột riêng **không bao giờ bị ghi** (dòng mới để trống ô đó, dòng cũ giữ nguyên giá trị bạn nhập); cột export mà tab không có thì bỏ qua. Thiếu cột `Transaction ID` → app tự thêm vào sau cột cuối; các dòng chưa có ID (vd. dán từ file CSV Shopify) được nhận ra theo Transaction Date + Type + Order + Amount và điền ID vào. Dòng 1 không có cột nào trùng tên → báo lỗi, không ghi gì.
- Giao dịch **mới** được thêm tiếp xuống dưới dòng cuối có dữ liệu export, cũ trước mới sau. Giao dịch **đã có** (cùng Transaction ID) được cập nhật tại chỗ nếu có thay đổi (Payout Status `pending` → `in_transit` → `paid`, Payout Date, Payout ID…). Bấm nhiều lần không tạo dòng trùng.
- Số tiền (Amount, Fee, Net, Presentment Amount) là số, cộng được bằng `SUM`; các cột còn lại là chữ (không bị Sheets tự đổi thành ngày / công thức).

### Tự động export theo tháng (00:00 UTC mỗi ngày)

- Mỗi store, mỗi tháng một tab: `<LABEL> MM/YY` hoặc `<LABEL> MM/YYYY` (vd. `SOL Footwear 11/26`). Tab đã có (viết kiểu nào cũng nhận) thì ghi vào đó; chưa có thì app tự tạo theo kiểu `MM/YY` (trừ khi các tab tháng trong sheet đa số dùng `MM/YYYY`, hoặc đặt `GOOGLE_SHEET_MONTH_FORMAT`).
- Vercel Cron (`vercel.json`) gọi `/api/cron/sheets` mỗi ngày lúc `0 0 * * *` (UTC). Mỗi lần chạy cập nhật **toàn bộ** giao dịch từ đầu tháng tới hôm nay: thêm giao dịch mới + cập nhật Payout Status. 10 ngày đầu tháng chạy thêm tháng trước (payout của cuối tháng trước về trong mấy ngày này). Tháng tính theo múi giờ của store (giống Shopify admin).
- Cần biến `CRON_SECRET` (chuỗi ngẫu nhiên ≥ 16 ký tự, Sensitive): Vercel tự gửi nó trong header khi gọi cron; thiếu thì endpoint từ chối. Tắt cho 1 store: `SHOPIFY_STORE_<KEY>_SHEET_MONTHLY=0`.
- Gói **Hobby**: cron tối đa 1 lần/ngày và Vercel chạy vào một lúc bất kỳ trong khung 00:00–00:59 UTC. Xem lần chạy: Vercel → Project → Settings → Cron Jobs (có nút **Run** để chạy ngay) / Logs (`[cron/sheets]`).
- Chạy tay / điền tháng cũ: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/sheets?store=<store-id>&month=2026-09"` (bỏ `month` = tháng hiện tại; bỏ `store` = mọi store).
- Shopify **không có webhook** cho payout / balance transaction, nên không thể "realtime" thật: muốn cập nhật dày hơn 1 lần/ngày thì gọi cùng URL trên định kỳ (Vercel Pro cho phép cron mỗi phút, hoặc dịch vụ cron ngoài như cron-job.org với header `Authorization`).

Cài đặt (một lần):

1. [console.cloud.google.com](https://console.cloud.google.com) → tạo (hoặc chọn) project → **APIs & Services → Library** → bật **Google Sheets API**.
2. **IAM & Admin → Service Accounts → Create service account** (không cần cấp role) → mở service account → tab **Keys → Add key → Create new key → JSON** → tải file JSON về.
3. Mở Google Sheet → **Share** → thêm email của service account (dạng `ten@project.iam.gserviceaccount.com`, có trong file JSON ở `client_email`) với quyền **Editor**.
4. Biến môi trường: `GOOGLE_SERVICE_ACCOUNT_JSON` = toàn bộ nội dung file JSON (Vercel: đánh dấu Sensitive), `GOOGLE_SHEET_ID` = link sheet. Tên tab mặc định = `SHOPIFY_STORE_<KEY>_LABEL` → đặt tên tab trong sheet giống label (vd. `SOL Footwear`, `Halo Sneaker`), hoặc đặt `SHOPIFY_STORE_<KEY>_SHEET_TAB`. Redeploy.

Trên Vercel dán nguyên nội dung file JSON (nhiều dòng cũng được). Trong `.env.local`, cách chắc chắn nhất là dùng base64 trên một dòng: `node -e "console.log(Buffer.from(require('fs').readFileSync('key.json')).toString('base64'))"` → `GOOGLE_SERVICE_ACCOUNT_JSON=<chuỗi base64>`.

## Tích chọn dòng (như Shopify)

Danh sách **Đơn hàng**, **Giao dịch** (Order transactions), **PayPal** và **Tài khoản PayPal** (super admin) có ô tích ở mỗi dòng, giống Shopify admin:

- Ô tích trên tiêu đề bảng = chọn cả trang đang xem (hiện dấu "–" khi trang này mới chọn một phần; bấm lúc trang này đang có dòng được chọn thì bỏ chọn các dòng **của trang này**, các trang khác giữ nguyên; sau "Chọn tất cả N …" thì bỏ chọn hết). **Shift + bấm** chọn / bỏ cả đoạn từ dòng bấm trước tới dòng này (trong cùng một trang).
- **Chọn được qua nhiều trang**: chọn 50 đơn ở trang 1, sang trang 2 chọn thêm 10 → **"Đã chọn 60"**; quay lại trang 1 vẫn thấy 50 đơn đã tích.
- Khi có dòng được chọn (ở bất kỳ trang nào), thanh **"Đã chọn N ⌄"** phủ lên hàng tiêu đề (N = tổng mọi trang): menu Chọn tất cả trên trang này / **Chọn tất cả N đơn hàng** (mọi dòng khớp bộ lọc, ở mọi trang) / Bỏ chọn tất cả, cùng hai nút **Xuất file** và **Xuất ra Sheets** (trên điện thoại ghi "Sheets").
- Hai hộp thoại xuất (mở từ thanh này hoặc từ nút trên đầu trang) có thêm lựa chọn **"Đã chọn: N đơn / giao dịch"** và tự chọn nó khi đang có dòng được tích: file CSV / tab Sheets chỉ có đúng các dòng đó (Sheets: chỉ thêm / cập nhật các dòng đó, các dòng khác trong tab giữ nguyên). Sau "Chọn tất cả N …" hộp thoại tự chọn "N … khớp với bộ lọc" (hoặc "Tất cả" khi không có bộ lọc).
- Sang trang khác (Trước / Sau, nút Back của trình duyệt), Làm mới (Refresh) và mở một đơn rồi bấm Back đều **giữ** lựa chọn. Như Shopify, đổi bộ lọc, tab, sắp xếp, khoảng ngày hay store là một danh sách khác nên bỏ chọn hết (quay lại danh sách cũ cũng không còn); tải lại cả trang (F5) cũng mất lựa chọn.
- Đơn được lấy đúng theo ID (kể cả khi đơn không còn khớp bộ lọc lúc xuất), theo thứ tự đang sắp xếp trên danh sách (dù tích theo thứ tự nào, ở trang nào); giao dịch Shopify Payments lấy theo ID rồi xếp theo ngày như danh sách; giao dịch PayPal lấy trong khoảng ngày đang xem. **Mỗi lần xuất tối đa 500 dòng đã chọn** (10 trang): chọn nhiều hơn thì lựa chọn "Đã chọn" trong hộp thoại bị khoá kèm lời giải thích — dùng "Chọn tất cả N …" hoặc "theo khoảng ngày". (CSV "Đã chọn" gửi danh sách ID bằng POST vì 500 ID quá dài cho URL.) Trang chủ, Khoản thanh toán, Phân tích, Báo cáo AppLovin không có nút xuất theo dòng nên không có ô tích.

## Xuất đơn hàng (Orders)

Trang **Đơn hàng** có các nút giống trang Order transactions:

- **Bộ lọc Tháng** (cạnh bộ lọc ngày): chọn 1 tháng → danh sách và cả 3 nút xuất đều theo tháng đó.
- **Xuất file**: CSV **đúng định dạng "Export orders" của Shopify** (79 cột, mỗi sản phẩm 1 dòng; **mọi dòng của đơn đều lặp lại đủ thông tin đơn** — Paid at, trạng thái, Subtotal … Total, Discount Amount, địa chỉ, thanh toán, Id… — thay vì chỉ ở dòng đầu như file Shopify). Phạm vi: trang hiện tại / tất cả đơn / các đơn đã tích chọn ([Tích chọn dòng](#tích-chọn-dòng-như-shopify)) / các đơn khớp bộ lọc (kể cả tab Chưa giao, Chưa thanh toán…) / theo khoảng ngày (ngày tạo đơn, múi giờ store). Định dạng "CSV thuần" giống file Shopify (trừ phần điền đầy) (không BOM, xuống dòng LF); "CSV cho Excel" thêm BOM + CRLF.
  - Đã so từng ô với file export thật của Shopify cho cùng các đơn: trùng hết, trừ **Paid at** (của app sớm hơn 1–2 giây: app lấy giờ capture/sale, Shopify lấy giờ cập nhật đơn), **Lineitem compare at price** của đơn thuộc market khác (app lấy giá so sánh gốc của variant) và vài cột POS (Employee, Location, Device ID, Receipt Number — để trống).
- **Xuất ra Sheets**: ghi đơn vào một tab của file Sheet đơn hàng (`GOOGLE_ORDERS_SHEET_ID`), cùng bố cục với file CSV + cột cuối `Lineitem ID` để xuất lại không bị trùng: dòng đã có được cập nhật (thanh toán, giao hàng, hoàn tiền…), đơn mới thêm xuống dưới, cột bạn tự thêm giữ nguyên (cách khớp cột như [Export to Google Sheets](#export-to-google-sheets)). Số tiền / số lượng là số (cộng được bằng `SUM`; vì mọi dòng đều có Total / Subtotal của đơn, muốn cộng tổng đơn thì lọc trùng theo Name hoặc Id trước, nếu không đơn nhiều sản phẩm bị cộng nhiều lần).
- **Xuất tất cả cửa hàng**: chọn tháng + chọn store (nhóm theo email đăng nhập) → mỗi store ghi vào tab `<tên store> MM/YY` trong file Sheet đơn hàng, chưa có thì tự tạo.
- Trên điện thoại (và máy tính bảng đang mở thanh bên), hai nút Google Sheets (**Xuất ra Sheets**, **Xuất tất cả cửa hàng**) gộp vào một nút **Sheets ⌄** có menu chữ; màn hình rộng vẫn là hai nút riêng. Giống ở trang Order transactions, PayPal và Tài khoản PayPal.
- **Tự động mỗi ngày 00:00 UTC**: `/api/cron/orders-sheets` (Vercel Cron, cùng `CRON_SECRET`) cập nhật đơn của tháng hiện tại (10 ngày đầu tháng chạy thêm tháng trước) vào tab `<tên store> MM/YY`. Tắt cho 1 store: `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_MONTHLY=0`. Chạy tay / điền tháng cũ: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/orders-sheets?store=<store-id>&month=2026-10"`.

Lưu ý:

- Đơn hàng dùng **file Google Sheet riêng** vì rất nhiều ô: một store ~5.500 đơn/tháng ≈ 14.000 dòng × 80 cột ≈ 1,1 triệu ô/tháng, mà mỗi file Google Sheet tối đa 10 triệu ô. Khi file gần đầy, tạo file mới và đổi `GOOGLE_ORDERS_SHEET_ID` (hoặc đặt `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_ID` cho store lớn). Nếu để `GOOGLE_ORDERS_SHEET_ID` trùng `GOOGLE_SHEET_ID`, tab đơn hàng tự đặt tên `<tên store> Orders MM/YY` để không đè tab giao dịch.
- Chưa có quyền `read_all_orders` thì Shopify chỉ trả đơn **60 ngày gần nhất**: tháng cũ hơn sẽ thiếu đơn (hộp thoại Xuất tất cả cửa hàng có ghi chú).
- Cài đặt: tạo một Google Sheet mới → Share cho email service account quyền **Editor** → đặt `GOOGLE_ORDERS_SHEET_ID` = link sheet → redeploy.

## Xuất giao dịch PayPal

Trang **PayPal** (store có `PAYPAL_CLIENT_ID` / `_SECRET`) có 3 nút giống trang Order transactions. Cột giống bảng trên web: `Date, Event, Event code, Status, Name, Invoice ID, Shopify order, Currency, Gross, Fee, Net, Transaction ID` (nhãn Event / Status luôn tiếng Anh như file của Shopify; ngày giờ theo múi giờ store; `Shopify order` = đơn có payment ID trùng Invoice ID của PayPal).

- **Xuất file**: CSV. Phạm vi: trang hiện tại / toàn bộ giao dịch trong khoảng ngày đang chọn / các giao dịch đã tích chọn / các giao dịch khớp bộ lọc Sự kiện / theo khoảng ngày. Đọc thẳng từ PayPal (không dùng cache 15 phút của trang, trừ "trang hiện tại" và "đã chọn").
- **Xuất ra Sheets**: ghi vào file Sheet PayPal riêng (`GOOGLE_PAYPAL_SHEET_ID`), tab mặc định `<tên store> PayPal`; cột cuối `Transaction ID` là khoá nên xuất lại không trùng: giao dịch đã có được cập nhật (vd. Đang chờ → Hoàn tất), giao dịch mới thêm xuống dưới. Gross / Fee / Net là số.
- **Xuất tất cả cửa hàng**: chọn tháng + store → tab `<tên store> PayPal MM/YY`. Store chưa có API PayPal hiện "Cửa hàng này chưa có thông tin API PayPal".
- **Tự động mỗi ngày 00:00 UTC**: `/api/cron/paypal-sheets` (cùng `CRON_SECRET`), cập nhật cả tháng hiện tại (10 ngày đầu tháng chạy thêm tháng trước). Tắt cho 1 store: `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_MONTHLY=0`; file riêng cho 1 store: `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID`. Chạy tay: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/paypal-sheets?store=<store-id>&month=2026-10"`.
- PayPal cập nhật giao dịch chậm tối đa ~3 giờ, nên giao dịch cuối ngày sẽ vào ở lần chạy hôm sau. Chưa có `read_all_orders` thì cột `Shopify order` chỉ tìm được đơn 60 ngày gần nhất; khi xuất lại tháng cũ, tên đơn đã ghi trước đó được giữ nguyên.
- Cài đặt: tạo Google Sheet mới → Share cho email service account quyền **Editor** → đặt `GOOGLE_PAYPAL_SHEET_ID` = link sheet → redeploy.

### Một tài khoản PayPal cho nhiều store

- Các store có **cùng `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL`** (hoặc cùng `PAYPAL_CLIENT_ID`) được coi là dùng chung một tài khoản PayPal. Chỉ cần 1 store trong nhóm có `PAYPAL_CLIENT_ID` / `_SECRET`; các store còn lại dùng chung thông tin đó.
- Giao dịch thuộc store nào: Shopify gửi **payment ID của đơn** làm **Invoice ID** bên PayPal, nên giao dịch (thanh toán, phí, hoàn tiền, tạm giữ / giải phóng) thuộc store có đơn PayPal (cổng `paypal` hoặc `Credit & Debit Card by PayPal`) mang payment ID đó.
- Trang PayPal của mỗi store chỉ hiện giao dịch của store đó; nút **Xem toàn bộ tài khoản PayPal** mở trang [Tài khoản PayPal](#tài-khoản-paypal-toàn-bộ-giao-dịch-của-tài-khoản) (mọi giao dịch, kể cả rút tiền về ngân hàng, đổi ngoại tệ và các khoản không thuộc store nào; link cũ `?view=account` tự chuyển sang trang này). (Các thẻ Số dư PayPal, Tiền theo từng store và Hoạt động theo loại đang được ẩn theo yêu cầu; code vẫn giữ trong `account-section.tsx`.)
- Xuất file / Xuất ra Sheets / Xuất tất cả cửa hàng / cron của trang PayPal: mỗi store chỉ ghi giao dịch của nó. Toàn bộ tài khoản thì xuất ở trang Tài khoản PayPal (dưới đây).
- Chưa có `read_all_orders` thì chỉ khớp được đơn 60 ngày gần nhất: giao dịch của đơn cũ hơn sẽ không hiện ở store nào.

### Tài khoản PayPal (toàn bộ giao dịch của tài khoản)

Mục **Tài khoản PayPal** nằm dưới **PayPal** trong menu của store (chỉ hiện khi store có API PayPal và khi đăng nhập bằng [mật khẩu super admin](#mật-khẩu-super-admin-mục-tài-khoản-paypal)). Trang này hiện **mọi giao dịch làm thay đổi số dư** của cả tài khoản PayPal mà store dùng — thanh toán, phí, hoàn tiền, tạm giữ / giải phóng, khiếu nại, rút tiền về ngân hàng, đổi ngoại tệ — không lọc theo store. Mọi store dùng chung tài khoản đều thấy cùng một trang.

- **Số dư các tài khoản PayPal** (thẻ trên cùng): số dư hiện tại của **mọi** tài khoản PayPal — của các store và các tài khoản khai báo riêng (`PAYPAL_ACCOUNT_<KEY>_*`) — mỗi tài khoản 1 dòng (Khả dụng / Đang bị giữ / Tổng, mỗi loại tiền 1 dòng), và **tổng của tất cả tài khoản** theo từng loại tiền (không quy đổi). Lấy từ API Balances của PayPal, nên số liệu chậm so với thực tế tối đa vài giờ (thẻ ghi rõ "tính đến" giờ UTC); app lưu tạm 15 phút, nút Làm mới lấy lại ngay. Tài khoản sandbox hoặc không đọc được số dư vẫn hiện trong bảng nhưng không cộng vào tổng.
- **Tiền đang bị giữ — khi nào được giải phóng** (thẻ thứ hai): với mỗi tài khoản đang bị giữ tiền, chia số tiền bị giữ thành *Trong 7 ngày tới* (gồm cả khoản đã quá ngày ước tính) / *8–30 ngày tới* / *Sau 30 ngày* / *Không có ngày*, kèm ngày giải phóng cuối và nút *Xem theo từng ngày*.
  - API PayPal **không trả về ngày giải phóng**, nên ngày là **ước tính**: mỗi khoản giữ dự phòng (`T2103`) gắn với một giao dịch, và PayPal giải phóng nó (`T2104`) sau một khoảng gần như cố định của từng tài khoản (vd. ~60 hoặc ~45 ngày). App học khoảng này từ các lần giải phóng trong 120 ngày gần nhất (trung vị, bỏ các lần giải phóng sớm do hoàn tiền / khiếu nại) rồi cộng vào ngày bị giữ.
  - *Không có ngày*: tiền giữ không gắn với giao dịch nào (dự phòng cố định / tối thiểu, thường là số tròn như 50.000 US$) và phần bị giữ mà giao dịch không giải thích được. Chỉ PayPal biết khi nào giải phóng phần này.
  - Cần app PayPal có quyền **Transaction search** (như trang giao dịch). Chỉ đọc các tài khoản đang có tiền bị giữ. Ước tính này được lưu tạm **3 giờ** (bỏ hẳn sau 24 giờ) vì nó đọc nhiều tháng giao dịch; nút Làm mới của trang này lấy lại ngay.
- Cột (bảng trên web, CSV và Sheets): `Date, Event, Event code, Status, Store, Shopify order, Name, Invoice ID, Currency, Gross, Fee, Net, Balance, Transaction ID`.
  - `Store`: store có đơn mang payment ID trùng Invoice ID (cách khớp như trên); để trống với rút tiền, đổi ngoại tệ và khoản không thuộc store nào đã kết nối.
  - `Balance`: số dư **khả dụng** của tài khoản ngay sau giao dịch, lấy nguyên từ PayPal (`available_balance`).
- Ngày giờ của mọi tài khoản PayPal theo **giờ UTC** (trên trang, file CSV và Sheets), để store nào xuất cũng ra cùng một dữ liệu. Tháng cũng tính theo UTC.
- **Xuất ra Sheets**: ghi vào file `GOOGLE_PAYPAL_SHEET_ID`, **mỗi tài khoản PayPal 1 tab, tên tab = email PayPal** (vd. `pmduc.pmd@gmail.com`), không chia theo tháng: các tháng được ghi dồn vào cùng tab, khoá là `Transaction ID` nên xuất lại không trùng. Tab luôn giữ thứ tự theo ngày: xuất bù một tháng cũ sau tháng mới thì app tự sắp lại các dòng theo cột Date (cả dòng di chuyển, cột bạn tự thêm đi theo dòng). Email lấy từ `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL`; tài khoản chưa khai báo email thì tab tên `<tên store> PayPal account`. Store / Shopify order / Balance đã ghi được giữ lại nếu lần xuất sau không tìm thấy.
- **Xuất tất cả tài khoản**: chọn tháng + tài khoản → giao dịch của tháng đó vào tab của từng tài khoản. Danh sách gồm tài khoản PayPal của các store **và** các tài khoản khai báo riêng (`PAYPAL_ACCOUNT_<KEY>_*`). Tài khoản dùng chung cho nhiều store chỉ xuất 1 lần.
- **Tự động mỗi ngày ~01:00 UTC**: `/api/cron/paypal-account-sheets` (cùng `CRON_SECRET`), cập nhật tháng hiện tại (10 ngày đầu tháng chạy thêm tháng trước), mỗi tài khoản 1 lần. Tắt: `PAYPAL_ACCOUNT_<KEY>_SHEET_MONTHLY=0` hoặc `SHOPIFY_STORE_<KEY>_PAYPAL_ACCOUNT_SHEET_MONTHLY=0`. Chạy tay (`store` = id của tài khoản, vd. `pp.minh`, hoặc id của một store dùng tài khoản đó): `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/paypal-account-sheets?store=<id>&month=2026-10"`.
- **Xuất file**: CSV cùng các cột, phạm vi như trang PayPal.

#### Thêm tài khoản PayPal không gắn store

Tài khoản PayPal không cần gắn với store Shopify nào: khai báo thẳng bằng biến môi trường (Vercel → Settings → Environment Variables, Secret đặt **Sensitive**) rồi redeploy. `<KEY>` là tên tuỳ đặt (chữ in hoa / số / `_`), mỗi tài khoản một `<KEY>`:

```
PAYPAL_ACCOUNT_MINH_EMAIL=pminhduc.pmd@gmail.com
PAYPAL_ACCOUNT_MINH_CLIENT_ID=…
PAYPAL_ACCOUNT_MINH_CLIENT_SECRET=…
# PAYPAL_ACCOUNT_MINH_SANDBOX=1
# PAYPAL_ACCOUNT_MINH_SHEET_MONTHLY=0
```

- Viết kiểu store cũng được: `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL` / `_PAYPAL_CLIENT_ID` / `_PAYPAL_CLIENT_SECRET` (+ `_PAYPAL_SANDBOX`, `_PAYPAL_SHEET_ID`, `_PAYPAL_ACCOUNT_SHEET_MONTHLY=0`) **không có** `SHOPIFY_STORE_<KEY>_DOMAIN` thì được hiểu là tài khoản PayPal không gắn store (thiếu `_DOMAIN` thì không phải store Shopify). Có `_DOMAIN` thì vẫn là PayPal của store đó như cũ. Trùng `<KEY>` / email / Client ID với một `PAYPAL_ACCOUNT_…` thì `PAYPAL_ACCOUNT_…` được dùng.
- Client ID / Secret lấy từ một PayPal REST app (Live) của chính tài khoản đó, bật **Transaction search** và **Customer disputes** (để xem khiếu nại đang mở; xem hướng dẫn ở trang PayPal của store chưa có API).
- Tài khoản hiện trong **Xuất tất cả tài khoản** (nút ở trang Tài khoản PayPal của bất kỳ store nào) với tab tên đúng bằng email, được cron ghi mỗi ngày, và có trong thẻ **Số dư các tài khoản PayPal**. Không có trang xem giao dịch riêng.
- Store nào có `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL` trùng email này, hoặc có `PAYPAL_CLIENT_ID` trùng Client ID của tài khoản (kể cả khi khai báo email khác — một tài khoản PayPal có thể có nhiều email), **tự nối vào tài khoản**: dùng Client ID / Secret của tài khoản (store không cần khai báo riêng), giao dịch của store hiện ở cột Store, và store có trang PayPal / Tài khoản PayPal như bình thường.
- Tab của tài khoản nằm trong `PAYPAL_ACCOUNT_<KEY>_SHEET_ID` nếu có, không thì `GOOGLE_PAYPAL_SHEET_ID` (`SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID` của store nối vào không áp dụng cho tab tài khoản).
- Email sai định dạng, thiếu Client ID / Secret, hoặc trùng email / Client ID với tài khoản khác thì tài khoản bị bỏ qua (log ghi tên biến, không ghi giá trị).

## Các trang

Chung cho mọi trang có nút **Làm mới**: dòng dưới tiêu đề ghi dữ liệu đang xem đã được đọc từ Shopify / PayPal bao lâu ("Cập nhật 3 phút trước", bấm để xem giờ chính xác và múi giờ); bấm Làm mới xong dòng này thành "vừa xong". Ngày giờ trên trang của một cửa hàng theo **múi giờ của cửa hàng** (không phải đồng hồ máy bạn), ghi cạnh bộ chọn ngày hoặc dưới tiêu đề: "Giờ cửa hàng: GMT−8 · Los Angeles".

### Trang chủ (Tất cả cửa hàng)

- Mặc định **Hôm nay** so với kỳ trước (kỳ chạy tới hôm nay được so tới cùng giờ của kỳ trước). Mỗi cửa hàng một dòng, nhóm theo email đăng nhập; dòng nào có số liệu trước thì hiện trước, cửa hàng chậm không giữ các dòng khác. Mỗi dòng ghi múi giờ của cửa hàng (vd. `GMT−8`): "Hôm nay" là ngày theo giờ của từng cửa hàng.
- Dải **Tất cả cửa hàng** trên bảng: tổng doanh số và giá trị đơn trung bình theo từng loại tiền (không quy đổi), tổng số đơn, phiên và tỷ lệ chuyển đổi của mọi cửa hàng, kèm thay đổi so với kỳ so sánh. Dải chỉ chờ các cửa hàng tối đa **4 giây**: cửa hàng trả lời chậm hơn không được cộng và con số có dấu `*` (bấm để xem lý do). Chip "N cửa hàng chưa sẵn sàng" nhảy tới dòng của cửa hàng đó (ở đó có cách khắc phục).
- Cột **Cần xử lý** của mỗi dòng (tổng của cả cột nằm trong dải Tất cả cửa hàng), mỗi chip mở đúng danh sách đơn ở trang Đơn hàng:
  - số **tranh chấp** (chargeback) đang chờ phản hồi / đang xem xét → tab Tranh chấp;
  - số **đơn chậm giao**: đã thanh toán mà chưa giao từ 3 ngày trở lên (cùng định nghĩa với dòng cảnh báo ở tab Chưa xử lý) → các đơn đó, cũ nhất trước;
  - **tỷ lệ tranh chấp 90 ngày** (60 ngày nếu chưa có `read_all_orders`) — cùng con số với trang Phân tích: vàng từ 0,5 %, đỏ từ 1 %.
- **Sắp xếp theo** (hoặc bấm tiêu đề cột chỉ số): `?sort=sales|orders|aov|sessions|cr&dir=asc|desc` xếp hạng mọi cửa hàng thành một danh sách (chờ đủ mọi cửa hàng rồi mới hiện); mặc định vẫn nhóm theo email và hiện dần. **Ẩn cửa hàng không có đơn**: `?hide=idle`. Cả hai nằm trong URL nên lưu bookmark được.
- Chỉ super admin: thẻ **Tiền Shopify Payments các cửa hàng** dưới bảng.

### Đơn hàng

- Các tab: Tất cả, Chưa xử lý, Chưa thanh toán, **Tranh chấp** (đơn có chargeback cần phản hồi hoặc đang xem xét; tab ghi số đơn, vd. "Tranh chấp (3)"), Đang mở, Đã lưu trữ.
- Đơn có tranh chấp có nhãn ở dòng và ở trang đơn ("Tranh chấp: Cần phản hồi"…); trang đơn có thẻ **Tranh chấp** với nút **Phản hồi trong Shopify admin**. Đầu trang đơn có nút **Mở trong Shopify admin** (app chỉ đọc: giao hàng, hoàn tiền, trả lời chargeback đều làm trong Shopify).
- **Hạn phản hồi** của tranh chấp đang *Cần phản hồi* (ngày Shopify tự động phản hồi, như banner "will be challenged automatically on …" trong Shopify admin):
  - mỗi dòng có nhãn "Hạn 17 thg 12" (đỏ khi còn ≤ 2 ngày, vàng trong tuần, xám nếu xa hơn); thẻ Tranh chấp ở trang đơn ghi đủ ngày giờ và số ngày còn lại;
  - bộ lọc **Hạn phản hồi**: Hôm nay, Ngày mai, 3 / 7 / 14 ngày tới (kèm số tranh chấp của cả cửa hàng) hoặc **Tuỳ chỉnh** để chọn một ngày / khoảng ngày trên lịch. Là một ô riêng ở tab Tranh chấp, ở các tab khác nằm trong **+ Thêm bộ lọc**. Ngày theo giờ cửa hàng; đơn đang xem xét (đã gửi phản hồi) không tính;
  - Xuất file / Xuất ra Sheets với "Trang hiện tại" hoặc "N đơn khớp với bộ lọc" ra đúng các đơn đó. Không đọc được hạn (thiếu quyền, Shopify lỗi) thì danh sách báo lỗi và xuất file bị từ chối, không bao giờ ra toàn bộ đơn.
  - **Sắp xếp theo Hạn phản hồi** (mặc định ở tab Tranh chấp và khi đang lọc theo Hạn phản hồi): hạn gần nhất trước, đổi được thành "Xa nhất trước" trong menu Sắp xếp. Đơn **Đang xem xét** (đã phản hồi, không còn hạn) luôn xếp cuối, đơn mới trước. Shopify không sắp được theo hạn nên app tự xếp: đọc mã mọi đơn khớp bộ lọc (tối đa 1.000), xếp theo hạn rồi chia trang 50 đơn theo số trang (`?p=2`). Xuất file "Trang hiện tại" và "Đã chọn" ra đúng thứ tự đó.
- Tab **Chưa xử lý**: mỗi đơn có số ngày đã chờ; dòng cảnh báo "N đơn đã thanh toán chưa xử lý quá 3 ngày" mở đúng các đơn đó, cũ nhất trước.
- Thanh lọc: Tháng, khoảng ngày, Trạng thái thanh toán, Trạng thái xử lý và Trạng thái luôn hiện; Phương thức giao hàng, Trạng thái trả hàng, Kênh bán hàng, Mức độ rủi ro và Gắn thẻ nằm trong **+ Thêm bộ lọc** cho tới khi dùng.
- Cuối danh sách: "51–100 / 5.676 đơn hàng"; số trang nằm trong URL (`?p=`), nên quay lại từ trang đơn vẫn đúng trang.
- Quyền `read_shopify_payments_disputes` (hoặc `write_`, mọi store đang nối đều có từ 2026-12-07): có thì thẻ Tranh chấp ghi thêm loại (chargeback / inquiry), và có hạn phản hồi + bộ lọc Hạn phản hồi. Thiếu nó thì không có hạn, bộ lọc bị ẩn; mọi thứ khác vẫn chạy (số tranh chấp lấy từ tìm kiếm đơn).

### Phân tích

- Hàng **Tỷ lệ tranh chấp 90 ngày** dưới các ô KPI: số đơn có chargeback (đang mở, thắng hoặc thua) trên tổng số đơn tạo trong 90 ngày qua (60 ngày nếu chưa có `read_all_orders`), không phụ thuộc khoảng ngày đang chọn. Vàng từ 0,5 %, đỏ từ 1 %.
- Mỗi cửa hàng chạy tối đa 3 truy vấn ShopifyQL cùng lúc (các ô KPI trước). Thẻ nào vẫn không tải được thì hiện "—", và một thông báo phía trên giải thích lý do kèm nút **Thử lại**.
- Khoảng ngày tuỳ chỉnh tối đa 3 năm; dài hơn thì trang rút gọn và ghi rõ ("Tối đa 3 năm – đã rút gọn từ …").
- Khoảng ngày có hôm nay được lưu tạm 5 phút, các khoảng khác 15 phút.
- **Tổng doanh số theo sản phẩm**: 8 sản phẩm đầu + "Khác".

### Báo cáo AppLovin

Mục **Báo cáo AppLovin** nằm ngay dưới **Phân tích** trên thanh bên, **chỉ hiện ở store có Report Key AppLovin** (`SHOPIFY_STORE_<KEY>_REPORTING_KEY`, hoặc ô Report Key AppLovin ở trang Kết nối cửa hàng; hiện tại chỉ SOL có). **Chỉ super admin** (đăng nhập bằng [mật khẩu super admin](#mật-khẩu-super-admin-mục-tài-khoản-paypal)) mới thấy: đăng nhập bằng `APP_PASSWORD` thì không có mục này trên thanh bên, gõ thẳng URL `/s/<store>/applovin` thì chuyển về trang Phân tích, CSV và danh sách giá trị bộ lọc trả 404. Mở thẳng URL `/s/<store>/applovin` của store chưa có key → trang hướng dẫn lấy key. Bố cục giống trang **Reporting** của AppLovin: bộ chọn ngày, Save report / Share, thẻ **Customize filters**, rồi bảng kết quả với thanh công cụ.

- **Giờ UTC**: ngày, giờ và "Hôm nay" tính theo **UTC** như dashboard AppLovin, không theo múi giờ của store. Tiền là **USD** như AppLovin trả về (không quy đổi).
- **Khoảng ngày**: Today, Yesterday, This week (bắt đầu thứ Hai), Last week, This month, Last month, Last 7 days, Last 30 days (hai mục này **không** tính hôm nay, giống AppLovin), Year to date, hoặc tự chọn. Mặc định **Today**.
- **Real time / Cohort** (thanh công cụ của bảng):
  - **Real time** (mặc định): lượt mua tính vào **ngày nó xảy ra**. Dùng để xem chi tiêu thực tế; số của một ngày đã qua gần như không đổi.
  - **Cohort**: lượt mua tính về **ngày quảng cáo được hiển thị**. Dùng để đánh giá hiệu quả chi tiêu của từng ngày; D7 của các ngày gần đây còn tăng tiếp tới 8 ngày sau. Impressions và Spend cũng lệch nhẹ so với Real time.
- **Attribution reporting**: **Clicks and views** (mặc định: tính cả lượt mua trong 1 ngày sau khi *xem* quảng cáo) hoặc **Clicks** (chỉ sau khi click). Impressions, Clicks và Spend giống nhau ở hai chế độ; chỉ số mua hàng ở Clicks luôn ≤ Clicks and views. Đổi chế độ không ảnh hưởng tới cách AppLovin tối ưu hay tính tiền quảng cáo.
- **Customize filters** (giống AppLovin: chọn xong bấm **▶ Run** — giao diện tiếng Việt ghi **Chạy** — mới áp dụng; **Clear** (**Xoá**) đưa về mặc định). Thẻ này **thu gọn sẵn** khi mở trang và tự thu gọn lại sau khi bấm Run; dòng tiêu đề vẫn ghi đang nhóm theo gì và có bao nhiêu bộ lọc, bấm vào để mở. **Mặc định nhóm theo Date range + Campaign** (URL không có `group` = `group=date,campaign`). Mỗi dòng có ô **Group by** (tách bảng theo cột đó) và **Filter by**:
  - Date range: nhóm theo day / week (thứ Hai → Chủ nhật, ghi `2026-11-23 - 2026-11-29`) / month.
  - Hour (UTC), Goal type (CPP / ROAS), Day target (Day 0 / Day 7), Audience strategy, Target event, Country / Region: is / is not.
  - Campaign, Creative set: is / is not (chọn từ danh sách) hoặc **contains** (gõ chữ, không phân biệt hoa thường; dấu phẩy = một trong các chữ).
  - Bỏ hết Group by → chỉ còn dòng **Total**.
  - Các nút còn lại (khoảng ngày, Attribution, Columns, Cohort / Real time, sắp xếp khi bấm tiêu đề cột, số dòng mỗi trang 25 / 50 / 100 / 200, chuyển trang) áp dụng ngay.
- **Cột**: mặc định Impressions, Spend, CPM, CPC, D0 purchases, D0 purchase rev, D7 purchase rev, D0 ROAS, D7 ROAS. Nút **Columns** thêm / bớt các cột khác (Clicks, CTR, purchases / revenue / ROAS / CPP theo D0, D1, D3, D7, D14, D28, khách hàng mới NC…, AOV, NV%), mỗi cột có giải thích lấy từ AppLovin. **Tên cột và chỉ số giữ tiếng Anh như AppLovin ở cả hai ngôn ngữ**; phần còn lại của trang theo ngôn ngữ app.
- **Cách tính**: chỉ lấy từ AppLovin các số cộng được (lượt, tiền); mọi tỷ lệ (CPM = Spend / Impressions × 1000, CPC, CTR, ROAS, CPP, AOV, NC%) được **tính lại từ tổng** ở từng dòng và dòng **Total** (không cộng hay lấy trung bình các tỷ lệ). Đã so khớp với số của AppLovin. Riêng **NV%** không tính lại được, nên chỉ hiện ở dòng ứng với đúng một dòng của AppLovin, còn dòng gộp và Total là "—". Dòng mà mọi chỉ số đều bằng 0 bị bỏ.
- **Giới hạn của API AppLovin**:
  - Chỉ có dữ liệu **88 ngày gần nhất** (ngày bắt đầu ≥ hôm nay − 88); dữ liệu **theo giờ** (Hour (UTC)) chỉ có **30 ngày gần nhất**, tính cả hôm nay. Chọn xa hơn thì trang tự dời ngày bắt đầu và ghi rõ; nếu **cả** khoảng ngày nằm ngoài giới hạn (ví dụ Last month theo giờ vào cuối tháng) thì trang báo không có dữ liệu và giải thích, chứ không hiện số của một ngày khác. Link (sắp xếp, trang, Share, ▶ Run) luôn giữ đúng ngày bạn đã chọn.
  - **Cột và bộ lọc bị ẩn**: View product, Add to cart, Initiate checkout và các bộ lọc Is Dynamic Catalog, Bidding strategy, Tracking platform, Destination URL **không có** trong API Reporting mà Report Key đọc được: dashboard AppLovin lấy chúng từ API nội bộ cần đăng nhập. Đã thử khoảng 450 tên cột, tất cả đều bị từ chối. Vì vậy trang ẩn chúng, kèm một dòng ghi chú.
- **Save report**: lưu báo cáo đang xem (ngày, chế độ, bộ lọc, cột, sắp xếp) với một cái tên, **trên trình duyệt đang dùng**, riêng cho từng store. Máy hoặc trình duyệt khác không thấy, và xoá dữ liệu trình duyệt là mất. **Share**: sao chép link của báo cáo đang xem (mọi lựa chọn nằm trong URL); người nhận phải đăng nhập app.
- **Export (biểu tượng tải xuống)**: file CSV gồm **toàn bộ bảng đã lọc** (mọi trang), đúng các cột đang hiện theo thứ tự đang hiện, tiêu đề tiếng Anh như AppLovin, dòng Total ở cuối. Tên file `applovin_report_<store>_<from>_<to>.csv`.
- **Cache và giới hạn gọi API**: khoảng ngày có hôm nay được lưu tạm 1 phút, các khoảng khác 15 phút. Đổi sắp xếp, trang, cột hay nhóm tuần / tháng **không** gọi lại AppLovin. Mỗi Report Key gọi AppLovin cách nhau ít nhất 1 giây (trên mỗi instance); khi bị giới hạn (429) thì thử lại 1 lần sau 3 giây.
- **Bảo mật**: Report Key chỉ nằm trên server, không bao giờ gửi xuống trình duyệt hay ghi log. AppLovin nhận key trong URL, nên app đặt `api_key` ở **cuối** URL và che key (`***`) trong mọi thông báo lỗi. Key chỉ đọc được báo cáo, không sửa được chiến dịch.
- Store demo (`DEMO_STORE=1`) có dữ liệu AppLovin giả và không gọi AppLovin.

### Khoản thanh toán (Shopify Payments)

- Thẻ tóm tắt: **Số dư**, **Khoản thanh toán tiếp theo**, **Đã về ngân hàng** trong khoảng ngày đang chọn, và **Shopify đang tạm giữ ≈** (chỉ hiện khi có): ước tính = tổng `summary.reservedFundsGross` của mọi khoản thanh toán + các dòng tạm giữ chưa vào khoản nào; lưu tạm 15 phút.
- Dòng **Tổng cộng** cuối bảng theo từng loại tiền cho bộ lọc đang chọn (kể cả khi bộ lọc dài nhiều trang), không tính khoản thất bại / đã huỷ.
- Trang một khoản thanh toán: dòng **Khác (phí ngăn chặn tranh chấp…)** cho phần Shopify không chia vào loại nào, để Tổng gộp − Phí = Thực nhận; nút **Mở trong Shopify admin**; mũi tên quay lại giữ bộ lọc và trang của danh sách đã mở nó.
- **Giao dịch đơn hàng** chỉ có bộ lọc (loại, trạng thái khoản thanh toán, tháng, khoảng ngày), không có ô tìm kiếm: API của Shopify không tìm giao dịch theo đơn.

### PayPal

- Khoảng ngày và bộ lọc Sự kiện nằm trên thanh lọc của bảng hoạt động (cả trang PayPal và Tài khoản PayPal); bên phải thanh là lúc dữ liệu được đọc và PayPal đã cập nhật tới giờ nào.
- **Khiếu nại đang mở**: trang PayPal của một cửa hàng liệt kê khiếu nại (dispute) PayPal đang mở của cửa hàng đó — chỉ hiện khi có. Trang Tài khoản PayPal (super admin) liệt kê khiếu nại đang mở của mọi tài khoản, xếp theo hạn phản hồi, kèm link tới Trung tâm giải quyết (Resolution Center) của PayPal. Chỉ đọc (`GET /v1/customer/disputes`); cần tick tính năng **Customer disputes** trong từng PayPal REST app (developer.paypal.com → Apps & Credentials → app Live → Features). Chưa tick thì thẻ chỉ hiện một dòng hướng dẫn.
- **Làm mới** ở trang Tài khoản PayPal đọc lại số dư, tiền bị giữ và khiếu nại của mọi tài khoản; ở các trang khác của cửa hàng chỉ đọc lại tài khoản PayPal của cửa hàng đó. Làm mới ở trang chủ không đụng tới PayPal.
- Không đọc được Shopify của cửa hàng (bị khoá, lỗi 403…): trang PayPal vẫn hiện phần PayPal dưới một cảnh báo — không liên kết đơn hàng, ngày giờ theo UTC (múi giờ cửa hàng lấy từ Shopify), không có nút xuất.

## Điều hướng và trang sản phẩm

- **Thanh bên trái** có ở mọi trang (điện thoại: nút ☰ ở góc trái thanh trên). Tab đầu là **Tất cả cửa hàng** (trang chủ), rồi các trang của cửa hàng đang xem: Đơn hàng, Phân tích, **Báo cáo AppLovin** (chỉ super admin, ở store có Report Key AppLovin), Khoản thanh toán, Giao dịch, PayPal, Tài khoản PayPal (chỉ khi đăng nhập bằng mật khẩu super admin). Ở trang không thuộc cửa hàng nào (trang chủ, Kết nối cửa hàng), phần cửa hàng hiện cửa hàng xem gần nhất (nhớ trên trình duyệt đó). **Kết nối cửa hàng** nằm cuối thanh.
- **Ô tìm cửa hàng** ở thanh trên (thay cho nút đổi cửa hàng): gõ một phần tên, domain, email login hoặc email PayPal (không cần dấu); ↑/↓ + Enter hoặc bấm để mở. Ô trống thì liệt kê mọi cửa hàng theo email đăng nhập. Đổi cửa hàng giữ nguyên mục đang xem (đơn hàng → đơn hàng, Tài khoản PayPal → Tài khoản PayPal, Báo cáo AppLovin → Báo cáo AppLovin) và các bộ lọc không phụ thuộc cửa hàng (khoảng ngày, tab xem, bộ lọc trạng thái, sắp xếp; ở Báo cáo AppLovin: khoảng ngày, Real time / Cohort, Attribution, Group by, cột, sắp xếp, số dòng mỗi trang), nhưng không giữ từ khoá tìm kiếm, thẻ (tag), số trang hay giá trị lọc của AppLovin (campaign, creative set… thuộc riêng một tài khoản). Cửa hàng kia chưa có Report Key thì trang AppLovin hiện hướng dẫn lấy key. Đang ở một đơn / khoản thanh toán / sản phẩm thì sang danh sách tương ứng của cửa hàng kia. Phím tắt: `/` hoặc Ctrl/⌘ + K.
- **Trang sản phẩm (chỉ xem)**: bấm tên hoặc ảnh sản phẩm trong đơn hàng → `/s/<store>/products/<id>`: ảnh, mô tả, biến thể (giá, giá so sánh, tồn kho — tối đa 250 biến thể), trạng thái, danh mục / loại / nhà cung cấp / bộ sưu tập / thẻ, SEO. Không sửa được; nút **Mở trong Shopify admin** để sửa. Mũi tên quay lại về đúng đơn hàng (và danh sách đơn với bộ lọc cũ). Không có danh sách sản phẩm trên thanh bên. Cần quyền `read_products` (mọi store đang có); sản phẩm đã xoá thì đơn hàng không có link.

## Chạy local

```bash
npm install
cp .env.example .env.local   # điền APP_PASSWORD, APP_SECRET, store
npm run dev                  # http://localhost:3000
```

Local (không phải Vercel) có thể lưu store ngay trong trang Connect: secret được mã hoá AES-256-GCM bằng `APP_SECRET` vào `data/stores.json` (đã gitignore).

## Bảo mật đăng nhập

- Một mật khẩu chung cho cả nhóm; đăng nhập xong nhận cookie `sa_session` 30 ngày. Cookie được ký bằng khoá tạo từ `APP_SECRET` + hash của `APP_PASSWORD` + `SESSION_VERSION`.
- **Thu hồi quyền truy cập / đăng xuất mọi người**: đổi `APP_PASSWORD` (hoặc tăng `SESSION_VERSION`) rồi **Redeploy** → mọi cookie cũ hết hiệu lực. Nút Đăng xuất chỉ xoá cookie trên trình duyệt đang dùng.
- **Không đổi `APP_SECRET`** trừ khi nó bị lộ. Đổi nó cũng đăng xuất mọi người, nhưng trên local / VPS các store đã lưu trong `data/stores.json` sẽ không giải mã được nữa: app bỏ qua chúng (ghi log `[stores] Skipping …` ở server) → nhập lại store đó trong trang Connect (hoặc xoá `data/stores.json`).
- `APP_PASSWORD` < 12 ký tự hoặc `APP_SECRET` < 32 ký tự → app **từ chối đăng nhập** và mọi cookie (trang login hiện thông báo).
- **Giới hạn số lần thử** (trong action đăng nhập): mỗi IP được sai 5 lần, sau đó khoá 30 giây và nhân đôi sau mỗi lần sai tiếp (tối đa 15 phút); ngoài ra tổng cộng 30 lần sai (mọi IP) → khoá đăng nhập mới cho tất cả (phiên đang đăng nhập không bị ảnh hưởng). Bộ đếm nằm **trong RAM của từng instance**: mất khi restart / deploy, và trên Vercel mỗi instance đếm riêng → chỉ là lớp bảo vệ "best-effort". Lớp bảo vệ thật là **mật khẩu dài, ngẫu nhiên**.
- Tuỳ chọn trên Vercel (bộ đếm dùng chung cho mọi instance): Project → **Firewall** → **Rules** → New rule: *Request Method* = `POST` **và** có *Header* `next-action` → action **Rate Limit** (Fixed window 60 giây, ~20 request, theo IP). Áp dụng cho **mọi path** — Server Action có thể được POST tới bất kỳ trang nào, chặn riêng `/en/login`, `/vi/login` là không đủ. Đừng loại trừ request "có cookie `sa_session`": firewall không kiểm tra được chữ ký, kẻ tấn công chỉ cần gửi cookie giả.
- Tự host sau nginx: đặt `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` để app lấy đúng IP (phần tử cuối). Nếu mở thẳng `next start` ra Internet, client tự đặt được header IP → chỉ còn giới hạn tổng.

### Mật khẩu super admin (mục Tài khoản PayPal)

Dùng cho hai mục: **Tài khoản PayPal** và **Báo cáo AppLovin** (từ 2026-12-01).

- Trang đăng nhập chỉ có một ô mật khẩu, nhận cả hai mật khẩu và trông y hệt nhau, nên người dùng mật khẩu thường không biết có mật khẩu thứ hai.
- Đăng nhập bằng `APP_PASSWORD` → mục **Tài khoản PayPal** không tồn tại: không có trong thanh bên, link "Xem toàn bộ tài khoản PayPal" ở trang PayPal bị ẩn, gõ thẳng URL `/s/<store>/paypal/account` thì chuyển về trang PayPal, các bản xuất của mục này trả 404.
- Đăng nhập bằng `APP_PASSWORD` → mục **Báo cáo AppLovin** cũng không tồn tại: không có trên thanh bên, URL `/s/<store>/applovin` chuyển về trang Phân tích, CSV / danh sách giá trị trả 404, trang Kết nối cửa hàng không có ô Report Key AppLovin.
- Đăng nhập bằng `APP_PASSWORD_SUPERADMIN` → thấy đầy đủ mọi thứ, kể cả mục Tài khoản PayPal và Báo cáo AppLovin. Thêm cookie `sa_superadmin`, thời hạn bằng phiên đăng nhập (30 ngày); Đăng xuất xoá cả hai. Đăng nhập lại bằng mật khẩu thường trên cùng trình duyệt thì trở về quyền thường.
- Cookie ký bằng khoá tạo từ `APP_SECRET` + hash của `APP_PASSWORD_SUPERADMIN` + `SESSION_VERSION`: đổi mật khẩu này (hoặc tăng `SESSION_VERSION`) rồi **Redeploy** → mọi phiên super admin trở thành phiên thường.
- Cron (`/api/...`) không bị ảnh hưởng. Trang **PayPal** của từng store (giao dịch của riêng store) vẫn xem được bằng mật khẩu thường.
- Mật khẩu super admin chưa đặt, ngắn hơn 12 ký tự hoặc trùng `APP_PASSWORD` → không ai thấy hai mục này (server ghi cảnh báo `[auth]` khi đăng nhập nếu đặt sai).

## Kiến trúc nhanh

- `proxy.ts` — chuyển hướng ngôn ngữ (`/en`, `/vi`) + nhớ ngôn ngữ (cookie `lang`) + chặn khi chưa đăng nhập.
- `lib/auth/*` — cookie phiên (`session.ts`), giới hạn số lần đăng nhập (`rate-limit.ts`), kiểm tra `?next=` sau đăng nhập (`next-path.ts`).
- `lib/shopify/client.ts` — token client-credentials (24h, cache trong RAM theo store + credentials), GraphQL Admin API `2026-10`, tự retry khi bị throttle / lỗi mạng.
- `lib/shopify/*.ts` — dữ liệu từng trang, cache bằng `'use cache'` (`cacheLife` trong `next.config.ts`); nút **Refresh** xoá cache của store (`updateTag`) và lấy token mới. Lưu ý: cache mặc định (trong RAM, `next start` / mỗi instance Vercel) **xoá** entry khi quá `revalidate` và request sau phải chờ Shopify — `revalidate` chính là tuổi tối đa của dữ liệu khi chạy production (chỉ `next dev` mới phục vụ dữ liệu cũ tới `expire`).
- `lib/shopify/transactions-export.ts` + `.../payouts/transactions/export/route.ts` — Export CSV 17 cột giống Shopify, stream từng trang 250 dòng.
- `lib/google/sheets.ts` + `lib/shopify/transactions-sheet.ts` + `.../payouts/transactions/sheet/route.ts` — Export to Sheets: service account (JWT, không cần SDK), upsert theo Transaction ID, tiến độ trả về dạng NDJSON.
- `lib/paypal/*` — PayPal Transaction Search + Balances API.
- `lib/applovin/*` — Báo cáo AppLovin (Web Reporting API `GET r.applovin.com/webReport`, chỉ đọc):
  - `client.ts`: gọi API với `api_key` ở cuối URL, không dùng cache option của Next (log dev sẽ in cả URL), che key trong mọi lỗi; hàng đợi mỗi key (≥ 1 giây giữa hai lần gọi), thử lại 1 lần khi 429; mã lỗi cố định (`unauthorized`, `invalid_request`, `rate_limited`, …).
  - `params.ts`: trạng thái trên URL (ngày, chế độ, bộ lọc, cột, sắp xếp, trang), giới hạn 88 / 30 ngày.
  - `columns.ts`: danh mục cột và công thức tỷ lệ.
  - `report.ts`: `'use cache'` (tag `store:<id>`, `applovin:<id>`; key đọc **bên trong** hàm cache, không bao giờ là tham số), gộp tuần / tháng, lọc giờ / Goal type / Target event, sắp xếp, phân trang.
  - `export.ts`: CSV. `demo.ts`: dữ liệu giả của store demo.
  - Trang ở `app/[lang]/(app)/s/[store]/applovin/` (kèm route `values` cho danh sách giá trị của bộ lọc và `export` cho CSV); kiểm tra key ở trang Connect: `app/[lang]/(app)/connect/applovin-check.ts`.
- Trang shell tĩnh hiện ngay, dữ liệu stream vào theo từng khối (`<Suspense>`).
