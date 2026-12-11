import { fail, ok } from "@/lib/api";
import { cleanTravel } from "@/lib/claims";
import { claimFail, claimsOf, requireClaims, saveTravel } from "@/lib/claims-data";

// ใบเบิกประจำเดือน (src/lib/claims-data.ts)
//   GET ?month=YYYY-MM  Owner = ทั้งเดือน · Admin ประจำ = บิลค่ารถของตัวเอง (+ บิลของที่ซื้อที่ตัวเองส่ง ถ้าดูแลพร็อพ / ชุด)
//   POST { month, skip, docDate?, payee?, ..., rate? }  Owner: วันเช้าที่ไม่เบิก (+ หัวใบรับเงินค่ารถถ้าส่ง docDate มา)

export async function GET(request: Request) {
  const r = await requireClaims();
  if ("res" in r) return r.res;
  try {
    return ok(await claimsOf(r, new URL(request.url).searchParams.get("month")));
  } catch (err) {
    return fail((err as Error).message ?? "โหลดใบเบิกไม่สำเร็จ", 500);
  }
}

export async function POST(request: Request) {
  const r = await requireClaims("manage");
  if ("res" in r) return r.res;
  const c = cleanTravel(await request.json().catch(() => ({})) ?? {});
  if ("error" in c) return fail(c.error);
  try {
    await saveTravel(r, c.data);
    return ok({ message: "บันทึกแล้ว" });
  } catch (err) {
    return claimFail(err);
  }
}