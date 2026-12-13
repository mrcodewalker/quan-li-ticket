# SecureTicket

SecureTicket là ứng dụng Android đặt, quản lý và soát vé sự kiện, được xây dựng cho môn **An toàn và Bảo mật Phần mềm**. Khách hàng chọn ghế, thanh toán VietQR, xem và chuyển nhượng vé. Nhân viên soát vé quét QR tại cổng. Ban tổ chức quản lý sự kiện, kiểm soát và thu hồi vé; Admin có thêm màn hình đối soát và nhật ký bảo mật.

## Cấu trúc ứng dụng

| Thành phần | Trách nhiệm và điểm vào |
| --- | --- |
| **Android · Kotlin, Jetpack Compose** | [Giao diện theo vai trò](app/src/main/java/com/example/quan_ly_ticket/ui/screens), [client REST](app/src/main/java/com/example/quan_ly_ticket/data/api), [lưu trữ cục bộ](app/src/main/java/com/example/quan_ly_ticket/data/local) và [mật mã trên thiết bị](app/src/main/java/com/example/quan_ly_ticket/security). |
| **Backend · Node.js, Express** | [Điểm vào API](backend/src/index.js), [route nghiệp vụ](backend/src/routes), [middleware xác thực và bảo vệ HTTP](backend/src/middlewares), [dịch vụ mật mã, hàng đợi và nhật ký](backend/src/services). |
| **MySQL** | Lưu tài khoản và phiên làm mới, sự kiện, đơn hàng, vé, lịch sử chuyển nhượng và nhật ký soát vé. [Cấu hình kết nối](backend/src/config/db.js). |
| **SePay** | Gửi webhook thanh toán cho backend. Backend đối chiếu đơn hàng trước khi phát hành vé. [Luồng thanh toán](backend/src/routes/paymentRoutes.js). |

![Sơ đồ tổng quan bảo mật SecureTicket](docs/security-diagrams/so-do-bao-mat-secureticket.png)

## Thuật toán mật mã

| Thuật toán | Dữ liệu và cách sử dụng |
| --- | --- |
| **AES-256-GCM** | Mã hóa vé và hồ sơ trong kho Android bằng hai khóa riêng trong Android Keystore. Backend dùng khóa phía máy chủ để mã hóa số điện thoại trong MySQL. Khi giải mã, mỗi bên dùng lại khóa tương ứng và kiểm tra thẻ xác thực GCM trước khi trả dữ liệu. [Android](app/src/main/java/com/example/quan_ly_ticket/security/KeystoreManager.kt) · [Backend](backend/src/services/cryptoService.js). |
| **AES-256-SIV và AES-256-GCM** | `EncryptedSharedPreferences` dùng SIV để mã hóa tên trường và GCM để mã hóa giá trị, gồm token và thông tin tài khoản. [SecurePreferences.kt](app/src/main/java/com/example/quan_ly_ticket/data/local/SecurePreferences.kt). |
| **bcrypt và SHA-256** | Backend băm mật khẩu bằng bcrypt với cost 12 và đối chiếu bằng `bcrypt.compare` khi đăng nhập. Backend dùng SHA-256 cho bản băm refresh token lưu phía máy chủ. [authRoutes.js](backend/src/routes/authRoutes.js). |
| **ECDSA P-256 với SHA-256** | Backend ký vé bằng khóa riêng máy chủ. App kiểm tra chữ ký bằng khóa công khai và backend kiểm tra lại khi soát QR. App cũng dùng khóa riêng trong Keystore để ký yêu cầu mua hoặc chuyển vé. Backend kiểm tra chữ ký theo khóa công khai đã liên kết khi có khóa tương ứng. [Ký vé](backend/src/services/cryptoService.js) · [Ký trên thiết bị](app/src/main/java/com/example/quan_ly_ticket/security/KeystoreManager.kt). |
| **HMAC-SHA256** | QR vé dùng seed riêng của vé để tạo mã động đổi mỗi 30 giây. Webhook SePay dùng bí mật thanh toán để xác thực timestamp và nội dung gốc của yêu cầu. [QR động](backend/src/services/cryptoService.js) · [Webhook](backend/src/routes/paymentRoutes.js). |

## Cơ chế bảo mật theo luồng

- **Hiển thị và mở vé trên Android.** `FLAG_SECURE` chặn chụp và ghi màn hình. App ẩn QR khi rời màn hình vé và yêu cầu xác thực cục bộ khi mở lại nếu tính năng sinh trắc học đang bật. Android `BiometricPrompt` cũng được dùng khi mở chi tiết vé, xác nhận chuyển nhượng hoặc xác nhận thu hồi. Tùy thiết bị, người dùng có thể xác thực bằng sinh trắc học hoặc mã khóa màn hình. [MainActivity.kt](app/src/main/java/com/example/quan_ly_ticket/MainActivity.kt) · [TicketDetailScreen.kt](app/src/main/java/com/example/quan_ly_ticket/ui/screens/TicketDetailScreen.kt).
- **Bảo vệ thiết bị và dữ liệu cục bộ.** App đặt `allowBackup="false"` và kiểm tra root, debugger, dấu hiệu can thiệp lúc khởi động. Bản release có chế độ hạn chế khi phát hiện các dấu hiệu thuộc điều kiện chặn. Khóa thiết bị ưu tiên StrongBox khi được hỗ trợ. [AndroidManifest.xml](app/src/main/AndroidManifest.xml) · [SecurityCheck.kt](app/src/main/java/com/example/quan_ly_ticket/security/SecurityCheck.kt) · [KeystoreManager.kt](app/src/main/java/com/example/quan_ly_ticket/security/KeystoreManager.kt).
- **Đăng nhập, phiên và phân quyền.** Backend giới hạn tốc độ đăng nhập và khóa tài khoản 15 phút sau 5 lần nhập sai liên tiếp. Access token mặc định có hạn 15 phút, refresh token có hạn 7 ngày. Backend xoay refresh token, phát hiện việc dùng lại token đã thu hồi và kiểm tra vai trò hoặc chủ sở hữu ở các route tương ứng. [authRoutes.js](backend/src/routes/authRoutes.js) · [authMiddleware.js](backend/src/middlewares/authMiddleware.js) · [ticketRoutes.js](backend/src/routes/ticketRoutes.js).
- **Đăng nhập Google.** Android chọn tài khoản Google qua Credential Manager, xác thực bằng Firebase Auth, rồi gửi Firebase ID token tới `POST /api/auth/oauth/token` với `grantType=firebase_google`. Backend dùng Firebase Admin SDK để kiểm tra token, nhà cung cấp Google và email đã xác minh trước khi cấp cặp JWT của ứng dụng. Email đã có tài khoản trong MySQL không tự liên kết bằng Google. [FirebaseGoogleSignIn.kt](app/src/main/java/com/example/quan_ly_ticket/security/FirebaseGoogleSignIn.kt) · [firebase-auth-service.js](backend/src/services/firebase-auth-service.js).
- **Đăng ký bằng email.** App tạo tài khoản Firebase Auth Email/Password, gửi Firebase ID token và CAPTCHA tới `POST /api/auth/register`, rồi Firebase gửi liên kết xác minh email. Sau khi người dùng mở liên kết, app làm mới ID token và gọi `POST /api/auth/oauth/token` với `grantType=firebase_email` để nhận JWT. Backend chỉ cấp phiên khi token xác nhận email đã được xác minh. Tài khoản mật khẩu cũ và Google vẫn dùng luồng cũ; email trùng không được tự liên kết. [FirebaseEmailAuth.kt](app/src/main/java/com/example/quan_ly_ticket/security/FirebaseEmailAuth.kt).
- **Đặt vé, thanh toán và chuyển nhượng.** Backend dùng timestamp và nonce để kiểm tra độ mới của yêu cầu. Các luồng cập nhật vé và đơn hàng dùng giao dịch MySQL. Khi chuyển nhượng, backend đổi seed QR, ký lại vé cho chủ mới và ghi lịch sử. Webhook SePay kiểm tra HMAC, chấp nhận timestamp lệch tối đa 5 phút và đối chiếu số tiền trước khi cấp vé. [ticketRoutes.js](backend/src/routes/ticketRoutes.js) · [paymentRoutes.js](backend/src/routes/paymentRoutes.js).
- **Soát vé và chống dùng lại.** Backend xác minh QR động, chữ ký vé và trạng thái trước khi check-in. Trong giao dịch, backend khóa dòng vé bằng `FOR UPDATE` và đổi trạng thái sang `USED` để các lượt quét đồng thời chỉ có thể dùng vé một lần. [validationRoutes.js](backend/src/routes/validationRoutes.js).
- **Bảo vệ HTTP và theo dõi sự kiện.** Backend áp dụng CORS theo danh sách origin, giới hạn dung lượng JSON, đặt security headers và kiểm tra đầu vào trên các route dùng schema. Sự kiện bảo mật và kết quả soát vé được lưu trong các bảng nhật ký. [index.js](backend/src/index.js) · [securityMiddleware.js](backend/src/middlewares/securityMiddleware.js) · [auditService.js](backend/src/services/auditService.js) · [Theo dõi bảo mật trong Logcat](docs/android-security-logcat.md).

### Sơ đồ chi tiết

- [Mã hóa và giải mã dữ liệu trên Android và backend](docs/security-diagrams/luong-ma-hoa-secureticket.png)
- [Băm mật khẩu, ký yêu cầu, xác minh QR và thanh toán](docs/security-diagrams/luong-xac-minh-secureticket.png)
- [Bảo vệ màn hình, sinh trắc học, lưu phiên và kết nối Android](docs/security-diagrams/luong-bao-ve-android.png)

### Giới hạn của cấu hình hiện tại

- URL API mặc định của app dùng HTTPS trên cổng 5443. App ghim SPKI cho kết nối API chính và kết nối làm mới token; chứng chỉ công khai của VPS được đóng gói trong `app/src/main/res/raw/secureticket_tls_cert.crt`. Nếu máy chủ đổi khóa TLS, cần cập nhật chứng chỉ tin cậy và mã pin trong app trước khi phát hành bản dùng khóa mới. [ApiClient.kt](app/src/main/java/com/example/quan_ly_ticket/data/api/ApiClient.kt) · [TokenAuthenticator.kt](app/src/main/java/com/example/quan_ly_ticket/data/api/TokenAuthenticator.kt) · [network_security_config.xml](app/src/main/res/xml/network_security_config.xml).
- Sinh trắc học xác thực thao tác cục bộ. Luồng đăng nhập backend xác thực mật khẩu, còn mã HMAC theo thời gian được dùng cho QR vé. [MainActivity.kt](app/src/main/java/com/example/quan_ly_ticket/MainActivity.kt) · [authRoutes.js](backend/src/routes/authRoutes.js) · [cryptoService.js](backend/src/services/cryptoService.js).
- API đăng ký công khai chỉ cấp vai trò `CUSTOMER`. Web Security Lab và các route mô phỏng thanh toán được đăng ký trong cấu hình backend hiện tại. [authRoutes.js](backend/src/routes/authRoutes.js) · [index.js](backend/src/index.js) · [paymentRoutes.js](backend/src/routes/paymentRoutes.js).

## Khởi chạy backend

Chuẩn bị MySQL có schema của dự án và tạo `backend/.env` từ [mẫu cấu hình](backend/.env.example). Điền thông tin kết nối và khóa bí mật cho môi trường chạy. Backend kiểm tra các biến bắt buộc khi khởi động. [envValidator.js](backend/src/config/envValidator.js).

Để bật đăng nhập Google: bật nhà cung cấp Google trong Firebase Authentication, đăng ký SHA-1/SHA-256 của bản ký Android và tải lại `app/google-services.json` có OAuth Web client. Trên backend, đặt `FIREBASE_PROJECT_ID` đúng project và cấu hình `GOOGLE_APPLICATION_CREDENTIALS` trỏ tới service account nằm ngoài repository (hoặc dùng Application Default Credentials trên Google Cloud). Backend không dùng file `google-services.json` để xác minh token. Sau khi cập nhật backend và app, phát hành lại cả hai thành phần. Nếu file cấu hình Android thiếu OAuth Web client, app sẽ báo lỗi khi chọn đăng nhập Google.

Để đăng ký tài khoản mới, bật Email/Password trong Firebase Authentication của cùng project. Tùy chỉnh email xác minh tại Firebase Console → Authentication → Templates. Mật khẩu tài khoản mới do Firebase quản lý; thao tác đổi mật khẩu cũ trên backend không áp dụng cho nhóm này.

```bash
cd backend
npm install
npm start
```

Backend mặc định lắng nghe cổng `5000`. Dữ liệu và tài khoản demo được định nghĩa trong [seed.js](backend/src/seed.js). Script seed có thao tác xóa vé của tài khoản demo, vì vậy cần sao lưu trước khi chạy trên cơ sở dữ liệu thử nghiệm. [testFlow.js](backend/src/testFlow.js) là kịch bản smoke test cũ cho luồng mua và quét QR. Luồng tạo yêu cầu mua hiện tại có thêm chữ ký thiết bị, nonce và timestamp. [ticketRoutes.js](backend/src/routes/ticketRoutes.js).

## Cài đặt và sử dụng ứng dụng Android

Từ thư mục gốc, build APK debug và cài lên thiết bị đã kết nối ADB.

```bash
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

App mặc định kết nối VPS qua `https://42.96.5.186:5443/`. Màn đăng nhập không hiển thị cấu hình máy chủ, mã pin TLS hay tài khoản kiểm thử; app cũng không tự đăng nhập tài khoản mẫu theo lệnh từ Web Lab. Khi phát triển với backend khác, cấu hình URL và mã pin phù hợp trong [ApiClient.kt](app/src/main/java/com/example/quan_ly_ticket/data/api/ApiClient.kt) rồi build lại. Giá trị URL đã lưu từ bản app cũ có thể tiếp tục được dùng trên thiết bị; cần xóa dữ liệu ứng dụng để quay về URL mặc định. Với Android Emulator, `10.0.2.2` là địa chỉ máy phát triển. Cổng HTTPS của VPS phải phục vụ chứng chỉ có IP này trong SAN và SPKI khớp pin của app.

Trong màn hình đặt vé của Khách hàng, mô hình **Sân khấu 360°** hiển thị sân khấu trung tâm và các khu ghế bao quanh. Kéo ngang để xoay, chụm hoặc tách hai ngón để thu phóng và chạm ghế để chọn.

Trong bản debug, **Cài đặt → API Inspector · Chucker** mở màn hình Chucker để xem các yêu cầu API, mã HTTP và thời gian xử lý. Chucker không ghi nội dung yêu cầu hoặc phản hồi, ẩn header xác thực và bỏ qua luồng đồng bộ Web Lab có tham số tài khoản. Dữ liệu được giữ tối đa một giờ; bản release dùng thư viện Chucker no-op.

Sơ đồ mặc định có 416 ghế đánh số. Khu Standard vòng ngoài có 120 ghế và Platinum có 96 ghế. Số vé có thể đặt còn phụ thuộc vào lượng vé mở bán của từng sự kiện.

Trong Ví vé, mục **Sắp tới** hiển thị vé **Hợp lệ**. Mục **Lịch sử** hiển thị vé **Đã dùng**, **Hết hạn** hoặc **Đã thu hồi**. Vé chưa dùng hết hạn khi sự kiện kết thúc. Màn hình Chi tiết vé chỉ hiện mã QR sau khi xác nhận với máy chủ rằng vé còn hợp lệ. Chi tiết vé hiển thị thông tin vé, sự kiện và các lần chuyển nhượng nếu có. Với vé hợp lệ, khách có thể đưa mã QR cho nhân viên soát vé.

Trang **Sự kiện** của Organizer hiển thị tổng doanh thu từ đơn đã thanh toán và biểu đồ doanh thu theo ngày trong 7 ngày gần đây. Chạm thẻ tổng doanh thu để xem doanh thu và số đơn đã thanh toán của từng sự kiện, kể cả sự kiện chưa có doanh thu. Chạm cột biểu đồ để xem số tiền, số giao dịch của ngày đó hoặc mở danh sách chi tiết. Số liệu và sự kiện được giới hạn theo tài khoản Organizer đang đăng nhập; Admin xem số liệu toàn hệ thống. [API dashboard](backend/src/routes/eventRoutes.js) · [Biểu đồ Android](app/src/main/java/com/example/quan_ly_ticket/ui/screens/OrganizerRevenueChart.kt).
