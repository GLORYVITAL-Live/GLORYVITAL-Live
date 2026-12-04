import { fail, monthRange, ok, requireOwner } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/server";
import { DEFAULT_RULE, cleanRule, ruleText, type WorkRole } from "@/lib/work-rules";
import { WORK_RULE_SQL, myWork, workReport, workRuleOf } from "@/lib/work-rules-db";

// เกณฑ์ทำงานของ Mc / Admin ประจำ (การ์ดในหน้าแรกของเจ้าของ)
//   GET    รายงาน เดือนนี้ + เดือนหน้า: ชั่วโมง / slot ต่อเดือนของแต่ละคน + เรื่องที่ผิดเกณฑ์ (เฉพาะฝั่งที่ดูได้)
//   PATCH  { id, rule } ตั้งเกณฑ์ของคนนี้ · rule = null = กลับไปใช้ค่าตั้งต้นตามบทบาท (เฉพาะ Owner ที่จัดการฝั่งนั้นได้)

export const maxDuration = 60;

export async function GET(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์ดูเกณฑ์ทำงาน", "read");
  if ("res" in r) return r.res;
  const see = r.me.owner!.see;
  const roles: WorkRole[] = [...(see.mc ? ["mc" as const] : []), ...(see.admin ? ["admin" as const] : [])];
  const params = new URL(request.url).searchParams;
  // ?id=&month= → การ์ด "เกณฑ์การทำงานของฉัน" ของคนนี้ แบบที่น้องเห็นในตารางของฉัน (ปุ่ม "ดูแบบที่น้องเห็น")
  if (params.has("id")) {
    const id = Number(params.get("id"));
    try {
      const cur = Number.isInteger(id) && id > 0 ? await workRuleOf(id) : null;
      if (!cur || !roles.includes(cur.role)) return fail("ไม่พบรายชื่อนี้ หรือบัญชีนี้ไม่มีสิทธิ์ดูฝั่งนี้", 404);
      return ok({ work: await myWork(cur.role, id, monthRange(params.get("month")).key) });
    } catch (err) {
      return fail((err as Error).message, 500);
    }
  }
  try {
    const report = await workReport(roles);
    return ok({ report, canEdit: r.scope.edit, defaults: DEFAULT_RULE });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function PATCH(request: Request) {
  const r = await requireOwner("บัญชีนี้ตั้งเกณฑ์ทำงานไม่ได้");
  if ("res" in r) return r.res;
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; rule?: unknown };
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่รู้จักรายชื่อนี้");
  const clean = cleanRule(body.rule ?? null);
  if ("error" in clean) return fail(clean.error);
  try {
    const cur = await workRuleOf(id);
    if (!cur) return fail("ตั้งเกณฑ์ได้เฉพาะ Mc / Admin", 404);
    if (!r.scope.edit[cur.role]) return fail(`บัญชีนี้ไม่มีสิทธิ์จัดการฝั่ง ${cur.role === "mc" ? "Mc" : "Admin"}`, 403);
    if (!cur.salaried) return fail("ตั้งเกณฑ์ได้เฉพาะพนักงานประจำ (ติ๊ก \"พนักงานประจำ\" ที่หน้าพนักงานก่อน)");
    // เก็บทุกช่อง (ค่าที่ตั้งไว้ไม่ขยับตามค่าตั้งต้นที่อาจเปลี่ยนทีหลัง) · null = ใช้ค่าตั้งต้น
    const value = body.rule === null ? null : { ...DEFAULT_RULE[cur.role], ...clean.rule };
    const db = createAdminClient();
    const { error } = await db.from("staff").update({ work_rule: value }).eq("id", id);
    if (error) return fail(/work_rule/.test(error.message) ? WORK_RULE_SQL : error.message, 500);
    const who = cur.role === "mc" ? `Mc ${cur.name}` : cur.name;
    const after = value ? ruleText({ ...DEFAULT_RULE[cur.role], ...value }) : `ค่าตั้งต้น (${ruleText(DEFAULT_RULE[cur.role])})`;
    const { error: logErr } = await db.from("booking_logs").insert({
      email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "", result: "สำเร็จ", slot_table: "staff", slot_id: id,
      action: `ตั้งเกณฑ์ทำงาน ${who}: ${ruleText(cur.rule)} → ${after}`,
    });
    if (logErr) console.error("work-rules: บันทึกประวัติไม่สำเร็จ", logErr.message);
    return ok({ message: `บันทึกเกณฑ์ของ ${who} แล้ว` });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
