/**
 * Gửi SMS (chỉ chạy phía server). Mặc định dùng SpeedSMS; muốn đổi nhà cung cấp chỉ cần sửa hàm `sendSms`.
 * Biến môi trường:
 *   SPEEDSMS_TOKEN  - access token của SpeedSMS (bắt buộc ở production)
 *   SMS_TYPE        - loại tin SpeedSMS (mặc định 2; tin OTP/brandname dùng 3 hoặc 4 tùy gói đã đăng ký)
 *   SMS_SENDER      - tên brandname nếu có (tùy chọn)
 * Không có SPEEDSMS_TOKEN ở máy dev: mã được in ra console thay vì gửi.
 */
const ENDPOINT = "https://api.speedsms.vn/index.php/sms/send";

export async function sendSms(phone84: string, content: string): Promise<void> {
  const token = process.env.SPEEDSMS_TOKEN?.trim();
  if (!token) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Thiếu SPEEDSMS_TOKEN: chưa thể gửi SMS ở production.");
    }
    console.log(`[sms:dev] gửi tới ${phone84}: ${content}`);
    return;
  }
  // Gọi đúng kiểu GET mà tài liệu SpeedSMS mô tả: access-token, to, content, type (+ sender nếu có).
  const params = new URLSearchParams({
    "access-token": token,
    to: phone84,
    content,
    type: String(Number(process.env.SMS_TYPE) || 2),
  });
  const sender = process.env.SMS_SENDER?.trim();
  if (sender) params.set("sender", sender);

  const res = await fetch(`${ENDPOINT}?${params.toString()}`, { method: "GET" });
  const json = (await res.json().catch(() => null)) as {
    status?: string;
    code?: string;
    message?: string;
    data?: { invalidPhone?: unknown[] };
  } | null;
  if (!res.ok || json?.status !== "success") {
    throw new Error(`SpeedSMS lỗi (HTTP ${res.status}, type=${params.get("type")}): ${JSON.stringify(json)}`);
  }
  // SpeedSMS có thể trả "success" nhưng vẫn loại số điện thoại không hợp lệ.
  if (Array.isArray(json.data?.invalidPhone) && json.data.invalidPhone.length > 0) {
    throw new Error(`SpeedSMS báo số không hợp lệ: ${JSON.stringify(json)}`);
  }
  console.log("[sms] SpeedSMS nhận tin:", JSON.stringify(json));
}
