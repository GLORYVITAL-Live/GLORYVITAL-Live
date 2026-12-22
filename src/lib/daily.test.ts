// เทสเวลางานวันละครั้ง (bun test)
import { describe, expect, test } from "bun:test";
import { inDailyWindow, nextDailyStart } from "@/lib/daily";

const at = (bkk: string) => Date.parse(`${bkk}+07:00`);

describe("งานวันละครั้ง (เวลาไทย)", () => {
  test("งานเช้า: 07:00 ถึง 21:59 เท่านั้น ไม่ส่งตอนดึก", () => {
    expect(inDailyWindow("calendar", at("2026-12-23T06:59:59"))).toBe(false);
    expect(inDailyWindow("calendar", at("2026-12-23T07:00:20"))).toBe(true);
    expect(inDailyWindow("calendar", at("2026-12-23T21:59:00"))).toBe(true);
    expect(inDailyWindow("calendar", at("2026-12-23T22:00:00"))).toBe(false);
    expect(inDailyWindow("calendar", at("2026-12-23T02:17:00"))).toBe(false); // เวลาที่ GitHub เคยเรียกช้า
  });
  test("สำรองข้อมูล: เริ่ม 04:00", () => {
    expect(inDailyWindow("backup", at("2026-12-23T03:59:00"))).toBe(false);
    expect(inDailyWindow("backup", at("2026-12-23T04:00:20"))).toBe(true);
  });
  test("รอบถัดไป = พรุ่งนี้เวลาเดิม แม้รอบนี้รันสาย", () => {
    expect(nextDailyStart("calendar", at("2026-12-31T07:00:20"))).toBe(at("2027-01-01T07:00:00"));
    expect(nextDailyStart("calendar", at("2026-12-31T19:40:00"))).toBe(at("2027-01-01T07:00:00"));
    expect(nextDailyStart("backup", at("2026-12-31T04:00:00"))).toBe(at("2027-01-01T04:00:00"));
    expect(nextDailyStart("calendar", at("2026-12-31T05:00:00"))).toBe(at("2026-12-31T07:00:00"));
  });
});
