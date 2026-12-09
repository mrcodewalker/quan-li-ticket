# Xác minh email bằng OTP

## Kết quả cần đạt

Người đăng ký mới nhận mã 6 chữ số qua email và nhập trong app. Backend chỉ kích hoạt tài khoản và cho phép lấy JWT sau khi mã hợp lệ. Đăng nhập Google và tài khoản mật khẩu cũ tiếp tục hoạt động.

## Giới hạn và quyết định

- Firebase Auth Email/Password tiếp tục quản lý mật khẩu; backend gửi và xác minh OTP riêng qua SMTP, rồi đặt `emailVerified` bằng Firebase Admin SDK.
- CAPTCHA vẫn bắt buộc khi đăng ký. OTP hết hạn sau 10 phút, tối đa 5 lần nhập sai, có thời gian chờ giữa các lần gửi và giới hạn số lần gửi trong một giờ.
- Mã chỉ lưu dưới dạng HMAC với khóa dẫn xuất từ bí mật máy chủ; không ghi mã hoặc thông tin SMTP vào log hay repository.
- Tài khoản cũ và Google giữ luồng đăng nhập hiện tại. Tài khoản chờ không thể được kích hoạt chỉ bằng liên kết xác minh Firebase.
- Chưa có nhà cung cấp gửi thư; cấu hình SMTP phải được đặt trên VPS trước khi triển khai luồng mới.

## Thực hiện

1. Thêm bảng lưu thử thách OTP và dịch vụ gửi thư có kiểm tra cấu hình; thêm API gửi lại và xác minh mã.
2. Đổi đăng ký để gửi OTP sau khi xác thực Firebase ID token và CAPTCHA; khóa đường kích hoạt qua Firebase link đơn thuần.
3. Đổi Android sang màn nhập mã, gửi lại và hoàn tất đăng nhập khi backend xác nhận.
4. Kiểm thử giới hạn, mã sai/hết hạn, email trùng và tương thích đăng nhập cũ; build APK.
5. Sao lưu MySQL, cấu hình SMTP, triển khai backend và cài app, thử gửi thư thật sau khi có nhà cung cấp.

## Rủi ro và khôi phục

Gửi thư là tác động ngoài giao dịch MySQL: nếu thư đã được nhận nhưng commit lỗi, mã có thể không dùng được và người dùng phải gửi lại. Giữ bản sao lưu trước migration và không triển khai khi chưa cấu hình SMTP hoạt động. Khôi phục mã backend và app cũ cùng trạng thái DB từ bản sao lưu khi cần.

## Trạng thái

- Đã hoàn thành mã backend, màn nhập mã Android, cấu hình mẫu và tài liệu. 14 kiểm thử Node đạt; APK debug build thành công; kiểm tra cú pháp và `git diff --check` đạt.
- Người dùng cung cấp tên miền `kmalegend.click` và đang thiết lập Resend/DNS. Chưa có trạng thái miền đã xác minh hoặc API key trên VPS. Chưa triển khai backend, migration hay APK OTP; bản đang chạy tiếp tục dùng liên kết Firebase.
- Nodemailer được nâng lên 10.6.4 sau khi `npm audit` phát hiện cảnh báo mức cao ở 7.0.13; bản mới tương thích Node 20 trên VPS. Kiểm thử OTP và API được chạy lại sau nâng cấp.
