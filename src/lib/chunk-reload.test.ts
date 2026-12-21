import { describe, expect, test } from "bun:test";
import { isChunkError, reloadForUpdate } from "@/lib/chunk-reload";

const store = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
};

describe("เว็บอัปเดตระหว่างเปิดหน้าค้าง (โหลดไฟล์เวอร์ชันเดิมไม่ได้)", () => {
  test("แยก error โหลดไฟล์ออกจาก error อื่น", () => {
    // แบบที่ Turbopack โยน (error.name = ChunkLoadError)
    const turbo = Object.assign(new Error("Failed to load chunk /_next/static/chunks/0abc.js from module 123"), { name: "ChunkLoadError" });
    expect(isChunkError(turbo)).toBe(true);
    expect(isChunkError(Object.assign(new Error("x"), { name: "ChunkLoadError" }))).toBe(true);
    expect(isChunkError("Loading chunk 42 failed.")).toBe(true);
    expect(isChunkError("Loading CSS chunk app-page failed")).toBe(true);
    expect(isChunkError(new TypeError("Failed to fetch dynamically imported module: https://x/_next/a.js"))).toBe(true);
    expect(isChunkError("Importing a module script failed.")).toBe(true);
    expect(isChunkError(new Error("เชื่อมต่อไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต"))).toBe(false);
    expect(isChunkError(new Error("Failed to fetch"))).toBe(false);
    expect(isChunkError(null)).toBe(false);
    expect(isChunkError(undefined)).toBe(false);
  });

  test("รีเฟรชได้ครั้งเดียวต่อนาที (ไฟล์หายจริง = ไม่โหลดวน)", () => {
    const s = store();
    let reloads = 0;
    const reload = () => void reloads++;
    expect(reloadForUpdate(s, reload, 1_000_000)).toBe(true);
    expect(reloadForUpdate(s, reload, 1_030_000)).toBe(false);
    expect(reloads).toBe(1);
    expect(reloadForUpdate(s, reload, 1_061_000)).toBe(true);
    expect(reloads).toBe(2);
  });

  test("จำไม่ได้ว่าเพิ่งรีเฟรช (ไม่มี sessionStorage / ถูกบล็อก) = ไม่รีเฟรชเอง", () => {
    let reloads = 0;
    expect(reloadForUpdate(null, () => void reloads++)).toBe(false);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => undefined };
    expect(reloadForUpdate(broken, () => void reloads++)).toBe(false);
    expect(reloads).toBe(0);
  });
});
