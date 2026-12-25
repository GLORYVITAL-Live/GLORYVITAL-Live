import { describe, expect, test } from "bun:test";
import type { Me } from "@/lib/types";
import {
  V2L_CHUNK, campaignIdeas, cleanCampaignName, clipText, findMonthFolder, isV2lMonth, receivedBytes, sameName, sizeText, v2lAccess, v2lFileName, v2lMonthFolder, videoMime,
} from "@/lib/v2l";

const owner = (mc: boolean, admin: boolean): Me["owner"] => ({
  id: 1, name: "O", mc, admin, proofs: false, analytics: false, plan: false, see: { mc: true, admin: true, proofs: false, analytics: false, plan: false },
});

describe("สิทธิ์", () => {
  test("Admin ที่ติ๊ก = อัปโหลดได้ จัดการไม่ได้ · Owner ที่จัดการได้ = ทั้งคู่ · ดูอย่างเดียว / ไม่ติ๊ก = ไม่เห็น", () => {
    expect(v2lAccess({ owner: null, v2l: true })).toEqual({ view: true, manage: false });
    expect(v2lAccess({ owner: owner(true, false) })).toEqual({ view: true, manage: true });
    expect(v2lAccess({ owner: owner(false, false) })).toEqual({ view: false, manage: false });
    expect(v2lAccess({ owner: null })).toEqual({ view: false, manage: false });
    expect(v2lAccess(null)).toEqual({ view: false, manage: false });
  });
});

describe("โฟลเดอร์ / ชื่อ", () => {
  test("เดือน: ชื่อของเว็บ + ชื่อที่ทีมตั้งเอง", () => {
    expect(v2lMonthFolder("2026-12")).toBe("12 December");
    expect(findMonthFolder([{ name: "12 Dec" }, { name: "12 December" }], "2026-12")?.name).toBe("12 December");
    expect(findMonthFolder([{ name: "12 Dec" }, { name: "11 Nov" }], "2026-12")?.name).toBe("12 Dec");
    expect(findMonthFolder([{ name: "Mid Month" }], "2026-12")).toBeNull();
  });
  test("รับเฉพาะเดือนที่ถูกต้อง ปี 2026 ถึงปีหน้า", () => {
    expect(isV2lMonth("2026-12", 2026)).toBe(true);
    expect(isV2lMonth("2027-01", 2026)).toBe(true);
    for (const v of ["2028-01", "2025-12", "2026-13", "2026-1", "' or 1=1", null]) expect(isV2lMonth(v, 2026)).toBe(false);
  });
  test("ชื่อแคมเปญ: ตัดอักขระที่ใช้ในชื่อโฟลเดอร์ไม่ได้ · ตัวเล็กใหญ่เหมือนกัน", () => {
    expect(cleanCampaignName("  Mid / Month\n ")).toBe("Mid Month");
    expect(cleanCampaignName("12.12")).toBe("12.12");
    expect(sameName("Mid Month", "mid month ")).toBe(true);
    expect(campaignIdeas("2026-12", ["mid month"])).toEqual(["12.12", "Pay Day"]);
  });
  test("ชื่อไฟล์: วันที่ + คนอัป + ชื่อเดิม", () => {
    expect(v2lFileName("2026-12-25", "สมชาย", "IMG_1234.MOV")).toBe("2026-12-25_สมชาย_IMG_1234.MOV");
    expect(v2lFileName("2026-12-25", "A", "a/b:c.mp4")).toBe("2026-12-25_A_a b c.mp4");
    expect(v2lFileName("2026-12-25", "A", ".mp4")).toBe("2026-12-25_A_video.mp4");
  });
});

describe("ไฟล์", () => {
  test("ชนิดวิดีโอ: ดูนามสกุลก่อน (iPhone ไม่บอกชนิดก็ได้) · ไม่ใช่วิดีโอ = ไม่รับ", () => {
    expect(videoMime("a.MOV")).toBe("video/quicktime");
    expect(videoMime("a.mp4", "")).toBe("video/mp4");
    expect(videoMime("clip", "video/mp4")).toBe("video/mp4");
    expect(videoMime("a.exe", "video/mp4")).toBeNull();
    expect(videoMime("a.jpg", "image/jpeg")).toBeNull();
  });
  test("ท่อนหาร 256 KB ลงตัว + อ่านจุดที่ Google รับถึง", () => {
    expect(V2L_CHUNK % (256 * 1024)).toBe(0);
    expect(receivedBytes("bytes=0-262143")).toBe(262144);
    expect(receivedBytes(null)).toBe(0);
  });
  test("ข้อความขนาด / ความยาว", () => {
    expect([sizeText(500), sizeText(5 * 1024 ** 2), sizeText(1.5 * 1024 ** 3)]).toEqual(["1 KB", "5 MB", "1.5 GB"]);
    expect(clipText(75.9)).toBe("1:15");
  });
});