// แยกงานคิว TikTok / Shopee ของ Owner (ผู้ใช้ขอ 2026-12-08: "ทำงานแยกทั้งหมด")
//   กลุ่มคิว: tiktok = แท็บ Deal Mc + Admin เสริม (ช่อง GLORY MALL / Skin Expert / Cherry Glory) · shopee = แท็บ MC Shopee (ไม่มีแถว Admin)
//   Owner ตั้ง "แพลตฟอร์มที่ดูแล" ได้ (staff.owner_platform · null = ทั้งหมด) → เห็น / จัดการ / ได้แจ้งเตือนเฉพาะกลุ่มนั้น
import { isShopeePlatform } from "@/lib/platform";

export type SlotGroup = "tiktok" | "shopee";
export const SLOT_GROUPS: SlotGroup[] = ["tiktok", "shopee"];
export const GROUP_LABEL: Record<SlotGroup, string> = { tiktok: "TikTok", shopee: "Shopee" };

/** ค่าจากคำขอ / ฐานข้อมูล → กลุ่ม (อย่างอื่น = null) */
export const slotGroupOf = (v: unknown): SlotGroup | null => (v === "tiktok" || v === "shopee" ? v : null);
/** กลุ่มของ slot Mc จากแท็บในชีต (mc_slots.sheet_tab) */
export const groupOfTab = (tab: string | null | undefined): SlotGroup => (tab === "shopee" ? "shopee" : "tiktok");
/** กลุ่มของ slot จากชื่อช่อง (Shopee = คิว Shopee / ช่องอื่น = TikTok) */
export const groupOfPlatform = (platform: string | null | undefined): SlotGroup => (isShopeePlatform(String(platform ?? "")) ? "shopee" : "tiktok");

/** สิทธิ์ของ Owner ที่ใช้ตัดสิน (จาก requireOwner) */
export type GroupScope = { edit: { mc: boolean; admin: boolean }; platform: SlotGroup | null };

/** กลุ่มนี้อยู่ในแพลตฟอร์มที่ Owner ดูแลไหม (null = ทั้งหมด) */
export const inGroup = (platform: SlotGroup | null | undefined, group: SlotGroup) => !platform || platform === group;

/** ข้อความเมื่อคิว / งานนี้อยู่นอกแพลตฟอร์มที่ Owner ดูแล ("" = อยู่ในขอบเขต) */
export const outsideGroup = (platform: SlotGroup | null | undefined, group: SlotGroup, what = "จัดการ") =>
  inGroup(platform, group) ? "" : `บัญชีนี้ดูแลเฉพาะ ${GROUP_LABEL[platform!]} — ${what}คิว ${GROUP_LABEL[group]} ไม่ได้`;

/**
 * งานระดับทั้งกลุ่ม (ซิงค์จากชีต / ปฏิทิน / เดือนสุดท้ายที่เปิดจอง) ทำได้ไหม — คืนข้อความปฏิเสธ หรือ "" = ทำได้
 *   TikTok = ต้องจัดการได้ทั้ง Mc และ Admin (แท็บ Deal Mc + Admin เสริม) · Shopee = จัดการ Mc ได้
 *   any = TikTok ขอแค่จัดการฝั่งใดฝั่งหนึ่งได้ (ปุ่มซิงค์จากชีต เดิมให้ Owner ที่จัดการ Mc หรือ Admin กดได้)
 */
export function slotGroupDenied(scope: GroupScope, group: SlotGroup, what: string, any = false) {
  if (!inGroup(scope.platform, group)) return `บัญชีนี้ดูแลเฉพาะ ${GROUP_LABEL[scope.platform!]} — ${what} ${GROUP_LABEL[group]} ไม่ได้`;
  const tiktok = any ? scope.edit.mc || scope.edit.admin : scope.edit.mc && scope.edit.admin;
  if (group === "tiktok" && !tiktok) return `${what} TikTok ได้เฉพาะ Owner ที่จัดการได้${any ? "ฝั่ง Mc หรือ Admin" : "ทั้ง Mc และ Admin"}`;
  if (group === "shopee" && !scope.edit.mc) return `${what} Shopee ได้เฉพาะ Owner ที่จัดการ Mc ได้`;
  return "";
}

/** กลุ่มที่ Owner คนนี้ทำงานระดับทั้งกลุ่มได้ (ใช้ซ่อน / แสดงปุ่ม) */
export const groupsFor = (scope: GroupScope, any = false) => SLOT_GROUPS.filter((g) => !slotGroupDenied(scope, g, "", any));
