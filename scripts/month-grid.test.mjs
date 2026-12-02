import assert from "node:assert/strict";
import { test } from "node:test";
import { buildCell, countableOvertime, dayOvertime, monthDayKeys, requestCoverage, requestEarlyCoverage, summarize, weekdayOf, workedMinutes } from "../src/lib/month-grid.ts";

const hm = (iso) => iso.slice(11, 16);
const p = (type, at, extra = {}) => ({
  id: 1, type, at, status: "valid", offsite: false, lateMinutes: 0, overtimeMinutes: 0,
  overtimeStatus: "none", nearestName: null, distanceMeters: null, hasPhoto: false, ...extra,
});
const cell = (dateKey, punches, extra = {}) =>
  buildCell({ dateKey, punches, todayKey: "2026-10-14", startedOn: null, lateThreshold: 5, hm, ...extra });

test("monthDayKeys và weekdayOf", () => {
  assert.equal(monthDayKeys("2026-02").length, 28);
  assert.equal(monthDayKeys("2026-10").at(-1), "2026-10-31");
  assert.equal(weekdayOf("2026-10-11"), 0);
});

test("ngày không chấm: Chủ nhật nghỉ, quá khứ vắng, tương lai trống, trước ngày vào làm nghỉ", () => {
  assert.equal(cell("2026-10-11", []).kind, "off");
  assert.equal(cell("2026-10-12", []).kind, "absent");
  assert.equal(cell("2026-10-15", []).kind, "future");
  assert.equal(cell("2026-10-14", []).kind, "future");
  assert.equal(cell("2026-10-05", [], { startedOn: "2026-10-10" }).kind, "off");
});

test("đủ vào/ra là ok, đi muộn là late, thiếu giờ ra là partial", () => {
  const ok = cell("2026-10-12", [p("in", "2026-10-12T01:00:00Z"), p("out", "2026-10-12T10:00:00Z")]);
  assert.equal(ok.kind, "ok");
  const late = cell("2026-10-12", [p("in", "2026-10-12T01:20:00Z", { lateMinutes: 20 }), p("out", "2026-10-12T10:00:00Z")]);
  assert.equal(late.kind, "late");
  assert.equal(cell("2026-10-12", [p("in", "2026-10-12T01:00:00Z")]).kind, "partial");
  assert.equal(cell("2026-10-14", [p("in", "2026-10-14T01:00:00Z")]).kind, "ok");
});

test("đi muộn trong thời gian châm chước (dưới ngưỡng) vẫn là ok", () => {
  const within = cell("2026-10-12", [p("in", "2026-10-12T01:03:00Z", { lateMinutes: 3 }), p("out", "2026-10-12T10:00:00Z")]);
  assert.equal(within.kind, "ok");
  const edge = cell("2026-10-12", [p("in", "2026-10-12T01:05:00Z", { lateMinutes: 5 }), p("out", "2026-10-12T10:00:00Z")]);
  assert.equal(edge.kind, "late");
});

test("summarize chỉ tính tăng ca đã duyệt", () => {
  const a = cell("2026-10-12", [p("in", "2026-10-12T01:00:00Z"), p("out", "2026-10-12T12:00:00Z", { overtimeMinutes: 90, overtimeStatus: "approved" })]);
  const b = cell("2026-10-13", [p("in", "2026-10-13T01:00:00Z"), p("out", "2026-10-13T12:00:00Z", { overtimeMinutes: 60, overtimeStatus: "pending" })]);
  const s = summarize([a, b, cell("2026-10-09", [])]);
  assert.deepEqual(s, {
    days: 2, cong: 2, sundayCong: 0, holidayCong: 0, congQuyDoi: 2, premiumPending: 0,
    leave: 0, holiday: 0, late: 0, absent: 1, partial: 0, overtimeMinutes: 90,
  });
});

test("công: đủ giờ = 1, nửa ngày = 0.5, quá ít = 0, đang làm hôm nay chưa tính", () => {
  const day = "2026-10-12";
  const mk = (inH, outH) => cell(day, [p("in", `${day}T0${inH}:00:00Z`), p("out", `${day}T${String(outH).padStart(2, "0")}:00:00Z`)]);
  assert.equal(mk(1, 9).cong, 1); // 8 giờ
  assert.equal(mk(1, 6).cong, 0.5); // 5 giờ
  assert.equal(mk(1, 3).cong, 0); // 2 giờ
  assert.equal(mk(1, 9).workedMinutes, 480);
  const live = cell("2026-10-14", [p("in", "2026-10-14T01:00:00Z")]);
  assert.equal(live.kind, "ok");
  assert.equal(live.cong, null);
});

test("công: thiếu giờ ra ở quá khứ là 0; vắng là 0; nghỉ phép không có công; nghỉ lễ không tính công", () => {
  assert.equal(cell("2026-10-12", [p("in", "2026-10-12T01:00:00Z")]).cong, 0);
  assert.equal(cell("2026-10-12", []).cong, 0);
  assert.equal(cell("2026-10-12", [], { isHoliday: true }).cong, 0);
  assert.equal(cell("2026-10-12", [], { hasApprovedLeave: true, leaveKind: "om" }).label, "Ố");
});

test("công: ngưỡng tùy chỉnh và tổng hợp theo tháng", () => {
  const day = "2026-10-12";
  const c = cell(day, [p("in", `${day}T01:00:00Z`), p("out", `${day}T05:00:00Z`)], { fullDayMinutes: 360, halfDayMinutes: 180 });
  assert.equal(c.cong, 0.5); // 4 giờ < 6 giờ
  const full = cell("2026-10-13", [p("in", "2026-10-13T01:00:00Z"), p("out", "2026-10-13T09:00:00Z")]);
  const holiday = cell("2026-10-14", [], { isHoliday: true, todayKey: "2026-10-30" });
  const leave = cell("2026-10-15", [], { hasApprovedLeave: true, todayKey: "2026-10-30" });
  const s = summarize([c, full, holiday, leave]);
  assert.equal(s.cong, 1.5); // 0.5 + 1; nghỉ lễ không tính công
  assert.equal(s.holiday, 1);
  assert.equal(s.leave, 1);
});

test("Chủ nhật tính như ngày thường; lễ chỉ tính khi tăng ca đã duyệt, nhân hệ số", () => {
  const sun = cell("2026-10-11", [p("in", "2026-10-11T01:00:00Z"), p("out", "2026-10-11T09:00:00Z")], { todayKey: "2026-10-30" });
  assert.equal(sun.dayType, "normal");
  assert.equal(sun.cong, 1);
  const s = summarize([sun], { sunday: 1.5, holiday: 2 });
  assert.equal(s.cong, 1);
  assert.equal(s.congQuyDoi, 1); // không nhân hệ số, không cần duyệt tăng ca
  assert.equal(s.premiumPending, 0);
  // Chủ nhật không đi làm vẫn là ô nghỉ, không bị tính vắng.
  assert.equal(cell("2026-10-11", [], { todayKey: "2026-10-30" }).kind, "off");
  const hol = cell("2026-10-14", [p("in", "2026-10-14T01:00:00Z"), p("out", "2026-10-14T09:00:00Z", { overtimeMinutes: 480, overtimeStatus: "approved" })], { isHoliday: true, todayKey: "2026-10-30" });
  assert.equal(summarize([hol], { sunday: 1.5, holiday: 2 }).congQuyDoi, 2);
});

test("workedMinutes cộng từng đoạn vào–ra, bỏ nghỉ trưa", () => {
  const d = "2026-10-12";
  const mins = workedMinutes([
    p("in", `${d}T01:00:00Z`), p("out", `${d}T05:00:00Z`),
    p("in", `${d}T06:00:00Z`), p("out", `${d}T10:00:00Z`),
  ]);
  assert.equal(mins, 480);
});

test("giờ làm trừ nghỉ trưa, vào sớm/ra muộn không cộng thêm trong ngày thường", () => {
  const sc = { start: "07:30", end: "17:30", lunchStart: "11:30", lunchEnd: "13:30" };
  const d = "2026-10-12"; // giờ VN = UTC + 7
  const at = (hm) => { const [h, m] = hm.split(":").map(Number); return new Date(Date.UTC(2026, 9, 12, h - 7, m)).toISOString(); };
  const pair = (a, b) => [p("in", at(a)), p("out", at(b))];
  assert.equal(workedMinutes(pair("07:30", "17:30"), { schedule: sc, clip: true }), 480);
  assert.equal(workedMinutes(pair("07:00", "18:15"), { schedule: sc, clip: true }), 480); // vào sớm, ra muộn: tăng ca tính riêng
  assert.equal(workedMinutes(pair("07:50", "17:30"), { schedule: sc, clip: true }), 460);
  assert.equal(workedMinutes(pair("07:30", "11:30"), { schedule: sc, clip: true }), 240); // chỉ làm buổi sáng
  assert.equal(workedMinutes(pair("07:00", "18:00"), { schedule: sc, clip: false }), 540); // Chủ nhật/lễ: cả buổi trừ nghỉ trưa
  assert.equal(workedMinutes(pair("07:30", "17:30")), 600); // không có lịch: cộng thẳng như cũ
  const c = cell(d, pair("07:30", "17:30"), { schedule: sc });
  assert.equal(c.workedMinutes, 480);
  assert.equal(c.cong, 1);
});

test("đơn tăng ca: tính mọi giờ ngoài giờ làm (trưa, sáng sớm, tối), không tính giờ làm", () => {
  const sc = { start: "07:30", end: "17:30", lunchStart: "11:30", lunchEnd: "13:30" };
  assert.equal(countableOvertime("11:30", "13:30", sc), 120); // cả buổi trưa
  assert.equal(countableOvertime("12:00", "13:00", sc), 60);
  assert.equal(countableOvertime("11:00", "14:00", sc), 120); // phần trong ca không tính
  assert.equal(countableOvertime("06:30", "07:30", sc), 60); // trước giờ vào ca: tính
  assert.equal(countableOvertime("00:01", "02:30", sc), 149); // làm khuya qua nửa đêm, xin cho ngày hôm sau
  assert.equal(countableOvertime("05:00", "09:00", sc), 150); // chỉ phần trước 07:30 tính, 07:30–09:00 là giờ làm
  assert.equal(countableOvertime("17:30", "20:00", sc), 150); // buổi tối sau giờ ra ca: tính khi chưa chấm ra muộn hơn
  assert.equal(countableOvertime("13:30", "12:00", sc), 0);
});

test("tăng ca theo đơn đã duyệt cộng vào tổng tăng ca của tháng", () => {
  const d = "2026-10-12";
  const c = cell(d, [p("in", `${d}T01:00:00Z`), p("out", `${d}T10:00:00Z`)], { extraOvertimeMinutes: 90 });
  assert.equal(c.extraOvertimeMinutes, 90);
  assert.equal(summarize([c]).overtimeMinutes, 90);
});

test("giờ tăng ca theo đơn không mất khi ngày đó không có lượt chấm", () => {
  const c = cell("2026-10-12", [], { extraOvertimeMinutes: 120 });
  assert.equal(summarize([c]).overtimeMinutes, 120);
});

// ---- Tăng ca vào sớm (trước giờ vào ca) ----
const ot = (inHm, outHm, min = 30) => {
  const m = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
  return dayOvertime({ outClock: m(outHm), firstInClock: inHm ? m(inHm) : null, workStart: "07:30", workEnd: "17:30", minMinutes: min });
};

test("vào sớm đủ 30 phút (07:00) thì tính tăng ca", () => {
  const r = ot("07:00", "17:30");
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 30);
  assert.equal(r.earlyMinutes, 30);
});

test("vào sớm 29 phút (07:01) chưa đủ nên không tính", () => {
  const r = ot("07:01", "17:30");
  assert.equal(r.counted, false);
  assert.equal(r.minutes, 0);
});

test("vào 06:50 thì tính 40 phút", () => {
  assert.equal(ot("06:50", "17:30").minutes, 40);
});

test("vào đúng 07:30 hoặc muộn hơn thì không có phần vào sớm", () => {
  assert.equal(ot("07:30", "17:30").counted, false);
  assert.equal(ot("08:10", "17:30").counted, false);
});

test("vào sớm đủ và ra muộn đủ thì cộng hai phần", () => {
  const r = ot("06:50", "18:10");
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 80);
  assert.equal(r.earlyMinutes, 40);
  assert.equal(r.lateOutMinutes, 40);
});

test("mỗi phần tính riêng: vào sớm 20 + ra muộn 20 thì không tính phần nào", () => {
  const r = ot("07:10", "17:50");
  assert.equal(r.counted, false);
  assert.equal(r.minutes, 20);
});

test("vào sớm đủ, ra muộn chưa đủ thì chỉ tính phần vào sớm", () => {
  const r = ot("06:45", "17:50");
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 45);
});

test("chỉ ra muộn đủ 30 phút vẫn tính như trước", () => {
  const r = ot("07:25", "18:00");
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 30);
});

test("ra muộn chưa đủ, không vào sớm: giữ số phút thực tế để hiển thị 'chưa đủ'", () => {
  const r = ot("07:30", "17:50");
  assert.equal(r.counted, false);
  assert.equal(r.minutes, 20);
});

test("không có lượt vào thì không có phần vào sớm", () => {
  const r = ot(null, "18:00");
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 30);
});

test("ngưỡng 0 phút: vào sớm 1 phút cũng tính, không vào sớm không ra muộn thì không tính", () => {
  assert.equal(ot("07:29", "17:30", 0).minutes, 1);
  assert.equal(ot("07:30", "17:30", 0).counted, false);
});

test("ngưỡng 45 phút: vào sớm 40 phút không đủ", () => {
  assert.equal(ot("06:50", "17:30", 45).counted, false);
});

// ---- Đơn tăng ca buổi tối ----
const sched = { start: "07:30", end: "17:30", lunchStart: "11:30", lunchEnd: "13:30" };
const mm = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));

test("đơn tối 18:00–21:00 tính 180 phút khi chưa chấm ra", () => {
  assert.equal(countableOvertime("18:00", "21:00", sched), 180);
  assert.equal(countableOvertime("18:00", "21:00", sched, null), 180);
});

test("đơn tối bắt đầu trước giờ ra ca: phần trong giờ làm không tính", () => {
  assert.equal(countableOvertime("17:00", "20:00", sched), 150); // 17:30–20:00
});

test("đơn trải từ trưa tới tối: cộng giờ nghỉ trưa và buổi tối, bỏ phần giờ làm", () => {
  assert.equal(countableOvertime("11:30", "21:00", sched), 120 + 210);
});

test("đã chấm ra 17:30 (lỡ bấm) rồi tăng ca tối: tính đủ cả đơn", () => {
  assert.equal(countableOvertime("18:30", "21:00", sched, mm("17:30")), 150);
});

test("đã chấm ra 19:00: phần 17:30–19:00 đã tính ở lượt ra nên đơn 18:00–21:00 chỉ còn 19:00–21:00", () => {
  assert.equal(countableOvertime("18:00", "21:00", sched, mm("19:00")), 120);
});

test("đơn nằm trọn trong khoảng đã chấm ra thì không còn gì để tính", () => {
  assert.equal(countableOvertime("18:00", "19:00", sched, mm("20:00")), 0);
});

test("đơn tối không vượt giờ kết thúc, giờ kết thúc không sau giờ bắt đầu thì 0", () => {
  assert.equal(countableOvertime("20:00", "19:00", sched), 0);
  assert.equal(countableOvertime("18:00", "18:00", sched), 0);
});

test("lượt ra bỏ phần đã nằm trong đơn tối (đơn gửi trước khi chấm ra)", () => {
  const windows = [{ start: "18:00", end: "21:00" }];
  assert.equal(requestCoverage(windows, "17:30", mm("21:00")), 180);
  assert.equal(requestCoverage(windows, "17:30", mm("19:00")), 60);
  assert.equal(requestCoverage(windows, "17:30", mm("17:50")), 0);
  assert.equal(requestCoverage([], "17:30", mm("21:00")), 0);
});

test("không tính trùng: đơn 18:00–21:00 rồi chấm ra 21:00 thì lượt ra chỉ còn 17:30–18:00", () => {
  const windows = [{ start: "18:00", end: "21:00" }];
  const r = dayOvertime({ outClock: mm("21:00"), firstInClock: mm("07:30"), workStart: "07:30", workEnd: "17:30", minMinutes: 30, coveredMinutes: requestCoverage(windows, "17:30", mm("21:00")) });
  assert.equal(r.counted, true);
  assert.equal(r.minutes, 30);
  // tổng: 30 (lượt ra) + 180 (đơn) = 210 = đúng 17:30 → 21:00
  assert.equal(r.minutes + countableOvertime("18:00", "21:00", sched), 210);
});

test("không tính trùng: đơn 17:30–20:00 rồi chấm ra 20:00 thì lượt ra không còn phần nào", () => {
  const windows = [{ start: "17:30", end: "20:00" }];
  const r = dayOvertime({ outClock: mm("20:00"), firstInClock: mm("07:30"), workStart: "07:30", workEnd: "17:30", minMinutes: 30, coveredMinutes: requestCoverage(windows, "17:30", mm("20:00")) });
  assert.equal(r.counted, false);
  assert.equal(r.minutes, 0);
});

test("không tính trùng theo thứ tự ngược: chấm ra 19:00 trước, sau đó xin 18:00–21:00", () => {
  const out = dayOvertime({ outClock: mm("19:00"), firstInClock: mm("07:30"), workStart: "07:30", workEnd: "17:30", minMinutes: 30 });
  const req = countableOvertime("18:00", "21:00", sched, mm("19:00"));
  assert.equal(out.minutes, 90);
  assert.equal(req, 120);
  assert.equal(out.minutes + req, 210); // 17:30 → 21:00, không dư không thiếu
});

// ---- Đơn tăng ca sáng sớm / khuya ----
test("đơn sáng sớm trừ phần đã chấm vào sớm, không tính hai lần", () => {
  assert.equal(countableOvertime("06:00", "07:30", sched, null, mm("06:30")), 30); // 06:30–07:30 đã tính ở lượt ra
  assert.equal(countableOvertime("06:00", "07:30", sched, null, mm("07:45")), 90); // vào sau giờ vào ca: không có phần vào sớm
  assert.equal(countableOvertime("06:00", "07:30", sched, null, null), 90);
  assert.equal(requestEarlyCoverage([{ start: "06:00", end: "07:30" }], "07:30", mm("06:30")), 60);
  assert.equal(requestEarlyCoverage([{ start: "06:00", end: "07:30" }], "07:30", mm("07:45")), 0);
  assert.equal(requestEarlyCoverage([{ start: "04:00", end: "05:00" }], "07:30", mm("06:30")), 0);
  // Gửi đơn 06:00–07:30 TRƯỚC khi chấm (đơn tính đủ 90 phút), sau đó chấm vào 06:30: lượt ra bỏ phần 06:30–07:30 đã nằm trong đơn
  const covered = requestEarlyCoverage([{ start: "06:00", end: "07:30" }], "07:30", mm("06:30"));
  const r = dayOvertime({ outClock: mm("17:30"), firstInClock: mm("06:30"), workStart: "07:30", workEnd: "17:30", minMinutes: 30, coveredEarlyMinutes: covered });
  assert.equal(r.counted, false);
  assert.equal(r.minutes, 0);
  // Không có đơn thì lượt ra tự tính đủ 60 phút vào sớm
  assert.equal(dayOvertime({ outClock: mm("17:30"), firstInClock: mm("06:30"), workStart: "07:30", workEnd: "17:30", minMinutes: 30 }).minutes, 60);
});
