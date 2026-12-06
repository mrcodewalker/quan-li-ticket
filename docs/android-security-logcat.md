# Theo dõi thao tác bảo mật trong Android Logcat

Chạy bản Debug, mở **Android Studio → Logcat**, chọn thiết bị đang chạy SecureTicket rồi lọc:

```text
package:com.example.quan_ly_ticket tag:SecureTicketSec message:Security-Action
```

Thêm `message:role=STAFF` (hoặc `CUSTOMER`, `ORGANIZER`, `ADMIN`) để xem một vai trò. Lần gọi đăng nhập trước khi có phiên mang vai trò `GUEST`. Sau khi đăng nhập, `session_start` ghi vai trò mà tài khoản nhận được.

| Vai trò | Thao tác có log |
| --- | --- |
| Mọi vai trò | Đăng nhập, đăng xuất, đăng ký khóa thiết bị, làm mới token, xóa phiên và xác thực sinh trắc học khi được gọi. |
| Customer | Vào phòng chờ, tạo đơn, kiểm tra chữ ký khi giữ ghế, xác nhận thanh toán, khóa/mở QR, trình vé qua NFC, xác nhận check-in, xác minh người nhận và chuyển vé. |
| Staff | Quyền camera, xác minh vé QR/NFC, kết quả tại cổng và xem nhật ký soát vé. |
| Organizer | Xác minh QR theo quyền của tài khoản, xem dashboard và nhật ký kiểm toán, tạo sự kiện, cập nhật trạng thái sự kiện và thu hồi vé. |
| Admin | Các thao tác quản trị và xác minh QR/NFC theo quyền của tài khoản. |

Ví dụ khi máy chủ từ chối chữ ký lúc giữ ghế:

```text
[Security-Action] role=CUSTOMER action=booking_create outcome=denied http=403
[Security-Action] role=CUSTOMER action=booking_security_check outcome=device_signature_mismatch http=403
```

`http_success` xác nhận mã HTTP thuộc nhóm 2xx. Kết quả nghiệp vụ dùng dòng riêng, ví dụ `gate_qr_result outcome=accepted` hoặc `payment_confirm outcome=paid_ticket_issued`. Bỏ bộ lọc `message:Security-Action` để xem thêm chẩn đoán Keystore, AES-GCM, ví vé mã hóa, RASP và độ lệch đồng hồ.

### Kiểm tra máy Staff khi quét QR

Chọn đúng thiết bị Staff và tiến trình SecureTicket trong Logcat. Với bản Debug, dùng bộ lọc `package:com.example.quan_ly_ticket tag:SecureTicketSec message:gate_qr`. Lần lượt tìm các dòng:

1. `gate_qr_scanner outcome=decoder_armed` khi app đăng ký bộ đọc camera.
2. `gate_qr_capture outcome=camera_decoded` khi camera đọc được QR, hoặc `manual_submitted` khi nhân viên nhập mã thủ công.
3. `gate_qr_validate` cho phản hồi từ máy chủ hoặc lỗi kết nối, rồi `gate_qr_result` cho kết quả xử lý trên app.

Nếu có `decoder_armed` mà chưa có `camera_decoded`, app chưa nhận được nội dung QR từ camera. Phép xác minh chữ ký và mã động QR chạy ở máy chủ. Trên Staff, các mốc này xuất hiện trong nhóm `Security-Action`.

### Bốn bước backend kiểm tra QR

Sau khi cài bản Android Debug mới, chọn thiết bị Staff hoặc Organizer rồi lọc:

```text
package:com.example.quan_ly_ticket tag:SecureTicketSec message:gate_qr_check
```

Mỗi lượt soát ghi bốn mục: `json_structure` (cấu trúc QR), `server_signature` (chữ ký vé), `totp` (mã động) và `anti_replay` (vé đã dùng hay chưa). `pass` là đạt, `fail` là không đạt, `not_run` là bước chưa chạy và `unknown` là chưa xác định được kết quả.

Với backend đã cập nhật, các trạng thái đến trực tiếp từ phản hồi. Ví dụ, khi quét lại vé đã dùng, `anti_replay` ghi `fail`, còn `totp` và `server_signature` ghi `not_run`. Với backend cũ, dòng `gate_qr_checks outcome=derived_from_acceptance` cho biết app đánh dấu cả bốn mục là đạt dựa trên việc backend đã chấp nhận soát vé. Nếu backend cũ từ chối mà thiếu chi tiết, app ghi `gate_qr_checks outcome=unavailable` và đánh dấu các mục là `unknown`.

## Thuật toán mật mã

Để xem các phép mật mã chạy trên Android, dùng bộ lọc:

```text
package:com.example.quan_ly_ticket tag:SecureTicketSec message:Crypto-Action
```

| Thao tác | Trường mật mã được ghi |
| --- | --- |
| `booking_create_sign`, `ticket_transfer_sign`, `nfc_challenge_sign` | `SHA256withECDSA`, đường cong P-256, Android Keystore và số byte của chữ ký. |
| `ticket_signature_verify` | `SHA256withECDSA` và kết quả xác minh chữ ký vé trên thiết bị. |
| `vault_encrypt`, `vault_decrypt` | `AES/GCM/NoPadding`, số bit của khóa và tag, số byte của IV. |
| `ticket_qr_rotate` | `HmacSHA256` và chu kỳ đổi QR. Một dòng khi nội dung QR thay đổi. |

Dòng `Security-Action` của yêu cầu HTTP đã nhận phản hồi còn có thông tin kết nối. `transport=http` biểu thị kết nối không có TLS. Khi thương lượng TLS thành công, log hiển thị phiên bản TLS và `cipher_suite` thực tế.

Log ghi tên thuật toán và thông số như kích thước hoặc thời gian xử lý. Nội dung yêu cầu và phản hồi, URL đầy đủ, thông tin tài khoản, khóa, token, giá trị chữ ký, bản mã và dữ liệu QR/NFC được loại khỏi log. Nhật ký kiểm toán của máy chủ được lưu riêng.
