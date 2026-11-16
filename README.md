# Store Analytics

Dashboard nội bộ cho nhiều store Shopify: danh sách store + so sánh KPI, Orders, Analytics (ShopifyQL), Payouts / Order transactions (Shopify Payments, có Export CSV như Shopify), PayPal. Giao diện EN / VI.

Next.js 16.4 (Cache Components + Partial Prefetching), không cần database: thông tin store nằm trong biến môi trường.

## Biến môi trường

| Biến | Bắt buộc | Ghi chú |
|---|---|---|
| `APP_PASSWORD` | ✅ | Mật khẩu đăng nhập app, **tối thiểu 12 ký tự** — nên là chuỗi ngẫu nhiên dài (cùng lệnh tạo như `APP_SECRET`), không phải tên store + năm. Ngắn hơn → đăng nhập bị tắt. Đổi mật khẩu + redeploy = đăng xuất mọi người. Vercel: đánh dấu **Sensitive** |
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

Trang **Connect store** (`/en/connect`) kiểm tra domain + Client ID + secret (không lưu) và tạo sẵn khối biến môi trường để dán vào Vercel.

Trang chủ (**Tất cả cửa hàng**), menu chọn store trên thanh trên cùng và hộp thoại **Xuất tất cả store** nhóm các store theo **email login Shopify của chủ store** — khai báo bằng `SHOPIFY_STORE_<KEY>_LOGIN_EMAIL` (hoặc ô "Email login" ở trang Connect). App không tự lấy email này từ Shopify (ở mọi gói): Shopify chỉ cho app đọc chủ tài khoản (`shop.accountOwner`, cần scope `read_users`) ở store gói **Plus / Advanced**, các store hiện tại đều không đọc được; "Store email" trong Settings → General là email liên hệ, không phải email login, nên không dùng. Nhóm xếp theo email; store chưa khai báo nằm cuối, nhóm "Chưa khai báo email login". Chưa store nào khai báo thì không hiện nhóm.

Email tài khoản **PayPal** nhận tiền / payout của store thường khác email login, nên khai báo riêng bằng `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL` (hoặc ô "Email tài khoản PayPal" trong mục PayPal ở trang Connect). Email này hiện dưới tên store ở trang chủ, cạnh tiêu đề "Tài khoản PayPal" ở trang PayPal và trong danh sách store ở trang Connect; không dùng để nhóm store.

## Export to Google Sheets

Nút **Export to Sheets** ở trang Order transactions ghi giao dịch vào một tab của Google Sheet (cùng các lựa chọn phạm vi như Export CSV: trang hiện tại / tất cả / theo bộ lọc / theo khoảng ngày):

- **Xuất tất cả store** (cạnh Xuất ra Sheets): chọn tháng → danh sách mọi store đang kết nối (tab đích `<tên store> MM/YY`, "tab mới" nếu chưa có, hoặc lý do không xuất được: chưa sẵn sàng, chưa bật Shopify Payments, tháng chưa tới…) → tick store (hoặc tick ô của cả nhóm email login) → Xuất. Các store chạy song song, mỗi store hiện tiến độ và kết quả riêng; tab thiếu thì tự tạo. Huỷ = dừng các store còn đang đọc Shopify (không tạo / ghi tab).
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

## Xuất đơn hàng (Orders)

Trang **Đơn hàng** có các nút giống trang Order transactions:

- **Bộ lọc Tháng** (cạnh bộ lọc ngày): chọn 1 tháng → danh sách và cả 3 nút xuất đều theo tháng đó.
- **Xuất file**: CSV **đúng định dạng "Export orders" của Shopify** (79 cột, mỗi sản phẩm 1 dòng; thông tin đơn nằm ở dòng đầu của đơn, các dòng sau chỉ có Name, Email, Created at, các cột Lineitem, Vendor, Lineitem discount). Phạm vi: trang hiện tại / tất cả đơn / các đơn khớp bộ lọc (kể cả tab Chưa giao, Chưa thanh toán…) / theo khoảng ngày (ngày tạo đơn, múi giờ store). Định dạng "CSV thuần" giống hệt file Shopify (không BOM, xuống dòng LF); "CSV cho Excel" thêm BOM + CRLF.
  - Đã so từng ô với file export thật của Shopify cho cùng các đơn: trùng hết, trừ **Paid at** (của app sớm hơn 1–2 giây: app lấy giờ capture/sale, Shopify lấy giờ cập nhật đơn), **Lineitem compare at price** của đơn thuộc market khác (app lấy giá so sánh gốc của variant) và vài cột POS (Employee, Location, Device ID, Receipt Number — để trống).
- **Xuất ra Sheets**: ghi đơn vào một tab của file Sheet đơn hàng (`GOOGLE_ORDERS_SHEET_ID`), cùng bố cục với file CSV + cột cuối `Lineitem ID` để xuất lại không bị trùng: dòng đã có được cập nhật (thanh toán, giao hàng, hoàn tiền…), đơn mới thêm xuống dưới, cột bạn tự thêm giữ nguyên (cách khớp cột như [Export to Google Sheets](#export-to-google-sheets)). Số tiền / số lượng là số (cộng được bằng `SUM`; vì thông tin đơn chỉ ở dòng đầu nên cộng cột Total không bị trùng).
- **Xuất tất cả store**: chọn tháng + chọn store (nhóm theo email login) → mỗi store ghi vào tab `<tên store> MM/YY` trong file Sheet đơn hàng, chưa có thì tự tạo.
- **Tự động mỗi ngày 00:00 UTC**: `/api/cron/orders-sheets` (Vercel Cron, cùng `CRON_SECRET`) cập nhật đơn của tháng hiện tại (10 ngày đầu tháng chạy thêm tháng trước) vào tab `<tên store> MM/YY`. Tắt cho 1 store: `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_MONTHLY=0`. Chạy tay / điền tháng cũ: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/orders-sheets?store=<store-id>&month=2026-10"`.

Lưu ý:

- Đơn hàng dùng **file Google Sheet riêng** vì rất nhiều ô: một store ~5.500 đơn/tháng ≈ 14.000 dòng × 80 cột ≈ 1,1 triệu ô/tháng, mà mỗi file Google Sheet tối đa 10 triệu ô. Khi file gần đầy, tạo file mới và đổi `GOOGLE_ORDERS_SHEET_ID` (hoặc đặt `SHOPIFY_STORE_<KEY>_ORDERS_SHEET_ID` cho store lớn). Nếu để `GOOGLE_ORDERS_SHEET_ID` trùng `GOOGLE_SHEET_ID`, tab đơn hàng tự đặt tên `<tên store> Orders MM/YY` để không đè tab giao dịch.
- Chưa có quyền `read_all_orders` thì Shopify chỉ trả đơn **60 ngày gần nhất**: tháng cũ hơn sẽ thiếu đơn (hộp thoại Xuất tất cả store có ghi chú).
- Cài đặt: tạo một Google Sheet mới → Share cho email service account quyền **Editor** → đặt `GOOGLE_ORDERS_SHEET_ID` = link sheet → redeploy.

## Xuất giao dịch PayPal

Trang **PayPal** (store có `PAYPAL_CLIENT_ID` / `_SECRET`) có 3 nút giống trang Order transactions. Cột giống bảng trên web: `Date, Event, Event code, Status, Name, Invoice ID, Shopify order, Currency, Gross, Fee, Net, Transaction ID` (nhãn Event / Status luôn tiếng Anh như file của Shopify; ngày giờ theo múi giờ store; `Shopify order` = đơn có payment ID trùng Invoice ID của PayPal).

- **Xuất file**: CSV. Phạm vi: trang hiện tại / toàn bộ giao dịch trong khoảng ngày đang chọn / các giao dịch khớp bộ lọc Sự kiện / theo khoảng ngày. Đọc thẳng từ PayPal (không dùng cache 15 phút của trang, trừ "trang hiện tại").
- **Xuất ra Sheets**: ghi vào file Sheet PayPal riêng (`GOOGLE_PAYPAL_SHEET_ID`), tab mặc định `<tên store> PayPal`; cột cuối `Transaction ID` là khoá nên xuất lại không trùng: giao dịch đã có được cập nhật (vd. Đang chờ → Hoàn tất), giao dịch mới thêm xuống dưới. Gross / Fee / Net là số.
- **Xuất tất cả store**: chọn tháng + store → tab `<tên store> PayPal MM/YY`. Store chưa có API PayPal hiện "Store này chưa có thông tin API PayPal".
- **Tự động mỗi ngày 00:00 UTC**: `/api/cron/paypal-sheets` (cùng `CRON_SECRET`), cập nhật cả tháng hiện tại (10 ngày đầu tháng chạy thêm tháng trước). Tắt cho 1 store: `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_MONTHLY=0`; file riêng cho 1 store: `SHOPIFY_STORE_<KEY>_PAYPAL_SHEET_ID`. Chạy tay: `curl -H "Authorization: Bearer $CRON_SECRET" "https://<domain>/api/cron/paypal-sheets?store=<store-id>&month=2026-10"`.
- PayPal cập nhật giao dịch chậm tối đa ~3 giờ, nên giao dịch cuối ngày sẽ vào ở lần chạy hôm sau. Chưa có `read_all_orders` thì cột `Shopify order` chỉ tìm được đơn 60 ngày gần nhất; khi xuất lại tháng cũ, tên đơn đã ghi trước đó được giữ nguyên.
- Cài đặt: tạo Google Sheet mới → Share cho email service account quyền **Editor** → đặt `GOOGLE_PAYPAL_SHEET_ID` = link sheet → redeploy.

### Một tài khoản PayPal cho nhiều store

- Các store có **cùng `SHOPIFY_STORE_<KEY>_PAYPAL_EMAIL`** (hoặc cùng `PAYPAL_CLIENT_ID`) được coi là dùng chung một tài khoản PayPal. Chỉ cần 1 store trong nhóm có `PAYPAL_CLIENT_ID` / `_SECRET`; các store còn lại dùng chung thông tin đó.
- Giao dịch thuộc store nào: Shopify gửi **payment ID của đơn** làm **Invoice ID** bên PayPal, nên giao dịch (thanh toán, phí, hoàn tiền, tạm giữ / giải phóng) thuộc store có đơn PayPal (cổng `paypal` hoặc `Credit & Debit Card by PayPal`) mang payment ID đó.
- Trang PayPal của mỗi store chỉ hiện giao dịch của store đó; nút **Xem toàn bộ tài khoản PayPal** (`?view=account`) hiện mọi giao dịch, kể cả rút tiền về ngân hàng, đổi ngoại tệ và các khoản không thuộc store nào. (Các thẻ Số dư PayPal, Tiền theo từng store và Hoạt động theo loại đang được ẩn theo yêu cầu; code vẫn giữ trong `account-section.tsx`.)
- Xuất file / Xuất ra Sheets / Xuất tất cả store / cron: mỗi store chỉ ghi giao dịch của nó (Xuất file ở chế độ "toàn bộ tài khoản" thì xuất hết).
- Chưa có `read_all_orders` thì chỉ khớp được đơn 60 ngày gần nhất: giao dịch của đơn cũ hơn sẽ không hiện ở store nào.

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

## Kiến trúc nhanh

- `proxy.ts` — chuyển hướng ngôn ngữ (`/en`, `/vi`) + nhớ ngôn ngữ (cookie `lang`) + chặn khi chưa đăng nhập.
- `lib/auth/*` — cookie phiên (`session.ts`), giới hạn số lần đăng nhập (`rate-limit.ts`), kiểm tra `?next=` sau đăng nhập (`next-path.ts`).
- `lib/shopify/client.ts` — token client-credentials (24h, cache trong RAM theo store + credentials), GraphQL Admin API `2026-10`, tự retry khi bị throttle / lỗi mạng.
- `lib/shopify/*.ts` — dữ liệu từng trang, cache bằng `'use cache'` (`cacheLife` trong `next.config.ts`); nút **Refresh** xoá cache của store (`updateTag`) và lấy token mới. Lưu ý: cache mặc định (trong RAM, `next start` / mỗi instance Vercel) **xoá** entry khi quá `revalidate` và request sau phải chờ Shopify — `revalidate` chính là tuổi tối đa của dữ liệu khi chạy production (chỉ `next dev` mới phục vụ dữ liệu cũ tới `expire`).
- `lib/shopify/transactions-export.ts` + `.../payouts/transactions/export/route.ts` — Export CSV 17 cột giống Shopify, stream từng trang 250 dòng.
- `lib/google/sheets.ts` + `lib/shopify/transactions-sheet.ts` + `.../payouts/transactions/sheet/route.ts` — Export to Sheets: service account (JWT, không cần SDK), upsert theo Transaction ID, tiến độ trả về dạng NDJSON.
- `lib/paypal/*` — PayPal Transaction Search + Balances API.
- Trang shell tĩnh hiện ngay, dữ liệu stream vào theo từng khối (`<Suspense>`).
