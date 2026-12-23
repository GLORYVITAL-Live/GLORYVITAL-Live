// ใบเสร็จรับเงินของ MCN ที่บัญชีดูเอกสารอย่างเดียวส่งในเว็บ — ฟังก์ชันล้วน (เทสได้)
import { receiptFolderMonth } from "@/lib/receipt-name";
import { bkkMonth, isMonth } from "@/lib/receipts";

/** ใบเสร็จต่อรอบเดือนได้ไม่เกินกี่ไฟล์ */
export const MCN_MAX_FILES = 10;
const EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** ชื่อโฟลเดอร์เดือนตอนต้องสร้างใหม่: "2026-12" -> "12 Dec" (แบบที่ทีมใช้อยู่) */
export const mcnFolderName = (month: string) => `${month.slice(5)} ${EN[Number(month.slice(5)) - 1]}`;

/**
 * โฟลเดอร์เดือนที่ทีมสร้างไว้แล้ว ("12 Dec" / "08Aug" / "06June" / "0์5May" ที่พิมพ์สระเกิน) ไม่มี = null
 *   ชื่อตรงแบบของเว็บก่อน แล้วค่อยอ่านเลขเดือน
 */
export function findMcnFolder<T extends { name: string }>(folders: T[], month: string): T | null {
  const clean = (s: string) => s.normalize("NFC").replace(/\p{M}/gu, "").trim();
  return folders.find((f) => clean(f.name) === mcnFolderName(month))
    ?? folders.find((f) => receiptFolderMonth(month.slice(0, 4), clean(f.name)) === month) ?? null;
}

/** เดือนที่ส่งใบเสร็จได้ (ใหม่ก่อน): เดือนที่มีรอบสลิปของคนนี้ + เดือนที่ส่งไว้แล้ว + เดือนปัจจุบัน · ไม่รับเดือนอนาคต */
export function mcnMonths(slipMonths: string[], sentMonths: string[], now = Date.now()) {
  const cur = bkkMonth(now);
  return [...new Set([cur, ...slipMonths, ...sentMonths])].filter((m) => isMonth(m) && m <= cur).sort((a, b) => b.localeCompare(a));
}

/** ชื่อไฟล์ใน Drive: "ใบเสร็จ Mc ชื่อ 2026-12 - RE202612020002.pdf" (ชื่อไฟล์เดิมต่อท้าย ให้เห็นเลขที่ใบเสร็จ) */
export function mcnFileName(who: string, month: string, original: string, ext: string) {
  const base = original.normalize("NFC").replace(/\.[a-z0-9]{2,5}$/i, "").replace(/[\\/:*?"<>|\p{C}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120).trim();
  return `ใบเสร็จ ${who} ${month}${base ? ` - ${base}` : ""}.${ext}`;
}
