import { fail, ok, requireOwner } from "@/lib/api";
import { payCheck, sendNudges } from "@/lib/pay-check-db";

// เช็กลิสต์ก่อนปิดรอบเบิก (การ์ดในสรุปรายเดือน) — ดูได้อย่างเดียวก็เห็น · ทวง = Owner ที่จัดการ Mc หรือ Admin ได้

export async function GET(request: Request) {
  const r = await requireOwner(undefined, "read");
  if ("res" in r) return r.res;
  const q = new URL(request.url).searchParams;
  try {
    return ok({ check: await payCheck(r.me, r.scope, q.get("month"), Number(q.get("round")) || 0) });
  } catch (err) {
    return fail("โหลดเช็กลิสต์ไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}

/** ทวง: { month, round, staffId } · ไม่ส่ง staffId = ทุกคนที่ค้าง */
export async function POST(request: Request) {
  const r = await requireOwner();
  if ("res" in r) return r.res;
  if (r.scope.platform === "shopee") return fail("งานค้างในเช็กลิสต์เป็นของทีม TikTok บัญชีนี้ดูแลเฉพาะ Shopee จึงทวงไม่ได้", 403);
  const body = await request.json().catch(() => null);
  const staffId = body?.staffId == null ? null : Number(body.staffId);
  if (!/^\d{4}-\d{2}$/.test(String(body?.month ?? "")) || (staffId !== null && (!Number.isInteger(staffId) || staffId < 1))) return fail("ข้อมูลไม่ถูกต้อง");
  try {
    const n = await sendNudges(r.me, r.scope, body.month, Number(body.round) || 0, staffId);
    if (!n.want) return ok({ message: "ไม่มีเรื่องค้างแล้ว" });
    if (!n.sent && n.failed) return fail("ส่งแจ้งเตือนไม่สำเร็จ ลองใหม่อีกครั้ง");
    const rest = [
      n.failed ? `ส่งไม่สำเร็จ ${n.failed} คน` : "", n.already ? `ทวงไปแล้ววันนี้ ${n.already} คน` : "", n.noEmail ? `ไม่มีอีเมลในระบบ ${n.noEmail} คน (ต้องทักเอง)` : "",
    ].filter(Boolean).join(" · ");
    return ok({ message: [n.sent ? `ส่งแจ้งเตือนแล้ว ${n.sent} คน` : "", rest].filter(Boolean).join(" · ") });
  } catch (err) {
    return fail("ทวงไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}
