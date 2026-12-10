// ชื่อช่อง: ฐานข้อมูลเก็บชื่อเดิมเป็นรหัส (เช่น "GLORY MALL") ส่วนทุกที่ที่คนเห็นใช้ชื่อปัจจุบัน ("GLORY VITAL")
//   ใช้ได้ทั้งฝั่ง server และ browser
//   - ข้อมูลอ่านอย่างเดียว: แปลงตอนส่งจาก API ด้วย withPlatformLabels (หน้าจอง / ตารางของฉัน / หลักฐาน / สรุป / หน้าแรก / ผลงาน Mc)
//   - หน้าที่แก้ slot ได้ (จัดการ slot / Plan Slot Live): ข้างในใช้ชื่อรหัส แปลงเฉพาะตอนแสดงด้วย platformLabel
//     และชื่อที่พิมพ์เข้ามาแปลงกลับเป็นชื่อรหัสด้วย platformRaw ก่อนบันทึก
//   - ชีต (2026-12-09 ทีมเปลี่ยนชื่อใน dropdown แท็บ Deal Mc ตั้งแต่ ต.ค.): อ่านได้ทั้งชื่อเดิม / ชื่อใหม่ (platformRaw ใน parseRow)
//     เว็บเขียนแถวใหม่เป็นชื่อปัจจุบัน (platformLabel) · แถวเก่าที่ยังเป็นชื่อเดิมไม่เขียนทับ (ถือว่าช่องเดียวกัน)

/** [ชื่อรหัสในฐานข้อมูล, ชื่อปัจจุบัน] — ผู้ใช้ขอ 2026-12-09 "เปลี่ยนในเว็บให้ตรงเหมือนกันหมด หลังจากนี้" */
const RENAMED: [raw: string, label: string][] = [
  ["GLORY MALL", "GLORY VITAL"],
  ["Skin Expert", "GLORY LOVE"],
];
/** ชื่อรหัส (ตัวเล็ก) -> ชื่อปัจจุบัน */
const LABELS: Record<string, string> = Object.fromEntries(RENAMED.map(([raw, label]) => [raw.toLowerCase(), label]));
/** ชื่อปัจจุบัน (ตัวเล็ก) -> ชื่อรหัส */
const RAWS: Record<string, string> = Object.fromEntries(RENAMED.map(([raw, label]) => [label.toLowerCase(), raw]));

/** ชื่อช่องที่แสดงในเว็บ / ไฟล์ส่งออก / ที่เขียนลงชีต เช่น "GLORY MALL" -> "GLORY VITAL", "Skin Expert" -> "GLORY LOVE" (ชื่ออื่นคงเดิม) */
export const platformLabel = (p: string) => LABELS[String(p ?? "").trim().toLowerCase()] ?? p;

/** ชื่อที่พิมพ์ในเว็บ / อ่านจากชีต -> ชื่อรหัสในฐานข้อมูล เช่น "GLORY VITAL" -> "GLORY MALL" (ชื่ออื่นคงเดิม) */
export const platformRaw = (p: string) => RAWS[String(p ?? "").trim().toLowerCase()] ?? p;

/** ช่อง Shopee (slot ที่สร้างในเว็บด้วยช่องนี้ = คิวของหน้าจอง Shopee ลงแท็บ "ลงตาราง MC Shopee") */
export const isShopeePlatform = (p: string) => String(p ?? "").trim().toLowerCase() === "shopee";

/**
 * ช่อง Facebook Live (ผู้ใช้เพิ่ม 2026-12-09) = ช่องของเรา ลงแท็บ Deal Mc + Admin เสริม ให้ Mc / Admin จองเหมือนช่อง TikTok
 *   ใช้ห้องสตูร่วมกับช่อง TikTok ของเรา (src/lib/studio-rooms.ts) · ชื่อนี้ต้องอยู่ใน dropdown คอลัมน์ Platform ของชีตด้วย
 */
export const FACEBOOK_LIVE = "Facebook Live";

/** บัญชีในไฟล์ Export -> ชื่อช่องใน slot */
const SLOT_PLATFORM_OF_ACCOUNT: Record<string, string> = {
  "TikTok|7126874351866037275": "GLORY MALL",
  "TikTok|7081240278438429722": "Skin Expert",
  "TikTok|6723716820899365890": "Cherry Glory",
};
export const slotPlatformOf = (platform: string, accountId: string) =>
  platform === "Shopee" ? "Shopee" : SLOT_PLATFORM_OF_ACCOUNT[`${platform}|${accountId}`] ?? null;

const TREND_PLATFORMS = new Set(Object.entries(SLOT_PLATFORM_OF_ACCOUNT).filter(([k]) => k.startsWith("TikTok|")).map(([, p]) => p.toLowerCase()));
/**
 * ช่องที่ยอด GMV ราย Mc มาจากไฟล์เจาะไลฟ์ (TikTok · ผู้ใช้ขอ 2026-12-10 ไม่ต้องกรอกเองแล้ว) รับได้ทั้งชื่อรหัส / ชื่อที่แสดง
 *   Shopee / Facebook Live ไม่มีไฟล์แบบนี้ = ยังกรอกในหน้าหลักฐานไลฟ์
 */
export const isTrendPlatform = (p: string) => TREND_PLATFORMS.has(platformRaw(String(p ?? "").trim()).toLowerCase());

/**
 * แปลงชื่อช่องในข้อมูลที่ส่งให้หน้าเว็บ: ข้อความที่เป็นชื่อช่องทั้งข้อความเท่านั้น (ไม่แตะรหัสที่มีชื่อช่องปนอยู่ เช่น "GLORY MALL|2026-10-01|...")
 *   ใช้กับข้อมูลอ่านอย่างเดียว (หน้าเว็บไม่ส่งชื่อช่องกลับมาบันทึก)
 */
export function withPlatformLabels<T>(value: T): T {
  if (typeof value === "string") return platformLabel(value) as T;
  if (Array.isArray(value)) return value.map(withPlatformLabels) as T;
  if (value && typeof value === "object" && (value as object).constructor === Object) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, withPlatformLabels(v)])) as T;
  }
  return value;
}
