import { describe, expect, test } from "bun:test";
import { roomFull, roomOverflow, roomPeak, usesRoom } from "@/lib/studio-rooms";

const s = (platform: string, start: string, end: string, owner: string | null = null, date = "2026-12-15") => ({ date, platform, start, end, owner });

describe("ห้องสตู 3 ห้อง", () => {
  test("ใช้ห้อง = ของเราที่ไม่ใช่ Shopee", () => {
    expect(usesRoom(s("Facebook Live", "09:30", "11:30"))).toBe(true);
    expect(usesRoom(s("GLORY MALL", "09:30", "11:30"))).toBe(true);
    expect(usesRoom(s("GLORY MALL", "21:30", "23:30", "TDH"))).toBe(false);
    expect(usesRoom(s("Shopee", "09:00", "11:00", "In house"))).toBe(false);
    expect(usesRoom(s("Shopee", "09:00", "11:00"))).toBe(false);
  });

  test("ครบ 3 ห้องเวลาเดียวกัน = เต็ม · เวลาอื่นของวันยังว่าง", () => {
    const others = [s("GLORY MALL", "09:30", "11:30"), s("Skin Expert", "09:30", "11:30"), s("Cherry Glory", "09:30", "11:30")];
    expect(roomFull(s("Facebook Live", "09:30", "11:30"), others)?.length).toBe(3);
    expect(roomFull(s("Facebook Live", "10:30", "12:30"), others)?.length).toBe(3);
    expect(roomFull(s("Facebook Live", "11:30", "13:30"), others)).toBeNull(); // ต่อกันพอดี = ไม่ทับ
    expect(roomFull(s("Facebook Live", "07:30", "09:30"), others)).toBeNull();
  });

  test("Agency TDH / Shopee ไม่นับ · slot ตัวเองไม่นับ", () => {
    const others = [s("GLORY MALL", "09:30", "11:30", "TDH"), s("Skin Expert", "09:30", "11:30"), s("Shopee", "09:00", "11:00", "In house"), s("Facebook Live", "09:30", "11:30")];
    expect(roomFull(s("Cherry Glory", "09:30", "11:30"), others)).toBeNull();
    expect(roomFull(s("Facebook Live", "09:30", "11:30"), [...others, s("Cherry Glory", "09:30", "11:30")])).toBeNull();
  });

  test("ไม่ได้ทับพร้อมกันทั้ง 3 = ยังไม่เต็ม (นับตอนที่แน่นที่สุด)", () => {
    // 2 ห้องช่วงแรก + 1 ห้องช่วงหลัง (ไม่ซ้อนกันทั้ง 3)
    const others = [s("GLORY MALL", "09:30", "11:30"), s("Skin Expert", "09:30", "10:30"), s("Cherry Glory", "10:30", "12:30")];
    expect(roomPeak(s("Facebook Live", "09:30", "12:30"), others).length).toBe(2);
    expect(roomFull(s("Facebook Live", "09:30", "12:30"), others)).toBeNull();
  });

  test("หลังเที่ยงคืน = วันไลฟ์เดิม (ไม่ชนกับเช้าวันเดียวกันตามปฏิทิน)", () => {
    const night = [s("GLORY MALL", "01:30", "03:30"), s("Skin Expert", "01:30", "03:30"), s("Cherry Glory", "01:30", "03:30")];
    expect(roomFull(s("Facebook Live", "01:30", "03:30"), night)).not.toBeNull();
    // 01:30 ของวันไลฟ์ 15 = เช้า 16 ตามปฏิทิน · ไลฟ์ 01:30 ของวันไลฟ์ 16 (= เช้า 17) ไม่ทับ
    expect(roomFull(s("Facebook Live", "01:30", "03:30", null, "2026-12-16"), night)).toBeNull();
  });

  test("roomOverflow หา slot ที่เกิน 3 ห้อง", () => {
    const list = [s("GLORY MALL", "09:30", "11:30"), s("Skin Expert", "09:30", "11:30"), s("Cherry Glory", "09:30", "11:30"),
      s("Facebook Live", "10:30", "12:30"), s("GLORY MALL", "13:30", "15:30")];
    const over = roomOverflow(list);
    expect(over.size).toBe(4);
    expect(over.has(list[4])).toBe(false);
    expect(roomOverflow(list.slice(0, 3)).size).toBe(0);
  });
});
