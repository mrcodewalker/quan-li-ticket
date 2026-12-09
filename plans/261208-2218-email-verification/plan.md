# Xác minh email khi đăng ký

## Kết quả cần đạt

Người đăng ký mới bằng email/mật khẩu giải CAPTCHA, nhận email xác minh thật từ Firebase, và chỉ được cấp JWT của SecureTicket sau khi Firebase xác nhận `email_verified=true`. Đăng nhập Google và tài khoản mật khẩu cũ tiếp tục hoạt động.

## Giới hạn và quyết định

- Firebase Auth Email/Password quản lý mật khẩu cho tài khoản mới; backend lưu liên kết UID và thông tin hồ sơ, không lưu lại mật khẩu này.
- Backend xác minh chữ ký, project, provider và trạng thái email của Firebase ID token; app không được tự khai `email_verified`.
- Tài khoản mới chưa xác minh ở trạng thái chờ, không nhận JWT hay quyền truy cập API.
- Không tự liên kết email với tài khoản cũ hoặc tài khoản Google đã có.

## Thực hiện

1. Sửa API đăng ký để yêu cầu Firebase ID token và CAPTCHA, tạo tài khoản chờ; cấp JWT chỉ sau khi email xác minh.
2. Sửa Android để tạo/đăng nhập Firebase Email/Password, gửi lại email xác minh, làm mới trạng thái và hoàn tất đăng nhập.
3. Kiểm tra các trường hợp token giả, sai provider, email chưa xác minh, CAPTCHA sai, email trùng và tài khoản cũ.
4. Build APK, sao lưu MySQL trước triển khai, cập nhật backend và app, kiểm tra API HTTPS.

## Rủi ro và khôi phục

Firebase user có thể được tạo trước khi CAPTCHA được backend chấp nhận; app phải cho phép thử lại mà không tạo thêm Firebase user. Nếu triển khai lỗi, khôi phục code/backend từ bản sao lưu và giữ nguyên dữ liệu để xử lý tài khoản chờ an toàn.

## Trạng thái 2026-12-08

- Đã sửa backend và Android; build APK thành công, 6 kiểm thử route xác thực đạt, kiểm tra cú pháp và `git diff --check` đạt.
- Đã sao lưu MySQL và mã backend trên VPS, triển khai backend, xác nhận HTTPS `/health` hoạt động và `/oauth/token` từ chối yêu cầu email thiếu Firebase ID token.
- Đã thêm ngoại lệ `!build` vào cấu hình bộ lọc theo yêu cầu của người dùng và cài APK mới lên điện thoại qua ADB (`Success`). Chưa kiểm thử việc gửi/mở email xác minh thực tế bằng tài khoản người dùng.
