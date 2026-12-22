// แนะนำ Mc ให้ slot ที่ยังว่าง (ผู้ใช้ขอ 2026-12-22): ยอดขายช่องเดียวกันช่วงเวลาเดียวกัน + ว่างจริง + ไม่ผิดเกณฑ์ทำงาน
//   ไม่แตะ DB (เทสได้) · โหลดข้อมูลอยู่ใน src/lib/mc-suggest-db.ts
import type { Band } from "@/lib/campaign";
import { SHRINK_HOURS, shrink, tierOf, type Tier } from "@/lib/mc-rank";

/** ยอดที่ทำได้เทียบกับที่คาดหวังของ slot แบบเดียวกัน (หน่วยเดียวกับอันดับ Mc) */
export type SaleStat = { hours: number; actual: number; expected: number };
export type McSales = {
  /** ช่องเดียวกัน + ช่วงเวลาเดียวกับ slot นี้ */
  same: SaleStat | null;
  /** ทุกคิวของทีมเดียวกัน (TikTok / Shopee) */
  all: SaleStat | null;
};
export type SuggestInput = {
  id: number; name: string; salaried: boolean; hasEmail: boolean;
  sales: McSales;
  /** ใส่ไม่ได้: เวลาทับ / วันหยุด ("" = ว่าง) */
  busy: string;
  /** ใส่ได้แต่ควรระวัง: เกินโควต้าต่อวัน / เกณฑ์ทำงาน */
  warnings: string[];
  /** คิวในเดือนของ slot นี้ */
  monthSlots: number;
};
export type Suggestion = Omit<SuggestInput, "sales" | "busy"> & {
  /** 1 = เท่าค่าเฉลี่ยของ slot แบบนี้ · null = ยังไม่มียอดให้เทียบ */
  score: number | null; tier: Tier | null;
  /** ชั่วโมงที่เคยไลฟ์ช่องนี้ช่วงนี้ */
  sameHours: number;
  /** ชั่วโมงทั้งหมดที่ใช้คิด */
  hours: number;
};
export type SuggestResult = {
  slot: { id: number; date: string; start: string; end: string; platform: string; band: Band };
  list: Suggestion[];
  busy: { name: string; why: string }[];
  /** วันลาอ่านจากชีตไม่ได้ (ยังแนะนำได้ แต่ไม่ได้ตรวจวันหยุด) */
  leaveError: string | null;
};

const ratioOf = (s: SaleStat | null) => (s && s.hours > 0 && s.expected > 0 ? s.actual / s.expected : null);

/**
 * คะแนนของ Mc สำหรับ slot นี้: เริ่มจากผลงานรวม (ข้อมูลน้อย = ดึงเข้าหาค่าเฉลี่ย เหมือนอันดับ Mc)
 *   แล้วขยับตามผลงานช่องนี้ช่วงเวลานี้ — ไลฟ์ช่วงนี้มามาก = เชื่อยอดช่วงนี้มาก
 */
export function scoreOf({ same, all }: McSales): number | null {
  const a = ratioOf(all), s = ratioOf(same);
  if (a === null && s === null) return null;
  const base = a === null ? 1 : shrink(all!.hours, a);
  return s === null ? base : (same!.hours * s + SHRINK_HOURS * base) / (same!.hours + SHRINK_HOURS);
}

/** เรียง: ไม่มีคำเตือนก่อน → มียอดให้เทียบก่อน → คะแนนสูงก่อน → คิวเดือนนี้น้อยก่อน */
export function rankSuggestions(input: SuggestInput[]): { list: Suggestion[]; busy: { name: string; why: string }[] } {
  const list = input.filter((p) => !p.busy).map(({ sales, id, name, salaried, hasEmail, warnings, monthSlots }): Suggestion => {
    const score = scoreOf(sales);
    return { id, name, salaried, hasEmail, warnings, monthSlots, score, tier: score === null ? null : tierOf(score), sameHours: sales.same?.hours ?? 0, hours: sales.all?.hours ?? 0 };
  });
  list.sort((a, b) => Number(a.warnings.length > 0) - Number(b.warnings.length > 0) || Number(a.score === null) - Number(b.score === null)
    || (b.score ?? 0) - (a.score ?? 0) || a.monthSlots - b.monthSlots || a.name.localeCompare(b.name, "th"));
  return { list, busy: input.filter((p) => p.busy).map((p) => ({ name: p.name, why: p.busy })).sort((a, b) => a.name.localeCompare(b.name, "th")) };
}
