# Kịch bản thuyết trình bảo mật SecureTicket

Kịch bản này đi cùng [bộ slide SecureTicket](secureticket-security-10min.pptx). Phần **lời nói chính** dành cho bài trình bày khoảng 10 phút; các đoạn **nói thêm nếu cô hỏi** giúp em giải thích sâu hơn khi có thời gian. Em không cần đọc nguyên văn chữ trên slide.

## Slide 1 — Mở đầu

**Lời nói chính**

“Em chào cô. Hôm nay em xin trình bày cách ứng dụng SecureTicket bảo vệ một vé điện tử, từ lúc người dùng tạo tài khoản cho tới khi nhân viên quét vé ở cổng.

Vấn đề em muốn bắt đầu là: nhìn thấy một mã QR trên điện thoại chưa có nghĩa đó là vé hợp lệ. Đó có thể là ảnh chụp lại từ người khác, một vé đã hết hạn, hoặc một vé vừa được dùng ở cổng bên cạnh. Nếu hệ thống chỉ nhìn vào hình ảnh, nó rất khó phân biệt các trường hợp này.

Vì vậy, SecureTicket dùng nhiều lớp kiểm tra. App bảo vệ dữ liệu và màn hình; vé có chữ ký và mã thay đổi theo thời gian; cuối cùng backend đối chiếu trạng thái thực tế trước khi cho phép sử dụng. Em sẽ đi theo đúng hành trình đó để cô thấy mỗi lớp giải quyết một rủi ro riêng.”

*Chuyển slide:* “Trước khi đi vào từng cơ chế, em xin chỉ vị trí của các thành phần trong kiến trúc tổng quan.”

## Slide 2 — Kiến trúc bảo mật tổng quan

**Lời nói chính**

“Ở hàng trên, cô có thể nhìn sơ đồ từ trái sang phải. Phía Android là nơi người dùng đăng nhập, giữ khóa thiết bị trong Keystore, xem vé và tạo mã QR động. Khi app gửi yêu cầu, đường truyền tới backend dùng HTTPS và ghim khóa công khai TLS. Nhờ đó, app có thêm một bước kiểm tra để biết mình đang nói chuyện với đúng máy chủ. Những yêu cầu cần đăng nhập mang theo JWT; giao dịch nhạy cảm như mua hoặc chuyển vé còn có chữ ký từ khóa thiết bị đã liên kết.

Ở giữa là backend, cũng là điểm ra quyết định. Backend không chấp nhận một thao tác chỉ vì app nói rằng thao tác đó hợp lệ. Nó kiểm tra phiên, quyền của người gọi, chữ ký, trạng thái vé và thông tin thanh toán. Bên phải là MySQL, nơi lưu tài khoản, đơn hàng, vé, lịch sử quét và nhật ký. Với các thay đổi quan trọng, backend dùng giao dịch và khóa dòng để tránh hai yêu cầu cùng sửa một vé.

Hàng dưới là các dịch vụ tích hợp. App làm việc với Firebase Auth để xác thực ban đầu, backend kiểm tra ID token và gửi OTP qua email. SePay gửi thông báo thanh toán, nhưng backend vẫn kiểm tra chữ ký thông báo và đối chiếu đơn. Ý chính của sơ đồ là: app và dịch vụ ngoài cung cấp bằng chứng, còn backend kiểm tra bằng chứng đó trước khi cập nhật vé.”

**Nói thêm nếu cô hỏi:** “Firebase ID token chỉ giúp backend biết danh tính Firebase đã được xác thực. Nó chưa thay thế OTP email hay JWT dùng cho API của SecureTicket. Tương tự, webhook SePay là một nguồn thông tin đầu vào, chứ không tự nó cấp vé.”

*Chuyển slide:* “Từ sơ đồ này, em bắt đầu ở bước đầu tiên: làm sao biết tài khoản đăng ký thuộc đúng email của người dùng.”

## Slide 3 — Đăng ký email và quản lý phiên

**Lời nói chính**

“Giả sử một người dùng mới muốn tạo tài khoản. Đầu tiên, Firebase Auth xử lý phần email và mật khẩu. Sau đó app gửi ID token lên backend. Backend kiểm tra token này, kiểm tra CAPTCHA ở bước đăng ký, rồi gửi một mã OTP sáu chữ số tới email mà người dùng đã khai báo.

Người dùng phải mở email và nhập lại mã trong app. Mã chỉ có hiệu lực 10 phút; số lần nhập sai và việc yêu cầu gửi lại đều có giới hạn. Nhờ bước này, người chỉ biết địa chỉ email của người khác không thể tự tạo một tài khoản hoạt động dưới địa chỉ đó. Quan trọng hơn, việc vừa tạo tài khoản trên Firebase chưa đủ để được cấp quyền dùng API: backend chỉ kích hoạt tài khoản sau khi OTP được xác minh.

Sau đó mới đến phiên đăng nhập của SecureTicket. Access token mặc định có hạn 15 phút để gọi API. Refresh token có hạn 7 ngày để xin phiên mới, nhưng backend lưu bản băm của nó và xoay token sau mỗi lần làm mới. Em tách hai loại token như vậy để phiên truy cập thông thường ngắn hơn, còn khả năng duy trì đăng nhập vẫn được kiểm soát.”

**Nói thêm nếu cô hỏi:** “CAPTCHA, giới hạn tần suất và khóa tài khoản tạm thời xử lý việc thử sai hàng loạt. OTP email chủ yếu chứng minh quyền truy cập hộp thư; nó không thay thế mật khẩu hay phân quyền ở backend.”

*Chuyển slide:* “Khi đã có tài khoản và phiên đăng nhập, lớp bảo vệ tiếp theo nằm ngay trên điện thoại.”

## Slide 4 — Bảo vệ màn hình và dữ liệu trên app

**Lời nói chính**

“Với vé điện tử, một rủi ro rất dễ hình dung là người khác chụp hoặc quay lại mã vé. App bật FLAG_SECURE để chặn cách chụp màn hình và ghi màn hình thông thường của Android. Trên thiết bị hỗ trợ, ảnh xem trước khi chuyển qua danh sách ứng dụng gần đây cũng bị hạn chế. Đây là lớp bảo vệ ngay tại thời điểm vé đang hiển thị.

App còn che mã QR khi người dùng rời màn hình vé hoặc khi phát hiện màn hình phụ. Khi quay lại, việc mở QR có thể yêu cầu xác thực cục bộ theo cài đặt của người dùng. Cơ chế này giảm khả năng một mã đang mở bị nhìn thấy hoặc bị chia sẻ ngoài ý muốn. Nó cũng buộc app hỏi lại backend về trạng thái vé trước khi hiển thị mã hợp lệ.

Phần dữ liệu bên dưới màn hình cũng cần bảo vệ. Token và dữ liệu vé được mã hóa bằng các khóa do Android Keystore quản lý; kết nối API dùng HTTPS và ghim khóa TLS. Tuy nhiên, em muốn nói rõ giới hạn: FLAG_SECURE không thể ngăn một điện thoại khác chụp ảnh vật lý. Do đó, chống chụp trên app là lớp giảm rủi ro; QR động và backend mới là lớp kiểm tra quyết định.”

**Nói thêm nếu cô hỏi:** “Keystore giúp khóa mật mã không phải được lưu như một chuỗi thông thường trong bộ nhớ ứng dụng. App cũng có kiểm tra dấu hiệu root, debugger và can thiệp; những kiểm tra này hỗ trợ phát hiện môi trường rủi ro nhưng không phải cam kết chống mọi hình thức chỉnh sửa thiết bị.”

*Chuyển slide:* “Vì vẫn có thể chụp bằng camera ngoài, bản thân vé cần chứng minh được hai điều: nó là vé thật và mã đang được đưa ra còn mới.”

## Slide 5 — Vé có chữ ký và QR động

**Lời nói chính**

“Ở slide này em tách hai câu hỏi để tránh nhầm hai cơ chế mật mã. Câu hỏi thứ nhất là: vé này có thật sự được hệ thống phát hành, và nội dung của nó có bị thay đổi không? Khi tạo vé, backend ký dữ liệu vé bằng ECDSA. Lúc xác minh, hệ thống kiểm tra chữ ký với nội dung vé hiện tại. Nếu một người sửa mã vé, sự kiện hoặc chủ sở hữu trên dữ liệu đã ký, chữ ký sẽ không còn khớp.

Câu hỏi thứ hai là: mã QR trên màn hình có còn mới không? Mỗi vé có một seed riêng. App dùng seed đó để tạo mã HMAC theo từng khung 30 giây; backend tính lại khi quét. Ví dụ, nếu em chụp QR của một vé rồi gửi cho người khác, ảnh đó sẽ mất giá trị khi khung thời gian đổi. Chữ ký của vé không tự làm QR hết hạn; mã HMAC theo thời gian mới xử lý phần này.

Khi chuyển nhượng, backend đổi chủ, tạo seed QR mới, ký lại vé và lưu lịch sử. Nhờ đó, dữ liệu mà chủ cũ giữ không tiếp tục là bằng chứng để dùng vé sau khi chuyển.”

**Nói thêm nếu cô hỏi:** “Chữ ký số và HMAC không làm cùng một việc. ECDSA xác nhận nguồn phát hành và tính toàn vẹn của vé. HMAC theo thời gian xác nhận mã QR hiện tại còn đúng với seed của vé. Backend còn kiểm tra trạng thái ACTIVE, vì một mã đúng về mật mã vẫn có thể thuộc vé đã thu hồi hoặc đã dùng.”

*Chuyển slide:* “Ngay cả QR còn mới vẫn có thể bị hai người đưa tới cổng gần như cùng lúc. Vì vậy, em xin chuyển sang bước soát vé.”

## Slide 6 — Backend quyết định tại cổng soát vé

**Lời nói chính**

“Em xin lấy một tình huống cụ thể: hai người cùng có ảnh chụp một QR vẫn đang trong khung 30 giây và đi tới hai cổng khác nhau. Nếu hệ thống chỉ kiểm tra mã QR đúng hay sai, hai lượt quét có thể đều trông hợp lệ. SecureTicket xử lý thêm ở phía backend.

Đầu tiên, API kiểm tra nhân viên quét có vai trò được phép không. Tiếp theo, backend lấy vé từ cơ sở dữ liệu để đối chiếu mã HMAC theo thời gian, chữ ký của vé và trạng thái hiện tại. Vé phải còn ACTIVE. Điều này cũng giải thích vì sao app không thể tự quyết định kết quả quét chỉ bằng những gì đang hiển thị trên màn hình.

Bước quan trọng nhất là kiểm tra và đổi trạng thái trong một giao dịch có khóa dòng vé. Khi lượt đầu tiên được chấp nhận, vé chuyển sang USED. Lượt quét còn lại sẽ thấy vé đã được dùng và bị từ chối, kể cả hai yêu cầu đến rất sát nhau. Backend ghi lại kết quả quét để có thể truy vết mã cũ, vé giả hoặc vé bị thử dùng lại. Vì vậy, em xem backend là nơi đưa ra quyết định cuối cùng tại cổng.”

**Nói thêm nếu cô hỏi:** “QR đổi mỗi 30 giây giảm thời gian một ảnh chụp có thể bị lợi dụng, nhưng không tự giải quyết việc hai người dùng cùng ảnh trong một khung thời gian. Khóa dòng và trạng thái USED mới giải quyết trường hợp đồng thời đó.”

*Chuyển slide:* “Ngoài cổng soát vé, backend còn phải bảo vệ các API và luồng thanh toán để kẻ khác không tạo ra vé từ một giao dịch giả.”

## Slide 7 — Bảo vệ API, thanh toán và dữ liệu

**Lời nói chính**

“Bảng này chia bảo vệ backend thành ba phạm vi. Thứ nhất là API. JWT cho backend biết yêu cầu thuộc phiên nào, nhưng biết người gọi thôi chưa đủ. Mỗi thao tác còn cần kiểm tra vai trò hoặc chủ sở hữu. Ví dụ, một khách hàng không được có quyền soát vé chỉ vì họ đã đăng nhập. Giới hạn tần suất, CAPTCHA và khóa tạm cũng giảm việc dò mật khẩu hoặc gửi quá nhiều yêu cầu.

Thứ hai là thanh toán. Cô có thể hình dung một kẻ tấn công tự gửi yêu cầu nói rằng một đơn đã thanh toán. Backend không cấp vé chỉ vì nhận được thông báo đó. Với webhook SePay, nó kiểm tra HMAC trên nội dung gốc, kiểm tra thời điểm gửi để hạn chế phát lại, rồi đối chiếu mã đơn và số tiền. Chỉ khi thông tin khớp, quy trình phát hành vé mới tiếp tục.

Thứ ba là dữ liệu và giám sát. Số điện thoại được mã hóa bằng AES-256-GCM trước khi lưu. Các lớp bảo vệ HTTP như giới hạn kích thước đầu vào và kiểm tra nguồn gọi hỗ trợ bảo vệ API, còn nhật ký bảo mật giúp xác định điều gì đã xảy ra nếu có giao dịch hoặc lượt quét bất thường.”

**Nói thêm nếu cô hỏi:** “CORS chỉ kiểm soát một số yêu cầu từ trình duyệt; nó không thay thế JWT hay kiểm tra quyền. Với webhook, HMAC cũng cần đi cùng việc đối chiếu đơn hàng. Một chữ ký đúng trên thông báo không có nghĩa số tiền và trạng thái đơn tự động đúng.”

*Chuyển slide:* “Em xin gom lại toàn bộ hành trình của vé thành ba thời điểm để kết luận.”

## Slide 8 — Kết luận

**Lời nói chính**

“Thưa cô, trước khi có vé, hệ thống xác minh tài khoản qua email OTP và chỉ cấp phiên API sau khi tài khoản được kích hoạt. Trong lúc người dùng giữ và hiển thị vé, app bảo vệ màn hình, dữ liệu cục bộ và đường truyền. Vé có chữ ký để chứng minh nguồn gốc, còn QR thay đổi theo thời gian để chứng minh mã đang mới.

Khi đến cổng, backend không tin vào ảnh QR đơn lẻ. Nó kiểm tra quyền của người quét, mã động, chữ ký và trạng thái vé mới nhất trong cơ sở dữ liệu. Giao dịch có khóa dòng giúp bảo đảm một vé chỉ được chấp nhận một lần. Vì thế, theo em, một vé hợp lệ phải là vé do hệ thống phát hành, có mã còn mới, đang ở trạng thái ACTIVE và chưa từng được dùng.

Điểm em muốn cô nhớ nhất là các lớp này bổ sung cho nhau. FLAG_SECURE giảm nguy cơ sao chép trên điện thoại, nhưng không chặn được camera ngoài. Mã QR động làm ảnh chụp nhanh hết giá trị, còn backend vẫn phải kiểm tra trạng thái để chống dùng lại. Đó là lý do ứng dụng không đặt niềm tin vào một biện pháp đơn lẻ. Em xin cảm ơn cô đã lắng nghe.”

**Nói thêm nếu cô hỏi:** “Nếu phải chọn điểm kiểm soát quyết định, em chọn backend lúc soát vé: đây là nơi có trạng thái mới nhất và có thể khóa giao dịch để xử lý hai lượt quét đồng thời. Các lớp trước đó giúp giảm rủi ro và tạo bằng chứng cho quyết định này.”
