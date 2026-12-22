// เทสข้อความแจ้งเตือนคิวเปลี่ยน แบบเทียบก่อน / หลังทั้งวัน (bun test)
import { describe, expect, test } from "bun:test";
import { changeNote, dayChanges, timesText, type DaySlot, type Touched } from "@/lib/slot-diff";

const AT = Date.parse("2026-12-22T08:00:00+07:00"); // อังคาร 22 ธ.ค. 08:00
const slot = (id: number, start: string, end: string, date = "2026-12-22", platform = "GLORY MALL"): DaySlot => ({ id, platform, live_date: date, start_time: start, end_time: end });
const note = (touched: [number, DaySlot | null][], now: DaySlot[], cancelled: number[] = [], at = AT) =>
  changeNote("Mc", dayChanges(new Map(touched) as Touched, now, new Set(cancelled), at), at);

const A = slot(1, "09:30", "11:30"), B = slot(2, "11:30", "13:30");

describe("คิววันเดียวเปลี่ยน", () => {
  test("วันนี้ 1 slot เป็น 2 slot (นับคิวที่ไม่ได้แก้ด้วย)", () => {
    const n = note([[2, null]], [A, B])!;
    expect(n.title).toMatch(/^คิว Mc ของคุณ วันนี้ \(.*22 ธ\.ค\.\) เพิ่มจาก 1 slot เป็น 2 slot$/);
    expect(n.body).toBe("เดิม 09:30–11:30 GLORY VITAL\nใหม่ 09:30–11:30, 11:30–13:30 GLORY VITAL");
  });
  test("2 slot เหลือ 1 slot (ถูกเอาออก / ถูกแคน)", () => {
    expect(note([[2, B]], [A])!.title).toContain("ลดจาก 2 slot เหลือ 1 slot");
    expect(note([[2, B]], [A])!.body).not.toContain("แคน");
    expect(note([[2, B]], [A], [2])!.body).toContain("ถูกยกเลิก (แคน) 11:30–13:30 GLORY VITAL");
  });
  test("เปลี่ยนเวลา / เปลี่ยนช่อง จำนวนเท่าเดิม", () => {
    const n = note([[1, A]], [slot(1, "10:00", "12:00")])!;
    expect(n.title).toContain("เปลี่ยนเวลา (1 slot เท่าเดิม)");
    expect(n.body).toBe("เดิม 09:30–11:30 GLORY VITAL\nใหม่ 10:00–12:00 GLORY VITAL");
    expect(note([[1, A]], [slot(1, "09:30", "11:30", "2026-12-22", "Cherry Glory")])!.title).toContain("เปลี่ยนช่องไลฟ์");
  });
  test("ลบ slot แล้วสร้างใหม่คนละเวลา = เปลี่ยนเวลา ไม่ใช่ถูกเอาออก + ได้คิวใหม่", () => {
    expect(note([[1, A], [9, null]], [slot(9, "14:00", "16:00")])!.title).toContain("เปลี่ยนเวลา");
  });
  test("ได้คิวใหม่ในวันที่ไม่มีคิว / ไม่เหลือคิวเลย", () => {
    expect(note([[1, null]], [A])!.title).toMatch(/^คุณได้คิว Mc ใหม่ วันนี้ .* 1 slot$/);
    expect(note([[1, A]], [])!.title).toContain("ถูกเอาออก 1 slot");
    expect(note([[1, A]], [], [1])!.title).toContain("ถูกยกเลิก (แคน) 1 slot");
  });
  test("พรุ่งนี้ / วันอื่น", () => {
    expect(note([[3, null]], [slot(3, "09:30", "11:30", "2026-12-23")])!.title).toContain("พรุ่งนี้ (");
    expect(note([[3, null]], [slot(3, "09:30", "11:30", "2026-12-25")])!.title).not.toContain("นี้");
  });
});

describe("ไม่ต้องแจ้ง", () => {
  test("แก้แล้วแก้กลับ / ลบแล้วสร้างใหม่เวลาเดิม", () => {
    expect(note([[1, A]], [A])).toBeNull();
    expect(note([[1, A], [9, null]], [{ ...A, id: 9 }])).toBeNull();
  });
  test("เวลาจากฐานข้อมูลมีวินาที = เวลาเดียวกัน", () => {
    expect(note([[1, A]], [slot(1, "09:30:00", "11:30:00")])).toBeNull();
  });
  test("แก้คิวที่เริ่มไลฟ์ไปแล้ว", () => {
    expect(note([[1, A]], [], [], Date.parse("2026-12-22T10:00:00+07:00"))).toBeNull();
  });
});

describe("หลายวัน", () => {
  test("ย้ายวัน = สองวันเปลี่ยน", () => {
    const n = note([[1, A]], [slot(1, "09:30", "11:30", "2026-12-24"), slot(5, "14:00", "16:00", "2026-12-24")])!;
    expect(n.title).toBe("คิว Mc ของคุณเปลี่ยน 2 วัน");
    expect(n.body).toContain("ถูกเอาออก 1 slot 09:30–11:30 GLORY VITAL");
    expect(n.body).toContain("เพิ่มจาก 1 slot เป็น 2 slot");
  });
  test("ได้คิวใหม่หลายวัน + ตัดที่ 6 วัน", () => {
    const many = Array.from({ length: 8 }, (_, i) => slot(i + 1, "09:30", "11:30", `2026-12-${23 + i}`));
    const n = note(many.map((s) => [s.id, null]), many)!;
    expect(n.title).toBe("คุณได้คิว Mc ใหม่ 8 slot (8 วัน)");
    expect(n.body).toContain("และอีก 2 วัน");
    expect(n.body.length).toBeLessThan(1000);
  });
});

test("หลายช่องในวันเดียว = บอกชื่อช่องแยก", () => {
  expect(timesText([A, B, slot(3, "20:00", "22:00", "2026-12-22", "Cherry Glory")])).toBe("09:30–11:30, 11:30–13:30 GLORY VITAL · 20:00–22:00 Cherry Glory");
});