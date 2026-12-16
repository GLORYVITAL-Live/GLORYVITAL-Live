// ยอด GMV ราย Mc จากไฟล์เจาะไลฟ์ (ราย 30 นาที) แทนการกรอกเองในหน้าหลักฐานไลฟ์ — ผู้ใช้ขอ 2026-12-10
//   ยอดของคิว = ผลรวม "Attributed GMV" ของช่วงที่อยู่ในคิวนั้น (เกณฑ์เดียวกับตาราง "สรุปตามคิว" ในหน้าเจาะไลฟ์ ตัวเลขจึงตรงกัน)
//   เทียบกับที่กรอกเอง 1–9 ธ.ค. 2026 ช่อง GLORY VITAL 41 ยอด: ตรงกัน / ต่างไม่เกิน 5% 39 ยอด อีก 2 ยอดคือพิมพ์ผิด
//   ส่วนที่อ่าน / เขียนฐานข้อมูลอยู่ใน src/lib/trend-gmv-db.ts

import { parseGmv } from "@/lib/gmv";
import { colAt, slotOf, trendEnd, trendSpans, type TrendRow } from "@/lib/live-trend";

/** ที่มาของ GMV ใน slot: trend = ไฟล์เจาะไลฟ์ · manual = Owner แก้เองหลังดึงจากไฟล์ (ระบบไม่เขียนทับ) · null = กรอกเอง */
export type GmvSource = "trend" | "manual";

export const TREND_GMV_COL = "Attributed GMV";
/** ไฟล์ต้องครอบเวลาของคิวอย่างน้อยเท่านี้ ไม่งั้นไม่ใช่ไลฟ์ของคิวนี้ (เช่น ไลฟ์ก่อนหน้าเลยเวลามาไม่กี่นาที) */
export const TREND_COVER = 0.5;
/** ไลฟ์ในไฟล์ Export ที่ยังไม่มีไฟล์เจาะไลฟ์ ซ้อนกับคิวนานเท่านี้ขึ้นไป = ยอดของคิวยังไม่ครบ */
export const GAP_MS = 10 * 60_000;

type Span = { start: number; end: number };
/** ไฟล์เจาะไลฟ์ของไลฟ์หนึ่ง · endMs = เวลาจบจากไฟล์ Export (ยังไม่มี = คิดจากข้อมูลรายช่วง) */
export type TrendLive = { startedAt: string; endMs: number | null; columns: string[]; rows: TrendRow[] };

/** ช่วงเวลาที่ไฟล์นี้ครอบ */
export const liveSpan = (l: TrendLive): Span => ({ start: Date.parse(l.startedAt), end: l.endMs ?? trendEnd(l.startedAt, l.columns, l.rows) });

/**
 * ยอดของแต่ละคิวจากไฟล์เจาะไลฟ์ของช่องเดียวกัน: Map<index ของ slots, ยอด> · ไม่อยู่ใน Map = ยังไม่มียอดจากไฟล์
 *   slots = คิวทุกคิวของช่องนั้น (รวมแพลนกลุ่มภายนอก ไม่งั้นยอดของเขาจะไปลงคิวอื่น)
 *   gaps = ไลฟ์ที่รู้ว่ามี (ไฟล์ Export) แต่ยังไม่มีไฟล์เจาะไลฟ์ · คิวที่ซ้อนกับไลฟ์พวกนี้ยอดยังไม่ครบ = ยังไม่ให้ยอด
 */
export const trendGmvBySlot = (lives: TrendLive[], slots: Span[], gaps: Span[] = []) => trendSumBySlot(lives, slots, gaps, TREND_GMV_COL);

/** ผลรวมของคอลัมน์ key ต่อคิว (เกณฑ์เดียวกับยอด GMV ข้างบน) · ใช้ได้เฉพาะคอลัมน์ที่บวกข้ามช่วงได้ (TrendCol.sum) */
export function trendSumBySlot(lives: TrendLive[], slots: Span[], gaps: Span[], key: string): Map<number, number> {
  const sums = new Map<number, { sum: number; ms: number }>();
  for (const l of lives) {
    const gi = colAt(l.columns, key);
    if (gi < 0) continue;
    trendSpans(l.startedAt, l.rows.map((r) => r.t), liveSpan(l).end).forEach((span, i) => {
      const at = slotOf(slots, span);
      if (at < 0) return;
      const s = sums.get(at) ?? { sum: 0, ms: 0 };
      s.sum += l.rows[i].v[gi] ?? 0;
      s.ms += Math.max(0, Math.min(span.end, slots[at].end) - Math.max(span.start, slots[at].start));
      sums.set(at, s);
    });
  }
  const out = new Map<number, number>();
  for (const [at, s] of sums) {
    const slot = slots[at];
    if (s.ms < (slot.end - slot.start) * TREND_COVER) continue;
    if (gaps.some((g) => Math.min(g.end, slot.end) - Math.max(g.start, slot.start) >= GAP_MS)) continue;
    out.set(at, Math.round(s.sum * 100) / 100);
  }
  return out;
}

/** ไลฟ์ในไฟล์ Export ที่ไม่มีไฟล์เจาะไลฟ์ (เวลาเริ่มในสองไฟล์อาจต่างกันนาทีสองนาที = ดูว่าซ้อนกันเกินครึ่งไหม) */
export function trendGaps<T extends Span>(exported: T[], lives: TrendLive[]): T[] {
  const spans = lives.map(liveSpan);
  return exported.filter((s) => s.end > s.start
    && !spans.some((x) => Math.min(x.end, s.end) - Math.max(x.start, s.start) > (s.end - s.start) / 2));
}

/** ยอดที่กรอกเองไว้ก่อนดึงจากไฟล์ (gmv_input ยังเก็บไว้ · หักยอดสะสมที่เคยหัก) · ไม่เคยกรอก / อ่านไม่ได้ = null */
export function typedGmv(input: string | null, minus: number | null): number | null {
  const { value, error } = parseGmv(input ?? "");
  return error || value === null ? null : Math.round((value - (minus ?? 0)) * 100) / 100;
}

export type StoredSlotGmv = { gmv: number | null; input: string | null; minus: number | null; source: GmvSource | null };

/**
 * ค่าใหม่ของ slot หลังเทียบกับไฟล์ (null = ไม่ต้องเปลี่ยน)
 *   มียอดจากไฟล์ = ใช้ยอดไฟล์แทนที่กรอก (ที่กรอกยังอยู่ใน gmv_input) · Owner แก้เองหลังดึง (manual) = ไม่แตะ
 *   เคยดึงไว้แต่ไฟล์หายไป (ลบ / เวลาคิวเปลี่ยน) = กลับไปใช้ยอดที่กรอกไว้ ไม่เคยกรอก = ว่าง
 */
export function nextGmv(cur: StoredSlotGmv, trend: number | undefined): { gmv: number | null; source: GmvSource | null } | null {
  if (cur.source === "manual") return null;
  if (trend === undefined) return cur.source === "trend" ? { gmv: typedGmv(cur.input, cur.minus), source: null } : null;
  return cur.source === "trend" && cur.gmv === trend ? null : { gmv: trend, source: "trend" };
}
