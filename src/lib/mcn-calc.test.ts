// เทสไฟล์เบิก MCN (bun test): ชั่วโมงในแพลน × เรท · ปัดทีละคิว · แยกแพลตฟอร์ม (Shopee ก่อน)
import { describe, expect, test } from "bun:test";
import { mcnPart, mcnSlotMoney, mcnTotals, mergeMcnSlots, type McnSlot } from "@/lib/mcn-calc";

const slot = (date: string, start: string, end: string, hours: number, platform = "Shopee"): McnSlot => ({ date, platform, start, end, hours });

describe("ไฟล์เบิก MCN", () => {
  test("ยอด = ชั่วโมง × เรท ปัดทีละคิว · เรียงตามวัน / เวลา", () => {
    const t = mcnTotals({ month: "2026-12", rate: 650, slots: [slot("2026-12-02", "10:00", "12:00", 2), slot("2026-12-01", "22:00", "02:00", 4), slot("2026-12-01", "06:00", "06:20", 0.33)] });
    expect(t.groups).toHaveLength(1);
    expect(t.groups[0].slots.map((s) => `${s.date} ${s.start}`)).toEqual(["2026-12-01 06:00", "2026-12-01 22:00", "2026-12-02 10:00"]);
    expect(mcnSlotMoney({ hours: 0.33 }, 650)).toBe(215);
    expect(t.total).toBe(215 + 2600 + 1300);
    expect(t.hours).toBe(6.33);
  });

  test("แยกแพลตฟอร์ม: Shopee ก่อน TikTok", () => {
    const t = mcnTotals({ month: "2026-12", rate: 600, slots: [slot("2026-12-01", "10:00", "11:00", 1, "TikTok"), slot("2026-12-01", "10:00", "12:00", 2)] });
    expect(t.groups.map((g) => [g.platform, g.total])).toEqual([["Shopee", 1200], ["TikTok", 600]]);
  });

  test("mcnPart: เฉพาะแพลตฟอร์มของกลุ่ม · เรียงตามเวลา · ไม่มีคิว / ไม่มีข้อมูล = null", () => {
    const c = { month: "2026-11", rate: 650, slots: [slot("2026-11-02", "06:00", "18:00", 12), slot("2026-11-01", "22:00", "02:00", 4), slot("2026-11-01", "10:00", "11:00", 1, "TikTok")] };
    expect(mcnPart(c, "Shopee")).toMatchObject({ rate: 650, hours: 16, total: 7800 + 2600 });
    expect(mcnPart(c, "Shopee")!.slots.map((s) => s.date)).toEqual(["2026-11-01", "2026-11-02"]);
    expect(mcnPart(c, "TikTok")!.total).toBe(650);
    expect(mcnPart({ ...c, slots: [] }, "Shopee")).toBeNull();
    expect(mcnPart(undefined, "Shopee")).toBeNull();
    expect(mcnPart({ ...c, rate: null }, "Shopee")).toMatchObject({ rate: null, total: 0 });
  });

  test("รวมช่วงที่ต่อกันในวันไลฟ์เดียวกันเป็นแถวเดียว (ข้ามเที่ยงคืนได้) · ต่างวัน / มีช่องว่าง = แยกแถว", () => {
    const merged = mergeMcnSlots([
      slot("2026-11-01", "09:00", "11:00", 2), slot("2026-11-01", "06:00", "09:00", 3), slot("2026-11-01", "11:00", "13:00", 2),
      slot("2026-11-01", "02:00", "04:00", 2), slot("2026-11-01", "22:00", "02:00", 4),
      slot("2026-11-02", "06:00", "08:00", 2), slot("2026-11-02", "09:00", "10:00", 1),
    ]);
    expect(merged.map((s) => `${s.date} ${s.start}-${s.end} ${s.hours}`)).toEqual([
      "2026-11-01 06:00-13:00 7", "2026-11-01 22:00-04:00 6", "2026-11-02 06:00-08:00 2", "2026-11-02 09:00-10:00 1",
    ]);
  });

  test("ยังไม่ตั้งเรท = ยอด 0 (ไฟล์แจ้งให้ตั้งเรทก่อน)", () => {
    expect(mcnTotals({ month: "2026-12", rate: null, slots: [slot("2026-12-01", "10:00", "12:00", 2)] }).total).toBe(0);
  });
});
