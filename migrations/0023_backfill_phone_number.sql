-- Tài khoản tạo trước khi có cột phoneNumber thì cột này đang trống, nên "Quên mật khẩu" không tìm thấy
-- tài khoản và im lặng không gửi SMS. Điền lại số điện thoại từ email nội bộ (84xxxxxxxxx@phone.vaoca.app).
update "user"
set "phoneNumber" = split_part("email", '@', 1)
where "phoneNumber" is null
  and "email" ~ '^[0-9]{11}@phone\.vaoca\.app$'
  and not exists (
    select 1 from "user" u2 where u2."phoneNumber" = split_part("user"."email", '@', 1)
  );
