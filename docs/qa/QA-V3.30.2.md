# V3.30.2 — Kiểm tra hoàn tác

Trên Chromium với Supabase giả, gõ ABC rồi dán « XYZ ». Bản cũ cho ra « AB XYZ »
khi nhấn Ctrl+Z. Bản sửa giữ đúng « ABC ».

- Đạt 13/13 kiểm thử với node --test tests/agenda.test.cjs.
- Đạt cả sáu kịch bản trong tests/browser/ chạy bằng Node.
  - editor-undo.cjs kiểm tra gõ, dán, in đậm, thay vùng chọn, làm lại bằng hai phím tắt,
    sửa sau hoàn tác, Tab trong HTML, đổi chế độ và mở bản nháp mới.
  - editor-paste.cjs kiểm tra hoàn tác và làm lại ảnh, tải ảnh lớn, lưu và đóng hộp thoại.
  - editor-html.cjs kiểm tra chuyển chế độ, số dòng và lưu.
  - smoke.cjs, admin-flow.cjs và attachments.cjs kiểm tra giao diện, quản trị và tệp.

Chưa thử tổ hợp Command trên máy Mac hoặc sửa thông báo thật.
