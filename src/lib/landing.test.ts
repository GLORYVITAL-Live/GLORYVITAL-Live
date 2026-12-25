import { describe, expect, test } from "bun:test";
import { landOnFrames } from "./landing";

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe("landOnFrames", () => {
  test("เปิดครั้งแรก = พาไป · รีเฟรชในแท็บเดิม = อยู่หน้าเดิม", () => {
    const s = memory();
    expect(landOnFrames("a@test.co", "2026-12-25", "", s)).toBe(true);
    expect(landOnFrames("A@test.co", "2026-12-25", "", s)).toBe(false);
  });
  test("แท็บเปิดค้างข้ามวัน / เปลี่ยนบัญชีในแท็บเดิม = พาไปใหม่", () => {
    const s = memory();
    landOnFrames("a@test.co", "2026-12-25", "", s);
    expect(landOnFrames("a@test.co", "2026-12-26", "", s)).toBe(true);
    expect(landOnFrames("b@test.co", "2026-12-26", "", s)).toBe(true);
  });
  test("เปิดจากแจ้งเตือน = ไปหน้าของแจ้งเตือน และรีเฟรชต่อไม่เด้งกลับ", () => {
    const s = memory();
    expect(landOnFrames("a@test.co", "2026-12-25", "?go=mc", s)).toBe(false);
    expect(landOnFrames("a@test.co", "2026-12-25", "", s)).toBe(false);
  });
  test("จำไม่ได้ (ไม่มี / ถูกบล็อก sessionStorage) = ไม่พาไป", () => {
    expect(landOnFrames("a@test.co", "2026-12-25", "", null)).toBe(false);
    const blocked = { getItem: () => null, setItem: () => { throw new Error("blocked"); } };
    expect(landOnFrames("a@test.co", "2026-12-25", "", blocked)).toBe(false);
  });
});
