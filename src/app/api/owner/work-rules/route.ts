import { fail, monthRange, ok, requireMe, requireOwner } from "@/lib/api";
import { createAdminClient } from "@/lib/supabase/server";
import { monthKey, monthLabel } from "@/lib/format";
import { DEFAULT_RULE, cleanRule, isCustomRule, ruleOf, ruleText, withLateMonth, type WorkRole } from "@/lib/work-rules";
import { WORK_RULE_SQL, myWork, teamWork, workReport, workRuleOf } from "@/lib/work-rules-db";

// เกณฑ์ทำงานของ Mc / Admin ประจำ (การ์ดในหน้าแรกของเจ้าของ + เมนู "เกณฑ์ทำงาน" ของทีมอื่นที่ติ๊กสิทธิ์ เช่น HR)
//   GET    รายงาน เดือนนี้ + เดือนหน้า: ชั่วโมง / slot ต่อเดือนของแต่ละคน + เรื่องที่ผิดเกณฑ์ (เฉพาะฝั่งที่ดูได้ · HR = ทั้งสองฝั่ง ดูอย่างเดียว)
//          ?team=1&month= ปฏิทินวันทำงาน / วันหยุดของทุกคนในเดือนนั้น · ?id=&month= การ์ดของคนเดียว
//   PATCH  { id, rule } ตั้งเกณฑ์ของคนนี้ · rule = null = กลับไปใช้ค่าตั้งต้นตามบทบาท (เฉพาะ Owner ที่จัดการฝั่งนั้นได้)
//          { id, lateMonth, lateDays } ปรับวันเลิกดึกของเดือนนั้น (เคสบายเคส) · lateDays = null = กลับเป็นปกติ

export const maxDuration = 60;

const NO_VIEW = "บัญชีนี้ไม่มีสิทธิ์ดูเกณฑ์ทำงาน";

/** ใครดูได้ฝั่งไหน: Owner = ฝั่งที่ดูได้ (แก้ได้เฉพาะฝั่งที่จัดการได้) · ทีมอื่นที่ติ๊ก "ดูเกณฑ์ทำงาน" (HR) = ทั้งสองฝั่ง แก้ไม่ได้ */
async function viewer() {
  const m = await requireMe();
  if ("res" in m) return m;
  if (m.me.workRules) {
    const o = m.me.owner;
    return { roles: ["mc", "admin"] as WorkRole[], canEdit: { mc: !!o?.mc, admin: !!o?.admin } };
  }
  const r = await requireOwner(NO_VIEW, "read");
  if ("res" in r) return r;
  const see = r.me.owner!.see;
  return { roles: [...(see.mc ? ["mc" as const] : []), ...(see.admin ? ["admin" as const] : [])] as WorkRole[], canEdit: r.scope.edit };
}

export async function GET(request: Request) {
  const v = await viewer();
  if ("res" in v) return v.res;
  const { roles, canEdit } = v;
  const params = new URL(request.url).searchParams;
  // ?team=1&month= → ปฏิทินวันทำงาน / วันหยุดของพนักงานประจำทุกคนที่ดูได้ (เมนู "เกณฑ์ทำงาน" ของ HR)
  if (params.has("team")) {
    try {
      return ok({ team: await teamWork(roles, monthRange(params.get("month")).key) });
    } catch (err) {
      return fail((err as Error).message, 500);
    }
  }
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
    return ok({ report, canEdit, defaults: DEFAULT_RULE });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function PATCH(request: Request) {
  const r = await requireOwner("บัญชีนี้ตั้งเกณฑ์ทำงานไม่ได้");
  if ("res" in r) return r.res;
  const body = (await request.json().catch(() => ({}))) as { id?: unknown; rule?: unknown; lateMonth?: unknown; lateDays?: unknown };
  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่รู้จักรายชื่อนี้");
  // { id, lateMonth, lateDays } = ปรับวันเลิกดึกของเดือนนั้นของคนนี้ (เคสบายเคส) · lateDays = null = กลับเป็นปกติ
  const lateMode = body.lateMonth !== undefined;
  const lateMonth = String(body.lateMonth ?? "");
  const lateTotal = body.lateDays === null || body.lateDays === undefined ? null : Number(body.lateDays);
  if (lateMode && (!/^\d{4}-\d{2}$/.test(lateMonth) || (lateTotal !== null && (!Number.isInteger(lateTotal) || lateTotal < 0 || lateTotal > 31)))) {
    return fail("ใส่จำนวนวันเลิกดึก 0–31 วัน");
  }
  const clean = cleanRule(lateMode ? null : body.rule ?? null);
  if ("error" in clean) return fail(clean.error);
  try {
    const cur = await workRuleOf(id);
    if (!cur) return fail("ตั้งเกณฑ์ได้เฉพาะ Mc / Admin", 404);
    if (!r.scope.edit[cur.role]) return fail(`บัญชีนี้ไม่มีสิทธิ์จัดการฝั่ง ${cur.role === "mc" ? "Mc" : "Admin"}`, 403);
    if (!cur.salaried) return fail("ตั้งเกณฑ์ได้เฉพาะพนักงานประจำ (ติ๊ก \"พนักงานประจำ\" ที่หน้าพนักงานก่อน)");
    const who = cur.role === "mc" ? `Mc ${cur.name}` : cur.name;
    let value: Record<string, unknown> | null;
    let action: string, message: string;
    if (lateMode) {
      if (cur.rule.lateDays === null) return fail(`${who} ยังไม่มีเกณฑ์เลิกดึก (ตั้งที่ "ตั้งเกณฑ์" ก่อน)`);
      // เก็บเฉพาะเดือนตั้งแต่ 2 เดือนก่อน (ล้างของเก่า)
      value = withLateMonth(cur.raw, cur.rule, lateMonth, lateTotal, monthKey(-2));
      const total = lateTotal ?? cur.rule.lateDays;
      action = `ปรับเลิกดึก ${who} ${monthLabel(lateMonth)}: ${total} วัน (ปกติ ${cur.rule.lateDays} วัน)`;
      message = `${who} เลิกดึก ${monthLabel(lateMonth)} ${total} วัน${total === cur.rule.lateDays ? " (ปกติ)" : ""}`;
    } else {
      // เก็บทุกช่อง (ค่าที่ตั้งไว้ไม่ขยับตามค่าตั้งต้นที่อาจเปลี่ยนทีหลัง) · null = ใช้ค่าตั้งต้น
      //   วันเลิกดึกที่ปรับรายเดือนไว้ (เคสบายเคส) เก็บไว้ตามเดิม
      const extra = Object.keys(cur.rule.lateExtra).length ? { lateExtra: cur.rule.lateExtra } : null;
      value = body.rule === null ? extra : { ...DEFAULT_RULE[cur.role], ...clean.rule, ...extra };
      const after = isCustomRule(value) ? ruleText(ruleOf(cur.role, value)) : `ค่าตั้งต้น (${ruleText(DEFAULT_RULE[cur.role])})`;
      action = `ตั้งเกณฑ์ทำงาน ${who}: ${ruleText(cur.rule)} → ${after}`;
      message = `บันทึกเกณฑ์ของ ${who} แล้ว`;
    }
    const db = createAdminClient();
    const { error } = await db.from("staff").update({ work_rule: value }).eq("id", id);
    if (error) return fail(/work_rule/.test(error.message) ? WORK_RULE_SQL : error.message, 500);
    const { error: logErr } = await db.from("booking_logs").insert({
      email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "", result: "สำเร็จ", slot_table: "staff", slot_id: id, action,
    });
    if (logErr) console.error("work-rules: บันทึกประวัติไม่สำเร็จ", logErr.message);
    return ok({ message });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
