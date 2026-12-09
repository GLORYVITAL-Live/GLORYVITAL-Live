import { describe, expect, test } from "bun:test";
import { platformLabel, platformRaw, withPlatformLabels } from "@/lib/platform";
import { COLS, dateSerial, parseRow, timeSerial, type Row } from "@/lib/sheet";
import { roomForPlatform } from "@/lib/loans";

describe("ชื่อช่อง: รหัสในฐานข้อมูล ↔ ชื่อปัจจุบัน (ทีมเปลี่ยนชื่อ 2026-12-09)", () => {
  test("แสดงชื่อปัจจุบัน · พิมพ์ / อ่านชื่อปัจจุบัน = รหัสเดิม", () => {
    expect(platformLabel("GLORY MALL")).toBe("GLORY VITAL");
    expect(platformLabel("Skin Expert")).toBe("GLORY LOVE");
    expect(platformLabel("Cherry Glory")).toBe("Cherry Glory");
    expect(platformRaw("GLORY VITAL")).toBe("GLORY MALL");
    expect(platformRaw(" glory love ")).toBe("Skin Expert");
    expect(platformRaw("GLORY MALL")).toBe("GLORY MALL");
    expect(platformRaw("Facebook Live")).toBe("Facebook Live");
    expect(withPlatformLabels({ a: ["Skin Expert", "GLORY MALL|2026-10-01"] })).toEqual({ a: ["GLORY LOVE", "GLORY MALL|2026-10-01"] });
  });

  test("แถวในชีตที่เป็นชื่อใหม่ / ชื่อเดิม = ช่องเดียวกันในฐานข้อมูล", () => {
    const c = COLS.mc;
    const row = (platform: string): Row => {
      const r: Row = [];
      r[c.platform] = platform;
      r[c.date] = dateSerial("2026-12-15");
      r[c.start] = timeSerial("19:30");
      r[c.end] = timeSerial("21:30");
      return r;
    };
    expect(parseRow("mc", row("GLORY VITAL"))?.platform).toBe("GLORY MALL");
    expect(parseRow("mc", row("GLORY MALL"))?.platform).toBe("GLORY MALL");
    expect(parseRow("mc", row("GLORY LOVE"))?.platform).toBe("Skin Expert");
    expect(parseRow("admin", row("Skin Expert"))?.platform).toBe("Skin Expert");
  });

  test("ห้องไลฟ์ของช่อง: ชื่อห้องแบบเดิม / ใหม่", () => {
    expect(roomForPlatform("Skin Expert", ["ห้องไลฟ์ GLORY LOVE"])).toBe("ห้องไลฟ์ GLORY LOVE");
    expect(roomForPlatform("GLORY LOVE", ["ห้องไลฟ์ Skin Expert"])).toBe("ห้องไลฟ์ Skin Expert");
    expect(roomForPlatform("GLORY VITAL", ["ห้องไลฟ์ Glory Vital (Mall)"])).toBe("ห้องไลฟ์ Glory Vital (Mall)");
  });
});
