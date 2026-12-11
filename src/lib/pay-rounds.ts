import { fmtDayMonth, parseKey } from "@/lib/format";
import { bonusPaidMinutes, lateCut, slotPaidHours } from "@/lib/pay";
import type { OwnerDetail, OwnerPerson, OwnerSummary } from "@/lib/types";

/**
 * เดือนที่เบิก 2 รอบ (ผู้ใช้ขอ 2026-12-11: ธ.ค. 2026 บัญชีทำงานถึงวันที่ 25 → ตัดรอบ 25 · คิว 26–31 เบิกอีกรอบ เงินออก 6 ม.ค. 2027 — ผู้ใช้เลื่อนจาก 8 ม.ค.)
 *   ใช้กับไฟล์เบิกค่าตัว (สรุปรายเดือน) · ใบเบิก AC-001 · ตารางของฉัน — เดือนอื่นเบิกรอบเดียวเหมือนเดิม
 *   เพิ่มเดือน: ใส่บรรทัดใน SPLIT (cut = วันสุดท้ายของรอบแรก · payOn = วันที่เงินรอบสองออก)
 */
const SPLIT: Record<string, { cut: number; payOn: string }> = {
  "2026-12": { cut: 25, payOn: "2027-01-06" },
};

export type PayRound = { no: 1 | 2; from: string; to: string; /** วันที่เงินออก · null = ยังไม่ระบุ */ payOn: string | null };

/** รอบเบิกของเดือน "YYYY-MM" · [] = เบิกรอบเดียวทั้งเดือน */
export function payRounds(month: string): PayRound[] {
  const s = SPLIT[month];
  if (!s) return [];
  const day = (n: number) => `${month}-${String(n).padStart(2, "0")}`;
  const last = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
  return [{ no: 1, from: day(1), to: day(s.cut), payOn: null }, { no: 2, from: day(s.cut + 1), to: day(last), payOn: s.payOn }];
}

/** "1–25 ธ.ค." */
export const roundText = (r: Pick<PayRound, "from" | "to">) => `${+r.from.slice(8)}–${fmtDayMonth.format(parseKey(r.to))}`;
export const payOnText = (r: PayRound) => (r.payOn ? `เงินออก ${fmtDayMonth.format(parseKey(r.payOn))}` : "");

const round2 = (n: number) => Math.round(n * 100) / 100;

/** ตัวเลขรายคนจากคิวชุดนี้ (สูตรเดียวกับเซิร์ฟเวอร์ src/lib/data.ts ownerSummary) */
export function restat(r: OwnerPerson, items: OwnerDetail[]): OwnerPerson {
  const live = items.filter((d) => !d.cancelled);
  return {
    ...r,
    slots: live.length,
    hours: round2(live.reduce((a, d) => a + d.hours, 0)),
    paidHours: round2(live.reduce((a, d) => a + slotPaidHours(d.hours, d.lateMinutes, d.bonusMinutes), 0)),
    lateSlots: live.filter((d) => lateCut(d.lateMinutes) > 0).length,
    bonusMinutes: live.reduce((a, d) => a + bonusPaidMinutes(d.bonusMinutes), 0),
    days: new Set(live.map((d) => d.date)).size,
    cancelled: items.length - live.length,
  };
}

/**
 * สรุปรายเดือนเฉพาะรอบนี้ (ไม่แก้ตัวเดิม) · คิวข้ามเที่ยงคืน = นับวันที่เริ่มไลฟ์
 *   ค่าจ้าง/ชม. ใช้ของทั้งเดือนเดิม: Commit นับชั่วโมงทั้งเดือน (แยกนับรายรอบแล้วจะได้คนละเรท)
 *   คนที่ไม่มีคิวในรอบนี้ไม่อยู่ในรายชื่อ ยกเว้นคนรับเงินแทน Mc ในเครือที่มีคิว (ไฟล์เบิกต้องออกชื่อคนรับเงิน)
 */
export function roundSummary<T extends Pick<OwnerSummary, "details" | "mc" | "admin" | "rates">>(s: T, r: Pick<PayRound, "from" | "to">): T {
  const details = s.details.filter((d) => d.date >= r.from && d.date <= r.to);
  const people = (type: OwnerDetail["type"], list: OwnerPerson[]) => {
    const all = list.map((p) => ({
      ...restat(p, details.filter((d) => d.type === type && d.name === p.name)),
      commit: p.commit && { ...p.commit, monthHours: p.commit.monthHours ?? p.hours },
    }));
    return all.filter((p) => p.slots || p.cancelled || all.some((x) => x.payTo === p.name && x.slots));
  };
  return { ...s, details, mc: people("Mc", s.mc), admin: people("Admin", s.admin), rates: { ...s.rates } };
}
