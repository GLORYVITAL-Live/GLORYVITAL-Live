import { fail, ok } from "@/lib/api";
import { isV2lMonth } from "@/lib/v2l";
import { logV2l, requireV2l, v2lFail } from "@/lib/v2l-api";
import { moveFile, removeFile, startUpload } from "@/lib/v2l-db";

// วิดีโอของ Video to Live
//   POST { month, campaignId, name, type, size }  เปิดช่องอัปโหลด คืน uploadUrl (เบราว์เซอร์ส่งไฟล์ตรงถึง Google Drive ไม่ผ่านเซิร์ฟเวอร์)
//   PATCH { id, campaignId }                       ย้ายเข้าแคมเปญ (Owner)
//   DELETE { id }                                  ลบลงถังขยะ Drive (ของตัวเอง / Owner ลบได้ทุกไฟล์)

export async function POST(request: Request) {
  const r = await requireV2l();
  if ("res" in r) return r.res;
  const origin = request.headers.get("origin");
  if (!origin) return fail("เปิดจากเว็บเท่านั้น");
  const b = await request.json().catch(() => ({}));
  if (!isV2lMonth(b?.month)) return fail("เดือนไม่ถูกต้อง");
  try {
    const uploadUrl = await startUpload(r.who, {
      month: b.month, campaignId: String(b.campaignId ?? ""), name: String(b.name ?? "").slice(0, 300), type: String(b.type ?? ""), size: Number(b.size),
    }, origin);
    return ok({ uploadUrl });
  } catch (err) { return v2lFail(err); }
}

export async function PATCH(request: Request) {
  const r = await requireV2l(true);
  if ("res" in r) return r.res;
  const b = await request.json().catch(() => ({}));
  try {
    const m = await moveFile(String(b?.id ?? ""), String(b?.campaignId ?? ""));
    await logV2l(r.me.email, r.who.name, `ย้ายวิดีโอ ${m.file} → "${m.campaign}"`);
    return ok({ message: `ย้ายไป ${m.campaign} แล้ว` });
  } catch (err) { return v2lFail(err); }
}

export async function DELETE(request: Request) {
  const r = await requireV2l();
  if ("res" in r) return r.res;
  const b = await request.json().catch(() => ({}));
  try {
    const name = await removeFile(String(b?.id ?? ""), r.who);
    await logV2l(r.me.email, r.who.name, `ลบวิดีโอ ${name}`);
    return ok({ message: "ลบวิดีโอแล้ว (กู้คืนได้จากถังขยะ Google Drive ภายใน 30 วัน)" });
  } catch (err) { return v2lFail(err); }
}