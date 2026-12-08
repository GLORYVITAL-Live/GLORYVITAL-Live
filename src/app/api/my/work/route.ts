import { fail, monthRange, ok, requireMe } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/server";
import { myBookWarnings, myWork } from "@/lib/work-rules-db";

// "เกณฑ์การทำงานของฉัน" ของ Mc / Admin ประจำ (ผู้ใช้ขอ 2026-12-04) — เห็นแค่ของตัวเอง
//   GET ?role=mc|admin&month=YYYY-MM → การ์ดใน "ตารางของฉัน" · ไม่ใช่พนักงานประจำ = work: null
//   POST { role, ids } → ตอนกดจองคิว: จองแล้วจะเกินเกณฑ์เรื่องไหน (เตือน ไม่ห้ามจอง)

function personOf(me: Awaited<ReturnType<typeof requireMe>>, role: unknown) {
  if ("res" in me) return null;
  return role === "mc" ? me.me.mc : role === "admin" ? me.me.admin : null;
}

export async function GET(request: Request) {
  const r = await requireMe();
  if ("res" in r) return r.res;
  const params = new URL(request.url).searchParams;
  const role = params.get("role");
  const person = personOf(r, role);
  if (!person) return fail("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลนี้", 403);
  try {
    return ok({ work: await myWork(role as "mc" | "admin", person.id, monthRange(params.get("month")).key) });
  } catch (err) {
    return fail(`โหลดเกณฑ์ทำงานไม่สำเร็จ: ${(err as Error).message}`, 500);
  }
}

export async function POST(request: Request) {
  const r = await requireMe();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const role = body?.role;
  const person = personOf(r, role);
  if (!person) return fail("บัญชีนี้ไม่มีสิทธิ์ดูข้อมูลนี้", 403);
  const raw: unknown[] = Array.isArray(body?.ids) ? body.ids : [];
  const ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, 50);
  if (!ids.length) return ok({ warnings: [] });
  try {
    const q = createAdminClient().from(role === "mc" ? "mc_slots" : "admin_slots").select("live_date, starts_at, ends_at").in("id", ids);
    // คิว Shopee ไม่นับเกณฑ์ (Mc ประจำมีแค่ทีม TikTok — ผู้ใช้ยืนยัน 2026-12-08)
    const { data, error } = await (role === "mc" ? q.eq("sheet_tab", "mc") : q);
    if (error) throw new Error(error.message);
    if (!data?.length) return ok({ warnings: [] });
    const targets = data.map((s) => ({ date: String(s.live_date), hours: (Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 3600_000 }));
    return ok({ warnings: await myBookWarnings(role, person.id, targets) });
  } catch (err) {
    // ตรวจไม่ได้ = ไม่เตือน (ไม่ขวางการจอง)
    return ok({ warnings: [], error: (err as Error).message });
  }
}
