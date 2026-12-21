// เทสรูปร่างของไลฟ์ราย 30 นาที (bun test)
import { describe, expect, test } from "bun:test";
import { amountIn, curveOf, curvePieces, nearestTrend, type LiveCurve } from "@/lib/live-curve";
import { curveNote, heatGrid } from "@/lib/live-heat";

const at = (d: string, t: string) => new Date(Date.parse(`${d}T${t}:00+07:00`)).toISOString();
const HEAD = ["Attributed GMV", "Attributed orders", "Viewers", "Views"];
const row = (t: string, gmv: number, orders = 0, viewers = 0) => ({ t, v: [gmv, orders, viewers, 0] });

describe("curveOf", () => {
  test("ช่วงเวลาจริงจากเวลาในไฟล์ · ช่วงสุดท้ายจบตามไฟล์ Export · คอลัมน์ที่ไม่มี = 0", () => {
    const c = curveOf(at("2026-12-18", "09:29"), 90 * 60, HEAD, [row("09:29", 100, 1, 50), row("09:59", 300, 3, 80), row("10:29", 0)])!;
    expect(c.at).toEqual([0, 1800, 3600, 5400]);
    expect(c.gmv).toEqual([100, 300, 0]);
    expect(c.orders).toEqual([1, 3, 0]);
    expect(c.viewers).toEqual([50, 80, 0]);
    expect(c.impressions).toEqual([0, 0, 0]);
  });
  test("ข้ามเที่ยงคืน · ไลฟ์ 0 นาที / ไม่มีแถว = null", () => {
    const c = curveOf(at("2026-12-18", "23:30"), 3600, HEAD, [row("23:30", 1), row("00:00", 2)])!;
    expect(c.at).toEqual([0, 1800, 3600]);
    expect(curveOf(at("2026-12-18", "09:29"), 0, HEAD, [row("09:29", 1)])).toBeNull();
    expect(curveOf(at("2026-12-18", "09:29"), 60, HEAD, [])).toBeNull();
  });
  test("ไลฟ์เริ่มก่อนเที่ยงคืนแต่แถวแรกหลังเที่ยงคืน = ไม่คลาดไป 1 วัน", () => {
    const c = curveOf(at("2026-12-18", "23:59"), 3600, HEAD, [row("00:00", 1), row("00:30", 2)])!;
    expect(c.at[0]).toBe(60);
  });
});

describe("curvePieces + amountIn", () => {
  const start = Date.parse(at("2026-12-18", "07:30")), len = 4 * 3600_000;
  const curve: LiveCurve = { at: [0, 7200, 14400], gmv: [3, 1], orders: [0, 0], viewers: [1, 1], impressions: [0, 0] };
  test("แบ่งยอด Export ตามสัดส่วนในไฟล์ · ยอดรวมเท่าเดิม", () => {
    const p = curvePieces(start, len, 1000, curve, "gmv");
    expect(p.map((x) => x.v)).toEqual([750, 250]);
    expect(amountIn(p, start, start + 2 * 3600_000)).toBe(750);
    expect(amountIn(p, start + 3600_000, start + 3 * 3600_000)).toBe(375 + 125);
    expect(amountIn(p, start - 1e9, start + 1e9)).toBe(1000);
  });
  test("ตัวชี้วัดเป็น 0 ทั้งไลฟ์ / ไม่มีรูปร่าง = ชิ้นเดียวทั้งไลฟ์ (กระจายเท่า ๆ กัน)", () => {
    expect(curvePieces(start, len, 80, curve, "orders")).toEqual([{ a: start, b: start + len, v: 80 }]);
    expect(curvePieces(start, len, 80, null, "gmv")).toEqual([{ a: start, b: start + len, v: 80 }]);
  });
  test("ช่วงในไฟล์ที่เกินเวลาไลฟ์ถูกตัดให้อยู่ในไลฟ์", () => {
    const c: LiveCurve = { at: [-120, 1800, 4000], gmv: [1, 1], orders: [0, 0], viewers: [0, 0], impressions: [0, 0] };
    const p = curvePieces(start, 3600_000, 100, c, "gmv");
    expect(p[0].a).toBe(start);
    expect(p[1].b).toBe(start + 3600_000);
  });
  test("nearestTrend: บัญชีเดียวกัน ห่างไม่เกิน 15 นาที ใกล้สุดก่อน", () => {
    const list = [{ startMs: 0 }, { startMs: 10 * 60_000 }, { startMs: 40 * 60_000 }];
    expect(nearestTrend(list, 8 * 60_000)).toBe(list[1]);
    expect(nearestTrend(list, 60 * 60_000)).toBeNull();
    expect(nearestTrend(undefined, 0)).toBeNull();
  });
});

describe("ช่วงเวลาไหนขายดี + ไฟล์เจาะไลฟ์", () => {
  test("ยอดลงตามช่วงจริง ชั่วโมงไลฟ์ยังตามเวลา", () => {
    // ศุกร์ 2026-11-06 10:00–12:00 · ไฟล์บอกว่ายอดทั้งหมดอยู่ชั่วโมงแรก
    const curve: LiveCurve = { at: [0, 3600, 7200], gmv: [5, 0], orders: [2, 2], viewers: [0, 0], impressions: [0, 0] };
    const g = heatGrid([{ startedAt: at("2026-11-06", "10:00"), durationSec: 7200, gmv: 1000, orders: 10, curve }]);
    expect(g[4][4].gmv).toBe(1000);
    expect(g[4][5].gmv).toBe(0);
    expect(g[4][4].orders).toBe(5);
    expect(g[4][5].orders).toBe(5);
    expect(g[4][4].sec).toBe(3600);
    expect(g[4][5].sec).toBe(3600);
    expect(g[4][5].lives).toBe(1);
  });
  test("curveNote บอกว่ากี่ไลฟ์ใช้ข้อมูลจริง", () => {
    const c: LiveCurve = { at: [0, 1], gmv: [1], orders: [0], viewers: [0], impressions: [0] };
    expect(curveNote([{}, {}])).toContain("เท่าๆ กัน");
    expect(curveNote([{ curve: c }, {}])).toContain("1 จาก 2 ไลฟ์");
    expect(curveNote([{ curve: c }])).toContain("ทุกไลฟ์");
  });
});
