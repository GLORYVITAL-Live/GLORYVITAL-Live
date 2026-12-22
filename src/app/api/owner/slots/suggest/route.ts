import { fail, ok, requireOwner } from "@/lib/api";
import { suggestMc } from "@/lib/mc-suggest-db";

/** GET ?id=<mc_slots.id> แนะนำ Mc ให้ slot นี้ (อ่านอย่างเดียว · ใส่ชื่อจริงใช้ PATCH /api/owner/slots เหมือนเลือกเอง) */
export async function GET(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์จัดการ slot");
  if ("res" in r) return r.res;
  if (!r.scope.mc) return fail("บัญชีนี้ไม่มีสิทธิ์จัดการฝั่ง Mc", 403);
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 1) return fail("ข้อมูล slot ไม่ถูกต้อง");
  try {
    const res = await suggestMc(id, r.scope.platform);
    return typeof res === "string" ? fail(res) : ok({ result: res });
  } catch (err) {
    return fail("หา Mc แนะนำไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}
