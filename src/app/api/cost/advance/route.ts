import { advanceStatus, requireAdvance, saveAdvanceLink, syncAdvance } from "@/lib/advance-sync";
import { fail, ok } from "@/lib/api";

// แผ่นแปะ "ตารางคุม Advance Payment" ในหน้า Cost / ROI (src/lib/advance.ts)
//   GET  ?month=YYYY-MM[&until=25] -> { status } ยอดรายวันจากเว็บเทียบกับในชีต
//   POST { action: "link", url } จำลิงก์ไฟล์ (ใช้ทุกเดือน) · { action: "sync", month, until, sig } เขียนลงชีต
// สิทธิ์: จัดการได้ทั้ง Mc และ Admin ทุกแพลตฟอร์ม + ดู Cost MCN ได้ (ยอดรายวันรวมทุกส่วน แยกซ่อนไม่ได้)

export const maxDuration = 60;

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(request: Request) {
  const r = await requireAdvance();
  if ("res" in r) return r.res;
  const params = new URL(request.url).searchParams, month = params.get("month") ?? "";
  if (!MONTH_RE.test(month)) return fail("เดือนไม่ถูกต้อง");
  try {
    return ok({ status: await advanceStatus(month, Number(params.get("until")) || null) });
  } catch (err) {
    return fail(String((err as Error)?.message ?? err), 500);
  }
}

export async function POST(request: Request) {
  const r = await requireAdvance();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  try {
    if (body?.action === "link") return ok({ tabs: await saveAdvanceLink(String(body.url ?? "").slice(0, 500)) });
    if (body?.action === "sync") {
      const month = String(body.month ?? ""), until = Number(body.until);
      if (!MONTH_RE.test(month) || !Number.isInteger(until) || until < 1 || until > 31 || typeof body.sig !== "string") return fail("ข้อมูลไม่ถูกต้อง");
      return ok(await syncAdvance(month, until, body.sig, { email: r.me.email, name: r.me.owner?.name || r.me.email }));
    }
    return fail("ไม่รู้จักคำสั่งนี้");
  } catch (err) {
    return fail(String((err as Error)?.message ?? err));
  }
}
