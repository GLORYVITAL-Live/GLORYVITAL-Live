import { ok, fail } from "@/lib/api";
import { isV2lMonth } from "@/lib/v2l";
import { logV2l, requireV2l, v2lFail } from "@/lib/v2l-api";
import { addCampaign, editCampaign, removeCampaign, v2lMonth } from "@/lib/v2l-db";

// Video to Live (ผู้ใช้ขอ 2026-12-25) — แคมเปญ = โฟลเดอร์ใน Google Drive ปี > เดือน > แคมเปญ
//   GET ?month=YYYY-MM          Admin ที่ติ๊ก can_upload_v2l + Owner ที่จัดการ Mc / Admin ได้
//   POST { month, name, note }  เพิ่มแคมเปญ (Owner)
//   PATCH { id, name, note }    แก้ชื่อ / remark (Owner)
//   DELETE { id }               ลบแคมเปญที่ว่าง (Owner)

export async function GET(request: Request) {
  const r = await requireV2l();
  if ("res" in r) return r.res;
  const month = new URL(request.url).searchParams.get("month");
  if (!isV2lMonth(month)) return fail("เดือนไม่ถูกต้อง");
  try { return ok(await v2lMonth(month, r.who)); } catch (err) { return v2lFail(err); }
}

export async function POST(request: Request) {
  const r = await requireV2l(true);
  if ("res" in r) return r.res;
  const b = await request.json().catch(() => ({}));
  if (!isV2lMonth(b?.month)) return fail("เดือนไม่ถูกต้อง");
  try {
    const name = await addCampaign(b.month, b.name, b.note);
    await logV2l(r.me.email, r.who.name, `เพิ่มแคมเปญ ${b.month} "${name}"`);
    return ok({ message: `เพิ่มแคมเปญ ${name} แล้ว` });
  } catch (err) { return v2lFail(err); }
}

export async function PATCH(request: Request) {
  const r = await requireV2l(true);
  if ("res" in r) return r.res;
  const b = await request.json().catch(() => ({}));
  try {
    const c = await editCampaign(String(b?.id ?? ""), b?.name, b?.note);
    await logV2l(r.me.email, r.who.name, `แก้แคมเปญ "${c.before}"${c.before === c.name ? "" : ` → "${c.name}"`}`);
    return ok({ message: "บันทึกแล้ว" });
  } catch (err) { return v2lFail(err); }
}

export async function DELETE(request: Request) {
  const r = await requireV2l(true);
  if ("res" in r) return r.res;
  const b = await request.json().catch(() => ({}));
  try {
    const name = await removeCampaign(String(b?.id ?? ""));
    await logV2l(r.me.email, r.who.name, `ลบแคมเปญ "${name}"`);
    return ok({ message: `ลบแคมเปญ ${name} แล้ว` });
  } catch (err) { return v2lFail(err); }
}