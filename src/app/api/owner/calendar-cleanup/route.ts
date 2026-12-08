import { fail, ok, requireOwner } from "@/lib/api";
import { cleanupCalendarEvents } from "@/lib/calendar";
import { slotGroupOf, slotGroupDenied } from "@/lib/slot-scope";

export const maxDuration = 60;

// ล้าง event ซ้ำ / ค้างในปฏิทินของพนักงาน แยก TikTok / Shopee (ผู้ใช้ขอ 2026-12-08)
//   body: { group: "tiktok" | "shopee", dryRun: true } = แค่แสดงรายการที่จะลบ / { dryRun: false } = ลบจริง
export async function POST(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์จัดการปฏิทิน");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const group = slotGroupOf(body?.group);
  if (!group) return fail("ไม่รู้จักกลุ่มคิว (TikTok / Shopee)");
  const denied = slotGroupDenied(r.scope, group, "ล้างปฏิทิน");
  if (denied) return fail(denied, 403);
  const dryRun = body?.dryRun !== false;
  try {
    const res = await cleanupCalendarEvents(dryRun, group);
    if (!res) return fail("มีงานลงปฏิทินกำลังทำอยู่ กรุณาลองใหม่อีกครั้งใน 1 นาที", 409);
    return ok({ dryRun, ...res, found: res.found.slice(0, 300), total: res.found.length });
  } catch (err) {
    return fail("ตรวจปฏิทินไม่สำเร็จ: " + String((err as Error)?.message ?? err), 500);
  }
}
