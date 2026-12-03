import { TimeField } from "@/components/time-field";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { downloadXlsx } from "@/lib/xlsx-lite";
import { timesheetSheets } from "@/lib/timesheet-xlsx";
import { Bell, ChevronLeft, ChevronRight, Crown, MapPin, X } from "lucide-react";
import { displayPhone, phoneFromLoginEmail } from "@/lib/phone";
import { countableOvertime, workedMinutes } from "@/lib/month-grid";
import { CameraSheet } from "@/components/camera-sheet";
import { PunchMapLink, type PunchWhere } from "@/components/punch-map-link";
import { PermissionGuide } from "@/components/permission-guide";
import { queryPerm, type PermKind } from "@/lib/permissions";
import { errorText, fieldClass, primaryBtn, secondaryBtn } from "@/components/ui";
import { InviteCodeCard } from "@/components/invite-card";
import { AddEmployees } from "@/components/add-employees";
import { ChangePasswordForm } from "@/components/change-password";
import { InstallApp } from "@/components/install-app";
import {
  createCorrection,
  createLeaveRequest,
  getPunchPhoto,
  listCorrections,
  getMySummary,
  listLeaves,
  listOvertimeRequests,
  createOvertimeRequest,
  reviewOvertimeRequest,
  listHistory,
  listRankings,
  exportTimesheet,
  punch,
  reviewCorrection,
  reviewLeave,
  reviewOvertime,
  saveCompany,
  saveLocation,
  setRole,
  adminResetDevice,
  getTodayCheckins,
  adminResetPassword,
  adminUpdateProfile,
  updateProfile,
  whereAmI,
} from "@/lib/attendance.functions";
import type {
  CorrectionRow,
  LeaveRow,
  OvertimeRequestRow,
  LocationRow,
  MissedDay,
  MySummary,
  PersonRow,
  PunchResult,
  PunchRow,
  TodayCheckin,
  TodayCheckins,
  RankLists,
  Role,
  Settings,
  WorkspaceData,
} from "@/lib/attendance-types";
import { correctionTimeText, overtimeSessionLabel, scheduleOf } from "@/lib/attendance-types";
import { coordText, mapsUrl } from "@/lib/map-link";
import { compareByCode } from "@/lib/employee-order";
import {
  formatMeters,
  formatMonthLabel,
  formatVnDay,
  hmToMinutes,
  isEarlyOut,
  minutesToHm,
  mondayIndex,
  daysInMonth,
  shiftMonth,
  vnDateKey,
  vnMinutes,
  vnMonthKey,
  vnTime,
  VN,
} from "@/lib/vn-time";


function isLate(lateMinutes: number, grace: number): boolean {
  return lateMinutes >= Math.max(0, grace);
}

const KIND_LABEL: Record<string, string> = {
  quen: "Quên chấm",
  gps: "GPS lỗi",
  congtac: "Công tác ngoài",
  khac: "Khác",
};

const ROLE_LABEL: Record<Role, string> = {
  employee: "Nhân viên",
  approver: "Người duyệt",
  admin: "Quản trị",
};

function useClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const time = new Intl.DateTimeFormat("vi-VN", {
    timeZone: VN,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(now);
  const hour = Number(
    new Intl.DateTimeFormat("en-GB", { timeZone: VN, hour: "2-digit", hourCycle: "h23" }).format(now),
  );
  const hello = hour < 11 ? "Chào buổi sáng" : hour < 18 ? "Chào buổi chiều" : "Chào buổi tối";
  return { time, hello };
}

function punchLabel(row: PunchRow, settings: Settings): string {
  if (row.status === "corrected") return row.type === "in" ? "Vào — đã sửa" : "Ra — đã sửa";
  if (row.type === "in") {
    return isLate(row.lateMinutes, settings.lateMinutes) ? `Muộn ${row.lateMinutes} phút` : "Đúng giờ";
  }
  return isEarlyOut(row.punchedAt, settings.workEnd) ? "Ra sớm" : "Ra ca";
}

function Badge({ tone, children }: { tone: "ok" | "late" | "muted"; children: string }) {
  const toneClass =
    tone === "ok" ? "bg-ok/15 text-ok" : tone === "late" ? "bg-clay text-white" : "bg-sand text-muted";
  return <span className={`rounded-sm px-2 py-1 text-xs font-semibold ${toneClass}`}>{children}</span>;
}

function toneFor(row: PunchRow, settings: Settings): "ok" | "late" | "muted" {
  if (row.status === "corrected") return "muted";
  if (row.type === "in" && isLate(row.lateMinutes, settings.lateMinutes)) return "late";
  if (row.type === "out" && isEarlyOut(row.punchedAt, settings.workEnd)) return "late";
  return "ok";
}

function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const rad = Math.PI / 180;
  const dLat = (bLat - aLat) * rad;
  const dLng = (bLng - aLng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h))));
}

type GeoState =
  | { status: "wait" }
  | { status: "denied" }
  | { status: "unsupported" }
  | { status: "ok"; lat: number; lng: number; accuracy: number };

/** Theo dõi GPS liên tục để thẻ vị trí hiện đúng khoảng cách tới điểm chấm công. */
function useGeoWatch(): { geo: GeoState; restart: () => void } {
  const [geo, setGeo] = useState<GeoState>({ status: "wait" });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    // Người dùng sang Cài đặt bật quyền rồi quay lại: đăng ký lại để thẻ vị trí tự hết báo lỗi.
    const onVisible = () => {
      if (document.visibilityState === "visible") setNonce((n) => n + 1);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, []);
  useEffect(() => {
    if (!navigator.geolocation) {
      setGeo({ status: "unsupported" });
      return;
    }
    const id = navigator.geolocation.watchPosition(
      (pos) => setGeo({ status: "ok", lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy }),
      (err) => setGeo(err.code === 1 ? { status: "denied" } : { status: "wait" }),
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [nonce]);
  return { geo, restart: () => setNonce((n) => n + 1) };
}

function liveWorkedMinutes(rows: PunchRow[], nowMs: number, settings: Settings): number {
  const points: { type: "in" | "out"; at: string }[] = rows.map((r) => ({ type: r.type, at: r.punchedAt }));
  const last = rows[rows.length - 1];
  // Đang trong ca: tính tạm đến giờ hiện tại
  if (last?.type === "in") points.push({ type: "out", at: new Date(nowMs).toISOString() });
  return workedMinutes(points, { schedule: scheduleOf(settings), clip: true });
}

function dateLine(): string {
  const weekday = new Intl.DateTimeFormat("vi-VN", { timeZone: VN, weekday: "long" }).format(new Date());
  const [y, m, d] = vnDateKey().split("-");
  return `${weekday}, ${d}/${m}/${y}`;
}

function congText(n: number): string {
  return String(n).replace(".", ",");
}

type SuccessInfo = {
  type: "in" | "out";
  result: Extract<PunchResult, { ok: true }>;
  withPhoto: boolean;
  manual: boolean;
};

function clockWithSeconds(iso: string): string {
  return new Intl.DateTimeFormat("vi-VN", { timeZone: VN, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

function weekdayDate(iso: string): string {
  const w = new Intl.DateTimeFormat("vi-VN", { timeZone: VN, weekday: "long" }).format(new Date(iso));
  const [y, m, d] = vnDateKey(iso).split("-");
  return `${w.charAt(0).toUpperCase()}${w.slice(1)}, ${d}/${m}/${y}`;
}

/** Hộp thông báo hiện sau mỗi lần chấm thành công. */
function PunchSuccess({ info, lateFrom, onClose, onDetail }: { info: SuccessInfo; lateFrom: number; onClose: () => void; onDetail: () => void }) {
  const { type, result, withPhoto, manual } = info;
  const late = type === "in" && result.lateMinutes >= lateFrom;
  const status = result.offsite
    ? { text: "Ngoài điểm", cls: "bg-clay/20 text-clay" }
    : late
      ? { text: `Muộn ${result.lateMinutes} phút`, cls: "bg-clay/20 text-clay" }
      : { text: type === "in" ? "Đúng giờ" : "Đã ra ca", cls: "bg-ok/20 text-ok" };
  const via = withPhoto ? (manual ? "Hình ảnh + vị trí nhập tay" : "Hình ảnh có vị trí") : manual ? "Vị trí nhập tay" : "Vị trí GPS";
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const note =
    result.overtimeStatus === "pending"
      ? `Tăng ca ${minutesToHm(result.overtimeMinutes)}, chờ duyệt mới được tính.`
      : result.offsite
        ? "Quản trị và người duyệt đã được báo."
        : late
          ? "Bạn vào muộn hôm nay. Mai mình cố gắng đúng giờ nhé!"
          : type === "in"
          ? "Có bạn, cả đội thêm vui. Hôm nay mình cùng bứt phá nhé!"
          : "Cảm ơn bạn đã nỗ lực hôm nay. Nghỉ ngơi thật tốt nhé!";
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-scrim px-5 py-6 backdrop-blur-sm"
      onPointerDown={(e) => e.target === e.currentTarget && onClose()}
      role="dialog"
      aria-modal="true"
      aria-label={type === "in" ? "Vào ca thành công" : "Ra ca thành công"}
    >
      <div className="max-h-full w-full max-w-sm overflow-y-auto rounded-3xl border border-edge bg-card shadow-2xl">
        <div className="bg-gradient-to-r from-[#ffb400] to-[#ff8a1f] px-5 py-4 text-center">
          <h2 className="font-display text-2xl font-bold text-night">✦ {type === "in" ? "Vào ca" : "Ra ca"} thành công ✦</h2>
        </div>
        <div className="space-y-3 px-6 pt-5 pb-6 text-center">
          <svg viewBox="0 0 200 110" className="mx-auto h-24 w-auto" aria-hidden="true">
            <rect x="22" y="50" width="34" height="54" rx="2" fill="#8a5a00" opacity=".1" />
            <rect x="148" y="40" width="30" height="64" rx="2" fill="#8a5a00" opacity=".1" />
            <rect x="60" y="14" width="80" height="80" rx="12" fill="none" stroke="#ffb400" strokeWidth="3" />
            <path d="M60 26a12 12 0 0 1 12-12h56a12 12 0 0 1 12 12v12H60z" fill="#ffb400" />
            {[78, 92, 106, 120].map((x) => (
              <line key={x} x1={x} y1="8" x2={x} y2="22" stroke="#8a5a00" strokeWidth="3" strokeLinecap="round" />
            ))}
            {[72, 88, 104, 120].map((x, i) => (
              <rect key={x} x={x} y="48" width="12" height="12" rx="3" fill={i === 2 ? "#2f9d6b" : "#ffb400"} />
            ))}
            {[104, 120].map((x) => (
              <rect key={x} x={x} y="66" width="12" height="12" rx="3" fill="#ffb400" />
            ))}
            <path d="M100 54l3 3 6-6" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
            <path d="M44 24v8M40 28h8M168 22v6M165 25h6" stroke="#ffb400" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <p className="font-display text-5xl leading-none font-bold text-ok tabular-nums">{clockWithSeconds(result.punchedAt)}</p>
          <p className="text-sm text-muted">{weekdayDate(result.punchedAt)}</p>
          <p className="text-sm text-muted">
            qua <span className="ml-1 inline-block rounded-full border border-line bg-paper px-3 py-1 text-ink">{via}</span>
          </p>
          <p className="flex items-center justify-center gap-2 text-sm">
            <MapPin className="size-5 shrink-0 text-amber" />
            <span>
              {result.offsite
                ? (result.address ?? `Toạ độ ${coordText(result.lat, result.lng)}`)
                : `${result.nearestName} · cách ${formatMeters(result.distanceMeters)}`}
            </span>
          </p>
          {result.offsite ? (
            <a href={mapsUrl(result.lat, result.lng)} target="_blank" rel="noopener noreferrer" className="inline-block text-sm font-semibold text-amber underline">
              Xem vị trí trên bản đồ
            </a>
          ) : null}
          <span className={`inline-block rounded-full px-4 py-1 text-sm font-semibold ${status.cls}`}>{status.text}</span>
          <p className="border-t border-line pt-3 text-sm leading-6 text-muted">{note}</p>
          <div className="grid grid-cols-2 gap-3 pt-1">
            <button type="button" className={secondaryBtn} onClick={onClose}>
              Đóng
            </button>
            <button type="button" className={primaryBtn} onClick={onDetail}>
              Xem chi tiết
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Thông báo nhắc: hôm trước quên chấm giờ vào hoặc giờ ra. Chỉ nhắc các ngày thiếu MỘT giờ (ngày không chấm gì có thể là ngày nghỉ). */
const REMINDER_DISMISS_KEY = "vaoca_reminder_dismissed";
/** Những ngày nhân viên báo "hôm đó tôi nghỉ" (vd. mất điện sau khi chấm vào): không nhắc lại ngày đó nữa. */
const REMINDER_SKIP_KEY = "vaoca_reminder_skipped_days";

const SKIP_EVENT = "vaoca-skip-change";
let skippedMemory: string[] | null = null;

function readSkippedDays(): string[] {
  if (skippedMemory) return skippedMemory;
  try {
    const raw = typeof window !== "undefined" ? window.localStorage.getItem(REMINDER_SKIP_KEY) : null;
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((d): d is string => typeof d === "string").slice(-90) : [];
  } catch {
    return [];
  }
}

function writeSkippedDays(next: string[]) {
  skippedMemory = next.slice(-90);
  try {
    window.localStorage.setItem(REMINDER_SKIP_KEY, JSON.stringify(skippedMemory));
  } catch {
    // Không lưu được thì chỉ nhớ trong lần mở này.
  }
  window.dispatchEvent(new Event(SKIP_EVENT));
}

/** Danh sách ngày đã bỏ qua, dùng chung cho thẻ nhắc, số trên tab và danh sách Sửa công. */
function useSkippedDays() {
  const [skipped, setSkipped] = useState<string[]>(readSkippedDays);
  useEffect(() => {
    const sync = () => setSkipped(readSkippedDays());
    window.addEventListener(SKIP_EVENT, sync);
    return () => window.removeEventListener(SKIP_EVENT, sync);
  }, []);
  return {
    skipped,
    skip: (day: string) => writeSkippedDays([...readSkippedDays().filter((d) => d !== day), day]),
    restore: (day?: string) => writeSkippedDays(day ? readSkippedDays().filter((d) => d !== day) : []),
  };
}

function MissedReminder({ days, onFix }: { days: MissedDay[]; onFix: (day: string) => void }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return typeof window !== "undefined" && window.localStorage.getItem(REMINDER_DISMISS_KEY) === vnDateKey();
    } catch {
      return false;
    }
  });
  const { skipped, skip } = useSkippedDays();
  const open = days.filter((d) => d.missing !== "both" && !d.pending && !skipped.includes(d.day));
  const first = open[0];
  if (!first || hidden) return null;
  const yesterday = vnDateKey(new Date(Date.now() - 86_400_000));
  const when = first.day === yesterday ? "Hôm qua" : formatVnDay(first.day);
  const hmOf = (iso: string) => minutesToHm(vnMinutes(iso));
  const text =
    first.missing === "out"
      ? `Bạn đã vào ca lúc ${first.inAt ? hmOf(first.inAt) : "--:--"} nhưng chưa chấm giờ ra.`
      : `Bạn đã ra ca lúc ${first.outAt ? hmOf(first.outAt) : "--:--"} nhưng chưa chấm giờ vào.`;
  const dismiss = () => {
    try {
      window.localStorage.setItem(REMINDER_DISMISS_KEY, vnDateKey());
    } catch {
      // Không lưu được thì chỉ ẩn trong lần mở này.
    }
    setHidden(true);
  };
  // Thẻ thông báo nổi: nằm đè lên trên cùng, KHÔNG chiếm chỗ trong bố cục nên khu vực chấm công không bị xê dịch.
  return (
    <div className="pointer-events-none absolute inset-x-0 top-0 z-30 px-3 pt-[max(0.5rem,env(safe-area-inset-top))] md:px-8">
      <div
        role="alert"
        className="reminder-toast pointer-events-auto mx-auto max-w-md space-y-2 rounded-2xl border border-clay bg-card px-3.5 py-3 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.45)] md:max-w-xl"
      >
        <div className="flex items-start gap-2.5">
          <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-clay/20 text-clay">
            <Bell className="size-4" strokeWidth={2.25} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-bold text-ink">
              {when} bạn quên chấm giờ {first.missing === "out" ? "ra" : "vào"}
            </p>
            <p className="mt-0.5 text-xs leading-5 text-muted">{text}</p>
          </div>
          <button
            type="button"
            aria-label="Để sau"
            className="-mr-1 -mt-1 grid size-8 shrink-0 place-items-center rounded-full text-muted"
            onClick={dismiss}
          >
            <X className="size-4" />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            className="h-9 flex-1 rounded-lg bg-gold px-3 text-sm font-bold text-night"
            onClick={() => onFix(first.day)}
          >
            Gửi đơn sửa công
          </button>
          <button
            type="button"
            className="h-9 rounded-lg border border-line px-3 text-xs font-semibold text-ink"
            onClick={() => skip(first.day)}
          >
            Hôm đó tôi nghỉ
          </button>
        </div>
        {open.length > 1 ? <p className="text-[0.7rem] text-muted">Còn {open.length - 1} ngày khác thiếu giờ · Đơn → Sửa công</p> : null}
      </div>
    </div>
  );
}

export function PunchPanel({
  data,
  onChanged,
  onGoRequests,
  onGoHistory,
  onFixDay,
}: {
  data: WorkspaceData;
  onChanged: () => Promise<void>;
  onGoRequests: () => void;
  onGoHistory?: () => void;
  /** Bấm "Gửi đơn sửa công" ở thông báo nhắc: mở tab Đơn → Sửa công với ngày đó. */
  onFixDay?: (day: string) => void;
}) {
  const [success, setSuccess] = useState<SuccessInfo | null>(null);
  const [cameraFor, setCameraFor] = useState<"in" | "out" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<PunchResult | null>(null);
  const [geoFailed, setGeoFailed] = useState<"in" | "out" | null>(null);
  const [pendingPhoto, setPendingPhoto] = useState("");
  const [pendingLoc, setPendingLoc] = useState<{ lat: number; lng: number; accuracy?: number } | null>(null);
  const active = data.locations.filter((loc) => loc.isActive);
  // Đang trong vùng điểm làm việc nào (để ghi tên điểm lên ảnh và dùng chung một địa chỉ đã đệm cho cả điểm).
  const insideLoc = pendingLoc ? (active.find((loc) => distanceM(pendingLoc.lat, pendingLoc.lng, loc.lat, loc.lng) <= loc.radiusMeters) ?? null) : null;
  const last = data.today[data.today.length - 1];
  const clock = useClock();
  // Đã gửi đơn sửa giờ vào (chờ duyệt) mà chưa có dòng vào: coi như đã vào ca, nút chuyển sang Ra ca.
  const hasInRow = data.today.some((row) => row.type === "in");
  const hasOutRow = data.today.some((row) => row.type === "out");
  const pendingIn = !!data.pendingInToday && !hasInRow;
  const primary: "in" | "out" = last?.type === "in" || (pendingIn && !hasOutRow) ? "out" : "in";
  // Mỗi ngày chỉ một lượt vào và một lượt ra: đủ cả hai thì khóa nút, tránh bấm nhầm.
  const dayDone = (hasInRow || pendingIn) && hasOutRow;
  const { geo, restart: restartGeo } = useGeoWatch();
  const guideShown = useRef(false);
  const [guide, setGuide] = useState<{ need: PermKind[]; again: boolean; type: "in" | "out" } | null>(null);
  const [summary, setSummary] = useState<MySummary | null>(null);
  useEffect(() => {
    let cancelled = false;
    getMySummary({ data: vnMonthKey() })
      .then((next) => {
        if (!cancelled) setSummary(next);
      })
      .catch(() => {
        if (!cancelled) setSummary(null);
      });
    return () => {
      cancelled = true;
    };
  }, [data.today.length]);
  const nowMs = Date.now();
  const firstIn = data.today.find((row) => row.type === "in") ?? null;
  const worked = liveWorkedMinutes(data.today, nowMs, data.settings);
  const inLate = firstIn ? isLate(firstIn.lateMinutes, data.settings.lateMinutes) : false;
  const nearest = (() => {
    if (geo.status !== "ok" || active.length === 0) return null;
    let best: { name: string; dist: number; radius: number } | null = null;
    for (const loc of active) {
      const dist = distanceM(geo.lat, geo.lng, loc.lat, loc.lng);
      if (!best || dist < best.dist) best = { name: loc.name, dist, radius: loc.radiusMeters };
    }
    return best;
  })();
  const outside = Boolean(nearest && nearest.dist > nearest.radius);
  const [here, setHere] = useState<string | null>(null);
  const [hereDone, setHereDone] = useState(false);
  const hereKey = geo.status === "ok" && outside ? `${geo.lat.toFixed(4)},${geo.lng.toFixed(4)}` : "";
  useEffect(() => {
    setHereDone(false);
    if (!hereKey || geo.status !== "ok") {
      setHere(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      whereAmI({ data: { lat: geo.lat, lng: geo.lng } })
        .then((r) => {
          if (!cancelled) {
            setHere(r.address);
            setHereDone(true);
          }
        })
        .catch(() => {
          if (!cancelled) setHereDone(true);
        });
    }, 1200);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hereKey]);
  const gpsLabel =
    geo.status === "ok"
      ? geo.accuracy <= 50
        ? { text: "GPS tốt", cls: "text-ok" }
        : geo.accuracy <= 150
          ? { text: "GPS yếu", cls: "text-amber" }
          : { text: "GPS kém", cls: "text-clay" }
      : geo.status === "wait"
        ? { text: "Đang định vị…", cls: "text-muted" }
        : { text: "Chưa có GPS", cls: "text-clay" };
  const monthNo = Number(vnMonthKey().slice(5));
  const cong = summary?.cong ?? 0;
  const standard = summary?.standardDays ?? 0;

  async function submit(type: "in" | "out", lat: number, lng: number, photo: string, locationSource: "gps" | "manual", accuracy?: number) {
    setBusy(true);
    setError("");
    try {
      const next = await punch({ data: { type, lat, lng, photo, locationSource, accuracy } });
      setResult(next);
      if (next.ok) guideShown.current = false;
      if (next.ok) setSuccess({ type, result: next, withPhoto: Boolean(photo), manual: locationSource === "manual" });
      setGeoFailed(null);
      setPendingPhoto("");
      // Mở khóa nút và hiện thông báo thành công ngay; làm mới dữ liệu chạy nền, không bắt người dùng chờ.
      setBusy(false);
      if (next.ok) void onChanged().catch(() => {});
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Điểm vào của nút chấm công. Chỉ khi trình duyệt báo quyền ĐANG BỊ CHẶN mới hiện hướng dẫn;
   * người đã cấp quyền (hoặc chưa được hỏi lần nào) đi thẳng như cũ, không thêm bước nào.
   */
  async function startPunch(type: "in" | "out", again = guideShown.current) {
    const [g, c] = await Promise.all([queryPerm("geolocation"), queryPerm("camera")]);
    const blocked: PermKind[] = [];
    if (g === "denied") blocked.push("geolocation");
    if (c === "denied") blocked.push("camera");
    if (blocked.length > 0) {
      setError("");
      setGuide({ need: blocked, again, type });
      return;
    }
    locateFirst(type);
  }

  function retryAfterGuide() {
    const g = guide;
    guideShown.current = true;
    setGuide(null);
    restartGeo();
    if (!g) return;
    if (pendingPhoto && !g.need.includes("camera")) locateThenSubmit(g.type, pendingPhoto);
    else void startPunch(g.type, true);
  }

  function locateFirst(type: "in" | "out") {
    setBusy(true);
    setError("");
    setPendingLoc(null);
    if (!navigator.geolocation) {
      setGeoFailed(type);
      setBusy(false);
      setError("Máy không có GPS.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const acc = pos.coords.accuracy;
        if (acc != null && acc > 150) {
          setGeoFailed(type);
          setBusy(false);
          setError(`GPS không chính xác (sai số ~${Math.round(acc)} m). Ra nơi thoáng hơn rồi thử lại.`);
          return;
        }
        setPendingLoc({ lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy });
        setCameraFor(type);
        setBusy(false);
      },
      (err) => {
        setBusy(false);
        if (err.code === 1) {
          setGuide({ need: ["geolocation"], again: guideShown.current, type });
          return;
        }
        setGeoFailed(type);
        setError(
          err.code === 2
            ? "Điện thoại đang tắt Định vị (GPS) hoặc không có tín hiệu. Bật GPS rồi thử lại."
            : "Chưa lấy được GPS. Ra nơi thoáng hơn rồi thử lại.",
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  function locateThenSubmit(type: "in" | "out", photo: string) {
    setBusy(true);
    setError("");
    if (!navigator.geolocation) {
      setPendingPhoto(photo);
      setGeoFailed(type);
      setBusy(false);
      setError("Máy không có GPS.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const acc = pos.coords.accuracy;
        if (acc != null && acc > 150) {
          setPendingPhoto(photo);
          setGeoFailed(type);
          setBusy(false);
          setError(`GPS không chính xác (sai số ~${Math.round(acc)} m). Ra nơi thoáng hơn rồi thử lại.`);
          return;
        }
        void submit(type, pos.coords.latitude, pos.coords.longitude, photo, "gps", pos.coords.accuracy);
      },
      (err) => {
        setPendingPhoto(photo);
        setBusy(false);
        if (err.code === 1) {
          setGuide({ need: ["geolocation"], again: guideShown.current, type });
          return;
        }
        setGeoFailed(type);
        setError(
          err.code === 2
            ? "Điện thoại đang tắt Định vị (GPS) hoặc không có tín hiệu. Bật GPS rồi thử lại."
            : "Chưa lấy được GPS. Ra nơi thoáng hơn rồi thử lại.",
        );
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  }

  return (
    <>
    <div className="pz relative flex h-[calc(100%-4.75rem)] min-h-0 flex-col gap-[clamp(0.4rem,1.7dvh,1.25rem)] pb-3">
      <section className="flex shrink-0 items-start justify-between gap-3 px-5 pt-[max(1rem,env(safe-area-inset-top))] md:px-8">
        <div className="min-w-0">
          <p className="text-xs text-muted">{dateLine()}</p>
          <h1 className="pz-title font-display mt-0.5 truncate text-[1.4rem] leading-tight font-bold text-ink md:text-4xl">
            Chào {data.profile.fullName}
          </h1>
        </div>
        <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-full bg-card ring-2 ring-ice">
          <img src={data.profile.avatar || "/punch-logo-dark.png"} alt="" className="size-full object-cover" />
        </span>
      </section>

      <MissedReminder days={data.missedDays ?? []} onFix={(day) => (onFixDay ? onFixDay(day) : onGoRequests())} />

      <div className="mx-5 flex shrink-0 items-center gap-3 rounded-xl border border-line bg-card px-3.5 py-2.5 md:mx-8">
        <MapPin className="size-5 shrink-0 text-amber" strokeWidth={2} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">
            {outside ? "Vị trí của bạn" : (nearest?.name ?? (active[0]?.name || "Điểm chấm công"))}
          </p>
          <p className={`pz-hide-tight text-xs ${outside ? "line-clamp-2 leading-4 text-clay" : "truncate text-muted"}`}>
            {nearest
              ? nearest.dist <= nearest.radius
                ? `Trong phạm vi · cách ${formatMeters(nearest.dist)}`
                : `Ngoài phạm vi · ${here ?? (hereDone && geo.status === "ok" ? `toạ độ ${coordText(geo.lat, geo.lng)}` : "đang tra địa chỉ…")}`
              : active.length === 0
                ? "Chưa có điểm chấm công đang bật"
                : geo.status === "denied"
                  ? (
                    <button type="button" className="underline" onClick={() => setGuide({ need: ["geolocation"], again: false, type: primary })}>
                      Chưa có quyền vị trí · Xem cách bật
                    </button>
                  )
                  : geo.status === "unsupported"
                    ? "Máy không hỗ trợ GPS"
                    : "Đang xác định vị trí của bạn…"}
          </p>
        </div>
        <span className={`shrink-0 text-xs font-semibold ${gpsLabel.cls}`}>{gpsLabel.text}</span>
      </div>

      <div className="shrink-0 text-center">
        <p className="pz-clock font-display text-[clamp(2.25rem,6.5dvh,3.5rem)] leading-none font-bold tabular-nums text-ink md:text-[5rem]">
          {clock.time.slice(0, 5)}
        </p>
        <p className="pz-hide-compact mt-1 text-xs text-muted">
          Ca ngày · {data.settings.workStart} – {data.settings.workEnd} · nghỉ trưa {data.settings.lunchStart}–{data.settings.lunchEnd}
        </p>
      </div>

      <div className="punch-zone flex min-h-0 flex-1 flex-col items-center justify-center px-5">
        <button
          type="button"
          disabled={busy || dayDone || (!data.settings.allowOffsite && active.length === 0)}
          onClick={() => void startPunch(primary)}
          aria-label={busy ? "Đang ghi" : dayDone ? "Đã chấm đủ vào và ra hôm nay" : primary === "in" ? "Vào ca" : "Ra ca"}
          className="punch-float disabled:opacity-40"
        >
          <span className="punch-halo" aria-hidden="true" />
          <span className="punch-invite" aria-hidden="true" />
          <span className="punch-face">
            <img src="/punch-logo-dark.png" alt="" className="punch-logo" />
          </span>
        </button>
        <p className="mt-[clamp(0.75rem,2.4dvh,1.25rem)] text-center font-display text-xl font-bold tracking-wide text-amber md:text-2xl">
          {busy ? "ĐANG GHI…" : dayDone ? "ĐÃ CHẤM ĐỦ HÔM NAY" : primary === "in" ? "CHẠM ĐỂ VÀO CA" : "CHẠM ĐỂ RA CA"}
        </p>
        {dayDone ? (
          <p className="mt-1 text-center text-xs text-muted">Bấm nhầm giờ? Vào mục Đơn để gửi đơn sửa công.</p>
        ) : null}
        {active.length === 0 && !data.settings.allowOffsite ? (
          <p className="mt-2 text-center text-sm text-clay">Chưa có điểm chấm công đang bật.</p>
        ) : null}
        {result && !result.ok ? (
          <p className="mt-2 max-h-16 w-full overflow-y-auto rounded-lg bg-clay px-3 py-1.5 text-xs leading-5 text-night">
            <span className="font-semibold">Ngoài vị trí cho phép. </span>
            {result.message}
          </p>
        ) : null}
        {error ? <p className="mt-2 max-h-16 w-full overflow-y-auto text-center text-xs text-clay">{error}</p> : null}
        {geoFailed && pendingPhoto ? (
          <button type="button" className={`${secondaryBtn} mt-2 h-10 w-full`} onClick={() => locateThenSubmit(geoFailed, pendingPhoto)}>
            Thử lấy GPS lại
          </button>
        ) : null}
      </div>

      {success ? (
        <PunchSuccess
          info={success}
          lateFrom={data.settings.lateMinutes}
          onClose={() => setSuccess(null)}
          onDetail={() => {
            setSuccess(null);
            onGoHistory?.();
          }}
        />
      ) : null}

      <div className="mx-5 grid shrink-0 grid-cols-2 gap-3 md:mx-8">
        <div className="rounded-xl border border-line bg-card px-3.5 py-2.5">
          <p className="text-xs text-muted">Giờ vào</p>
          <p className="font-display text-[1.5rem] leading-tight font-bold whitespace-nowrap tabular-nums text-ink">
            {firstIn ? vnTime(firstIn.punchedAt) : "--:--"}
          </p>
          <p className={`pz-hide-tight text-xs font-semibold ${!firstIn ? "text-muted" : inLate ? "text-clay" : "text-ok"}`}>
            {!firstIn ? "Chưa vào ca" : inLate ? `Muộn ${firstIn.lateMinutes} phút` : "Đúng giờ"}
          </p>
        </div>
        <div className="rounded-xl border border-line bg-card px-3.5 py-2.5">
          <p className="text-xs text-muted">Đã làm hôm nay</p>
          <p className="font-display text-[1.5rem] leading-tight font-bold whitespace-nowrap tabular-nums text-ink">
            {Math.floor(worked / 60)}h {String(worked % 60).padStart(2, "0")}
          </p>
          <p
            className={`pz-hide-tight text-xs font-semibold ${worked >= data.settings.fullDayMinutes ? "text-ok" : worked >= data.settings.halfDayMinutes ? "text-amber" : "text-muted"}`}
          >
            {worked >= data.settings.fullDayMinutes ? "Đủ công" : worked >= data.settings.halfDayMinutes ? "Đủ nửa công" : "Chưa đủ công"}
          </p>
        </div>
      </div>

      <div className="mx-5 flex shrink-0 items-center gap-4 rounded-xl border border-ice/50 bg-ice/15 px-3.5 py-2.5 text-ink md:mx-8">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium">Công tháng {monthNo}</p>
          <p className="font-display text-[1.5rem] leading-tight font-bold tabular-nums">
            {congText(cong)} / {standard || "–"}
          </p>
          <div className="pz-hide-compact mt-1.5 h-1.5 overflow-hidden rounded-full bg-card">
            <div className="h-full rounded-full bg-gold-deep" style={{ width: `${standard ? Math.min(100, (cong / standard) * 100) : 0}%` }} />
          </div>
        </div>
        <button
          type="button"
          onClick={onGoRequests}
          className="shrink-0 rounded-lg bg-ice px-4 py-2.5 text-sm font-semibold text-night"
        >
          Gửi đơn
        </button>
      </div>

      {cameraFor ? (
        <CameraSheet
          stamp={
            pendingLoc
              ? {
                  lat: pendingLoc.lat,
                  lng: pendingLoc.lng,
                  placeName: insideLoc?.name ?? null,
                }
              : null
          }
          // Trong điểm: tra địa chỉ của chính điểm làm việc (mọi người cùng ô nên chỉ một lần tra). Ngoài điểm: tra theo vị trí người chấm.
          lookupAddress={(lat, lng) => {
            const at = insideLoc ? { lat: insideLoc.lat, lng: insideLoc.lng } : { lat, lng };
            return whereAmI({ data: at }).then((r) => r.address);
          }}
          onClose={() => setCameraFor(null)}
          onDenied={() => {
            const type = cameraFor;
            setCameraFor(null);
            setPendingLoc(null);
            setGuide({ need: ["camera"], again: guideShown.current, type });
          }}
          onShot={(photo) => {
            const type = cameraFor;
            setCameraFor(null);
            if (pendingLoc) {
              void submit(type, pendingLoc.lat, pendingLoc.lng, photo, "gps", pendingLoc.accuracy);
              setPendingLoc(null);
            } else {
              locateThenSubmit(type, photo);
            }
          }}
        />
      ) : null}
      {guide ? <PermissionGuide need={guide.need} again={guide.again} onRetry={retryAfterGuide} onClose={() => setGuide(null)} /> : null}
    </div>
    <TodayPunchers selfId={data.profile.userId} lateFrom={data.settings.lateMinutes} refreshKey={data.today.length} />
    </>
  );
}

function checkinChip(c: TodayCheckin, lateFrom: number) {
  if (c.lateMinutes >= lateFrom && c.lateMinutes > 0) return { text: `Muộn ${c.lateMinutes}'`, cls: "bg-clay/20 text-clay" };
  return { text: "Đúng giờ", cls: "bg-ok/15 text-ok" };
}

function CheckinRow({ c, rank, selfId, lateFrom }: { c: TodayCheckin; rank: number; selfId: string; lateFrom: number }) {
  const medal = MEDAL[rank - 1];
  const chip = checkinChip(c, lateFrom);
  return (
    <li className={`flex items-center gap-3 px-3 py-2.5 ${c.userId === selfId ? "bg-ice/10" : ""}`}>
      <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums ${medal ? medal.chip : "bg-sand text-muted"}`}>{rank}</span>
      <RankAvatar name={c.fullName} avatar={c.avatar} className="size-10 text-xs" />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">
          {c.fullName}
          {c.userId === selfId ? " (bạn)" : ""}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
          <span className={`rounded-full px-2 py-0.5 font-semibold ${chip.cls}`}>{chip.text}</span>
          {c.offsite ? <span className="rounded-full bg-sand px-2 py-0.5 text-muted">Ngoài điểm</span> : null}
          {c.lastType === "out" ? <span className="rounded-full bg-sand px-2 py-0.5 text-muted">Đã ra ca</span> : null}
        </p>
      </div>
      <p className="font-display text-2xl leading-none font-bold tabular-nums">{vnTime(c.firstInAt)}</p>
    </li>
  );
}

/** Danh sách những người đã chấm công hôm nay: top 5 người vào sớm nhất, bấm "Xem tất cả" để xem đủ. */
function TodayPunchers({ selfId, lateFrom, refreshKey }: { selfId: string; lateFrom: number; refreshKey: number }) {
  const [top, setTop] = useState<TodayCheckins | null>(null);
  const [all, setAll] = useState<TodayCheckins | null>(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getTodayCheckins({ data: { all: false } })
      .then((r) => !cancelled && setTop(r))
      .catch((err) => !cancelled && setError(errorText(err)));
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  function openAll() {
    setOpen(true);
    setAll(null);
    getTodayCheckins({ data: { all: true } })
      .then(setAll)
      .catch((err) => setError(errorText(err)));
  }

  const punched = top?.punched ?? 0;
  const total = top?.total ?? 0;
  return (
    <section className="mx-5 mt-1 mb-6 md:mx-8" aria-label="Những người đã chấm công hôm nay">
      <div className="flex items-end justify-between gap-3 pb-2">
        <div>
          <h2 className="font-display text-xl font-bold">Hôm nay đã chấm công</h2>
          <p className="text-xs text-muted">{top ? `${punched}/${total} người đã vào ca · xếp theo giờ vào` : "Đang tải…"}</p>
        </div>
        {top && punched > 5 ? (
          <button type="button" className="shrink-0 text-sm font-semibold text-amber" onClick={openAll}>
            Xem tất cả ({punched})
          </button>
        ) : null}
      </div>
      {top && total > 0 ? (
        <div className="mb-3 h-1.5 overflow-hidden rounded-full bg-sand">
          <div className="h-full rounded-full bg-ice" style={{ width: `${Math.min(100, Math.round((punched / total) * 100))}%` }} />
        </div>
      ) : null}
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {top && top.people.length === 0 ? (
        <p className="rounded-xl border border-dashed border-line bg-card px-3.5 py-4 text-center text-sm text-muted">Chưa có ai chấm công. Hãy là người đầu tiên hôm nay!</p>
      ) : null}
      {top && top.people.length > 0 ? (
        <ol className="divide-y divide-line overflow-hidden rounded-xl border border-edge bg-card">
          {top.people.map((c, i) => (
            <CheckinRow key={c.userId} c={c} rank={i + 1} selfId={selfId} lateFrom={lateFrom} />
          ))}
        </ol>
      ) : null}
      {top && punched > 5 ? (
        <button type="button" className={`${secondaryBtn} mt-3 h-11 w-full`} onClick={openAll}>
          Xem tất cả {punched} người
        </button>
      ) : null}

      {open ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-scrim" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
          <div className="flex max-h-[85dvh] w-full max-w-md flex-col rounded-t-2xl border border-edge bg-paper md:max-w-xl">
            <div className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
              <div>
                <h3 className="font-display text-xl font-bold">Đã chấm công hôm nay</h3>
                <p className="text-xs text-muted">{punched}/{total} người đã vào ca · xếp theo giờ vào</p>
              </div>
              <button type="button" aria-label="Đóng" className="grid size-9 place-items-center rounded-md border border-edge bg-card text-lg" onClick={() => setOpen(false)}>
                ×
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
              {!all ? <p className="px-4 py-6 text-sm text-muted">Đang tải…</p> : null}
              {all ? (
                <ol className="divide-y divide-line">
                  {all.people.map((c, i) => (
                    <CheckinRow key={c.userId} c={c} rank={i + 1} selfId={selfId} lateFrom={lateFrom} />
                  ))}
                </ol>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

const AVATAR_MAX = 180_000;

function compressAvatar(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const size = 480;
      const canvas = document.createElement("canvas");
      canvas.width = size;
      canvas.height = size;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error("Không xử lý được ảnh"));
        return;
      }
      const scale = Math.max(size / img.width, size / img.height);
      const width = img.width * scale;
      const height = img.height * scale;
      ctx.drawImage(img, (size - width) / 2, (size - height) / 2, width, height);
      let quality = 0.82;
      let data = canvas.toDataURL("image/jpeg", quality);
      while (data.length > AVATAR_MAX && quality > 0.4) {
        quality -= 0.1;
        data = canvas.toDataURL("image/jpeg", quality);
      }
      URL.revokeObjectURL(url);
      if (data.length > AVATAR_MAX) reject(new Error("Ảnh quá nặng. Chọn ảnh nhỏ hơn."));
      else resolve(data);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Không đọc được ảnh"));
    };
    img.src = url;
  });
}

export function ProfilePanel({
  data,
  onChanged,
}: {
  data: WorkspaceData;
  onChanged: () => Promise<void>;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const shown = draft || data.profile.avatar || "";
  const initial = (data.profile.fullName || "N").trim().charAt(0).toUpperCase();

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError("");
    setSaved(false);
    try {
      setDraft(await compressAvatar(file));
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function saveAvatar() {
    setBusy(true);
    setError("");
    try {
      await updateProfile({ data: { avatar: draft } });
      setDraft("");
      setSaved(true);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col items-center rounded-xl border border-edge bg-card px-4 py-5">
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="relative grid size-28 place-items-center overflow-hidden rounded-full bg-paper text-2xl font-medium ring-4 ring-ice"
          aria-label="Đổi ảnh đại diện"
        >
          {shown ? <img src={shown} alt="" className="size-28 object-cover" /> : initial}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            void onFile(e.target.files?.[0]);
            e.target.value = "";
          }}
        />
        {draft ? (
          <div className="mt-3 grid w-full grid-cols-2 gap-2">
            <button type="button" className={secondaryBtn} onClick={() => setDraft("")} disabled={busy}>
              Hủy
            </button>
            <button type="button" className={primaryBtn} onClick={() => void saveAvatar()} disabled={busy}>
              {busy ? "Đang lưu…" : "Lưu ảnh"}
            </button>
          </div>
        ) : (
          <button type="button" className="mt-3 text-sm font-medium text-ink underline" onClick={() => fileRef.current?.click()}>
            Đổi ảnh đại diện
          </button>
        )}
        {error ? <p className="mt-2 text-sm text-clay">{error}</p> : null}
        {saved && !draft ? <p className="mt-2 text-sm text-ok">Đã lưu ảnh đại diện.</p> : null}
        <p className="mt-4 text-xs font-semibold text-amber">{data.companyName}</p>
        <p className="font-display text-3xl font-bold">{data.profile.fullName || "Nhân viên"}</p>
        <span className="mt-1 rounded-full bg-sand px-3 py-0.5 text-xs font-semibold text-muted">{ROLE_LABEL[data.profile.role]}</span>
      </div>

      <div className="rounded-xl border border-edge bg-card p-3.5">
        <dl className="divide-y divide-line text-sm">
          {(
            [
              ["Họ tên", data.profile.fullName],
              ["Số đăng nhập", data.profile.phone ? displayPhone(data.profile.phone) : "Chưa gắn"],
              ["Mã nhân viên", data.profile.employeeCode],
              ["Phòng ban", data.profile.department],
              ["Chức danh", data.profile.jobTitle],
              ["Ngày vào làm", data.profile.startedOn ? data.profile.startedOn.split("-").reverse().join("/") : null],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex items-center justify-between gap-4 py-2.5 first:pt-0">
              <dt className="text-muted">{label}</dt>
              <dd className={`min-w-0 truncate text-right font-medium ${value ? "" : "text-muted"}`}>{value || "Chưa cập nhật"}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">Bạn chỉ tự đổi được ảnh đại diện. Họ tên và các thông tin còn lại do quản trị cập nhật.</p>
        <PasswordFold />
        <div className="mt-4">
          <InstallApp />
        </div>
      </div>
    </div>
  );
}

function PasswordFold() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  return (
    <div className="mt-4 border-t border-line pt-4">
      {done ? <p className="mb-2 text-sm text-ok">Đã đổi mật khẩu.</p> : null}
      {open ? (
        <ChangePasswordForm
          onDone={() => {
            setOpen(false);
            setDone(true);
          }}
          onSkip={() => setOpen(false)}
          skipLabel="Hủy"
        />
      ) : (
        <button type="button" className={`${secondaryBtn} w-full`} onClick={() => { setDone(false); setOpen(true); }}>
          Đổi mật khẩu
        </button>
      )}
    </div>
  );
}

function PunchLine({ row, settings }: { row: PunchRow; settings: Settings }) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [where, setWhere] = useState<PunchWhere | null>(null);
  return (
    <article className="rounded-md border border-line border-l-4 border-l-ink bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-display text-3xl leading-none font-semibold tabular-nums">{vnTime(row.punchedAt)}</p>
          <p className="text-sm text-muted">
            {row.nearestName ?? "Không rõ điểm"}
            {row.distanceMeters != null ? ` · ${formatMeters(row.distanceMeters)}` : ""}
            {row.offsite ? " · Ngoài điểm" : ""}
            {row.lateMinutes >= settings.lateMinutes ? ` · Muộn ${row.lateMinutes} phút` : ""}
            {row.overtimeStatus === "pending" ? ` · Tăng ca ${minutesToHm(row.overtimeMinutes)} chờ duyệt` : ""}
            {row.overtimeStatus === "approved" ? ` · Tăng ca ${minutesToHm(row.overtimeMinutes)} đã tính` : ""}
            {row.overtimeStatus === "rejected" ? " · Tăng ca không được tính" : ""}
            {row.locationSource === "manual" ? " · vị trí thủ công" : ""}
          </p>
        </div>
        <Badge tone={toneFor(row, settings)}>{punchLabel(row, settings)}</Badge>
      </div>
      {row.hasPhoto ? (
        <button
          type="button"
          className="mt-2 text-sm font-semibold text-ink"
          onClick={() => {
            void getPunchPhoto({ data: row.id })
              .then((res) => {
                setWhere({ lat: res.lat, lng: res.lng, address: res.address });
                setPhoto(res.photo);
              })
              .catch(() => setPhoto(null));
          }}
        >
          Xem ảnh
        </button>
      ) : null}
      {photo ? (
        <>
          <img src={photo} alt="Ảnh chấm công" className="mt-3 h-auto w-full rounded-md" />
          <PunchMapLink where={where} />
        </>
      ) : null}
    </article>
  );
}

export function HistoryPanel({ settings }: { settings: Settings }) {
  const [month, setMonth] = useState(vnMonthKey());
  const [rows, setRows] = useState<PunchRow[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [summary, setSummary] = useState<MySummary | null>(null);

  useEffect(() => {
    let cancelled = false;
    setSummary(null);
    getMySummary({ data: month })
      .then((next) => {
        if (!cancelled) setSummary(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [month]);

  useEffect(() => {
    let cancelled = false;
    setRows(null);
    setPicked(null);
    listHistory({ data: month })
      .then((next) => {
        if (!cancelled) setRows(next);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, [month]);

  const grouped = new Map<string, PunchRow[]>();
  for (const row of rows ?? []) {
    const key = vnDateKey(row.punchedAt);
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
  }
  const stats = summarizeMonth(grouped, settings);
  const visible = picked ? [...grouped.entries()].filter(([day]) => day === picked) : [...grouped.entries()];

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line bg-card" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Tháng trước">
          <ChevronLeft className="size-5" />
        </button>
        <h2 className="font-display text-2xl font-semibold">{formatMonthLabel(month)}</h2>
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line bg-card" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Tháng sau">
          <ChevronRight className="size-5" />
        </button>
      </div>
      <div className="rounded-xl border border-ice/50 bg-ice/15 px-3.5 py-3 text-ink">
        <p className="text-xs font-medium">Công {formatMonthLabel(month)}</p>
        <p className="font-display text-3xl leading-tight font-bold tabular-nums">
          {summary ? `${congText(summary.cong)} / ${summary.standardDays}` : "…"}
        </p>
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-card">
          <div className="h-full rounded-full bg-gold-deep" style={{ width: `${summary ? Math.min(100, (summary.cong / Math.max(1, summary.standardDays)) * 100) : 0}%` }} />
        </div>
        <p className="mt-1.5 text-[0.7rem]">Ngày lễ chỉ tính khi tăng ca được duyệt, nhân hệ số của công ty. Chủ nhật tính như ngày thường.</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Stat label="Ngày có mặt" value={String(stats.days)} />
        <Stat label="Vào muộn" value={String(stats.late)} />
        <Stat label="Ra sớm" value={String(stats.early)} />
        <Stat label="Thiếu giờ ra" value={String(stats.missingOut)} />
      </div>
      <MonthGrid month={month} days={stats.marks} picked={picked} onPick={(day) => setPicked((current) => (current === day ? null : day))} />
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {rows == null ? <p className="text-sm text-muted">Đang tải lịch sử…</p> : null}
      {rows && rows.length === 0 ? <p className="rounded-md border border-dashed border-line bg-card p-4 text-sm text-muted">Tháng này chưa có lần chấm nào.</p> : null}
      {picked && visible.length === 0 ? <p className="text-sm text-muted">Ngày này chưa có lần chấm.</p> : null}
      {visible.map(([day, items]) => {
        const story = dayStory(items, settings);
        return (
          <section key={day} className="space-y-2">
            <h3 className="text-sm font-semibold text-muted">{formatVnDay(day)}</h3>
            <div className="grid grid-cols-2 gap-2">
              <p className={`rounded-md bg-card px-3 py-3 text-sm font-medium ${story.onTime ? "text-ink" : "text-clay"}`}>
                {story.late}
              </p>
              <p className="rounded-md bg-card px-3 py-3 text-sm font-medium text-ink">{story.overtime}</p>
            </div>
            {items.map((row) => (
              <PunchLine key={row.id} row={row} settings={settings} />
            ))}
          </section>
        );
      })}
    </div>
  );
}

function dayStory(items: PunchRow[], settings: Settings): { late: string; overtime: string; onTime: boolean } {
  const sorted = [...items].sort((a, b) => a.punchedAt.localeCompare(b.punchedAt));
  const firstIn = sorted.find((row) => row.type === "in");
  const lastOut = [...sorted].reverse().find((row) => row.type === "out");
  const late = !firstIn ? "Chưa vào ca" : isLate(firstIn.lateMinutes, settings.lateMinutes) ? `Muộn ${firstIn.lateMinutes} phút` : "Đúng giờ";
  if (!lastOut) return { late, overtime: "Chưa ra ca", onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
  if (lastOut.overtimeMinutes <= 0) return { late, overtime: "Không tăng ca", onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
  const hours = minutesToHm(lastOut.overtimeMinutes);
  if (lastOut.overtimeStatus === "approved") return { late, overtime: `Tăng ca ${hours} · đã tính`, onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
  if (lastOut.overtimeStatus === "pending") return { late, overtime: `Tăng ca ${hours} · chờ duyệt`, onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
  if (lastOut.overtimeStatus === "rejected") return { late, overtime: `Tăng ca ${hours} · không tính`, onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
  return { late, overtime: `Tăng ca ${hours} · chưa đủ ${settings.overtimeMinMinutes} phút, không tính`, onTime: !isLate(firstIn?.lateMinutes ?? 0, settings.lateMinutes) };
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-line bg-card px-3.5 py-2.5">
      <p className="text-xs text-muted">{label}</p>
      <p className="font-display text-3xl font-bold tabular-nums">{value}</p>
    </div>
  );
}

type DayMark = "none" | "ok" | "late" | "open" | "off";

function summarizeMonth(grouped: Map<string, PunchRow[]>, settings: Settings) {
  let days = 0;
  let late = 0;
  let early = 0;
  let missingOut = 0;
  const marks = new Map<string, DayMark>();
  const today = vnDateKey();
  for (const [day, items] of grouped) {
    const sorted = [...items].sort((a, b) => a.punchedAt.localeCompare(b.punchedAt));
    const firstIn = sorted.find((row) => row.type === "in");
    const lastOut = [...sorted].reverse().find((row) => row.type === "out");
    if (!firstIn) continue;
    days += 1;
    const wasLate = isLate(firstIn.lateMinutes, settings.lateMinutes);
    if (wasLate) late += 1;
    if (lastOut && isEarlyOut(lastOut.punchedAt, settings.workEnd)) early += 1;
    const stillOpen = !lastOut || sorted[sorted.length - 1]?.type === "in";
    if (stillOpen && day < today) missingOut += 1;
    const mark: DayMark = firstIn.offsite
      ? "off"
      : stillOpen && day === today
        ? "open"
        : wasLate
          ? "late"
          : "ok";
    marks.set(day, mark);
  }
  return { days, late, early, missingOut, marks };
}

function MonthGrid({
  month,
  days,
  picked,
  onPick,
}: {
  month: string;
  days: Map<string, DayMark>;
  picked: string | null;
  onPick: (day: string) => void;
}) {
  const count = daysInMonth(month);
  const lead = mondayIndex(`${month}-01`);
  const cells: Array<string | null> = [...Array(lead).fill(null)];
  for (let day = 1; day <= count; day += 1) cells.push(`${month}-${String(day).padStart(2, "0")}`);
  return (
    <div className="rounded-xl border border-line bg-card p-3">
      <div className="grid grid-cols-7 text-center text-xs text-muted">
        {["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map((label) => (
          <span key={label} className="py-1">{label}</span>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((day, index) =>
          day ? (
            <button
              key={day}
              type="button"
              onClick={() => onPick(day)}
              className={`relative grid h-11 place-items-center rounded-lg text-sm tabular-nums ${
                picked === day ? "bg-card font-bold text-ink ring-2 ring-amber" : markClass(days.get(day) ?? "none")
              }`}
            >
              {Number(day.slice(8))}
              {days.get(day) && days.get(day) !== "none" ? (
                <span
                  className={`absolute bottom-1 size-1.5 rounded-full ${
                    picked === day ? "bg-amber" : days.get(day) === "ok" ? "bg-ok" : days.get(day) === "open" ? "bg-ice" : "bg-clay"
                  }`}
                />
              ) : null}
            </button>
          ) : (
            <span key={`empty-${index}`} />
          ),
        )}
      </div>
    </div>
  );
}

function markClass(mark: DayMark): string {
  if (mark === "ok") return "font-semibold text-ink";
  if (mark === "late" || mark === "off") return "font-semibold text-clay";
  if (mark === "open") return "font-semibold text-ink";
  return "text-muted";
}

export function RequestsPanel({
  canReview,
  maxCorrections,
  userId,
  workStart,
  workEnd,
  settings,
  missedDays = [],
  initialFixDay = null,
  onChanged,
}: {
  canReview: boolean;
  maxCorrections: number;
  userId: string;
  workStart: string;
  workEnd: string;
  settings?: Settings;
  /** Ngày thiếu giờ vào/ra do app tự dò (xem getWorkspace). */
  missedDays?: MissedDay[];
  /** Ngày mở sẵn khi vào tab Sửa công (từ thông báo nhắc). */
  initialFixDay?: string | null;
  onChanged: () => Promise<void>;
}) {
  const [view, setView] = useState<"review" | "fix" | "leave" | "overtime" | "mine">("fix");
  const { skipped: skippedDays } = useSkippedDays();
  const [rows, setRows] = useState<CorrectionRow[] | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});

  async function load() {
    const next = await listCorrections();
    setRows(next);
  }

  useEffect(() => {
    let cancelled = false;
    listCorrections()
      .then((next) => {
        if (!cancelled) setRows(next);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function review(id: number, decision: "approved" | "rejected") {
    setError("");
    try {
      await reviewCorrection({ data: { id, decision, reviewNote: reviewNotes[id] ?? "" } });
      await load();
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const pending = (rows ?? []).filter((row) => row.status === "pending");
  const used = (rows ?? []).filter(
    (row) => row.userId === userId && row.status !== "rejected" && vnMonthKey(row.createdAt) === vnMonthKey(),
  ).length;
  const archive = (rows ?? []).filter((row) => !canReview || row.status !== "pending");

  const tabs: { id: typeof view; label: string; badge?: number }[] = [
    ...(canReview ? [{ id: "review" as const, label: "Chờ duyệt", badge: pending.length }] : []),
    { id: "fix", label: "Sửa công", badge: missedDays.filter((d) => d.missing !== "both" && !d.pending && !skippedDays.includes(d.day)).length },
    { id: "leave", label: "Xin nghỉ" },
    { id: "overtime", label: "Tăng ca" },
    { id: "mine", label: canReview ? "Tất cả" : "Đã gửi" },
  ];
  const tab = tabs.some((t) => t.id === view) ? view : "fix";

  return (
    <div className="space-y-4">
      <div className="flex gap-1 rounded-xl border border-line bg-card p-1" role="tablist" aria-label="Loại đơn">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setView(t.id)}
            className={`flex-1 rounded-lg px-2 py-2 text-sm font-semibold ${tab === t.id ? "bg-ice text-night" : "text-muted"}`}
          >
            {t.label}
            {t.badge ? <span className="ml-1.5 rounded-full bg-clay px-1.5 text-xs text-night">{t.badge}</span> : null}
          </button>
        ))}
      </div>
      {canReview && tab === "review" ? (
        <section className="space-y-2">
          <div className="flex items-end justify-between">
            <h2 className="font-display text-2xl font-semibold">Đơn chờ duyệt</h2>
            <p className="text-sm font-semibold tabular-nums text-clay">{pending.length}</p>
          </div>
          {pending.length === 0 ? (
            <p className="rounded-md border border-dashed border-line bg-card p-4 text-sm text-muted">Không có đơn chờ.</p>
          ) : null}
          {pending.map((row) => (
            <article key={row.id} className="space-y-3 rounded-md border border-line bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{row.fullName}</p>
                  <p className="text-sm text-muted">{formatVnDay(row.attendanceDate)}</p>
                </div>
                <span className="rounded-full bg-sand px-2 py-1 text-xs font-semibold">
                  {correctionTimeText(row)}
                </span>
              </div>
              <p className="text-sm">
                <span className="font-medium">{KIND_LABEL[row.kind] ?? row.kind}.</span> {row.note}
              </p>
              <input
                className={fieldClass}
                placeholder="Ghi chú khi duyệt, nếu cần"
                value={reviewNotes[row.id] ?? ""}
                onChange={(e) => setReviewNotes((current) => ({ ...current, [row.id]: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={primaryBtn} onClick={() => void review(row.id, "approved")}>Duyệt</button>
                <button type="button" className={secondaryBtn} onClick={() => void review(row.id, "rejected")}>Từ chối</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}
      {tab === "fix" ? (
        <FixSection
          missedDays={missedDays}
          initialFixDay={initialFixDay}
          workStart={workStart}
          workEnd={workEnd}
          used={used}
          maxCorrections={maxCorrections}
          onSent={async (auto) => {
            setError("");
            setNotice(auto ? "Đã sửa công. Đơn được duyệt ngay." : "Đã gửi đơn sửa công. Người phụ trách sẽ duyệt.");
            await load();
            await onChanged();
          }}
        />
      ) : null}
      {notice ? <p className="text-base font-semibold text-ok">{notice}</p> : null}
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {tab === "leave" ? <LeaveSection canReview={canReview} userId={userId} onChanged={onChanged} /> : null}
      {tab === "overtime" ? <OvertimeSection canReview={canReview} userId={userId} settings={settings ?? ({ workStart, workEnd, lunchStart: "11:30", lunchEnd: "13:30", overtimeMinMinutes: 30 } as Settings)} onChanged={onChanged} /> : null}
      {tab === "mine" ? (
      <section className="space-y-2">
        <h3 className="font-semibold">{canReview ? "Tất cả đơn" : "Đơn của tôi"}</h3>
        {rows == null ? <p className="text-sm text-muted">Đang tải đơn…</p> : null}
        {rows && archive.length === 0 ? <p className="text-sm text-muted">Chưa có đơn nào.</p> : null}
        {archive.map((row) => (
          <article key={`all-${row.id}`} className="rounded-xl border border-line bg-card px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium">{row.fullName}</p>
              <Badge tone={row.status === "approved" ? "ok" : row.status === "rejected" ? "late" : "muted"}>
                {row.status === "approved" ? "Đã duyệt" : row.status === "rejected" ? "Từ chối" : "Chờ duyệt"}
              </Badge>
            </div>
            <p className="mt-1 text-sm text-muted">
              {formatVnDay(row.attendanceDate)} · {correctionTimeText(row)} · {KIND_LABEL[row.kind] ?? row.kind}
            </p>
            <p className="mt-1 text-sm">{row.note}</p>
            {row.reviewNote ? <p className="mt-1 text-sm text-muted">Ghi chú duyệt: {row.reviewNote}</p> : null}
          </article>
        ))}
      </section>
      ) : null}
    </div>
  );
}

type FixTarget = { day: string; missing: "in" | "out" | "both" | null; inAt: string | null; outAt: string | null };

const hmOfIso = (iso: string) => minutesToHm(vnMinutes(iso));

function defaultFixNote(kind: string, mode: "in" | "out" | "both" | ""): string {
  const what = mode === "in" ? "giờ vào" : mode === "out" ? "giờ ra" : "giờ vào và giờ ra";
  if (!mode) return "";
  if (kind === "quen") return `Quên chấm ${what}`;
  if (kind === "gps") return `GPS lỗi, không chấm được ${what}`;
  if (kind === "congtac") return `Công tác ngoài, chưa chấm ${what}`;
  return "";
}

/** Tab "Sửa công": liệt kê các ngày app tự thấy thiếu giờ, bấm vào là mở form đã điền sẵn. */
function FixSection({
  missedDays,
  initialFixDay,
  workStart,
  workEnd,
  used,
  maxCorrections,
  onSent,
}: {
  missedDays: MissedDay[];
  initialFixDay: string | null;
  workStart: string;
  workEnd: string;
  used: number;
  maxCorrections: number;
  onSent: (autoApproved: boolean) => Promise<void>;
}) {
  const [target, setTarget] = useState<FixTarget | null>(() => {
    const hit = initialFixDay ? missedDays.find((d) => d.day === initialFixDay && !d.pending) : undefined;
    return hit ? { day: hit.day, missing: hit.missing, inAt: hit.inAt, outAt: hit.outAt } : null;
  });
  const [pickOther, setPickOther] = useState(false);
  const [otherDate, setOtherDate] = useState(vnDateKey(new Date(Date.now() - 86_400_000)));
  const [looking, setLooking] = useState(false);
  const { skipped, skip, restore } = useSkippedDays();
  const yesterday = vnDateKey(new Date(Date.now() - 86_400_000));

  async function openOther() {
    setLooking(true);
    try {
      const rows = await listHistory({ data: otherDate.slice(0, 7) });
      const ofDay = rows.filter((r) => vnDateKey(r.punchedAt) === otherDate);
      const inRow = ofDay.find((r) => r.type === "in");
      const outRow = [...ofDay].reverse().find((r) => r.type === "out");
      const missing = !inRow && !outRow ? "both" : !inRow ? "in" : !outRow ? "out" : null;
      setTarget({ day: otherDate, missing, inAt: inRow?.punchedAt ?? null, outAt: outRow?.punchedAt ?? null });
    } catch {
      setTarget({ day: otherDate, missing: null, inAt: null, outAt: null });
    } finally {
      setLooking(false);
    }
  }

  if (target) {
    return (
      <FixForm
        key={target.day}
        target={target}
        workStart={workStart}
        workEnd={workEnd}
        used={used}
        maxCorrections={maxCorrections}
        onBack={() => setTarget(null)}
        onSent={async (auto) => {
          setTarget(null);
          setPickOther(false);
          await onSent(auto);
        }}
      />
    );
  }

  const partial = missedDays.filter((d) => d.missing !== "both" && !skipped.includes(d.day));
  const hidden = missedDays.filter((d) => d.missing !== "both" && skipped.includes(d.day));
  const whole = missedDays.filter((d) => d.missing === "both");
  const toTarget = (d: MissedDay): FixTarget => ({ day: d.day, missing: d.missing, inAt: d.inAt, outAt: d.outAt });
  const dayTitle = (day: string) => `${formatVnDay(day)}${day === yesterday ? " (hôm qua)" : ""}`;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="font-display text-2xl font-bold">Sửa công</h2>
        <p className="text-sm text-muted">
          Tháng này đã dùng {used}/{maxCorrections} đơn. Bấm vào ngày bị thiếu, giờ sẽ được điền sẵn cho bạn.
        </p>
      </div>
      {partial.length === 0 ? (
        <p className="rounded-xl border border-line bg-card p-4 text-base font-semibold text-ok">✓ Những ngày gần đây bạn đã chấm đủ giờ vào và ra.</p>
      ) : null}
      {partial.map((d) => (
        <article key={d.day} className="space-y-2 rounded-xl border border-line bg-card p-3.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-lg font-bold">{dayTitle(d.day)}</p>
            {d.pending ? null : (
              <button
                type="button"
                aria-label="Bỏ qua ngày này (nghỉ hoặc bấm nhầm)"
                title="Bỏ qua ngày này (nghỉ hoặc bấm nhầm)"
                className="-mt-1 -mr-1 grid size-9 shrink-0 place-items-center rounded-full text-xl leading-none text-muted hover:bg-sand"
                onClick={() => skip(d.day)}
              >
                ×
              </button>
            )}
          </div>
          <p className="text-sm">
            {d.missing === "out"
              ? `Đã vào ${d.inAt ? hmOfIso(d.inAt) : "--:--"} · chưa có giờ ra`
              : `Đã ra ${d.outAt ? hmOfIso(d.outAt) : "--:--"} · chưa có giờ vào`}
          </p>
          {d.pending ? (
            <Badge tone="muted">Đã gửi đơn, đang chờ duyệt</Badge>
          ) : (
            <button type="button" className={`${primaryBtn} w-full`} onClick={() => setTarget(toTarget(d))}>
              Sửa ngày này
            </button>
          )}
        </article>
      ))}
      {hidden.length > 0 ? (
        <p className="text-xs text-muted">
          Đã bỏ qua {hidden.length} ngày (nghỉ hoặc bấm nhầm).{" "}
          <button type="button" className="font-semibold underline" onClick={() => restore()}>
            Hiện lại
          </button>
        </p>
      ) : null}
      {whole.length > 0 ? (
        <details className="rounded-xl border border-line bg-card p-3.5">
          <summary className="cursor-pointer text-sm font-semibold">Ngày không có lượt chấm nào ({whole.length} ngày)</summary>
          <p className="mt-2 text-xs text-muted">Chỉ bấm nếu hôm đó bạn có đi làm. Ngày nghỉ thì bỏ qua.</p>
          <div className="mt-2 space-y-2">
            {whole.map((d) => (
              <div key={d.day} className="flex items-center justify-between gap-3">
                <p className="text-sm font-medium">{dayTitle(d.day)}</p>
                {d.pending ? (
                  <Badge tone="muted">Chờ duyệt</Badge>
                ) : (
                  <button type="button" className="rounded-lg border border-line px-3 py-2 text-sm font-semibold" onClick={() => setTarget(toTarget(d))}>
                    Hôm đó tôi có đi làm
                  </button>
                )}
              </div>
            ))}
          </div>
        </details>
      ) : null}
      {pickOther ? (
        <div className="space-y-2 rounded-xl border border-line bg-card p-3.5">
          <label className="block space-y-1 text-sm">
            Chọn ngày cần sửa
            <input className={fieldClass} type="date" value={otherDate} max={vnDateKey()} onChange={(e) => setOtherDate(e.target.value)} />
          </label>
          <button type="button" className={`${primaryBtn} w-full`} disabled={looking || !otherDate} onClick={() => void openOther()}>
            {looking ? "Đang kiểm tra…" : "Tiếp tục"}
          </button>
        </div>
      ) : (
        <button type="button" className={`${secondaryBtn} w-full`} onClick={() => setPickOther(true)}>
          Sửa ngày khác
        </button>
      )}
    </section>
  );
}

function FixForm({
  target,
  workStart,
  workEnd,
  used,
  maxCorrections,
  onBack,
  onSent,
}: {
  target: FixTarget;
  workStart: string;
  workEnd: string;
  used: number;
  maxCorrections: number;
  onBack: () => void;
  onSent: (autoApproved: boolean) => Promise<void>;
}) {
  // Luôn hiện hai ô giờ vào / giờ ra: giờ đã chấm được điền sẵn, giờ còn thiếu để trống.
  const hasIn = Boolean(target.inAt);
  const hasOut = Boolean(target.outAt);
  const [timeIn, setTimeIn] = useState(target.inAt ? hmOfIso(target.inAt) : "");
  const [timeOut, setTimeOut] = useState(target.outAt ? hmOfIso(target.outAt) : "");
  const [kind, setKind] = useState("quen");
  const [note, setNote] = useState("");
  const [noteTouched, setNoteTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Chỉ gửi giờ nào đang thiếu hoặc bị đổi so với giờ đã chấm.
  const inChanged = timeIn !== "" && timeIn !== (target.inAt ? hmOfIso(target.inAt) : "");
  const outChanged = timeOut !== "" && timeOut !== (target.outAt ? hmOfIso(target.outAt) : "");
  const mode: "in" | "out" | "both" | "" = inChanged && outChanged ? "both" : inChanged ? "in" : outChanged ? "out" : "";
  const finalIn = timeIn || (hasIn ? hmOfIso(target.inAt as string) : "");
  const finalOut = timeOut || (hasOut ? hmOfIso(target.outAt as string) : "");
  const orderBad = finalIn !== "" && finalOut !== "" && finalOut <= finalIn;
  const shownNote = noteTouched ? note : defaultFixNote(kind, mode);

  // Ngày chỉ có một lần chấm từ trưa trở đi: thường là quên chấm vào nên lần chấm đó bị ghi thành "vào".
  const looksLikeOut = hasIn && !hasOut && vnMinutes(target.inAt as string) >= 12 * 60;
  function useAsOut() {
    setTimeOut(hmOfIso(target.inAt as string));
    setTimeIn("");
  }

  const wantText = [inChanged ? `Vào ${timeIn}` : "", outChanged ? `Ra ${timeOut}` : ""].filter(Boolean).join(" · ");
  const have = [hasIn ? `Vào ${hmOfIso(target.inAt as string)}` : "", hasOut ? `Ra ${hmOfIso(target.outAt as string)}` : ""].filter(Boolean).join(" · ");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!mode) {
      setError("Nhập giờ còn thiếu hoặc giờ cần sửa");
      return;
    }
    if (orderBad) {
      setError("Giờ ra phải sau giờ vào");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const punches = [
        ...(inChanged ? [{ type: "in" as const, time: timeIn }] : []),
        ...(outChanged ? [{ type: "out" as const, time: timeOut }] : []),
      ];
      const finalNote = shownNote.trim().length >= 4 ? shownNote.trim() : defaultFixNote(kind, mode) || "Sửa công";
      const res = await createCorrection({ data: { attendanceDate: target.day, kind, note: finalNote, punches } });
      await onSent(res.autoApproved);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const slot = (label: string, value: string, set: (v: string) => void, exists: boolean) => (
    <label className="space-y-1 text-sm font-semibold">
      <span className="flex items-center justify-between">
        {label}
        <span className={`rounded-full px-2 py-0.5 text-[0.65rem] font-bold ${exists ? "bg-ice/20 text-muted" : "bg-clay/20 text-clay"}`}>
          {exists ? "Đã chấm" : "Thiếu"}
        </span>
      </span>
      <TimeField value={value} onChange={set} label={label} placeholder="--:--" />
    </label>
  );

  return (
    <form className="space-y-3 rounded-xl border border-line bg-card p-3.5" onSubmit={submit} noValidate>
      <button type="button" className="text-sm font-semibold text-amber" onClick={onBack}>
        ← Chọn ngày khác
      </button>
      <h2 className="font-display text-2xl font-bold">Sửa công · {formatVnDay(target.day)}</h2>
      <div className="rounded-lg bg-ice/10 px-3 py-2 text-sm">
        <p className="text-muted">Ca làm: <span className="font-semibold text-ink">{workStart} – {workEnd}</span></p>
        <p className="text-muted">Đã chấm: <span className="font-semibold text-ink">{have || "chưa có lượt nào"}</span></p>
      </div>
      <div className="space-y-2">
        <p className="text-base font-semibold">Giờ chấm công thực tế</p>
        <div className="grid grid-cols-2 gap-3">
          {slot("Giờ vào", timeIn, setTimeIn, hasIn)}
          {slot("Giờ ra", timeOut, setTimeOut, hasOut)}
        </div>
        <p className="text-xs text-muted">Điền giờ còn thiếu, hoặc gõ lại giờ đã chấm nếu bị sai (có thể sửa cả hai).</p>
        {looksLikeOut ? (
          <button type="button" className="w-full rounded-lg border border-line px-3 py-2 text-left text-xs font-semibold text-ink" onClick={useAsOut}>
            Lần chấm lúc {hmOfIso(target.inAt as string)} thực ra là giờ ra (quên chấm vào)? Bấm để chuyển thành giờ ra, rồi nhập giờ vào đúng.
          </button>
        ) : null}
      </div>
      <label className="block space-y-1 text-sm">
        Lý do
        <select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value)}>
          <option value="quen">Quên chấm</option>
          <option value="gps">GPS lỗi</option>
          <option value="congtac">Công tác ngoài</option>
          <option value="khac">Khác</option>
        </select>
      </label>
      <label className="block space-y-1 text-sm">
        Ghi chú (có thể sửa)
        <textarea
          className="min-h-16 w-full rounded-md border border-line bg-card px-3 py-2 text-base outline-none focus:border-amber"
          value={shownNote}
          onChange={(e) => {
            setNote(e.target.value);
            setNoteTouched(true);
          }}
        />
      </label>
      {mode ? <p className="rounded-lg bg-ice/15 px-3 py-2 text-sm font-semibold">Bạn xin ghi: {wantText} ngày {formatVnDay(target.day)}</p> : null}
      <p className="text-xs text-muted">
        Tháng này đã dùng {used}/{maxCorrections} đơn. {mode === "both" ? "Đơn này chỉ tính 1 lượt." : ""}
      </p>
      {error || orderBad ? <p className="text-sm font-semibold text-clay">{error || "Giờ ra phải sau giờ vào"}</p> : null}
      <button className={`${primaryBtn} w-full`} type="submit" disabled={busy || !mode || orderBad}>
        {busy ? "Đang gửi…" : "Gửi đơn"}
      </button>
    </form>
  );
}

const LEAVE_KIND_LABEL: Record<string, string> = {
  phep: "Nghỉ phép",
  om: "Nghỉ ốm",
  thaisan: "Thai sản",
  khac: "Nghỉ khác",
};

function LeaveSection({ canReview, userId, onChanged }: { canReview: boolean; userId: string; onChanged: () => Promise<void> }) {
  const [rows, setRows] = useState<LeaveRow[] | null>(null);
  const [error, setError] = useState("");
  const [date, setDate] = useState(vnDateKey());
  const [kind, setKind] = useState("phep");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});

  async function load() {
    setRows(await listLeaves());
  }
  useEffect(() => {
    let cancelled = false;
    listLeaves()
      .then((next) => {
        if (!cancelled) setRows(next);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await createLeaveRequest({ data: { leaveDate: date, kind, note } });
      setNote("");
      await load();
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function review(id: number, decision: "approved" | "rejected") {
    setError("");
    try {
      await reviewLeave({ data: { id, decision, reviewNote: reviewNotes[id] ?? "" } });
      await load();
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const pending = (rows ?? []).filter((row) => row.status === "pending" && row.userId !== userId);
  const mine = (rows ?? []).filter((row) => row.userId === userId);

  return (
    <div className="space-y-4">
      {canReview && pending.length ? (
        <section className="space-y-2">
          <div className="flex items-end justify-between">
            <h2 className="font-display text-2xl font-semibold">Đơn nghỉ chờ duyệt</h2>
            <p className="text-sm font-semibold tabular-nums text-clay">{pending.length}</p>
          </div>
          {pending.map((row) => (
            <article key={row.id} className="space-y-3 rounded-md border border-line bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{row.fullName}</p>
                  <p className="text-sm text-muted">{formatVnDay(row.leaveDate)}</p>
                </div>
                <span className="rounded-full bg-sand px-2 py-1 text-xs font-semibold">{LEAVE_KIND_LABEL[row.kind] ?? row.kind}</span>
              </div>
              <p className="text-sm">{row.note}</p>
              <input
                className={fieldClass}
                placeholder="Ghi chú khi duyệt, nếu cần"
                value={reviewNotes[row.id] ?? ""}
                onChange={(e) => setReviewNotes((current) => ({ ...current, [row.id]: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={primaryBtn} onClick={() => void review(row.id, "approved")}>Duyệt</button>
                <button type="button" className={secondaryBtn} onClick={() => void review(row.id, "rejected")}>Từ chối</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}
      <form className="space-y-3" onSubmit={submit}>
        <h2 className="font-display text-2xl font-semibold">Xin nghỉ</h2>
        <p className="text-sm text-muted">Mỗi đơn là một ngày. Được duyệt thì ngày đó không bị tính vắng.</p>
        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1 text-sm">
            Ngày nghỉ
            <input className={fieldClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </label>
          <label className="space-y-1 text-sm">
            Loại nghỉ
            <select className={fieldClass} value={kind} onChange={(e) => setKind(e.target.value)}>
              <option value="phep">Nghỉ phép</option>
              <option value="om">Nghỉ ốm</option>
              <option value="thaisan">Thai sản</option>
              <option value="khac">Khác</option>
            </select>
          </label>
        </div>
        <label className="block space-y-1 text-sm">
          Lý do
          <textarea className="min-h-20 w-full rounded-md border border-line bg-card px-3 py-2 text-base outline-none focus:border-amber" value={note} onChange={(e) => setNote(e.target.value)} required minLength={3} maxLength={300} />
        </label>
        <button className={primaryBtn} type="submit" disabled={busy}>{busy ? "Đang gửi…" : "Gửi đơn nghỉ"}</button>
        {error ? <p className="text-sm text-clay">{error}</p> : null}
      </form>
      {mine.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">Đơn nghỉ của tôi</h3>
          {mine.map((row) => (
            <article key={`mine-${row.id}`} className="rounded-md border border-line bg-card px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium">{formatVnDay(row.leaveDate)} · {LEAVE_KIND_LABEL[row.kind] ?? row.kind}</p>
                <Badge tone={row.status === "approved" ? "ok" : row.status === "rejected" ? "late" : "muted"}>
                  {row.status === "approved" ? "Đã duyệt" : row.status === "rejected" ? "Từ chối" : "Chờ duyệt"}
                </Badge>
              </div>
              <p className="mt-1 text-sm">{row.note}</p>
              {row.reviewNote ? <p className="mt-1 text-sm text-muted">Ghi chú duyệt: {row.reviewNote}</p> : null}
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}

type OtSession = "" | "lunch" | "evening" | "custom";

const hmText = (minutes: number) => `${Math.floor(minutes / 60)} giờ${minutes % 60 ? ` ${minutes % 60} phút` : ""}`;

function OvertimeSection({ canReview, userId, settings, onChanged }: { canReview: boolean; userId: string; settings: Settings; onChanged: () => Promise<void> }) {
  const [rows, setRows] = useState<OvertimeRequestRow[] | null>(null);
  const [error, setError] = useState("");
  const [date, setDate] = useState(vnDateKey());
  const [session, setSession] = useState<OtSession>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [sent, setSent] = useState("");
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});

  async function load() {
    setRows(await listOvertimeRequests());
  }
  useEffect(() => {
    let cancelled = false;
    listOvertimeRequests()
      .then((next) => {
        if (!cancelled) setRows(next);
      })
      .catch((err) => {
        if (!cancelled) setError(errorText(err));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function applySession(next: OtSession, forDate: string) {
    setSession(next);
    if (next === "lunch") {
      setFrom(settings.lunchStart);
      setTo(settings.lunchEnd);
    } else if (next === "evening") {
      setFrom(settings.workEnd);
      const nowMin = vnMinutes(new Date().toISOString());
      // Hôm nay và đã quá giờ ra ca: điền sẵn giờ hiện tại (làm tròn 15 phút) làm giờ xong việc.
      setTo(forDate === vnDateKey() && nowMin > hmToMinutes(settings.workEnd) ? minutesToHm(Math.min(23 * 60 + 59, Math.round(nowMin / 15) * 15)) : "");
    } else {
      setFrom("");
      setTo("");
    }
  }

  function choose(next: OtSession) {
    applySession(next, date);
  }

  const ready = session !== "" && from !== "" && to !== "";
  const counted = ready ? countableOvertime(from, to, scheduleOf(settings)) : 0;
  const tooShort = ready && counted < settings.overtimeMinMinutes;
  const sessionName = session === "lunch" ? "BUỔI TRƯA" : session === "evening" ? "BUỔI TỐI" : "";

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSent("");
    if (session === "") {
      setError("Xin chọn thời gian (buổi trưa, tối hoặc giờ khác).");
      return;
    }
    if (!ready) return;
    if (hmToMinutes(to) <= hmToMinutes(from)) {
      setError("Giờ xong việc phải sau giờ bắt đầu.");
      return;
    }
    if (tooShort) {
      setError(`Chỉ tính giờ nghỉ trưa (${settings.lunchStart}–${settings.lunchEnd}), trước ${settings.workStart} và sau ${settings.workEnd}. Hiện mới được ${minutesToHm(counted)}, cần từ ${settings.overtimeMinMinutes} phút trở lên.`);
      return;
    }
    setConfirming(true);
  }

  async function send() {
    setBusy(true);
    setError("");
    try {
      const fallback = session === "lunch" ? "Tăng ca buổi trưa" : session === "evening" ? "Tăng ca buổi tối" : "Tăng ca";
      const res = await createOvertimeRequest({ data: { workDate: date, startTime: from, endTime: to, note: note.trim().length >= 3 ? note.trim() : fallback } });
      setNote("");
      setConfirming(false);
      setSent(res.autoApproved ? `Đã gửi và tự duyệt, được tính ${hmText(res.minutes)} tăng ca.` : `Đã gửi đơn, được tính ${hmText(res.minutes)}.`);
      await load();
      await onChanged();
    } catch (err) {
      setConfirming(false);
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function review(id: number, decision: "approved" | "rejected") {
    setError("");
    try {
      await reviewOvertimeRequest({ data: { id, decision, reviewNote: reviewNotes[id] ?? "" } });
      await load();
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const pending = (rows ?? []).filter((row) => row.status === "pending" && row.userId !== userId);
  const mine = (rows ?? []).filter((row) => row.userId === userId);
  const statusTone = (s: OvertimeRequestRow["status"]) => (s === "approved" ? "ok" : s === "rejected" ? "late" : "muted");
  const statusText = (s: OvertimeRequestRow["status"]) => (s === "approved" ? "Đã duyệt" : s === "rejected" ? "Từ chối" : "Chờ duyệt");
  const endChips = [60, 120, 180].map((add) => minutesToHm(Math.min(23 * 60 + 59, hmToMinutes(settings.workEnd) + add)));

  return (
    <div className="space-y-4">
      {canReview && pending.length ? (
        <section className="space-y-2">
          <div className="flex items-end justify-between">
            <h2 className="font-display text-2xl font-semibold">Đơn tăng ca chờ duyệt</h2>
            <p className="text-sm font-semibold tabular-nums text-clay">{pending.length}</p>
          </div>
          {pending.map((row) => (
            <article key={row.id} className="space-y-3 rounded-xl border border-line bg-card p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="font-semibold">{row.fullName}</p>
                  <p className="text-sm text-muted">{formatVnDay(row.workDate)} · {row.startTime}–{row.endTime}</p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="rounded-full bg-amber px-2 py-1 text-xs font-bold text-night">{overtimeSessionLabel(row.startTime, row.endTime, settings)}</span>
                  <span className="rounded-full bg-sand px-2 py-1 text-xs font-semibold">Tính {minutesToHm(row.minutes)}</span>
                </div>
              </div>
              <p className="text-sm">{row.note}</p>
              <input
                className={fieldClass}
                placeholder="Ghi chú khi duyệt, nếu cần"
                value={reviewNotes[row.id] ?? ""}
                onChange={(e) => setReviewNotes((current) => ({ ...current, [row.id]: e.target.value }))}
              />
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className={primaryBtn} onClick={() => void review(row.id, "approved")}>Duyệt</button>
                <button type="button" className={secondaryBtn} onClick={() => void review(row.id, "rejected")}>Từ chối</button>
              </div>
            </article>
          ))}
        </section>
      ) : null}
      <form className="space-y-3 rounded-xl border border-line bg-card p-3.5" onSubmit={onSubmit} noValidate>
        <h2 className="font-display text-2xl font-semibold">Xin tăng ca</h2>
        <p className="text-sm text-muted">
          Tăng ca buổi tối mà chưa bấm Ra ca thì không cần gửi đơn: cứ bấm Ra ca khi xong việc, app tự tính phần sau {settings.workEnd}.
        </p>
        <label className="block space-y-1 text-sm">
          Ngày làm
          <input className={fieldClass} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <label className="block space-y-1 text-base font-semibold">
          Bạn tăng ca buổi nào?
          <select
            className={`${fieldClass} ${session === "" ? "text-muted" : "text-ink"}`}
            value={session}
            onChange={(e) => choose(e.target.value as OtSession)}
          >
            <option value="" disabled>Xin chọn thời gian</option>
            <option value="lunch">Trưa ({settings.lunchStart}–{settings.lunchEnd})</option>
            <option value="evening">Tối (sau {settings.workEnd})</option>
            <option value="custom">Giờ khác</option>
          </select>
        </label>
        {session !== "" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1 text-sm">
                Từ giờ
                <TimeField value={from} onChange={setFrom} />
              </label>
              <label className="space-y-1 text-sm">
                Xong việc lúc
                <TimeField value={to} onChange={setTo} />
              </label>
            </div>
            {session === "evening" ? (
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-muted">Chọn nhanh:</span>
                {endChips.map((hm) => (
                  <button key={hm} type="button" onClick={() => setTo(hm)} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${to === hm ? "border-amber bg-ice/20" : "border-line"}`}>
                    {hm}
                  </button>
                ))}
              </div>
            ) : null}
            {ready ? (
              <p className={`rounded-lg px-3 py-2 text-sm ${tooShort ? "bg-clay/15 text-clay" : "bg-ok/15 text-ok"}`}>
                {tooShort
                  ? `Được tính ${minutesToHm(counted)}. Cần từ ${settings.overtimeMinMinutes} phút trở lên, chỉ tính giờ nghỉ trưa, trước ${settings.workStart} và sau ${settings.workEnd}.`
                  : `Được tính ${hmText(counted)} tăng ca nếu được duyệt.`}
              </p>
            ) : (
              <p className="rounded-lg bg-sand px-3 py-2 text-sm text-muted">Nhập giờ xong việc (hoặc bấm một mốc giờ ở trên) để tiếp tục.</p>
            )}
            <label className="block space-y-1 text-sm">
              Việc đã làm (không bắt buộc)
              <textarea className="min-h-16 w-full rounded-md border border-line bg-card px-3 py-2 text-base outline-none focus:border-amber" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="VD: Hoàn thiện đơn hàng gấp cho khách" />
            </label>
            {ready ? <button className={`${primaryBtn} w-full`} type="submit" disabled={busy}>Gửi đơn tăng ca</button> : null}
          </>
        ) : null}
        {sent ? <p className="text-sm font-semibold text-ok">{sent}</p> : null}
        {error ? <p className="text-sm font-semibold text-clay">{error}</p> : null}
      </form>
      {confirming ? (
        <div className="fixed inset-0 z-50 grid place-items-end bg-black/60 p-4 sm:place-items-center" role="dialog" aria-modal="true" aria-label="Xác nhận đơn tăng ca">
          <div className="w-full max-w-sm space-y-3 rounded-2xl border border-line bg-card p-5">
            <p className="text-sm text-muted">Bạn kiểm tra lại nhé:</p>
            <p className="font-display text-2xl leading-snug font-bold">Tăng ca {sessionName}</p>
            <p className="text-lg">
              từ <b>{from}</b> đến <b>{to}</b>
              <br />
              {formatVnDay(date)}
            </p>
            <p className="text-base">Được tính: <b>{hmText(counted)}</b></p>
            <p className="text-base font-semibold">Đúng chưa?</p>
            <div className="grid grid-cols-2 gap-2">
              <button type="button" className={primaryBtn} disabled={busy} onClick={() => void send()}>{busy ? "Đang gửi…" : "Đúng, gửi đơn"}</button>
              <button type="button" className={secondaryBtn} disabled={busy} onClick={() => setConfirming(false)}>Sửa lại</button>
            </div>
          </div>
        </div>
      ) : null}
      {mine.length ? (
        <section className="space-y-2">
          <h3 className="font-semibold">Đơn tăng ca của tôi</h3>
          {mine.map((row) => (
            <article key={`mine-${row.id}`} className="rounded-xl border border-line bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-3">
                <p className="font-medium">{formatVnDay(row.workDate)} · {row.startTime}–{row.endTime} · {overtimeSessionLabel(row.startTime, row.endTime, settings)}</p>
                <Badge tone={statusTone(row.status)}>{statusText(row.status)}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">Tính {minutesToHm(row.minutes)}</p>
              <p className="mt-1 text-sm">{row.note}</p>
              {row.reviewNote ? <p className="mt-1 text-sm text-muted">Ghi chú duyệt: {row.reviewNote}</p> : null}
            </article>
          ))}
        </section>
      ) : null}
    </div>
  );
}

type RankEntry = { id: string; name: string; avatar: string | null; main: string; sub: string; short: string; bar: number };

const MEDAL = [
  { ring: "ring-[#f5c542]", chip: "bg-[#f5c542] text-[#2f2519]", label: "1" },
  { ring: "ring-[#c9ced6]", chip: "bg-[#c9ced6] text-[#2f2519]", label: "2" },
  { ring: "ring-[#d28a52]", chip: "bg-[#d28a52] text-[#2f2519]", label: "3" },
];

function RankAvatar({ name, avatar, className }: { name: string; avatar: string | null; className: string }) {
  return avatar ? (
    <img src={avatar} alt="" className={`${className} shrink-0 rounded-full object-cover`} />
  ) : (
    <span className={`${className} grid shrink-0 place-items-center rounded-full bg-sand font-semibold`}>{initials(name)}</span>
  );
}

function Podium({ top, selfId }: { top: RankEntry[]; selfId: string }) {
  // Xếp theo thứ tự 2 – 1 – 3 để người đứng đầu ở giữa và cao nhất.
  const order = [1, 0, 2].filter((i) => top[i]);
  return (
    <div className="grid grid-cols-3 items-end gap-2 rounded-2xl border border-edge bg-card px-3 pt-4 pb-3.5">
      {order.map((i) => {
        const e = top[i];
        const first = i === 0;
        const m = MEDAL[i];
        return (
          <div key={e.id} className={`flex min-w-0 flex-col items-center text-center ${first ? "-mt-2" : ""}`}>
            {first ? <Crown className="mb-1 size-5 text-[#f5c542]" aria-hidden /> : <span className="mb-1 size-5" />}
            <div className="relative">
              <RankAvatar name={e.name} avatar={e.avatar} className={`${first ? "size-20" : "size-16"} ring-4 ${m.ring}`} />
              <span className={`absolute -bottom-2 left-1/2 grid size-6 -translate-x-1/2 place-items-center rounded-full text-xs font-bold ${m.chip}`}>{m.label}</span>
            </div>
            <p className={`mt-4 line-clamp-2 min-h-10 w-full text-sm leading-5 font-semibold ${e.id === selfId ? "text-amber" : ""}`}>{e.name}</p>
            <p className={`font-display font-bold tabular-nums ${first ? "text-2xl" : "text-xl"}`}>{e.main}</p>
            <p className="w-full truncate text-xs text-muted">{e.short}</p>
          </div>
        );
      })}
    </div>
  );
}

function RankRows({ rows, start, selfId }: { rows: RankEntry[]; start: number; selfId: string }) {
  return (
    <ol className="divide-y divide-line overflow-hidden rounded-xl border border-edge bg-card">
      {rows.map((e, i) => (
        <li key={e.id} className={`flex items-center gap-3 px-3 py-2.5 ${e.id === selfId ? "bg-ice/15" : ""}`}>
          <span className="w-5 text-center text-sm font-semibold text-muted tabular-nums">{start + i}</span>
          <RankAvatar name={e.name} avatar={e.avatar} className="size-10 text-xs" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{e.name}{e.id === selfId ? " (bạn)" : ""}</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-sand">
              <div className="h-full rounded-full bg-ice" style={{ width: `${Math.max(4, Math.round(e.bar * 100))}%` }} />
            </div>
          </div>
          <div className="text-right">
            <p className="font-display text-lg leading-none font-bold tabular-nums">{e.main}</p>
            <p className="mt-0.5 text-xs text-muted">{e.sub}</p>
          </div>
        </li>
      ))}
    </ol>
  );
}

export function RankPanel({ selfId = "" }: { selfId?: string }) {
  const [month, setMonth] = useState(vnMonthKey());
  const [data, setData] = useState<RankLists | null>(null);
  const [error, setError] = useState("");
  const [board, setBoard] = useState<"consistent" | "earliest">("consistent");
  useEffect(() => {
    setData(null);
    listRankings({ data: month })
      .then(setData)
      .catch((err) => setError(errorText(err)));
  }, [month]);

  const entries: RankEntry[] = !data
    ? []
    : board === "consistent"
      ? data.consistent.map((r) => ({ id: r.userId, name: r.fullName, avatar: r.avatar, main: `${Math.round(r.rate * 100)}%`, sub: `${r.onTime}/${r.days} ngày đúng giờ`, short: `${r.onTime}/${r.days} ngày`, bar: r.rate }))
      : (() => {
          const worst = Math.max(...data.earliest.map((r) => r.avgMinutes), 1);
          const best = Math.min(...data.earliest.map((r) => r.avgMinutes), worst);
          return data.earliest.map((r) => ({
            id: r.userId,
            name: r.fullName,
            avatar: r.avatar,
            main: minutesToHm(r.avgMinutes),
            sub: `trung bình · ${r.days} ngày`,
            short: `${r.days} ngày`,
            bar: worst === best ? 1 : 1 - (r.avgMinutes - best) / (worst - best) * 0.8,
          }));
        })();

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line bg-card" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Tháng trước">
          <ChevronLeft className="size-5" />
        </button>
        <div className="text-center">
          <p className="text-xs font-semibold text-amber">Bảng xếp hạng</p>
          <h2 className="font-display text-2xl font-semibold">{formatMonthLabel(month)}</h2>
        </div>
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line bg-card" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Tháng sau">
          <ChevronRight className="size-5" />
        </button>
      </div>
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {!data && !error ? <p className="text-sm text-muted">Đang tính bảng xếp hạng…</p> : null}
      {data && !data.enabled ? (
        <p className="rounded-md border border-dashed border-line bg-card p-4 text-sm text-muted">Bảng xếp hạng đang tắt. Quản trị bật trong phần cài đặt nếu muốn dùng.</p>
      ) : null}
      {data?.enabled ? (
        <>
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-sand p-1 text-sm font-semibold" role="tablist">
            {(
              [
                ["consistent", "Đi đều nhất"],
                ["earliest", "Vào sớm nhất"],
              ] as const
            ).map(([k, t]) => (
              <button key={k} type="button" role="tab" aria-selected={board === k} onClick={() => setBoard(k)} className={`h-10 rounded-lg ${board === k ? "bg-ice text-night" : "text-muted"}`}>
                {t}
              </button>
            ))}
          </div>
          {entries.length === 0 ? (
            <p className="rounded-md border border-dashed border-line bg-card p-4 text-sm text-muted">{board === "consistent" ? "Chưa đủ dữ liệu vào ca." : "Chưa có giờ vào trong tháng."}</p>
          ) : (
            <>
              <Podium top={entries.slice(0, 3)} selfId={selfId} />
              {entries.length > 3 ? <RankRows rows={entries.slice(3)} start={4} selfId={selfId} /> : null}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

type ManageTab = "today" | "people" | "more";
type Roster = "in" | "out" | "missing" | "late";

const SHOW_STEP = 5;

export function ManagePanel({ data, onChanged }: { data: WorkspaceData; onChanged: () => Promise<void> }) {
  const isAdmin = data.profile.role === "admin";
  const [tab, setTab] = useState<ManageTab>("today");
  const todo = data.overtimePending.length + data.offsiteToday.length + data.pendingCount;
  const tabs: { key: ManageTab; label: string; badge?: number }[] = [
    { key: "today", label: "Hôm nay", badge: todo },
    { key: "people", label: "Nhân sự" },
    { key: "more", label: isAdmin ? "Cài đặt" : "Bảng công" },
  ];
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-1 rounded-xl border border-edge bg-card p-1" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={`relative h-11 rounded-lg text-sm font-semibold transition-colors ${tab === t.key ? "bg-ice text-night" : "text-muted"}`}
          >
            {t.label}
            {t.badge ? (
              <span className="ml-1.5 inline-grid min-w-5 place-items-center rounded-full bg-clay px-1.5 text-xs text-white">{t.badge}</span>
            ) : null}
          </button>
        ))}
      </div>
      {tab === "today" ? <TodayTab data={data} onChanged={onChanged} /> : null}
      {tab === "people" ? <PeopleTab data={data} onChanged={onChanged} isAdmin={isAdmin} /> : null}
      {tab === "more" ? <MoreTab data={data} onChanged={onChanged} isAdmin={isAdmin} /> : null}
    </div>
  );
}

function TodayTab({ data, onChanged }: { data: WorkspaceData; onChanged: () => Promise<void> }) {
  const people = data.teamToday.filter((p) => p.isActive !== false);
  const lateIds = new Set(data.lateToday.map((row) => row.userId).filter((id): id is string => Boolean(id)));
  const [roster, setRoster] = useState<Roster>("missing");
  const [more, setMore] = useState(SHOW_STEP);
  const groups: Record<Roster, PersonRow[]> = {
    in: people.filter((p) => p.lastType === "in"),
    out: people.filter((p) => p.lastType === "out"),
    missing: people.filter((p) => !p.lastAt),
    late: people.filter((p) => lateIds.has(p.userId)),
  };
  const chips: { key: Roster; label: string; tone: string }[] = [
    { key: "in", label: "Trong ca", tone: "text-ink" },
    { key: "out", label: "Đã ra", tone: "text-ok" },
    { key: "missing", label: "Chưa chấm", tone: groups.missing.length ? "text-clay" : "text-muted" },
    { key: "late", label: "Đi muộn", tone: groups.late.length ? "text-clay" : "text-muted" },
  ];
  const list = groups[roster];
  const shown = list.slice(0, more);
  return (
    <div className="space-y-4">
      <ApprovalCard data={data} onChanged={onChanged} />
      <section className="rounded-xl border border-edge bg-card p-3">
        <div className="grid grid-cols-4 gap-1.5">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={roster === c.key}
              onClick={() => {
                setRoster(c.key);
                setMore(SHOW_STEP);
              }}
              className={`rounded-lg border px-1 py-2 text-center ${roster === c.key ? "border-amber bg-ice/20" : "border-line"}`}
            >
              <span className={`block font-display text-3xl leading-none font-semibold tabular-nums ${c.tone}`}>{groups[c.key].length}</span>
              <span className="mt-1 block text-xs text-muted">{c.label}</span>
            </button>
          ))}
        </div>
        <ul className="mt-3 divide-y divide-line">
          {list.length === 0 ? (
            <li className="py-3 text-sm text-muted">{roster === "missing" ? "Mọi người đã chấm công." : "Chưa có ai."}</li>
          ) : null}
          {shown.map((p) => (
            <li key={p.userId} className="flex items-center gap-3 py-2.5">
              <span className={`grid size-9 shrink-0 place-items-center rounded-full text-xs font-semibold ${lateIds.has(p.userId) ? "bg-clay/10 text-clay" : "bg-sand text-ink"}`}>
                {initials(p.fullName)}
              </span>
              <p className="min-w-0 flex-1 truncate text-sm font-medium">{p.fullName}</p>
              <p className={`text-sm font-semibold tabular-nums ${lateIds.has(p.userId) ? "text-clay" : "text-muted"}`}>
                {p.firstInAt ? vnTime(p.firstInAt) : p.lastAt ? vnTime(p.lastAt) : "—"}
                {lateIds.has(p.userId) && p.firstInLate ? ` · +${p.firstInLate}p` : ""}
              </p>
            </li>
          ))}
        </ul>
        {list.length > shown.length ? (
          <button type="button" className="mt-1 h-10 w-full rounded-lg text-sm font-semibold text-ink" onClick={() => setMore((n) => n + SHOW_STEP * 2)}>
            Xem thêm {list.length - shown.length} người
          </button>
        ) : null}
        {more > SHOW_STEP && list.length <= shown.length && list.length > SHOW_STEP ? (
          <button type="button" className="mt-1 h-10 w-full rounded-lg text-sm font-semibold text-muted" onClick={() => setMore(SHOW_STEP)}>
            Thu gọn
          </button>
        ) : null}
      </section>
    </div>
  );
}

/** Mọi việc cần người quản lý bấm: tăng ca chờ duyệt và chấm ngoài điểm. Hiện tối đa vài dòng, không có thì ẩn cả thẻ. */
function ApprovalCard({ data, onChanged }: { data: WorkspaceData; onChanged: () => Promise<void> }) {
  const [error, setError] = useState("");
  const [all, setAll] = useState(false);
  const [photoFor, setPhotoFor] = useState<number | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [photoWhere, setPhotoWhere] = useState<PunchWhere | null>(null);
  const ot = data.overtimePending;
  const off = data.offsiteToday;
  const shownOt = all ? ot : ot.slice(0, 3);
  const total = ot.length + off.length;

  async function decide(id: number, decision: "approved" | "rejected") {
    setError("");
    try {
      await reviewOvertime({ data: { id, decision } });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (total === 0) {
    return (
      <section className="rounded-xl border border-edge bg-card px-3.5 py-2.5 text-sm text-muted">
        Không có gì cần duyệt. Tăng ca từ {data.settings.overtimeMinMinutes} phút sẽ hiện ở đây.
      </section>
    );
  }
  return (
    <section className="rounded-xl border border-gold/50 bg-card p-3">
      <h3 className="px-1 font-display text-2xl font-semibold">Cần xử lý · {total}</h3>
      {error ? <p className="px-1 text-sm text-clay">{error}</p> : null}
      {ot.length ? <p className="mt-2 px-1 text-xs font-semibold tracking-wide text-muted uppercase">Tăng ca chờ duyệt</p> : null}
      <ul className="divide-y divide-line">
        {shownOt.map((row) => (
          <li key={row.id} className="py-2.5">
            <div className="flex items-center gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sand text-xs font-semibold">{initials(row.fullName ?? "?")}</span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{row.fullName ?? "Nhân viên"}</p>
                <p className="text-xs text-muted">Ra lúc {vnTime(row.punchedAt)}</p>
              </div>
              <p className="font-display text-xl font-semibold tabular-nums">{minutesToHm(row.overtimeMinutes)}</p>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <button type="button" className={`${primaryBtn} !h-10`} onClick={() => void decide(row.id, "approved")}>
                Chấp nhận
              </button>
              <button type="button" className={`${secondaryBtn} !h-10`} onClick={() => void decide(row.id, "rejected")}>
                Từ chối
              </button>
            </div>
          </li>
        ))}
      </ul>
      {ot.length > 3 ? (
        <button type="button" className="h-10 w-full text-sm font-semibold text-ink" onClick={() => setAll((v) => !v)}>
          {all ? "Thu gọn" : `Xem thêm ${ot.length - 3} tăng ca`}
        </button>
      ) : null}
      {off.length ? <p className="mt-2 px-1 text-xs font-semibold tracking-wide text-muted uppercase">Chấm ngoài điểm</p> : null}
      <ul className="divide-y divide-line">
        {off.map((row) => (
          <li key={row.id} className="py-2.5">
            <p className="text-sm font-medium">{row.fullName ?? "Nhân viên"}</p>
            <p className="text-xs text-muted">
              {vnTime(row.punchedAt)} · {row.type === "in" ? "Vào" : "Ra"}
            </p>
            {row.lat != null && row.lng != null ? (
              <p className="mt-0.5 text-xs">
                {row.address ?? `Toạ độ ${coordText(row.lat, row.lng)}`}{" "}
                <a href={mapsUrl(row.lat, row.lng)} target="_blank" rel="noopener noreferrer" className="font-semibold text-amber underline">
                  Mở bản đồ
                </a>
              </p>
            ) : null}
            {row.hasPhoto ? (
              <button
                type="button"
                className="mt-1 text-sm font-semibold text-ink"
                onClick={() => {
                  if (photoFor === row.id) {
                    setPhotoFor(null);
                    return;
                  }
                  setPhotoFor(row.id);
                  setPhoto(null);
                  setPhotoWhere(null);
                  void getPunchPhoto({ data: row.id })
                    .then((res) => {
                      setPhotoWhere({ lat: res.lat, lng: res.lng, address: res.address });
                      setPhoto(res.photo);
                    })
                    .catch(() => setPhoto(null));
                }}
              >
                {photoFor === row.id ? "Ẩn ảnh" : "Xem ảnh"}
              </button>
            ) : null}
            {photoFor === row.id && photo ? (
              <>
                <img src={photo} alt="Ảnh chấm công" className="mt-2 h-auto w-full rounded-lg" />
                <PunchMapLink where={photoWhere} />
              </>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function PeopleTab({ data, onChanged, isAdmin }: { data: WorkspaceData; onChanged: () => Promise<void>; isAdmin: boolean }) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [more, setMore] = useState(8);
  const q = query.trim().toLowerCase();
  const list = [...data.teamToday].sort(compareByCode).filter(
    (p) => p.isActive !== false && (!q || [p.fullName, p.employeeCode ?? "", p.phone ?? "", p.department ?? ""].some((v) => v.toLowerCase().includes(q))),
  );
  const shown = list.slice(0, more);
  const open = openId ? data.teamToday.find((p) => p.userId === openId) : undefined;
  if (adding && isAdmin) {
    return (
      <section className="space-y-2">
        <button type="button" className="flex h-10 items-center gap-1 text-sm font-semibold text-ink" onClick={() => setAdding(false)}>
          <ChevronLeft className="size-4" /> Danh sách
        </button>
        <h2 className="font-display text-2xl font-semibold">Thêm nhân viên</h2>
        <AddEmployees people={data.teamToday} onChanged={onChanged} onClose={() => setAdding(false)} />
      </section>
    );
  }
  return (
    <section className="space-y-3">
      {isAdmin ? (
        <button type="button" className={`${primaryBtn} w-full`} onClick={() => setAdding(true)}>
          + Thêm nhân viên
        </button>
      ) : null}
      <input
        className={fieldClass}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setMore(8);
        }}
        placeholder={`Tìm trong ${data.teamToday.filter((p) => p.isActive !== false).length} người…`}
        aria-label="Tìm nhân viên"
      />
      {open ? (
        <div className="space-y-2">
          <button type="button" className="flex h-10 items-center gap-1 text-sm font-semibold text-ink" onClick={() => setOpenId(null)}>
            <ChevronLeft className="size-4" /> Danh sách
          </button>
          <PersonCard key={open.userId} person={open} selfId={data.profile.userId} onChanged={onChanged} canReset={isAdmin} />
        </div>
      ) : (
        <>
          <ul className="divide-y divide-line rounded-xl border border-edge bg-card">
            {list.length === 0 ? <li className="px-4 py-3 text-sm text-muted">Không tìm thấy ai.</li> : null}
            {shown.map((p) => (
              <li key={p.userId}>
                <button type="button" className="flex w-full items-center gap-3 px-3 py-2.5 text-left" onClick={() => setOpenId(p.userId)}>
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-sand text-xs font-semibold">{initials(p.fullName)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{p.fullName}{p.userId === data.profile.userId ? " (bạn)" : ""}</span>
                    <span className="block truncate text-xs text-muted">{[ROLE_LABEL[p.role], p.department].filter(Boolean).join(" · ")}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" />
                </button>
              </li>
            ))}
          </ul>
          {list.length > shown.length ? (
            <button type="button" className={`${secondaryBtn} w-full`} onClick={() => setMore((n) => n + 10)}>
              Xem thêm {list.length - shown.length} người
            </button>
          ) : null}
        </>
      )}
    </section>
  );
}

function Fold({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <details className="group rounded-xl border border-edge bg-card">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3">
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{title}</span>
          {hint ? <span className="block text-xs text-muted">{hint}</span> : null}
        </span>
        <ChevronRight className="size-4 text-muted transition-transform group-open:rotate-90" />
      </summary>
      <div className="space-y-4 border-t border-line p-3">{children}</div>
    </details>
  );
}

function MoreTab({ data, onChanged, isAdmin }: { data: WorkspaceData; onChanged: () => Promise<void>; isAdmin: boolean }) {
  return (
    <div className="space-y-2">
      <Fold title="Xuất bảng công" hint="Tải file theo tháng">
        <TimesheetExport />
      </Fold>
      {isAdmin ? (
        <>
          <Fold title="Mã mời nhân viên" hint="Gửi mã cho người mới đăng ký">
            <InviteCodeCard />
          </Fold>
          <Fold title="Giờ và quy tắc" hint={`${data.settings.workStart}–${data.settings.workEnd} · tăng ca từ ${data.settings.overtimeMinMinutes} phút`}>
            <SettingsForm data={data} onChanged={onChanged} />
          </Fold>
          <Fold title="Điểm chấm công" hint={`${data.locations.length} địa điểm`}>
            <LocationEditor locations={data.locations} onChanged={onChanged} />
          </Fold>
        </>
      ) : null}
    </div>
  );
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 1).toUpperCase();
  return `${parts[0].slice(0, 1)}${parts[parts.length - 1].slice(0, 1)}`.toUpperCase();
}

function TimesheetExport() {
  const [month, setMonth] = useState(vnMonthKey());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function download() {
    setBusy(true);
    setError("");
    try {
      const file = await exportTimesheet({ data: month });
      downloadXlsx(`bang-cong-${file.month}.xlsx`, timesheetSheets(file));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between">
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line" onClick={() => setMonth((m) => shiftMonth(m, -1))} aria-label="Tháng trước">
          <ChevronLeft className="size-5" />
        </button>
        <p className="font-medium">{formatMonthLabel(month)}</p>
        <button type="button" className="grid size-11 place-items-center rounded-full border border-line" onClick={() => setMonth((m) => shiftMonth(m, 1))} aria-label="Tháng sau">
          <ChevronRight className="size-5" />
        </button>
      </div>
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      <button type="button" className={`${primaryBtn} w-full`} disabled={busy} onClick={() => void download()}>
        {busy ? "Đang tạo…" : "Tải bảng công"}
      </button>
    </section>
  );
}

export function SettingsForm({ data, onChanged }: { data: WorkspaceData; onChanged: () => Promise<void> }) {
  const [name, setName] = useState(data.companyName);
  const [settings, setSettings] = useState<Settings>(data.settings);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSaved(false);
    try {
      await saveCompany({ data: { name, settings } });
      setSaved(true);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <form className="space-y-3" onSubmit={submit}>
      <label className="block space-y-1 text-sm">
        Tên công ty
        <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          Giờ vào
          <TimeField value={settings.workStart} onChange={(v) => setSettings({ ...settings, workStart: v })} />
        </label>
        <label className="space-y-1 text-sm">
          Giờ ra
          <TimeField value={settings.workEnd} onChange={(v) => setSettings({ ...settings, workEnd: v })} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          Nghỉ trưa từ
          <TimeField value={settings.lunchStart} onChange={(v) => setSettings({ ...settings, lunchStart: v })} />
        </label>
        <label className="space-y-1 text-sm">
          Nghỉ trưa đến
          <TimeField value={settings.lunchEnd} onChange={(v) => setSettings({ ...settings, lunchEnd: v })} />
        </label>
      </div>
      <p className="text-xs text-muted">Nhân viên chỉ chấm 2 lần: vào đầu ca và ra cuối ca. Giờ làm = từ giờ vào đến giờ ra, trừ nghỉ trưa (ca 07:30–17:30 nghỉ 11:30–13:30 là 8 giờ).</p>
      <div className="grid grid-cols-3 gap-3">
        <label className="space-y-1 text-sm">
          Tăng ca tính từ (phút, ra muộn hoặc vào sớm)
          <input className={fieldClass} type="number" min={0} max={240} value={settings.overtimeMinMinutes} onChange={(e) => setSettings({ ...settings, overtimeMinMinutes: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm">
          Báo muộn từ (phút)
          <input className={fieldClass} type="number" min={0} max={180} value={settings.lateMinutes} onChange={(e) => setSettings({ ...settings, lateMinutes: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm">
          Đơn sửa / tháng
          <input className={fieldClass} type="number" min={0} max={100} value={settings.maxCorrections} onChange={(e) => setSettings({ ...settings, maxCorrections: Number(e.target.value) })} />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          Đủ 1 công từ (giờ làm)
          <input className={fieldClass} type="number" min={1} max={16} step={0.5} value={settings.fullDayMinutes / 60} onChange={(e) => setSettings({ ...settings, fullDayMinutes: Math.round(Number(e.target.value) * 60) })} />
        </label>
        <label className="space-y-1 text-sm">
          Được 0.5 công từ (giờ làm)
          <input className={fieldClass} type="number" min={0.5} max={16} step={0.5} value={settings.halfDayMinutes / 60} onChange={(e) => setSettings({ ...settings, halfDayMinutes: Math.round(Number(e.target.value) * 60) })} />
        </label>
      </div>
      <p className="text-xs text-muted">Giờ làm là tổng các đoạn vào–ra trong ngày. Dưới mức nửa công thì tính 0.</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="space-y-1 text-sm">
          Công chuẩn / tháng
          <input className={fieldClass} type="number" min={20} max={31} value={settings.standardDays} onChange={(e) => setSettings({ ...settings, standardDays: Number(e.target.value) })} />
        </label>
        <label className="space-y-1 text-sm">
          Hệ số ngày lễ
          <input className={fieldClass} type="number" min={1} max={5} step={0.1} value={settings.holidayRate} onChange={(e) => setSettings({ ...settings, holidayRate: Number(e.target.value) })} />
        </label>
      </div>
      <p className="text-xs text-muted">Công chuẩn / tháng do công ty tự đặt (mặc định 26). Làm Chủ nhật tính công như ngày thường (không bắt buộc đi làm, nghỉ không bị tính vắng). Làm ngày lễ phải được duyệt tăng ca, rồi nhân hệ số. Nghỉ lễ không tính công.</p>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={settings.rankingsEnabled} onChange={(e) => setSettings({ ...settings, rankingsEnabled: e.target.checked })} />
        Bật bảng xếp hạng tháng
      </label>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={settings.requirePhoto} onChange={(e) => setSettings({ ...settings, requirePhoto: e.target.checked })} />
        Bắt buộc chụp ảnh khi chấm
      </label>
      <label className="flex items-center gap-3 text-sm">
        <input
          type="checkbox"
          checked={settings.allowOffsite}
          onChange={(e) => setSettings({ ...settings, allowOffsite: e.target.checked })}
        />
        Cho phép chấm ngoài điểm
      </label>
      <label className="flex items-center gap-3 text-sm">
        <input type="checkbox" checked={settings.deviceLock} onChange={(e) => setSettings({ ...settings, deviceLock: e.target.checked })} />
        Mỗi tài khoản chỉ dùng trên một máy (chống chấm hộ)
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input className="mt-1" type="checkbox" checked={settings.gpsGuard} onChange={(e) => setSettings({ ...settings, gpsGuard: e.target.checked })} />
        <span>
          Chặn chấm công khi GPS có dấu hiệu giả rõ ràng
          <span className="block text-xs text-muted">Tắt: chỉ ghi lại để quản trị xem trong mục Ngoài điểm. Nên xem vài ngày rồi mới bật.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input className="mt-1" type="checkbox" checked={settings.adminSelfCorrect} onChange={(e) => setSettings({ ...settings, adminSelfCorrect: e.target.checked })} />
        <span>
          Quản trị được tự sửa công của mình
          <span className="block text-xs text-muted">Bật: đơn sửa công của quản trị được duyệt ngay, không cần người khác duyệt. Lịch sử vẫn ghi “Quản trị tự sửa công”. Tắt: quản trị cũng phải nhờ người duyệt khác.</span>
        </span>
      </label>
      <label className="flex items-start gap-3 text-sm">
        <input className="mt-1" type="checkbox" checked={settings.adminSelfOvertime} onChange={(e) => setSettings({ ...settings, adminSelfOvertime: e.target.checked })} />
        <span>
          Quản trị được tự duyệt đơn tăng ca của mình
          <span className="block text-xs text-muted">Bật: đơn tăng ca của quản trị được duyệt ngay khi gửi, ghi “Quản trị tự duyệt tăng ca”. Tắt: quản trị cũng phải nhờ người duyệt khác.</span>
        </span>
      </label>
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {saved ? <p className="text-sm text-ok">Đã lưu cài đặt.</p> : null}
      <button className={primaryBtn} type="submit">Lưu cài đặt</button>
    </form>
  );
}

export function LocationEditor({ locations, onChanged }: { locations: LocationRow[]; onChanged: () => Promise<void> }) {
  const blank = { id: null as number | null, name: "", lat: "", lng: "", radiusMeters: "150", isActive: true };
  const [form, setForm] = useState(blank);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    try {
      await saveLocation({
        data: {
          id: form.id,
          name: form.name,
          lat: Number(form.lat),
          lng: Number(form.lng),
          radiusMeters: Number(form.radiusMeters),
          isActive: form.isActive,
        },
      });
      setForm(blank);
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function useGps() {
    if (!navigator.geolocation) {
      setError("Máy không có GPS.");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((current) => ({
          ...current,
          lat: pos.coords.latitude.toFixed(6),
          lng: pos.coords.longitude.toFixed(6),
        }));
      },
      () => setError("Chưa lấy được GPS để điền tọa độ."),
      { enableHighAccuracy: true, timeout: 12000 },
    );
  }

  return (
    <section className="space-y-3">
      <h2 className="font-display text-xl font-bold">Điểm chấm công</h2>
      {locations.map((loc) => (
        <article key={loc.id} className="flex items-center justify-between gap-3 rounded-md border border-line bg-card px-4 py-3">
          <div>
            <p className="font-medium">{loc.name}</p>
            <p className="text-sm text-muted">
              {loc.isActive ? "Đang bật" : "Đang tắt"} · {loc.radiusMeters} m
            </p>
          </div>
          <button
            type="button"
            className="text-sm font-semibold text-ink"
            onClick={() =>
              setForm({
                id: loc.id,
                name: loc.name,
                lat: String(loc.lat),
                lng: String(loc.lng),
                radiusMeters: String(loc.radiusMeters),
                isActive: loc.isActive,
              })
            }
          >
            Sửa
          </button>
        </article>
      ))}
      <form className="space-y-3" onSubmit={submit}>
        <h3 className="font-display text-xl font-bold">{form.id ? "Sửa điểm" : "Thêm điểm"}</h3>
        <input className={fieldClass} placeholder="Tên điểm" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        <div className="grid grid-cols-2 gap-3">
          <input className={fieldClass} placeholder="Vĩ độ" value={form.lat} onChange={(e) => setForm({ ...form, lat: e.target.value })} required />
          <input className={fieldClass} placeholder="Kinh độ" value={form.lng} onChange={(e) => setForm({ ...form, lng: e.target.value })} required />
        </div>
        <input className={fieldClass} type="number" min={30} max={2000} value={form.radiusMeters} onChange={(e) => setForm({ ...form, radiusMeters: e.target.value })} />
        <label className="flex items-center gap-3 text-sm">
          <input type="checkbox" checked={form.isActive} onChange={(e) => setForm({ ...form, isActive: e.target.checked })} />
          Đang bật
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondaryBtn} onClick={useGps}>Lấy GPS máy</button>
          <button className={primaryBtn} type="submit">{form.id ? "Cập nhật" : "Thêm"}</button>
        </div>
        {error ? <p className="text-sm text-clay">{error}</p> : null}
      </form>
    </section>
  );
}

function contactLine(person: PersonRow): string {
  if (person.phone) return displayPhone(person.phone);
  const fromLogin = phoneFromLoginEmail(person.email);
  if (fromLogin) return displayPhone(fromLogin);
  return person.email ?? "Chưa có số";
}

export function PersonCard({
  person,
  selfId,
  onChanged,
  defaultOpen = false,
  canReset = false,
}: {
  person: PersonRow;
  selfId: string;
  onChanged: () => Promise<void>;
  defaultOpen?: boolean;
  canReset?: boolean;
}) {
  const [newPin, setNewPin] = useState("");
  const [open, setOpen] = useState(defaultOpen);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [fullName, setFullName] = useState(person.fullName);
  const [employeeCode, setEmployeeCode] = useState(person.employeeCode ?? "");
  const [department, setDepartment] = useState(person.department ?? "");
  const [jobTitle, setJobTitle] = useState(person.jobTitle ?? "");
  const [startedOn, setStartedOn] = useState(person.startedOn ?? "");
  const [endedOn, setEndedOn] = useState(person.endedOn ?? "");
  const [isActive, setIsActive] = useState(person.isActive !== false);

  async function changeRole(role: Role) {
    setError("");
    try {
      await setRole({ data: { userId: person.userId, role } });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function resetDevice() {
    if (!window.confirm(`Cho phép ${person.fullName} đổi sang máy khác? Máy đầu tiên mở app sau đó sẽ được gắn với tài khoản.`)) return;
    setError("");
    try {
      await adminResetDevice({ data: { userId: person.userId } });
      await onChanged();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function resetPin() {
    if (!window.confirm(`Cấp mật khẩu mới cho ${person.fullName}? Mật khẩu cũ sẽ không dùng được nữa.`)) return;
    setError("");
    try {
      setNewPin((await adminResetPassword({ data: { userId: person.userId } })).password);
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await adminUpdateProfile({
        data: {
          userId: person.userId,
          fullName,
          employeeCode,
          department,
          jobTitle,
          startedOn,
          isActive,
          endedOn,
        },
      });
      await onChanged();
      setOpen(false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="rounded-md border border-line bg-card px-4 py-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-medium">{person.fullName}{person.userId === selfId ? " (bạn)" : ""}{isActive ? "" : " · đã nghỉ"}</p>
          <p className="text-sm text-muted">{contactLine(person)}</p>
          {person.department || person.employeeCode ? (
            <p className="text-xs text-muted">{[person.employeeCode, person.department, person.jobTitle].filter(Boolean).join(" · ")}</p>
          ) : null}
          {person.startedOn ? <p className="text-xs text-muted">Vào làm {person.startedOn.split("-").reverse().join("/")}</p> : null}
        </div>
        <button type="button" className="text-sm text-ink underline" onClick={() => setOpen((v) => !v)}>
          {open ? "Đóng" : "Sửa"}
        </button>
      </div>
      <select
        className={`${fieldClass} mt-2`}
        value={person.role}
        onChange={(e) => void changeRole(e.target.value as Role)}
      >
        <option value="employee">Nhân viên</option>
        <option value="approver">Người duyệt</option>
        <option value="admin">Quản trị</option>
      </select>
      {canReset && person.role !== "admin" ? (
        <div className="mt-2 rounded-md bg-sand px-3 py-2 text-sm">
          <p className="font-medium">
            Máy: {person.deviceLabel ? person.deviceLabel : "chưa gắn máy"}
            {person.deviceBoundAt ? ` · từ ${person.deviceBoundAt.slice(0, 10).split("-").reverse().join("/")}` : ""}
          </p>
          {person.deviceBlockedCount ? (
            <p className="text-clay">
              Có {person.deviceBlockedCount} lần mở từ máy lạ{person.deviceLastBlockedLabel ? ` (${person.deviceLastBlockedLabel})` : ""}
              {person.deviceLastBlockedAt ? `, gần nhất ${person.deviceLastBlockedAt.slice(0, 10).split("-").reverse().join("/")}` : ""}.
            </p>
          ) : null}
          {person.deviceLabel ? (
            <button type="button" className="mt-1 text-ink underline" onClick={() => void resetDevice()}>
              Cho phép đổi máy
            </button>
          ) : null}
        </div>
      ) : null}
      {canReset && person.userId !== selfId ? (
        newPin ? (
          <div className="mt-2 rounded-md bg-ok/15 px-3 py-2 text-sm">
            <p>Mật khẩu mới của {person.fullName} (chỉ hiện một lần):</p>
            <p className="font-display text-3xl font-bold tracking-widest tabular-nums" data-testid="reset-password">{newPin}</p>
          </div>
        ) : (
          <button type="button" className="mt-2 text-sm text-ink underline" onClick={() => void resetPin()}>
            Cấp lại mật khẩu
          </button>
        )
      ) : null}
      {open ? (
        <form onSubmit={saveProfile} className="mt-3 space-y-2 border-t border-line pt-3">
          <label className="block text-sm">
            Họ tên
            <input className={fieldClass} value={fullName} onChange={(e) => setFullName(e.target.value)} required />
          </label>
          <label className="block text-sm">
            Mã nhân viên
            <input className={fieldClass} value={employeeCode} onChange={(e) => setEmployeeCode(e.target.value)} />
          </label>
          <label className="block text-sm">
            Phòng ban
            <input className={fieldClass} value={department} onChange={(e) => setDepartment(e.target.value)} />
          </label>
          <label className="block text-sm">
            Chức danh
            <input className={fieldClass} value={jobTitle} onChange={(e) => setJobTitle(e.target.value)} />
          </label>
          <label className="block text-sm">
            Ngày vào làm
            <input className={fieldClass} type="date" value={startedOn} onChange={(e) => setStartedOn(e.target.value)} />
          </label>
          <label className="block text-sm">
            Ngày nghỉ việc
            <input className={fieldClass} type="date" value={endedOn} onChange={(e) => setEndedOn(e.target.value)} />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            Đang làm việc
          </label>
          {error ? <p className="text-sm text-clay">{error}</p> : null}
          <button type="submit" className={primaryBtn} disabled={busy}>
            {busy ? "Đang lưu…" : "Lưu hồ sơ"}
          </button>
        </form>
      ) : null}
    </article>
  );
}

export function PeopleEditor({
  people,
  selfId,
  onChanged,
}: {
  people: PersonRow[];
  selfId: string;
  onChanged: () => Promise<void>;
}) {
  const [error, setError] = useState("");
  return (
    <section className="space-y-2">
      <h2 className="font-semibold">Tất cả thành viên</h2>
      <p className="text-sm text-muted">Bấm “Sửa” cạnh tên để xem và chỉnh mã nhân viên, phòng ban, ngày vào làm, hoặc khóa tài khoản.</p>
      {error ? <p className="text-sm text-clay">{error}</p> : null}
      {people.map((person) => (
        <PersonCard key={person.userId} person={person} selfId={selfId} onChanged={onChanged} />
      ))}
    </section>
  );
}
