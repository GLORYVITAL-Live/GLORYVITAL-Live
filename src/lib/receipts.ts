// เอกสารยืนยันการรับเงิน (สลิป / ใบสำคัญรับเงินที่เซ็นแล้ว) รายเดือน — ฟังก์ชันล้วน (เทสได้ ใช้ทั้งเซิร์ฟเวอร์และหน้าเว็บ)
//   ตั้งแต่เดือนที่ตั้งไว้ (settings.receipt_required_from) เจ้าตัวต้องส่งเอกสารของเดือนนั้นก่อน ถึงดาวน์โหลดใบ 50 ทวิเดือนนั้นได้
//   ส่งแล้วดาวน์โหลดได้ทันที · Owner กด "ไม่ผ่าน" = ล็อกใบเดือนนั้นอีกครั้งจนกว่าจะส่งใหม่
//   ส่งไว้ก่อนใบ 50 ทวิเข้าระบบได้ (earlyReceiptMonths) พอใบเข้าระบบ = ดาวน์โหลดได้เลย ไม่ต้องส่งซ้ำ
import type { ReceiptState } from "@/lib/types";

/** ไฟล์ใหญ่สุด — Vercel รับคำขอได้ไม่เกิน ~4.5 MB จึงตั้ง 4 MB (รูปย่อในเครื่องก่อนส่ง ปกติไม่ถึง 1 MB) */
export const RECEIPT_MAX_BYTES = 4 * 1024 * 1024;
export const RECEIPT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
export const RECEIPT_REASON_MAX = 300;
/** ส่งย้อนหลังได้กี่เดือน (เดือนที่มีใบ 50 ทวิจับคู่แล้วส่งได้เสมอ) */
export const RECEIPT_BACK_MONTHS = 18;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
export const isMonth = (m: unknown): m is string => typeof m === "string" && MONTH_RE.test(m);
const EN_MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** เดือนปัจจุบันตามเวลาไทย "YYYY-MM" */
export const bkkMonth = (now = Date.now()) => new Date(now + 7 * 3600_000).toISOString().slice(0, 7);
/** เลื่อนเดือน "YYYY-MM" ไป n เดือน */
export function shiftMonth(m: string, n: number) {
  const i = Number(m.slice(0, 4)) * 12 + Number(m.slice(5)) - 1 + n;
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
}

/** เดือนเริ่มบังคับจากค่าตั้ง (ว่าง / ผิดรูปแบบ = ไม่บังคับ) */
export const cleanRequiredFrom = (v: unknown) => (isMonth(typeof v === "string" ? v.trim() : v) ? String(v).trim() : null);

/**
 * สถานะเอกสารรับเงินของเดือนนี้
 *   requiredFrom = เดือนเริ่มบังคับที่ใช้จริง (null = ไม่บังคับ: ยังไม่ได้รัน SQL / ไม่ได้ตั้งโฟลเดอร์ / ไม่ได้ตั้งเดือน)
 *   none = ไม่ต้องส่ง · ok = ส่งแล้ว · missing = ยังไม่ส่ง · rejected = Owner ตีกลับ
 */
export function receiptState(month: string, requiredFrom: string | null, row?: { status: string } | null): ReceiptState {
  if (!requiredFrom || !isMonth(month) || month < requiredFrom) return "none";
  if (!row) return "missing";
  return row.status === "rejected" ? "rejected" : "ok";
}

/** ส่งเอกสารของเดือนนี้ได้ไหม: เดือนที่มีใบ 50 ทวิจับคู่แล้ว / เดือนปัจจุบันย้อนไปไม่เกิน 18 เดือน (ไม่รับเดือนอนาคต) */
export function receiptMonthOk(month: unknown, tawiMonths: string[], now = Date.now()) {
  if (!isMonth(month)) return false;
  if (tawiMonths.includes(month)) return true;
  const cur = bkkMonth(now);
  return month <= cur && month >= shiftMonth(cur, -RECEIPT_BACK_MONTHS);
}

/**
 * เดือนที่ส่งเอกสารรับเงินไว้ก่อนได้ (คนนี้ยังไม่มีใบ 50 ทวิของเดือนนั้นในระบบ) ใหม่ก่อน
 *   เดือนของใบ 50 ทวิ = เดือนของรอบโอน (สลิปรอบ 4 พ.ย. = ใบเดือน พ.ย. ไม่ใช่เดือนที่ทำงาน) จึงใช้รอบสลิปของคนนี้บอกเดือน ไม่ให้เลือกเอง
 *   + เดือนที่ส่งไว้แล้ว (ยังเห็นสถานะ / ส่งใหม่ได้) · ตั้งแต่เดือนเริ่มบังคับถึงเดือนปัจจุบัน · ไม่บังคับ = ไม่มี
 */
export function earlyReceiptMonths(a: {
  requiredFrom: string | null; slipMonths: string[]; sentMonths: string[]; docMonths: string[]; now?: number;
}) {
  const from = a.requiredFrom;
  if (!from) return [];
  const cur = bkkMonth(a.now);
  const docs = new Set(a.docMonths);
  return [...new Set([...a.slipMonths, ...a.sentMonths])]
    .filter((m) => isMonth(m) && m >= from && m <= cur && !docs.has(m))
    .sort((x, y) => y.localeCompare(x));
}

/**
 * ลงโฟลเดอร์ Mc หรือ Admin: บทบาทของรายชื่อที่ใบ 50 ทวิเดือนนั้นจับคู่ไว้ (ชัดเจนบทบาทเดียว)
 *   ไม่ชัด (ไม่มีใบ / ใบอยู่ทั้งสองบทบาท) = Mc ถ้ามีรายชื่อ Mc ไม่งั้น Admin
 */
export function receiptRole(roles: ("mc" | "admin")[], tawiRoles: ("mc" | "admin")[]): "mc" | "admin" {
  const t = [...new Set(tawiRoles)];
  if (t.length === 1) return t[0];
  return roles.includes("mc") || !roles.includes("admin") ? "mc" : "admin";
}

/**
 * โฟลเดอร์รอบเบิก (ผู้ใช้ขอ 2026-11-30): เอกสารที่ส่งผ่านเว็บตั้งแต่เดือนนี้ลง ปี > เดือน > "รอบเบิก 04.12.2026" > Mc / Admin > คน
 *   เดือนก่อนหน้าคงโครงเดิม (ปี > เดือน > Mc / Admin > คน) — ผู้ใช้เลือกไม่ย้ายของเก่า
 */
export const RECEIPT_ROUND_FROM = "2026-12";
/** ไม่มีสลิปโอนเงินของเดือนนั้นเลย (ยังไม่รู้วันที่รอบเบิก) */
export const RECEIPT_NO_ROUND = "ยังไม่ระบุรอบเบิก";

/** วันที่รอบเบิก "2026-12-04" -> "04.12.2026" (แบบเดียวกับโฟลเดอร์รอบของทีมบัญชี) · ไม่ใช่วันที่ = null */
export function roundDateText(date: string | null | undefined) {
  const m = date?.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

/** ชื่อโฟลเดอร์รอบเบิก: "รอบเบิก 04.12.2026" · ไม่รู้วันที่ = "ยังไม่ระบุรอบเบิก" */
export function receiptRoundFolder(date: string | null | undefined) {
  const d = roundDateText(date);
  return d ? `รอบเบิก ${d}` : RECEIPT_NO_ROUND;
}

/**
 * วันที่รอบเบิกของเอกสารเดือนนี้ (จากวันที่รอบของสลิปโอนเงิน)
 *   own = รอบสลิปของคนนี้ -> รอบล่าสุดในเดือนนั้น (โอน 2 รอบในเดือนเดียว = รอบหลัง เพราะเอกสาร 1 ชุดต่อเดือน)
 *   ไม่มีสลิปของคนนี้ (สลิปยังไม่จับคู่) = รอบหลักของเดือน (สลิปมากสุด · เท่ากัน = รอบหลัง) · ไม่มีสลิปเลย = null
 */
export function pickReceiptRound(month: string, own: (string | null | undefined)[], all: (string | null | undefined)[]) {
  const inMonth = (d: string | null | undefined): d is string => !!roundDateText(d) && d!.startsWith(`${month}-`);
  const mine = own.filter(inMonth).sort();
  if (mine.length) return mine[mine.length - 1];
  const count = new Map<string, number>();
  for (const d of all.filter(inMonth)) count.set(d, (count.get(d) ?? 0) + 1);
  return [...count].sort((a, b) => b[1] - a[1] || b[0].localeCompare(a[0]))[0]?.[0] ?? null;
}

/**
 * "2026-10" -> โฟลเดอร์ปี "2026" + เดือน "10 October" (ตามโครงโฟลเดอร์ที่ทีมบัญชีใช้อยู่)
 *   + round = โฟลเดอร์รอบเบิก (ตั้งแต่ RECEIPT_ROUND_FROM · เดือนก่อนหน้า = null ไม่มีชั้นนี้)
 */
export function receiptFolders(month: string, roundDate: string | null = null) {
  return {
    year: month.slice(0, 4), month: `${month.slice(5)} ${EN_MONTHS[Number(month.slice(5)) - 1]}`,
    round: month >= RECEIPT_ROUND_FROM ? receiptRoundFolder(roundDate) : null,
  };
}

export const receiptExt = (mime: string) =>
  mime === "application/pdf" ? "pdf" : mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";

/** ชนิดไฟล์จริงจากไบต์แรก (ไม่เชื่อนามสกุล / ชนิดที่เบราว์เซอร์บอก) ไม่รู้จัก = "" */
export function sniffType(b: Uint8Array) {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.slice(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "%PDF") return "application/pdf";
  return "";
}

/** เหตุผลที่ไม่ผ่าน: ตัดช่องว่าง จำกัดความยาว (ว่าง = "") */
export const cleanReason = (v: unknown) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, RECEIPT_REASON_MAX);
