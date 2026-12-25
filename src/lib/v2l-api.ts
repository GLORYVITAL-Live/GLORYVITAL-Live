import "server-only";
import { fail, requireMe } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/server";
import { v2lAccess } from "@/lib/v2l";
import type { Uploader } from "@/lib/v2l-db";

/** คนที่ใช้หน้า Video to Live ได้ (manage = เฉพาะคนจัดการแคมเปญ) */
export async function requireV2l(manage = false) {
  const r = await requireMe();
  if ("res" in r) return r;
  const a = v2lAccess(r.me);
  if (!(manage ? a.manage : a.view)) return { res: fail(a.view ? "เฉพาะเจ้าของที่จัดการแคมเปญได้" : "บัญชีนี้ไม่มีสิทธิ์ใช้หน้า Video to Live", 403) };
  const p = r.me.admin ? { key: `a${r.me.admin.id}`, name: r.me.admin.name } : { key: `o${r.me.owner!.id}`, name: r.me.owner!.name };
  return { me: r.me, who: { ...p, manage: a.manage } satisfies Uploader };
}

export async function logV2l(email: string, name: string, action: string) {
  await createAdminClient().from("booking_logs").insert({ email, role: "Video to Live", name, action, slot_table: "v2l", slot_id: 0, result: "สำเร็จ" });
}
export const v2lFail = (err: unknown) => fail((err as Error).message, Number((err as { status?: unknown }).status) || 500);