// เทสการแยกงานคิว TikTok / Shopee ของ Owner (bun test)
import { expect, test } from "bun:test";
import { groupOfPlatform, groupOfTab, groupsFor, inGroup, outsideGroup, slotGroupDenied, slotGroupOf } from "@/lib/slot-scope";
import { staffChangeText } from "@/lib/staff-history";

const both = { mc: true, admin: true };

test("ค่าจากคำขอ / ฐานข้อมูล → กลุ่ม", () => {
  expect(slotGroupOf("tiktok")).toBe("tiktok");
  expect(slotGroupOf("shopee")).toBe("shopee");
  expect(slotGroupOf("Shopee")).toBeNull();
  expect(slotGroupOf(null)).toBeNull();
  expect(slotGroupOf(undefined)).toBeNull();
});

test("กลุ่มของ slot: แท็บในชีต / ชื่อช่อง", () => {
  expect(groupOfTab("shopee")).toBe("shopee");
  expect(groupOfTab("mc")).toBe("tiktok");
  expect(groupOfTab(null)).toBe("tiktok");
  expect(groupOfPlatform("Shopee")).toBe("shopee");
  expect(groupOfPlatform(" shopee ")).toBe("shopee");
  expect(groupOfPlatform("GLORY MALL")).toBe("tiktok");
  expect(groupOfPlatform("Skin Expert")).toBe("tiktok");
});

test("Owner ดูแลทั้งหมด (null) = ทุกกลุ่ม · ดูแลกลุ่มเดียว = เฉพาะกลุ่มนั้น", () => {
  expect(inGroup(null, "tiktok")).toBe(true);
  expect(inGroup(null, "shopee")).toBe(true);
  expect(inGroup("shopee", "tiktok")).toBe(false);
  expect(inGroup("tiktok", "tiktok")).toBe(true);
  expect(outsideGroup(null, "shopee")).toBe("");
  expect(outsideGroup("tiktok", "shopee", "แก้")).toContain("ดูแลเฉพาะ TikTok");
});

test("งานทั้งกลุ่ม: TikTok ต้องได้ทั้ง Mc + Admin (ซิงค์ชีต = ฝั่งเดียวก็ได้) · Shopee ต้องจัดการ Mc ได้", () => {
  expect(slotGroupDenied({ edit: both, platform: null }, "tiktok", "ซิงค์")).toBe("");
  expect(slotGroupDenied({ edit: both, platform: null }, "shopee", "ซิงค์")).toBe("");
  const mcOnly = { edit: { mc: true, admin: false }, platform: null };
  expect(slotGroupDenied(mcOnly, "tiktok", "ซิงค์ปฏิทิน")).not.toBe("");
  expect(slotGroupDenied(mcOnly, "tiktok", "ซิงค์จากชีต", true)).toBe("");
  expect(slotGroupDenied(mcOnly, "shopee", "ซิงค์")).toBe("");
  const adminOnly = { edit: { mc: false, admin: true }, platform: null };
  expect(slotGroupDenied(adminOnly, "shopee", "ซิงค์", true)).not.toBe("");
  expect(groupsFor(mcOnly)).toEqual(["shopee"]);
  expect(groupsFor(mcOnly, true)).toEqual(["tiktok", "shopee"]);
});

test("Owner ที่ดูแลแพลตฟอร์มเดียว ทำงานของอีกกลุ่มไม่ได้", () => {
  const shopeeOwner = { edit: both, platform: "shopee" as const };
  expect(slotGroupDenied(shopeeOwner, "tiktok", "ซิงค์")).toContain("ดูแลเฉพาะ Shopee");
  expect(groupsFor(shopeeOwner)).toEqual(["shopee"]);
  expect(groupsFor({ edit: both, platform: "tiktok" }, true)).toEqual(["tiktok"]);
});

test("ประวัติการแก้: แพลตฟอร์มที่ดูแล", () => {
  expect(staffChangeText({ owner_platform: null }, { owner_platform: "shopee" })).toBe("แพลตฟอร์มที่ดูแล ทั้ง TikTok และ Shopee → เฉพาะ Shopee");
  expect(staffChangeText({ owner_platform: "tiktok" }, { owner_platform: "tiktok" })).toBe("");
});
