import { advanceFile, requireAdvance } from "@/lib/advance-sync";
import { fail } from "@/lib/api";

// ไฟล์ Excel แผ่นแปะของเดือน: GET ?month=YYYY-MM[&until=25] (รูปแบบเดียวกับแท็บในชีต · ไม่แตะชีต) — src/lib/advance-sync.ts

export const maxDuration = 60;

export async function GET(request: Request) {
  const r = await requireAdvance();
  if ("res" in r) return r.res;
  const params = new URL(request.url).searchParams, month = params.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("เดือนไม่ถูกต้อง");
  try {
    const { name, bytes } = await advanceFile(month, Number(params.get("until")) || null);
    return new Response(bytes as BodyInit, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        // ชื่อไฟล์ภาษาไทยแบบ RFC 5987 + ชื่อสำรอง ASCII สำหรับเบราว์เซอร์เก่า
        "Content-Disposition": `attachment; filename="advance-payment-${month}.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "Content-Length": String(bytes.byteLength),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return fail(String((err as Error)?.message ?? err));
  }
}