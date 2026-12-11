import { fail, ok } from "@/lib/api";
import { cleanReceipt, isMonth } from "@/lib/claims";
import { claimFail, orderReceipts, removeReceipt, requireClaims, saveReceipt } from "@/lib/claims-data";

// ใบรับเงินของที่ซื้อ (Owner = ทุกใบ · Admin ที่ดูแลพร็อพ / ชุด = ที่ตัวเองส่ง ต้องแนบรูป · เรียงลำดับ = Owner เท่านั้น)
//   POST { id?, month, docDate, payee, taxId, address, phone, company, taxKind, items, images }  เพิ่ม / แก้
//   PATCH { month, ids }  เรียงลำดับในไฟล์ Word
//   DELETE { id }

export async function POST(request: Request) {
  const r = await requireClaims("buy");
  if ("res" in r) return r.res;
  const body = (await request.json().catch(() => null) ?? {}) as Record<string, unknown>;
  const c = cleanReceipt(body, !r.manage);
  if ("error" in c) return fail(c.error);
  const id = Number(body.id) || null;
  try {
    await saveReceipt(r, id, c.data);
    return ok({ message: id ? "แก้ใบรับเงินแล้ว" : r.manage ? "เพิ่มใบรับเงินแล้ว" : "ส่งบิลแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}

export async function PATCH(request: Request) {
  const r = await requireClaims("manage");
  if ("res" in r) return r.res;
  const body = (await request.json().catch(() => null) ?? {}) as { month?: unknown; ids?: unknown };
  const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
  if (!isMonth(body.month) || !ids.length || ids.length > 200 || !ids.every((n) => Number.isInteger(n) && n > 0)) return fail("ลำดับไม่ถูกต้อง");
  try {
    await orderReceipts(body.month, ids);
    return ok({ message: "เรียงลำดับแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}

export async function DELETE(request: Request) {
  const r = await requireClaims("buy");
  if ("res" in r) return r.res;
  const id = Number((await request.json().catch(() => null))?.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่พบใบรับเงินนี้");
  try {
    await removeReceipt(r, id);
    return ok({ message: "ลบใบรับเงินแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}