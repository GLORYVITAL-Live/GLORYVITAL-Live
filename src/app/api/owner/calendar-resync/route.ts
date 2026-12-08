import { fail, ok, requireOwner } from "@/lib/api";
import { enqueueUpcomingCalendar, pendingCalendarJobs, processCalendarJobs } from "@/lib/calendar";
import { slotGroupOf, slotGroupDenied } from "@/lib/slot-scope";

export const maxDuration = 60;

// ซิงค์ปฏิทินใหม่ แยก TikTok / Shopee (ผู้ใช้ขอ 2026-12-08)
//   body: { group: "tiktok" | "shopee", start: true } = จดงานของคิวกลุ่มนั้นตั้งแต่วันนี้ แล้วเริ่มทำ / { start: false } = ทำงานที่ค้างต่อ
//   TikTok = แท็บ Deal Mc + Admin เสริม (ต้องจัดการได้ทั้ง Mc และ Admin) · Shopee = แท็บ MC Shopee (จัดการ Mc ได้)
//   แต่ละครั้งทำได้ ~40 วินาที หน้าเว็บเรียกซ้ำจนงานหมด (remaining = 0)
export async function POST(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์จัดการปฏิทิน");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const group = slotGroupOf(body?.group);
  if (!group) return fail("ไม่รู้จักกลุ่มคิว (TikTok / Shopee)");
  const denied = slotGroupDenied(r.scope, group, "ซิงค์ปฏิทิน");
  if (denied) return fail(denied, 403);
  try {
    const queued = body?.start === true ? await enqueueUpcomingCalendar(group) : 0;
    const res = await processCalendarJobs(30, 40_000);
    const remaining = await pendingCalendarJobs();
    return ok({ queued, done: res.done, failed: res.failed, noAccess: res.noAccess, busy: "skipped" in res, remaining });
  } catch (err) {
    return fail("ซิงค์ปฏิทินไม่สำเร็จ: " + String((err as Error)?.message ?? err), 500);
  }
}
