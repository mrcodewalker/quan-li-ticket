# Kịch bản demo ứng dụng SecureTicket (10–15 phút)

**Mục tiêu:** Cho người xem đi hết hành trình từ đăng nhập, chọn ghế, nhận vé đến soát vé; tại mỗi bước chỉ ra bằng chứng bảo mật đang được kiểm tra. Bản chính dài khoảng **13 phút**. Các đoạn trong dấu ngoặc vuông là thao tác, không cần đọc thành lời.

## Chuẩn bị trước buổi demo

- Chuẩn bị **hai thiết bị Android**: máy khách có vé `ACTIVE` của một sự kiện còn hiệu lực; máy nhân viên đăng nhập tài khoản `STAFF` và có camera. Dùng một vé riêng cho demo vì lần quét thành công sẽ đổi trạng thái vé thành `USED`.
- Chuẩn bị tài khoản `CUSTOMER` và `ORGANIZER` hoặc `ADMIN`, một sự kiện đang mở bán, một ghế trống và một vé đã thanh toán. Kiểm tra cả hai máy kết nối được backend HTTPS. Không đưa mật khẩu, token, khóa bí mật hoặc thông tin cá nhân thật lên màn hình trình chiếu.
- Kiểm tra quyền camera của máy nhân viên và sinh trắc học hoặc mã khóa màn hình của máy khách. Giữ sẵn màn hình **Vé của tôi** trên máy khách và **Cổng soát vé** trên máy nhân viên.
- Phần đặt ghế chỉ minh họa việc tạo **đơn chờ thanh toán và VietQR**. Kịch bản không giả định chuyển khoản thật sẽ hoàn tất trong lúc trình bày; vé đã chuẩn bị trước dùng cho bước soát vé. Nếu tạo đơn mới, hủy hoặc để đơn hết hạn sau demo để giải phóng ghế.

## 0:00–1:00 — Giới thiệu hành trình

**Thao tác:** [Mở ứng dụng ở màn hình đăng nhập hoặc trang chủ. Chỉ vào ba vai trò: khách hàng, nhân viên soát vé, ban tổ chức.]

**Lời nói:** “SecureTicket là ứng dụng đặt và soát vé sự kiện. Em sẽ demo một hành trình cụ thể: khách hàng đăng nhập, chọn ghế, xem vé động; nhân viên kiểm tra vé tại cổng; cuối cùng ban tổ chức xem kết quả. Điểm xuyên suốt là ứng dụng tạo bằng chứng, còn backend kiểm tra quyền và trạng thái mới nhất trước khi chấp nhận giao dịch.”

## 1:00–2:15 — Đăng nhập và phiên sử dụng

**Thao tác:** [Đăng nhập bằng tài khoản khách đã chuẩn bị. Chỉ vào màn hình khách hàng sau khi đăng nhập. Không nhập mật khẩu khi đang chia sẻ màn hình nếu có thể tránh.]

**Lời nói:** “Sau đăng nhập, backend cấp access token ngắn hạn và refresh token để duy trì phiên. Token được app lưu trong vùng cài đặt mã hóa. Khi access token hết hạn, app có thể xin cặp token mới. Quyền khách hàng, nhân viên và ban tổ chức được backend kiểm tra theo từng API; chỉ đổi giao diện trên điện thoại không thể tự cấp quyền.”

**Nếu được hỏi về đăng ký:** “Tài khoản email mới phải hoàn thành CAPTCHA và mở liên kết xác minh email do Firebase gửi. Backend kiểm tra Firebase ID token và chỉ cấp phiên khi email đã được xác minh. Luồng hiện tại dùng liên kết xác minh, không có bước nhập OTP email riêng.”

## 2:15–4:00 — Chọn sự kiện và giữ ghế

**Thao tác:** [Ở trang chủ chọn sự kiện, chọn khu vực và một ghế trống, nhấn **Đặt vé & Giữ ghế**. Nếu xuất hiện phòng chờ ảo, chỉ vị trí trong hàng đợi và đợi lượt; nếu không, chuyển thẳng sang màn thanh toán.]

**Lời nói:** “Khách chọn chỗ trước khi thanh toán. Khi tạo đơn, app gửi timestamp, nonce và chữ ký từ khóa thiết bị. Backend kiểm tra yêu cầu, giá và ghế, rồi cập nhật đơn trong giao dịch cơ sở dữ liệu. Phòng chờ ảo giới hạn số người đồng thời vào bước thanh toán; nó có thể xuất hiện tùy tải và cấu hình.”

**Chuyển ý:** “Giữ ghế mới tạo đơn chờ thanh toán, chưa phải là vé được phát hành.”

## 4:00–5:15 — VietQR và xác nhận thanh toán

**Thao tác:** [Chỉ mã VietQR, số tiền, nội dung chuyển khoản và trạng thái chờ. Không thực hiện chuyển khoản trong bản demo chuẩn. Có thể chỉ nút **Tôi đã chuyển khoản · Gọi SePay kiểm tra ngay** nhưng không nói rằng nút đó tự xác nhận thanh toán.]

**Lời nói:** “Màn hình này cho khách thông tin để chuyển khoản. Hệ thống chỉ phát hành vé khi backend xác minh giao dịch thanh toán và đối chiếu với đơn. Webhook SePay được kiểm tra HMAC, thời gian và số tiền; nút kiểm tra thủ công gọi SePay để đối chiếu khi thông báo đến chậm. Nếu chưa có tiền về, đơn vẫn ở trạng thái chờ.”

**Thao tác chuyển cảnh:** [Quay về **Vé của tôi** và mở vé `ACTIVE` đã chuẩn bị trước.]

## 5:15–7:00 — Vé thật, dữ liệu cục bộ và QR động

**Thao tác:** [Mở chi tiết vé; hoàn tất xác thực cục bộ nếu được yêu cầu. Chỉ vào trạng thái xác minh chữ ký và để người xem thấy QR đổi sau một chu kỳ 30 giây.]

**Lời nói:** “Vé được backend ký bằng ECDSA để kiểm tra nguồn phát hành và tính toàn vẹn. App lưu vé trong kho mã hóa AES-GCM với khóa Android Keystore. Khi hiển thị, app tạo mã QR từ seed riêng của vé; mã đổi mỗi 30 giây. Vì vậy ảnh chụp QR chỉ có thời gian sử dụng ngắn. `FLAG_SECURE` còn chặn cách chụp màn hình thông thường, nhưng không thể ngăn một máy khác chụp ảnh vật lý, nên backend vẫn phải kiểm tra QR và trạng thái vé.”

**Nếu cần minh họa:** [Rời màn hình vé rồi quay lại để cho thấy QR được che và yêu cầu mở lại theo cài đặt xác thực cục bộ.]

## 7:00–9:00 — Soát vé và chống dùng lại

**Thao tác:** [Trên máy nhân viên mở **Cổng soát vé → Quét QR**, quét QR đang hiển thị trên máy khách. Cho xem kết quả thành công. Nhấn **Quét vé tiếp theo** rồi quét lại cùng vé để cho thấy kết quả từ chối.]

**Lời nói:** “Máy nhân viên chỉ gửi nội dung QR lên backend. Backend kiểm tra vai trò người quét, mã động, chữ ký của vé và trạng thái `ACTIVE`. Khi hợp lệ, backend khóa dòng vé trong giao dịch và đổi sang `USED`. Quét lại cùng vé sẽ bị từ chối. Đây là bước xử lý trường hợp hai người cùng giữ một ảnh QR còn trong khung 30 giây: chỉ lượt đầu tiên có thể sử dụng vé.”

**Lưu ý khi demo:** Nếu camera chậm, màn soát vé có mục **Dán mã QR**. Chỉ dùng nội dung QR vừa tạo trong khung thời gian hiện tại; mã cũ sẽ hết hạn. Kết quả xác minh vẫn do backend trả về.

## 9:00–10:30 — Vai trò nhân viên và nhật ký

**Thao tác:** [Quay về trang nhân viên, mở lịch sử soát vé. Chỉ lượt thành công và lượt bị chặn vừa tạo.]

**Lời nói:** “Nhân viên được phép quét QR hoặc NFC và xem lịch sử check-in, nhưng không có quyền xem doanh thu hoặc quản lý sự kiện. Mỗi lần soát thành công hay thất bại được lưu để có thể tra lại lý do và người thực hiện.”

## 10:30–11:45 — Góc nhìn ban tổ chức

**Thao tác:** [Chuyển sang tài khoản ban tổ chức đã chuẩn bị, mở dashboard và phần nhật ký bảo mật. Chỉ dữ liệu sự kiện, vé và cảnh báo liên quan; không cần tạo hoặc thu hồi vé trong phần chính.]

**Lời nói:** “Ban tổ chức có màn hình quản lý sự kiện, vé, doanh thu và nhật ký. Các thao tác quản trị đi qua API có kiểm tra vai trò. Với thanh toán, màn đối soát giúp so sánh giao dịch ngân hàng, đơn hàng và vé đã cấp; sai lệch cần được xử lý thay vì tự coi là thanh toán hợp lệ.”

## 11:45–13:00 — Kết luận

**Thao tác:** [Đặt hai máy cạnh nhau: máy khách hiển thị vé đã dùng, máy nhân viên hiển thị kết quả quét.]

**Lời nói:** “Demo vừa đi qua ba thời điểm bảo vệ. Trước khi có vé, hệ thống xác minh tài khoản, phiên và giao dịch. Khi giữ vé, app mã hóa dữ liệu, kiểm tra chữ ký và hiển thị QR thay đổi theo thời gian. Tại cổng, backend kiểm tra lại mọi bằng chứng cùng trạng thái mới nhất và chỉ chấp nhận vé một lần. Vì thế, một ảnh QR đơn lẻ không quyết định được quyền vào sự kiện. Em xin kết thúc phần demo và sẵn sàng trả lời câu hỏi.”

## Điều chỉnh theo thời lượng

- **Còn 10 phút:** rút phần chọn ghế và VietQR xuống khoảng 1 phút mỗi phần; bỏ bước chuyển sang tài khoản ban tổ chức. Giữ nguyên bước quét thành công và quét lại vì đó là bằng chứng rõ nhất của luồng bảo mật.
- **Có 15 phút:** dùng thêm khoảng 2 phút để mở chế độ **NFC** trên máy nhân viên và giải thích challenge–response bằng khóa thiết bị, hoặc cho xem chi tiết nhật ký/đối soát trên dashboard ban tổ chức. Chỉ demo NFC nếu cả hai máy hỗ trợ và đã thử trước.
- **Mạng hoặc thanh toán chưa sẵn sàng:** dùng vé `ACTIVE` đã chuẩn bị và bắt đầu từ phần “Vé thật, dữ liệu cục bộ và QR động”. Nói rõ bước thanh toán đang được minh họa bằng đơn chờ, không công bố rằng hệ thống vừa xác nhận một giao dịch chưa xảy ra.

## Điểm tựa để kiểm tra trước khi trình bày

- Điều hướng theo vai trò: [MainActivity.kt](../app/src/main/java/com/example/quan_ly_ticket/MainActivity.kt).
- Đặt ghế và phòng chờ: [EventBookingScreen.kt](../app/src/main/java/com/example/quan_ly_ticket/ui/screens/EventBookingScreen.kt).
- VietQR và đối chiếu thanh toán: [PaymentScreen.kt](../app/src/main/java/com/example/quan_ly_ticket/ui/screens/PaymentScreen.kt), [paymentRoutes.js](../backend/src/routes/paymentRoutes.js).
- Vé, QR động và chuyển nhượng: [TicketDetailScreen.kt](../app/src/main/java/com/example/quan_ly_ticket/ui/screens/TicketDetailScreen.kt).
- Soát vé và nhật ký: [ScannerScreen.kt](../app/src/main/java/com/example/quan_ly_ticket/ui/screens/ScannerScreen.kt), [validationRoutes.js](../backend/src/routes/validationRoutes.js).
