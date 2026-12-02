// สีของแพลตฟอร์มในกราฟ ทั้งเว็บและสไลด์ (ผู้ใช้ขอ 2026-12-02: TikTok = ดำ · Shopee = ส้ม)
//   เว็บใช้ตัวแปร CSS ใน globals.css (โหมดมืด TikTok = ขาวนวล ไม่หายไปกับพื้นดำ) · สไลด์ (พื้นขาว) ใช้ hex
//   soft = สีจางของแพลตฟอร์มเดียวกัน (เช่น แท่ง Target คู่กับแท่งชั่วโมงจริง)

export type PlatformName = "TikTok" | "Shopee";

export const PLATFORM_VAR: Record<PlatformName, string> = { TikTok: "var(--plat-tiktok)", Shopee: "var(--plat-shopee)" };
export const PLATFORM_SOFT_VAR: Record<PlatformName, string> = { TikTok: "var(--plat-tiktok-soft)", Shopee: "var(--plat-shopee-soft)" };
export const PLATFORM_HEX: Record<PlatformName, string> = { TikTok: "1A1A1A", Shopee: "EE4D2D" };
export const PLATFORM_SOFT_HEX: Record<PlatformName, string> = { TikTok: "B3AEB0", Shopee: "F6B3A2" };

/** ชื่อกลุ่ม / ช่อง -> แพลตฟอร์ม ("Admin TikTok" = TikTok · มีคำว่า Shopee = Shopee) */
export const platformOfLabel = (label: string): PlatformName => (/shopee/i.test(label) ? "Shopee" : "TikTok");
