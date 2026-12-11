import { fail, ok } from "@/lib/api";
import { cleanRide } from "@/lib/claims";
import { claimFail, removeRide, requireClaims, saveRide } from "@/lib/claims-data";
import { bkkToday } from "@/lib/data";

// บิลค่ารถของ Admin ประจำ
//   POST { id?, month, staffId?, date, amount, note, images }  เพิ่ม / แก้ (Admin = ของตัวเอง ต้องแนบรูป · Owner = ของใครก็ได้)
//   DELETE { id }

export async function POST(request: Request) {
  const r = await requireClaims();
  if ("res" in r) return r.res;
  const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>;
  const c = cleanRide(body, bkkToday(), !r.manage);
  if ("error" in c) return fail(c.error);
  const id = Number(body.id) || null, staffId = Number(body.staffId) || null;
  try {
    await saveRide(r, id, staffId, c.data);
    return ok({ message: id ? "แก้บิลแล้ว" : "ส่งบิลแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}

export async function DELETE(request: Request) {
  const r = await requireClaims();
  if ("res" in r) return r.res;
  const id = Number((await request.json().catch(() => null))?.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่พบบิลนี้");
  try {
    await removeRide(r, id);
    return ok({ message: "ลบบิลแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}