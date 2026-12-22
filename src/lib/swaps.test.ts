import { describe, expect, test } from "bun:test";
import { claimDenied, requestDenied } from "@/lib/swaps";

const H = 3600_000, now = Date.parse("2026-12-22T05:00:00Z");
const slot = (over: object = {}) => ({ mcId: 1 as number | null, cancelled: false, startMs: now + 5 * H, endMs: now + 7 * H, board: "tiktok" as const, ...over });

describe("requestDenied", () => {
  test("คิวของตัวเองที่ยังไม่เริ่ม = ขอได้", () => expect(requestDenied(slot(), 1, now)).toBe(""));
  test("ไม่ใช่คิวของตัวเอง / ไม่มีคิว / แคนแล้ว / เริ่มแล้ว = ขอไม่ได้", () => {
    for (const s of [slot({ mcId: 2 }), slot({ mcId: null }), null, slot({ cancelled: true }), slot({ startMs: now })]) expect(requestDenied(s, 1, now)).not.toBe("");
  });
});

describe("claimDenied", () => {
  const me = { id: 2, platform: "tiktok" };
  test("ว่างและอยู่ทีมเดียวกัน = รับได้ · คิวต่อกันพอดีไม่นับว่าทับ", () => {
    expect(claimDenied(slot(), me, [], now)).toBe("");
    expect(claimDenied(slot(), me, [{ startMs: now + 3 * H, endMs: now + 5 * H }], now)).toBe("");
  });
  test("เวลาทับ = รับไม่ได้", () => expect(claimDenied(slot(), me, [{ startMs: now + 6 * H, endMs: now + 8 * H }], now)).toContain("เวลาทับ"));
  test("คนละทีม = รับไม่ได้ · ทีม TikTok + Shopee รับได้ทั้งคู่", () => {
    expect(claimDenied(slot({ board: "shopee" }), me, [], now)).toContain("Shopee");
    expect(claimDenied(slot(), { id: 2, platform: "shopee" }, [], now)).toContain("TikTok");
    for (const board of ["tiktok", "shopee"]) expect(claimDenied(slot({ board }), { id: 2, platform: "both" }, [], now)).toBe("");
  });
  test("คิวของตัวเอง / แคนแล้ว / เริ่มแล้ว = รับไม่ได้", () => {
    for (const s of [slot({ mcId: 2 }), slot({ cancelled: true }), slot({ startMs: now - 1 })]) expect(claimDenied(s, me, [], now)).not.toBe("");
  });
});
