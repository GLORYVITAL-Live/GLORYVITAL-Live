import type { Me } from "@/lib/types";

/** สิทธิ์หน้าเจาะไลฟ์ · view = เปิดดู · upload = อัปโหลดไฟล์ trend_stats · remove = ลบข้อมูลรายช่วง */
export type TrendAccess = { view: boolean; upload: boolean; remove: boolean };

/** เห็นเจาะไลฟ์ด้วยสิทธิ์ Data analytics ของ Owner (ตั้งให้ดูเฉพาะ Shopee = ไม่ได้สิทธิ์จากทางนี้ เพราะเป็นไลฟ์ TikTok) */
export const trendOwner = (me: Pick<Me, "owner"> | null) => !!me?.owner?.see.analytics && me.owner.analyticsPlatform !== "Shopee";

/**
 * เจาะไลฟ์ (ข้อมูลราย 30 นาทีของไลฟ์ TikTok) ใช้ได้ทั้งฝั่ง server และ browser
 *   Admin ทุกคน (ผู้ใช้ขอ 2026-12-10): ดู + อัปโหลดได้ เห็นแค่หน้านี้ ไม่เห็นภาพรวม / Cost / แคมเปญ / CEO Live · ลบไม่ได้ (อัปโหลดซ้ำ = แทนที่)
 *     รวม Admin ที่เป็น Owner ดู Data analytics เฉพาะ Shopee ด้วย (หน้าอื่นของ Analytics ยังเห็นเฉพาะ Shopee ตามเดิม)
 *   Owner ที่ติ๊ก Data analytics: ตามสิทธิ์เดิม (จัดการได้ = อัปโหลด / ลบ · ดูได้อย่างเดียว = ดู · เฉพาะ Shopee = ไม่เห็น)
 */
export function trendAccess(me: Pick<Me, "admin" | "owner"> | null): TrendAccess {
  const admin = !!me?.admin, owner = trendOwner(me), edit = owner && !!me?.owner?.analytics;
  return { view: owner || admin, upload: edit || admin, remove: edit };
}
