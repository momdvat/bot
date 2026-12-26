# Sovereign Encrypted Bot Release

> **Bản phát hành công khai đã mã hóa toàn bộ logic lõi (Zero-Plaintext-on-Disk Runtime)**  
> Bảo vệ bằng **AES-256-GCM + GZIP + Chữ ký số Ed25519** và cơ chế cấp phép trao đổi khóa qua Discord (**X25519 + HKDF-SHA256 + AES-256-GCM**).

---

## 1. Thông tin chủ quyền & bảo mật

| Hạng mục | Giá trị |
| --- | --- |
| **Phục Chủ Tối Cao (Owner ID)** | `946662197168341053` |
| **Bot Nguyên Thủy Chủ Quyền (Sovereign Bot ID)** | `1554109376246317117` |
| **Thuật toán bảo vệ gói lõi** | `AES-256-GCM + GZIP + Ed25519` |
| **Số module lõi đã mã hóa** | `38` |
| **Dữ liệu nhạy cảm / Source plaintext** | **KHÔNG** chứa trong repo |
| **Khóa ký riêng (`sovereign_private.pem`) & Master Key** | **KHÔNG** chứa trong repo |

> Mọi thay đổi trái phép đối với gói mã hóa `vault/core.bundle.enc`, manifest `vault/bundle.manifest.json`, khóa công khai `core/sovereign_public.pem` hoặc hai ID chủ quyền bảo hộ đều khiến bộ nạp `loader.js` từ chối khởi chạy.

---

## 2. Cấu trúc repository

```text
.
├── core/
│   └── sovereign_public.pem     # Khóa công khai Ed25519 dùng xác thực chữ ký
├── vault/
│   ├── bundle.manifest.json     # Manifest ký Ed25519 (SHA-256 / SHA-512 / Merkle root)
│   └── core.bundle.enc          # Gói 38 module lõi đã nén GZIP & mã hóa AES-256-GCM
├── loader.js                    # Bộ nạp kiểm định chữ ký, xin/nạp license và chạy trong RAM
├── .env.example                 # File cấu hình biến môi trường mẫu (không chứa secret thật)
├── package.json                 # Cấu hình dependencies & scripts npm
├── package-lock.json            # Khóa phiên bản dependencies
├── README.md                    # Tài liệu hướng dẫn này
├── TERMS_OF_USE.md              # Điều khoản sử dụng & chính sách chủ quyền
└── LICENSE                      # Thông báo bản quyền & giấy phép độc quyền
```

---

## 3. Yêu cầu hệ thống

- **Node.js** `>= 18.x` (khuyến nghị `20.x` LTS)
- **npm** `>= 9.x`
- Kết nối tới **Discord** để xin và nhận mã cấp phép `SOVKEY1` từ Phục Chủ Tối Cao

---

## 4. Hướng dẫn cài đặt & kích hoạt bot con

### Bước 1: Tải mã nguồn và cài dependencies

```bash
git clone https://github.com/momdvat/bot.git
cd bot
npm install
```

### Bước 2: Tạo file cấu hình `.env`

Sao chép `.env.example` thành `.env` và điền thông tin Discord token, API key, model và phân quyền của bạn:

```bash
cp .env.example .env
```

> Lưu ý: Không bao giờ commit file `.env`, `license.sov` hoặc `.sov_pending.json` lên GitHub.

### Bước 3: Tạo mã xin cấp phép (`SOVREQ1`)

```bash
node loader.js --request <botId>
```

Hoặc dùng script npm:

```bash
npm run request -- <botId>
```

Lệnh này tạo cặp khóa tạm thời **X25519** trên máy hiện tại, lưu trạng thái chờ vào `.sov_pending.json` (quyền `0600`) và xuất ra mã `SOVREQ1...`.

### Bước 4: Gửi yêu cầu duyệt cho Phục Chủ Tối Cao trên Discord

1. Gửi mã `SOVREQ1...` cho **Phục Chủ Tối Cao** (`946662197168341053`) trên Discord.
2. Khi được duyệt bằng lệnh:
   ```text
   !sov-approve <SOVREQ1...> [số_ngày]
   ```
   Hệ thống sẽ cấp và gửi riêng mã khóa **`SOVKEY1...`** qua DM.

### Bước 5: Nạp mã cấp phép (`SOVKEY1`)

```bash
node loader.js --import <SOVKEY1...>
```

Sau khi nạp thành công:
- Chữ ký Ed25519, fingerprint máy, nonce chống replay và thời hạn hiệu lực sẽ được xác minh.
- Khóa giải mã được bọc lại bằng **AES-256-GCM** gắn với fingerprint máy hiện tại và lưu tại `license.sov` (quyền `0600`).
- File tạm `.sov_pending.json` tự động bị xóa.

### Bước 6: Kiểm tra tính toàn vẹn & giấy phép

```bash
node loader.js --verify
```

### Bước 7: Khởi chạy trong RAM

```bash
npm start
# hoặc
node loader.js
```

Bộ nạp `loader.js` giải mã `vault/core.bundle.enc` **hoàn toàn trong bộ nhớ RAM** (không ghi mã nguồn plaintext xuống ổ đĩa) và khởi chạy hệ thống.

---

## 5. Bảo mật & cơ chế chống giả mạo

- **Ed25519 Signature Verification:** Xác thực chữ ký của `vault/bundle.manifest.json` và mọi mã cấp phép `SOVKEY1`.
- **Dual Hash Integrity:** Kiểm tra cả `SHA-256` và `SHA-512` của `vault/core.bundle.enc`.
- **Machine Fingerprint Binding:** `license.sov` gắn chặt với máy đã gửi yêu cầu (`SOVREQ1`).
- **Anti-Replay Nonce:** Mỗi lần xin quyền dùng một `nonce` ngẫu nhiên duy nhất.
- **Thu hồi bất kỳ lúc nào:** Phục Chủ Tối Cao có toàn quyền thu hồi giấy phép bằng `!sov-revoke`.
- **Khóa ID bảo hộ:** `946662197168341053` và `1554109376246317117` được cố định và kiểm tra bắt buộc ở mọi bước.

---

## 6. Điều khoản sử dụng & Bản quyền

Khi tải xuống, sao chép, lưu trữ hoặc sử dụng repository này, bạn mặc nhiên đồng ý với:

- [Điều khoản sử dụng (TERMS_OF_USE.md)](./TERMS_OF_USE.md)
- [Thông báo bản quyền & Giấy phép độc quyền (LICENSE)](./LICENSE)

**© 2026 Phục Chủ Tối Cao (Discord ID: `946662197168341053`). All rights reserved.**
