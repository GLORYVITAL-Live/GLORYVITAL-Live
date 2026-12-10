import { describe, expect, test } from "bun:test";
import { trendAccess, trendOwner } from "@/lib/trend-access";
import type { Me } from "@/lib/types";

const admin: Me["admin"] = { id: 1, name: "A", isExtra: true, platform: "tiktok" };
const owner = (see: boolean, edit: boolean, only: "TikTok" | "Shopee" | null = null): Me["owner"] => ({
  id: 2, name: "O", mc: true, admin: false, proofs: false, analytics: edit, plan: false,
  see: { mc: true, admin: false, proofs: false, analytics: see, plan: false }, analyticsPlatform: only,
});

describe("trendAccess", () => {
  test("Admin ทุกคน (เสริม / ประจำ) = ดู + อัปโหลด ลบไม่ได้", () => {
    expect(trendAccess({ admin, owner: null })).toEqual({ view: true, upload: true, remove: false });
    expect(trendAccess({ admin: { ...admin!, isExtra: false }, owner: null })).toEqual({ view: true, upload: true, remove: false });
  });
  test("ไม่ใช่ Admin และไม่มีสิทธิ์ Data analytics = ไม่เห็น", () => {
    const none = { view: false, upload: false, remove: false };
    expect(trendAccess(null)).toEqual(none);
    expect(trendAccess({ admin: null, owner: null })).toEqual(none);
    expect(trendAccess({ admin: null, owner: owner(false, false) })).toEqual(none);
  });
  test("Owner ตามสิทธิ์ Data analytics เดิม · ดูอย่างเดียว + เป็น Admin = อัปโหลดได้", () => {
    expect(trendAccess({ admin: null, owner: owner(true, true) })).toEqual({ view: true, upload: true, remove: true });
    expect(trendAccess({ admin: null, owner: owner(true, false) })).toEqual({ view: true, upload: false, remove: false });
    expect(trendAccess({ admin, owner: owner(true, false) })).toEqual({ view: true, upload: true, remove: false });
    expect(trendAccess({ admin, owner: owner(false, false) })).toEqual({ view: true, upload: true, remove: false });
  });
  test("Owner ที่ดูเฉพาะ Shopee = ไม่เห็น · เป็น Admin ด้วย = ดู + อัปโหลดแบบ Admin (ลบไม่ได้แม้จัดการ Analytics ได้)", () => {
    expect(trendAccess({ admin: null, owner: owner(true, true, "Shopee") })).toEqual({ view: false, upload: false, remove: false });
    expect(trendAccess({ admin, owner: owner(true, false, "Shopee") })).toEqual({ view: true, upload: true, remove: false });
    expect(trendAccess({ admin, owner: owner(true, true, "Shopee") })).toEqual({ view: true, upload: true, remove: false });
    expect(trendAccess({ admin: null, owner: owner(true, true, "TikTok") })).toEqual({ view: true, upload: true, remove: true });
  });
  test("trendOwner: สิทธิ์จาก Data analytics (log เป็น Owner) · เฉพาะ Shopee / ไม่มี Analytics = นับเป็น Admin", () => {
    expect(trendOwner({ owner: owner(true, false) })).toBe(true);
    expect(trendOwner({ owner: owner(true, false, "Shopee") })).toBe(false);
    expect(trendOwner({ owner: owner(false, false) })).toBe(false);
    expect(trendOwner({ owner: null })).toBe(false);
  });
});
