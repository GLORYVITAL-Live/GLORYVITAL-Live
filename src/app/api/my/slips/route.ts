import { fail, ok, requireMe } from "@/lib/api";
import { docsPerson } from "@/lib/auth";
import { mySlips } from "@/lib/slips-db";
import type { MySlip } from "@/lib/types";

// สลิปโอนเงินของตัวเอง (หน้า "เอกสารของฉัน" ของบัญชีดูเอกสารอย่างเดียว · Mc / Admin ปกติได้จาก /api/my อยู่แล้ว)
export async function GET() {
  const r = await requireMe();
  if ("res" in r) return r.res;
  const person = docsPerson(r.me);
  if (!person) return fail("สลิปโอนเงิน ดูได้เฉพาะบัญชี Mc / Admin", 403);
  const lists = await Promise.all(person.ids.map((id) => mySlips(id)));
  return ok<{ slips: MySlip[] }>({ slips: lists.flat() });
}
