// งบของกลุ่มภายนอกในหน้า Cost (ตาราง agency_rates · SQL 20261125000000_agency_rates)
//   ตั้งเรทต่อชั่วโมงต่อกลุ่มต่อเดือน งบของเดือน = เรท × ชั่วโมงในหน้า Plan Slot Live — ฟังก์ชันล้วน ใช้ทั้งหน้าเว็บและเซิร์ฟเวอร์ (เทสได้)

import type { ExportSheet } from "@/lib/export";

const RATE_MAX = 1_000_000;

/** กลุ่มที่ไม่มีงบแบบกลุ่มภายนอก: In house (ทีมเราเอง) / Vis (KOL ที่ไลฟ์ Shopee บางสล็อต ไม่คิดค่าใช้จ่าย · ผู้ใช้ 2026-11-10) */
const NO_BUDGET = new Set(["In house", "Vis"]);
export const hasBudget = (agency: string) => !NO_BUDGET.has(agency);

/** ชื่อกลุ่มที่รับจากหน้าเว็บ (ตัวอักษร / ตัวเลข / ช่องว่าง สั้นๆ) */
export const cleanAgency = (v: unknown) => {
  const t = String(v ?? "").trim().replace(/\s+/g, " ");
  return /^[\p{L}\p{N} ._-]{1,30}$/u.test(t) ? t : null;
};

/** เรทที่บันทึกได้: ตัวเลขมากกว่า 0 และไม่สูงผิดปกติ */
export const validRate = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= RATE_MAX;

/** ข้อความที่พิมพ์ -> เรท: ว่าง / 0 = null (ไม่ตั้งเรท) · พิมพ์ผิด / สูงผิดปกติ = NaN */
export function parseRate(text: string) {
  const s = text.replace(/[,\s฿]/g, "");
  if (!s) return null;
  const n = Number(s);
  return n === 0 ? null : validRate(n) ? n : NaN;
}

/** เรทของกลุ่มหนึ่งที่ใช้ในเดือนนี้ · from = เดือนที่ตั้งเรทนี้ไว้ (ไม่ใช่เดือนนี้ = ยึดเรทเดือนก่อน) */
export type MonthRate = { rate: number; from: string };

/**
 * เรทที่ใช้ในเดือนนี้ของแต่ละกลุ่ม: เรทของเดือนนี้ ไม่ได้ตั้ง = เรทล่าสุดของเดือนก่อนหน้า (ผู้ใช้ขอ 2026-12-08 "ยึดค่ารายชั่วโมงจากเดือนก่อน")
 *   rows = แถวในตาราง agency_rates (เดือนไหนก็ได้ เดือนหลังจากเดือนนี้ไม่นับ)
 */
export function carryRates(rows: { agency: string; month: string; rate: number }[], month: string) {
  const out = new Map<string, MonthRate>();
  for (const r of rows) {
    if (r.month > month || !validRate(r.rate)) continue;
    const had = out.get(r.agency);
    if (!had || r.month > had.from) out.set(r.agency, { rate: r.rate, from: r.month });
  }
  return out;
}

export type BudgetRow = { label: string; channel: string; rate: number | null; hours: number };

/** แผ่นงาน "งบ Agency" ในไฟล์ส่งออก เฉพาะกลุ่มที่ตั้งเรท (ไม่มีเลย = null ไม่ต้องมีแผ่นนี้) */
export function budgetSheet(list: BudgetRow[]): ExportSheet | null {
  const set = list.filter((x) => x.rate);
  if (!set.length) return null;
  return {
    name: "งบ Agency",
    rows: [
      ["กลุ่ม", "ช่อง", "เรท (บาท/ชม.)", "ชั่วโมงในแพลน", "งบ (บาท)"],
      ...set.map((x) => [x.label, x.channel, { v: x.rate, f: "money" as const }, { v: x.hours, f: "dec" as const }, { v: x.rate! * x.hours, f: "money" as const }]),
      ["รวม", "", null, { v: set.reduce((s, x) => s + x.hours, 0), f: "dec" }, { v: set.reduce((s, x) => s + x.rate! * x.hours, 0), f: "money" }],
    ],
  };
}
