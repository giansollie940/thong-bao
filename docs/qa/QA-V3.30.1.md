# Kiểm thử V3.30.1 — Mã HTML của thông báo

- Chạy `node tests/browser/editor-html.cjs` trên Chromium với dữ liệu giả. Trước khi sửa, tiêu đề, đoạn văn và danh sách dính liền nhau. Sau khi sửa, mã xuống dòng đúng vị trí và cột số dòng khớp với ô nhập.
- Chuyển qua lại giữa Soạn thảo và HTML, kiểm tra chữ đậm, chữ nghiêng, dấu câu, ngắt dòng và khoảng trắng trong đoạn mã mẫu. Sửa một mục danh sách trong HTML rồi lưu và kiểm tra nội dung gửi đi.
- Bộ kiểm thử Lịch tuần đạt 13/13. Kiểm thử dán ảnh và kiểm thử HTML đều đạt ngày thứ Bảy 28/11/2026.
- Ba bộ kiểm thử trình duyệt cho trang đọc, thao tác quản trị và tệp đính kèm cần có thông báo ở tuần đang hiển thị. Vào thứ Bảy, ứng dụng mở tuần kế tiếp trong khi dữ liệu giả vẫn đặt bài ở tuần trước. Chạy lại cả năm bộ kiểm thử trình duyệt với đồng hồ trình duyệt đặt vào thứ Sáu 27/11/2026, tất cả đều đạt.
