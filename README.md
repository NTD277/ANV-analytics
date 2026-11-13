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
| `SHOPIFY_STORE_<KEY>_PAYPAL_CLIENT_ID` / `_PAYPAL_CLIENT_SECRET` | | PayPal REST app (Live) của tài khoản PayPal Business gắn với store, bật **Transaction search** |
| `SHOPIFY_STORE_<KEY>_PAYPAL_SANDBOX` | | `1` nếu dùng sandbox |
| `DEMO_STORE` | | `1` = thêm "Demo store" dữ liệu giả (chỉ dùng local, **không** đặt trên Vercel) |

`<KEY>` là tên tuỳ ý (chữ, số, `_`), ví dụ `SOL`. Xem [.env.example](.env.example).

Trên Vercel: Settings → Environment Variables → dán cả khối `.env` → Save → **Redeploy** (biến mới chỉ có hiệu lực sau khi deploy lại).

## Tạo Shopify app cho mỗi store

1. Vào admin của **chính store đó** → Settings → Apps → Develop apps → **Build apps in Dev Dashboard** (app và store phải cùng tổ chức, nếu không sẽ lỗi `shop_not_permitted`).
2. Create app → tạo **Version** với các scope (chỉ cần quyền đọc):
   `read_orders`, `read_all_orders`, `read_customers`, `read_reports`, `read_shopify_payments_accounts`, `read_shopify_payments_payouts`.
   ⚠️ **Không** thêm `read_shopify_payments` (cần Shopify duyệt → tạo version bị lỗi).
   App URL có thể để `https://shopify.dev/apps/default-app-home`. Release.
3. Installs → Install app → chọn store.
4. Đổi scope sau này = release version mới **và** duyệt lại trên store.

Trang **Connect store** (`/en/connect`) kiểm tra domain + Client ID + secret (không lưu) và tạo sẵn khối biến môi trường để dán vào Vercel.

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
- `lib/paypal/*` — PayPal Transaction Search + Balances API.
- Trang shell tĩnh hiện ngay, dữ liệu stream vào theo từng khối (`<Suspense>`).
