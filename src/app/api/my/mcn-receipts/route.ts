import { after } from "next/server";
import { fail, ok, requireMe } from "@/lib/api";
import { docsPerson } from "@/lib/auth";
import { MCN_SQL, addMcnReceipt, mcnReceiptOf, myMcnReceipts, notifyMcnReceipt, removeMcnReceipt, type McnPerson } from "@/lib/mcn-receipts-db";
import { RECEIPT_MAX_BYTES, RECEIPT_TYPES, isMonth, sniffType } from "@/lib/receipts";
import { createAdminClient } from "@/lib/supabase/server";
import { tawiMonthLabel } from "@/lib/tawi-name";
import type { McnReceipts, Me } from "@/lib/types";

// ใบเสร็จรับเงินของ MCN (เฉพาะบัญชีดูเอกสารอย่างเดียว ของตัวเองเท่านั้น · ไม่บังคับส่ง)
//   GET     เดือนของรอบเบิก + ไฟล์ที่ส่งแล้ว
//   POST    multipart { month: "YYYY-MM", file: รูป / PDF ไม่เกิน 4 MB } -> Google Drive โฟลเดอร์ MCN ของเดือนนั้น + แจ้ง Owner
//   DELETE  { id } ลบไฟล์ที่ส่งผิด (ลงถังขยะใน Drive)
export const maxDuration = 60;

function person(me: Me): McnPerson | null {
  const d = me.docs?.[0], p = docsPerson(me);
  return d && p ? { email: me.email, staffId: d.id, ids: p.ids, name: p.name } : null;
}
async function requireDocs() {
  const r = await requireMe();
  if ("res" in r) return r;
  const p = person(r.me);
  return p ? { p } : { res: fail("ส่งใบเสร็จได้เฉพาะบัญชีเอกสารของ MCN", 403) };
}
const failed = (err: unknown) => {
  const msg = (err as Error)?.message || "ทำรายการไม่สำเร็จ";
  return fail(msg, (err as { status?: number }).status ?? (msg === MCN_SQL ? 409 : 400));
};
const log = (p: McnPerson, action: string) => after(async () => {
  await createAdminClient().from("booking_logs").insert({ email: p.email, role: "Mc", name: p.name, action, result: "สำเร็จ" });
});

export async function GET() {
  const r = await requireDocs();
  if ("res" in r) return r.res;
  return ok<McnReceipts>(await myMcnReceipts(r.p));
}

export async function POST(request: Request) {
  const r = await requireDocs();
  if ("res" in r) return r.res;
  const form = await request.formData().catch(() => null);
  if (!form) return fail("ข้อมูลไม่ครบ หรือไฟล์ใหญ่เกินไป ลองใหม่อีกครั้ง");
  const month = String(form.get("month") ?? "");
  if (!isMonth(month)) return fail("เดือนไม่ถูกต้อง");
  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return fail("กรุณาเลือกไฟล์");
  if (file.size > RECEIPT_MAX_BYTES) return fail("ไฟล์ใหญ่เกินไป (ไม่เกิน 4 MB)");
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = sniffType(bytes);
  if (!RECEIPT_TYPES.includes(type)) return fail("รองรับเฉพาะรูป JPG / PNG / WebP หรือไฟล์ PDF");
  try {
    const sent = await addMcnReceipt(r.p, month, bytes, type, file.name);
    after(() => notifyMcnReceipt(r.p, month, sent));
  } catch (err) {
    return failed(err);
  }
  log(r.p, `ส่งใบเสร็จ MCN ${tawiMonthLabel(month)}`);
  return ok<McnReceipts & { message: string }>({ message: `ส่งใบเสร็จรอบ ${tawiMonthLabel(month)} แล้ว`, ...(await myMcnReceipts(r.p)) });
}

export async function DELETE(request: Request) {
  const r = await requireDocs();
  if ("res" in r) return r.res;
  const id = Number((await request.json().catch(() => null))?.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่พบไฟล์นี้", 404);
  try {
    const row = await mcnReceiptOf(r.p.email, id);
    if (!row) return fail("ไม่พบไฟล์นี้", 404);
    await removeMcnReceipt(row);
    log(r.p, `ลบใบเสร็จ MCN ${tawiMonthLabel(row.month)}`);
  } catch (err) {
    return failed(err);
  }
  return ok<McnReceipts & { message: string }>({ message: "ลบไฟล์แล้ว", ...(await myMcnReceipts(r.p)) });
}
