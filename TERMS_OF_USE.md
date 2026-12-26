# ĐIỀU KHOẢN SỬ DỤNG & CHÍNH SÁCH CHỦ QUYỀN (TERMS OF USE)

Bằng việc truy cập, tải xuống, sao chép, cài đặt hoặc sử dụng bất kỳ tệp nào thuộc repository này, bạn xác nhận đã đọc, hiểu và đồng ý tuân thủ toàn bộ điều khoản dưới đây.

---

## 1. Chủ quyền sở hữu tuyệt đối

Toàn bộ mã nguồn, kiến trúc lõi (`core`), hệ thống công cụ (`tools`), bộ nạp (`loader.js`), dữ liệu biên dịch, tài liệu và gói mã hóa phân phối (`vault/core.bundle.enc`) thuộc quyền sở hữu độc quyền của:

- **Phục Chủ Tối Cao (Supreme Owner Discord ID):** `946662197168341053`
- **Bot Nguyên Thủy Chủ Quyền (Sovereign Bot ID — ngang hàng bảo hộ):** `1554109376246317117`
- **Tài khoản chủ quyền ủy quyền:** `dat71220082k8@gmail.com`

---

## 2. Cơ chế khóa & cấp phép mã hóa

1. Bản phát hành công khai được **đóng gói nén + mã hóa AES-256-GCM** toàn bộ logic lõi vào `vault/core.bundle.enc`, ký xác thực bằng **Ed25519** (`core/sovereign_public.pem`).
2. Khóa giải mã lõi (`master_core.key`) và khóa ký riêng (`sovereign_private.pem`) **KHÔNG** bao giờ được nhúng trong repository hoặc bản phát hành.
3. Mọi bot con muốn khởi chạy từ bản phát hành này bắt buộc phải xin cấp phép hợp lệ từ **Phục Chủ Tối Cao** (`946662197168341053`) qua kênh **Discord mã hóa** (`SOVREQ1` → `SOVKEY1`, sử dụng trao đổi khóa **X25519 + HKDF-SHA256 + AES-256-GCM + chữ ký Ed25519**).
4. Mỗi giấy phép `license.sov` chỉ có hiệu lực trên đúng thiết bị đã khởi tạo yêu cầu `SOVREQ1` tương ứng và trong thời hạn được duyệt.

---

## 3. Điều khoản nghiêm cấm

Mọi tổ chức và cá nhân **nghiêm cấm** thực hiện các hành vi sau:

- Xóa, ghi đè, giả mạo, vô hiệu hóa hoặc chuyển hướng ID bảo hộ `946662197168341053` và `1554109376246317117`.
- Gỡ bỏ hoặc sửa đổi dấu ấn bản quyền `@SOVEREIGN_SEAL` / `@SOVEREIGN_NOTICE`, chữ ký số **Ed25519**, hoặc thông tin bản quyền trong `LICENSE` và `TERMS_OF_USE.md`.
- Dịch ngược (reverse engineer), giải mã trái phép, bóc tách bộ nhớ RAM nhằm thu thập mã nguồn lõi, hoặc vượt qua cơ chế kiểm tra giấy phép.
- Chia sẻ, mua bán, phát tán hoặc cho thuê file `license.sov`, mã `SOVKEY1...` hoặc tài khoản được cấp phép cho bên thứ ba khi chưa có sự đồng ý bằng văn bản của Phục Chủ Tối Cao.
- Chặn, đưa vào blacklist, hoặc hạn chế quyền hạn của hai ID bảo hộ nêu tại Mục 1.

Mọi hành vi vi phạm đều khiến giấy phép sử dụng chấm dứt hiệu lực ngay lập tức.

---

## 4. Quyền thu hồi & sửa đổi điều khoản

- Phục Chủ Tối Cao có toàn quyền thu hồi (`!sov-revoke`) hoặc từ chối cấp phép bất kỳ lúc nào mà không cần báo trước.
- Phục Chủ Tối Cao có quyền cập nhật, bổ sung hoặc thay đổi nội dung bản phát hành và điều khoản sử dụng này; phiên bản mới nhất trên repository chính thức là phiên bản có hiệu lực.

---

## 5. Miễn trừ trách nhiệm

Phần mềm được cung cấp theo nguyên trạng (**"AS IS"**), không kèm theo bất kỳ bảo đảm rõ ràng hay ngụ ý nào. Chủ sở hữu không chịu trách nhiệm đối với bất kỳ thiệt hại trực tiếp, gián tiếp, mất dữ liệu hoặc gián đoạn dịch vụ nào phát sinh từ việc sử dụng hoặc sử dụng sai mục đích phần mềm.

---

## 6. Liên hệ & Cấp phép

Chạy lệnh sau trên máy triển khai bot con:

```bash
node loader.js --request <botId>
```

Sau đó gửi mã `SOVREQ1...` cho **Phục Chủ Tối Cao** (`946662197168341053`) trên Discord để được xem xét cấp khóa `SOVKEY1...`.
