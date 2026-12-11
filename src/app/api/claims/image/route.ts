import { fail, ok } from "@/lib/api";
import { claimFail, requireClaims, uploadClaimImage } from "@/lib/claims-data";

// POST multipart (photo)  เก็บรูปบิลทีละรูป คืน path → ใส่ใน images ตอนบันทึกบิลค่ารถ / ใบรับเงิน
export async function POST(request: Request) {
  const r = await requireClaims();
  if ("res" in r) return r.res;
  const form = await request.formData().catch(() => null);
  const photo = form?.get("photo");
  if (!(photo instanceof File) || !photo.size) return fail("ไม่พบรูป หรือรูปใหญ่เกินไป");
  try {
    return ok({ path: await uploadClaimImage(photo) });
  } catch (err) {
    return claimFail(err);
  }
}