import { describe, expect, test } from "bun:test";
import { bkkIso } from "@/lib/live-stats";
import { isTrendPlatform } from "@/lib/platform";
import { nextGmv, trendGmvBySlot, typedGmv, type TrendLive } from "@/lib/trend-gmv";

const COLS = ["Attributed GMV", "Views"];
const at = (h: number, m = 0, d = 9) => Date.parse(bkkIso(2026, 12, d, h, m));
const slot = (h0: number, m0: number, h1: number, m1: number) => ({ start: at(h0, m0), end: at(h1, m1) });
/** ไลฟ์เริ่ม h:m ราย 30 นาที ยอดตามที่ให้ */
const live = (h: number, m: number, gmv: (number | null)[], endMs: number | null = null): TrendLive => ({
  startedAt: new Date(at(h, m)).toISOString(), endMs, columns: COLS,
  rows: gmv.map((v, i) => {
    const t = h * 60 + m + i * 30;
    return { t: `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`, v: [v, 100] };
  }),
});

describe("trendGmvBySlot", () => {
  const slots = [slot(9, 30, 11, 30), slot(11, 30, 13, 30)];
  test("แบ่งยอดตามกลางช่วง (ไฟล์เริ่ม 09:29)", () => {
    const got = trendGmvBySlot([live(9, 29, [1000, 2000, 3000, 4000, 500, 600, 700, 800.456])], slots);
    expect([...got]).toEqual([[0, 10000], [1, 2600.46]]);
  });
  test("คอลัมน์ว่าง (null) = 0 · คิวที่ไม่มีข้อมูลไม่อยู่ในผลลัพธ์", () => {
    expect([...trendGmvBySlot([live(9, 29, [1000, null, 3000, null])], slots)]).toEqual([[0, 4000]]);
  });
  test("ไลฟ์เลยเข้ามาในคิวถัดไปไม่ถึงครึ่ง = ไม่ใช่ยอดของคิวนั้น", () => {
    expect([...trendGmvBySlot([live(9, 30, [1, 1, 1, 1, 99])], slots).keys()]).toEqual([0]);
  });
  test("สองไลฟ์ในคิวเดียว (หลุดแล้วเปิดใหม่) = บวกกัน", () => {
    expect(trendGmvBySlot([live(9, 30, [100, 200]), live(10, 30, [300, 400])], slots).get(0)).toBe(1000);
  });
  test("ยังขาดไฟล์ของอีกไลฟ์ที่ซ้อนกับคิว (รู้จากไฟล์ Export) = ยังไม่ให้ยอด · ซ้อนไม่ถึง 10 นาทีไม่นับ", () => {
    const one = [live(9, 30, [100, 200, 300, 400, 10, 20, 30, 40])];
    expect([...trendGmvBySlot(one, slots, [slot(10, 30, 11, 30)]).keys()]).toEqual([1]);
    expect([...trendGmvBySlot(one, slots, [slot(13, 25, 15, 30)]).keys()]).toEqual([0, 1]);
  });
  test("ช่วงสุดท้ายตัดที่เวลาจบจากไฟล์ Export", () => {
    const s = [slot(9, 30, 10, 30)];
    expect(trendGmvBySlot([live(9, 30, [100, 200, 7], at(10, 30))], [...s, slot(10, 30, 11, 30)]).has(1)).toBe(false);
  });
  test("ไฟล์ไม่มีคอลัมน์ GMV = ไม่ให้ยอด", () => {
    expect(trendGmvBySlot([{ ...live(9, 30, [1, 2, 3, 4]), columns: ["X", "Views"] }], slots).size).toBe(0);
  });
});

describe("nextGmv", () => {
  const typed = { gmv: 63597, input: "63597", minus: 0, source: null };
  test("มียอดจากไฟล์ = แทนที่ที่กรอก", () => {
    expect(nextGmv(typed, 23963)).toEqual({ gmv: 23963, source: "trend" });
    expect(nextGmv({ gmv: null, input: null, minus: null, source: null }, 500)).toEqual({ gmv: 500, source: "trend" });
  });
  test("ยอดเท่ากันแต่ยังเป็นที่กรอกเอง = เปลี่ยนที่มาอย่างเดียว · ดึงไว้แล้วยอดเดิม = ไม่ต้องเขียน", () => {
    expect(nextGmv(typed, 63597)).toEqual({ gmv: 63597, source: "trend" });
    expect(nextGmv({ ...typed, source: "trend" }, 63597)).toBeNull();
  });
  test("Owner แก้เองหลังดึง = ไม่เขียนทับ ทั้งตอนมี / ไม่มีไฟล์", () => {
    expect(nextGmv({ ...typed, source: "manual" }, 1)).toBeNull();
    expect(nextGmv({ ...typed, source: "manual" }, undefined)).toBeNull();
  });
  test("ไฟล์หายไป = กลับไปยอดที่กรอกไว้ (หักยอดสะสมตามเดิม) · ไม่เคยกรอก = ว่าง", () => {
    expect(nextGmv({ gmv: 1, input: "205,564", minus: 123506, source: "trend" }, undefined)).toEqual({ gmv: 82058, source: null });
    expect(nextGmv({ gmv: 1, input: null, minus: null, source: "trend" }, undefined)).toEqual({ gmv: null, source: null });
    expect(nextGmv(typed, undefined)).toBeNull();
  });
});

test("typedGmv", () => {
  expect(typedGmv("123506 - 60540", null)).toBe(62966);
  expect(typedGmv("", 5)).toBeNull();
  expect(typedGmv("60.540", null)).toBeNull();
});

test("isTrendPlatform: ช่อง TikTok ทั้งชื่อรหัส / ชื่อที่แสดง · Shopee / Facebook Live ยังกรอกเอง", () => {
  for (const p of ["GLORY MALL", "GLORY VITAL", "Skin Expert", "GLORY LOVE", "cherry glory"]) expect(isTrendPlatform(p)).toBe(true);
  for (const p of ["Shopee", "Facebook Live", ""]) expect(isTrendPlatform(p)).toBe(false);
});
