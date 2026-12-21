// รูปร่างของไลฟ์ราย 30 นาที (ไฟล์เจาะไลฟ์ trend_stats) ใช้แบ่งยอดทั้งไลฟ์ (ไฟล์ Export) ตามเวลาจริง แทนการกระจายเท่า ๆ กันทุกนาที
//   ผู้ใช้ขอ 2026-12-21: "ช่วงเวลาไหนขายดี" + ค่าที่คาดหวังของอันดับ Mc ใช้ยอดจริงราย 30 นาที (ไลฟ์ 12 ชม. ช่วงแรกขายดีกว่าช่วงท้ายหลายเท่า)
//   ยอดรวมยังเท่ากับไฟล์ Export เสมอ (ใช้ไฟล์เจาะไลฟ์แค่เป็นสัดส่วน · ยอดในไฟล์รายช่วงต่ำกว่า Export ~1.5%) · ใช้ได้ทั้งฝั่ง server และ browser

import { colAt, trendSpans, type TrendRow } from "@/lib/live-trend";

/**
 * at = รอยต่อของแต่ละช่วง (วินาทีนับจากเวลาเริ่มไลฟ์ในไฟล์ Export · ยาวกว่าค่าอื่น 1 ตัว)
 * gmv / orders / viewers / impressions = ค่าของแต่ละช่วงในไฟล์ (ใช้เป็นสัดส่วน · Viewers รายช่วงบวกกันไม่ได้ แต่บอกได้ว่าช่วงไหนคนดูหนาแน่น)
 */
export type LiveCurve = { at: number[]; gmv: number[]; orders: number[]; viewers: number[]; impressions: number[] };
export type CurveMetric = Exclude<keyof LiveCurve, "at">;

/** คอลัมน์ในไฟล์เจาะไลฟ์ที่ใช้ทำรูปร่าง (ลำดับเดียวกับ gmv / orders / viewers / impressions) */
export const CURVE_COLUMNS = ["Attributed GMV", "Attributed orders", "Viewers", "Product Impressions"] as const;
const DAY_MS = 86400_000;
/** เวลาเริ่มห่างกันไม่เกินนี้ = ไลฟ์เดียวกัน (เหมือน missingTrends) */
export const CURVE_MATCH_MS = 15 * 60_000;

/** ไฟล์เจาะไลฟ์ → รูปร่างของไลฟ์ (เวลาจบช่วงสุดท้าย = เวลาจบในไฟล์ Export) · ไม่มีแถว / ไลฟ์ 0 นาที = null */
export function curveOf(startedAt: string, durationSec: number, columns: string[], rows: TrendRow[]): LiveCurve | null {
  const s0 = Date.parse(startedAt);
  if (!rows.length || !(durationSec > 0) || !Number.isFinite(s0)) return null;
  const spans = trendSpans(startedAt, rows.map((r) => r.t), s0 + durationSec * 1000);
  // ไลฟ์เริ่มก่อนเที่ยงคืนแต่ช่วงแรกในไฟล์หลังเที่ยงคืน (หรือกลับกัน) = วันคลาด 1 วัน
  const shift = Math.round((s0 - spans[0].start) / DAY_MS) * DAY_MS;
  const col = (key: string) => {
    const i = colAt(columns, key);
    return rows.map((r) => (i < 0 ? 0 : Math.max(0, Number(r.v[i]) || 0)));
  };
  return {
    at: [...spans.map((s) => Math.round((s.start + shift - s0) / 1000)), Math.round((spans[spans.length - 1].end + shift - s0) / 1000)],
    gmv: col(CURVE_COLUMNS[0]), orders: col(CURVE_COLUMNS[1]), viewers: col(CURVE_COLUMNS[2]), impressions: col(CURVE_COLUMNS[3]),
  };
}

/** ชิ้นยอด: ช่วงเวลา [a, b) (ms) กับยอด v · a = b = ยอดทั้งก้อนอยู่ที่จุดเดียว (ไลฟ์ 0 นาที) */
export type CurvePiece = { a: number; b: number; v: number };

/**
 * แบ่งยอดทั้งไลฟ์ (total) เป็นชิ้นตามรูปร่างของไลฟ์ · ไม่มีรูปร่าง / ตัวชี้วัดนั้นเป็น 0 ทั้งไลฟ์ = ชิ้นเดียวทั้งไลฟ์ (กระจายเท่า ๆ กันแบบเดิม)
 *   ชิ้นถูกตัดให้อยู่ในเวลาไลฟ์ (ช่วงในไฟล์อาจเริ่มก่อน / จบหลังเวลาในไฟล์ Export ไม่กี่นาที)
 */
export function curvePieces(startMs: number, lenMs: number, total: number, curve: LiveCurve | null | undefined, key: CurveMetric): CurvePiece[] {
  const end = startMs + Math.max(0, lenMs);
  const w = curve?.[key];
  const sum = curve && w && curve.at.length === w.length + 1 ? w.reduce((a, x) => a + x, 0) : 0;
  if (!curve || !w || !(sum > 0) || lenMs <= 0) return [{ a: startMs, b: end, v: total }];
  const clamp = (ms: number) => Math.min(end, Math.max(startMs, ms));
  return w.flatMap((x, i) => (x > 0 ? [{ a: clamp(startMs + curve.at[i] * 1000), b: clamp(startMs + curve.at[i + 1] * 1000), v: (total * x) / sum }] : []));
}

/** ยอดของชิ้นที่ตกในช่วง [from, to) (แบ่งตามเวลาที่ซ้อนกันภายในชิ้น) */
export function amountIn(pieces: CurvePiece[], from: number, to: number) {
  let v = 0;
  for (const p of pieces) {
    if (p.b <= p.a) { if (p.a >= from && p.a < to) v += p.v; continue; }
    const o = Math.min(p.b, to) - Math.max(p.a, from);
    if (o > 0) v += (p.v * o) / (p.b - p.a);
  }
  return v;
}

/** ไฟล์เจาะไลฟ์ของไลฟ์นี้ (บัญชีเดียวกัน เวลาเริ่มห่างไม่เกิน 15 นาที · ใกล้สุดก่อน) */
export function nearestTrend<T extends { startMs: number }>(list: T[] | undefined, startMs: number): T | null {
  let best: T | null = null;
  for (const t of list ?? []) {
    const d = Math.abs(t.startMs - startMs);
    if (d <= CURVE_MATCH_MS && (!best || d < Math.abs(best.startMs - startMs))) best = t;
  }
  return best;
}
