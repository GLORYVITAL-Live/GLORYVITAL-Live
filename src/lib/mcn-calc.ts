// ไฟล์เบิก MCN (สรุปรายเดือน · ผู้ใช้ขอ 2026-12-01) — ฟังก์ชันล้วน (เทสได้ · ใช้ได้ทั้งเซิร์ฟเวอร์และหน้าเว็บ)
//   ยอด = ชั่วโมงในแพลน (Plan Slot Live กลุ่ม MCN) × เรท MCN ของเดือน (agency_rates · ตั้งในหน้า Cost / ROI)
//   อยู่ในไฟล์เบิก / สรุปรายการเบิก (ต่อท้าย Mc ของแพลตฟอร์มเดียวกัน) + ปุ่มไฟล์เบิก MCN แยก
//   เห็นเฉพาะ Owner ที่ติ๊ก "ดู Cost MCN" (staff.can_view_mcn · SQL 20261207000000) — src/lib/mcn.ts

import { spanMs } from "@/lib/plan-clash";

/** คิว MCN ในแพลน 1 ช่วง · hours = ความยาวตามแพลน */
export type McnSlot = { date: string; platform: string; start: string; end: string; hours: number };
/** ข้อมูลไฟล์เบิก MCN ของเดือน · rate null = ยังไม่ได้ตั้งเรทเดือนนี้ */
export type McnClaim = { month: string; rate: number | null; slots: McnSlot[] };

const round2 = (n: number) => Math.round(n * 100) / 100;

/** ชื่อในไฟล์เบิก (แบบไฟล์ที่ทีมทำเอง / ชื่อสลิป "MC LIVESTREAM Shopee-MCN ...") */
export const MCN_CLAIM_NAME = "MCN อร";

/** เงินของแถว (ปัดเป็นบาททีละแถว แบบไฟล์เบิกของ Mc) */
export const mcnSlotMoney = (s: Pick<McnSlot, "hours">, rate: number) => Math.round(s.hours * rate);

/**
 * คิวเรียงตามเวลาจริง (หลังเที่ยงคืน = วันไลฟ์เดิม) + รวมช่วงที่ต่อกันพอดีในวันไลฟ์เดียวกันเป็นแถวเดียว
 *   แพลนเก็บเป็นช่วงสั้น (6–9 / 9–11 / 11–13 ...) ไฟล์เบิกของทีมเขียนเป็นช่วงยาว (6:00–18:00 = 12 ชม.)
 */
export function mergeMcnSlots(slots: McnSlot[]): McnSlot[] {
  const list = slots.map((s) => ({ s, ...spanMs(s) })).sort((a, b) => a.startMs - b.startMs);
  const out: (McnSlot & { endMs: number })[] = [];
  for (const { s, startMs, endMs } of list) {
    const prev = out.at(-1);
    if (prev && prev.date === s.date && prev.platform === s.platform && prev.endMs === startMs) {
      prev.end = s.end;
      prev.endMs = endMs;
      prev.hours = round2(prev.hours + s.hours);
    } else out.push({ ...s, endMs });
  }
  return out.map(({ endMs: _endMs, ...s }) => s); // eslint-disable-line @typescript-eslint/no-unused-vars
}

/** คิว MCN ของแพลตฟอร์มนี้ (รวมช่วงที่ต่อกันแล้ว) + ยอด · ไม่มีข้อมูล / ไม่มีคิว = null */
export function mcnPart(c: McnClaim | undefined, platform: string | undefined) {
  if (!c || !platform) return null;
  const slots = mergeMcnSlots(c.slots.filter((s) => s.platform === platform));
  if (!slots.length) return null;
  return {
    rate: c.rate, slots,
    hours: round2(slots.reduce((a, s) => a + s.hours, 0)),
    total: c.rate ? slots.reduce((a, s) => a + mcnSlotMoney(s, c.rate!), 0) : 0,
  };
}

/** ยอดรวมแยกแพลตฟอร์ม (Shopee ก่อน) + รวมทั้งหมด */
export function mcnTotals(c: McnClaim) {
  const platforms = [...new Set(c.slots.map((s) => s.platform))]
    .sort((a, b) => Number(b === "Shopee") - Number(a === "Shopee") || a.localeCompare(b));
  const groups = platforms.map((platform) => ({ platform, ...mcnPart(c, platform)! }));
  return { groups, hours: round2(groups.reduce((a, g) => a + g.hours, 0)), total: groups.reduce((a, g) => a + g.total, 0) };
}
