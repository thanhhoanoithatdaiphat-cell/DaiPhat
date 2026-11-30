-- Thu hồi đơn sửa công đã duyệt: lưu lại cách đơn đã tác động lên bảng chấm công để hoàn tác đúng.
--   {"mode":"insert","attendanceId":N}                    đơn đã THÊM một dòng chấm công: thu hồi thì xóa dòng đó
--   {"mode":"replace","attendanceId":N,"prev":{...}}      đơn đã SỬA một dòng có sẵn: thu hồi thì trả lại giá trị cũ
-- Đơn đã duyệt trước khi có cột này (undo rỗng) vẫn thu hồi được nhờ ghi chú "Đơn #id" trên dòng chấm công.
alter table correction_requests add column if not exists undo jsonb;
