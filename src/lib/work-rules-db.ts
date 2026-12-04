import "server-only";
import { bkkToday, fetchAll } from "@/lib/data";
import { monthKey } from "@/lib/format";
import { notifyMany, ownerEmails, type Note } from "@/lib/notifications";
import { nameKey, roomTabTitle } from "@/lib/room-sheet";
import { roomSheetId } from "@/lib/room-sheet-sync";
import { sheetsApi } from "@/lib/sheet";
import { isTestAccount } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";
import {
  ISSUE_LABEL, OVERLOAD_KINDS, assignWorkIssues, campaignDays, checkWork, leaveFromGrid, ruleOf, ruleText, workRange,
  type MyWork, type WorkPerson, type WorkPersonRow, type WorkReport, type WorkRole, type WorkRule, type WorkSlot,
} from "@/lib/work-rules";

// เกณฑ์ทำงานของ Mc / Admin ประจำ: โหลดคิว + วันแคมเปญ + วันลา แล้วตรวจด้วย src/lib/work-rules.ts
//   ใช้ 3 ที่ (ผู้ใช้เลือก 2026-12-04): การ์ดหน้าแรก (/api/owner/work-rules) · ตอนใส่คนใน slot (/api/owner/slots check)
//   · กระดิ่งแจ้งเตือน Owner (cron notify ชั่วโมงละครั้ง)
//   เกณฑ์ต่อคน = staff.work_rule (SQL 20261208000000_work_rule · ยังไม่รัน = ใช้ค่าตั้งต้นตามบทบาท)

type Db = ReturnType<typeof createAdminClient>;

/** พนักงานประจำ (ไม่รวมบัญชีทดสอบ) + เกณฑ์ของแต่ละคน · ruleReady = รัน SQL แล้ว (มีคอลัมน์ work_rule) */
async function salaried(db: Db, roles: WorkRole[], ids?: number[]) {
  type Row = { id: number; name: string; role: WorkRole; work_rule?: unknown };
  const query = (cols: string) => {
    let q = db.from("staff").select(cols).eq("is_salaried", true).in("role", roles);
    if (ids) q = q.in("id", ids);
    return q.order("id").overrideTypes<Row[], { merge: false }>();
  };
  let res = await query("id, name, role, work_rule");
  const ruleReady = !(res.error && /work_rule/.test(res.error.message));
  if (!ruleReady) res = await query("id, name, role");
  if (res.error) throw new Error(res.error.message);
  const people: WorkPersonRow[] = (res.data ?? []).filter((p) => !isTestAccount(p.name)).map((p) => ({
    id: Number(p.id), name: String(p.name), role: p.role, rule: ruleOf(p.role, p.work_rule ?? null), custom: p.work_rule != null,
  }));
  return { people, ruleReady };
}

/** คิวที่นับของคนเหล่านี้ (ไม่ยกเลิก · ไม่ติ๊กไม่นับ) ทั้งฝั่ง Mc (ทุกแท็บ) และ Admin */
async function workSlots(db: Db, people: WorkPerson[], range: { from: string; to: string }): Promise<WorkSlot[]> {
  type Row = { pid: number; live_date: string; starts_at: string; ends_at: string; confirmed: boolean | null };
  const out: WorkSlot[] = [];
  for (const role of ["mc", "admin"] as const) {
    const ids = people.filter((p) => p.role === role).map((p) => p.id);
    if (!ids.length) continue;
    const col = role === "mc" ? "mc_id" : "admin_id";
    const rows = await fetchAll<Row>((a, b) => db.from(role === "mc" ? "mc_slots" : "admin_slots")
      .select(`pid:${col}, live_date, starts_at, ends_at, confirmed`).in(col, ids).eq("is_cancelled", false)
      .gte("live_date", range.from).lte("live_date", range.to).order("id").range(a, b) as never);
    for (const r of rows) {
      if (r.confirmed === false) continue;
      out.push({ pid: Number(r.pid), date: r.live_date, hours: (Date.parse(r.ends_at) - Date.parse(r.starts_at)) / 3600_000 });
    }
  }
  return out;
}

/** วันแคมเปญในช่วงนี้: ป้ายวันจากชีตของทีม (live_day_tags · ยังไม่รัน SQL = ข้าม) + ชื่อแคมเปญที่ตั้งใน slot */
async function loadCampaign(db: Db, range: { from: string; to: string }) {
  const [tags, slots] = await Promise.all([
    db.from("live_day_tags").select("day, kind, label").gte("day", range.from).lte("day", range.to).limit(2000),
    fetchAll<{ live_date: string; campaign: string | null }>((a, b) => db.from("mc_slots").select("live_date, campaign")
      .eq("is_cancelled", false).not("campaign", "is", null).gte("live_date", range.from).lte("live_date", range.to).order("id").range(a, b) as never),
  ]);
  return campaignDays(tags.error ? [] : tags.data ?? [], slots.map((s) => ({ date: s.live_date, campaign: s.campaign })));
}

// ---------- วันลาจากชีตห้องไลฟ์ (อ่านทีละเดือน เก็บไว้ 10 นาที) ----------

const LEAVE_TTL = 10 * 60_000;
const leaveCache = new Map<string, { at: number; data: Map<string, Map<string, string>> }>();

/** วันลาของเดือนเหล่านี้: ชื่อ (nameKey) -> วัน -> ข้อความ · error = อ่านชีตไม่ได้ (ยังตรวจอย่างอื่นได้ แค่ไม่หักลาป่วย) */
async function leaveOf(months: string[]) {
  const data = new Map<string, Map<string, string>>();
  let error: string | null = null;
  const need = months.filter((m) => (leaveCache.get(m)?.at ?? 0) + LEAVE_TTL < Date.now());
  if (need.length) {
    const sheet = await roomSheetId();
    if ("skipped" in sheet) error = sheet.skipped;
    else {
      const api = sheetsApi();
      for (const m of need) {
        try {
          const res = await api.spreadsheets.values.get({ spreadsheetId: sheet.id, range: `'${roomTabTitle(m)}'!A1:AC2000` });
          leaveCache.set(m, { at: Date.now(), data: leaveFromGrid((res.data.values ?? []) as string[][], m) });
        } catch (err) {
          const msg = String((err as Error)?.message ?? err);
          // ยังไม่มีแท็บของเดือนนี้ = ยังไม่มีวันลา
          if (/Unable to parse range/i.test(msg)) leaveCache.set(m, { at: Date.now(), data: new Map() });
          else error = `อ่านวันลาจากชีตห้องไลฟ์ไม่ได้: ${msg.slice(0, 160)}`;
        }
      }
    }
  }
  for (const m of months) {
    for (const [name, days] of leaveCache.get(m)?.data ?? []) {
      const cur = data.get(name) ?? new Map<string, string>();
      data.set(name, cur);
      for (const [d, t] of days) cur.set(d, t);
    }
  }
  return { data, error };
}

// ---------- รายงาน (การ์ดหน้าแรก) ----------

/** ตรวจพนักงานประจำของบทบาทเหล่านี้ เดือนนี้ + เดือนหน้า */
export async function workReport(roles: WorkRole[], today = bkkToday()): Promise<WorkReport> {
  const db = createAdminClient();
  const months = [today.slice(0, 7), monthKey(1, today.slice(0, 7))];
  const range = workRange(months);
  const { people, ruleReady } = await salaried(db, roles);
  if (!people.length) return { today, months, ruleReady, leaveError: null, people: [], issues: [] };
  // วันลาใช้เฉพาะเป้าชั่วโมง (หักลาป่วย) — ไม่มีใครมีเป้า = ไม่ต้องอ่านชีต
  const needLeave = people.some((p) => p.rule.monthTarget && p.rule.monthHours !== null);
  const [slots, campaign, leaveRes] = await Promise.all([
    workSlots(db, people, range), loadCampaign(db, range),
    needLeave ? leaveOf(months).catch((err) => ({ data: new Map<string, Map<string, string>>(), error: String((err as Error)?.message ?? err) }))
      : Promise.resolve({ data: new Map<string, Map<string, string>>(), error: null }),
  ]);
  const leave = new Map<number, Map<string, string>>();
  for (const p of people) {
    const m = leaveRes.data.get(nameKey(p.name));
    if (m) leave.set(p.id, m);
  }
  const { issues, usage } = checkWork({ people, slots, months, campaign, leave, range });
  return {
    today, months, ruleReady, leaveError: leaveRes.error,
    people: people.map((p) => ({
      ...p, months: usage.get(p.id) ?? [],
      leave: [...(leave.get(p.id) ?? [])].filter(([d]) => months.some((m) => d.startsWith(`${m}-`))).sort().map(([date, text]) => ({ date, text })),
    })),
    issues: issues.map((x) => ({ ...x, past: x.to < today })),
  };
}

/** ตอน Owner ใส่คนใน slot: เรื่องที่จะผิดเกณฑ์ใหม่ (คนนี้ไม่ใช่พนักงานประจำ = ไม่มี) */
export async function workAssignWarnings(role: WorkRole, pid: number, target: { date: string; hours: number }) {
  const db = createAdminClient();
  const { people } = await salaried(db, [role], [pid]);
  if (!people.length) return [];
  const months = [target.date.slice(0, 7)];
  const range = workRange(months);
  const [slots, campaign] = await Promise.all([workSlots(db, people, range), loadCampaign(db, range)]);
  return assignWorkIssues({ people, slots, months, campaign, range }, { pid, ...target })
    .map((x) => `เกณฑ์${role === "mc" ? " Mc" : " Admin"} ประจำ: ${x.text}`);
}

// ---------- ของพนักงานประจำเอง (ตารางของฉัน + ตอนจองคิว) ----------

/** การ์ดเกณฑ์ทำงานของตัวเอง เดือนที่เลือก · ไม่ใช่พนักงานประจำ = null */
export async function myWork(role: WorkRole, pid: number, month: string, today = bkkToday()): Promise<MyWork | null> {
  const db = createAdminClient();
  const { people } = await salaried(db, [role], [pid]);
  const p = people[0];
  if (!p) return null;
  const range = workRange([month]);
  // วันลาใช้หักเป้าชั่วโมง + บอกวันหยุดในปฏิทินของการ์ด · อ่านชีตไม่ได้ = ยังแสดงอย่างอื่นได้
  const [slots, campaign, leaveRes] = await Promise.all([
    workSlots(db, people, range), loadCampaign(db, range),
    leaveOf([month]).catch((err) => ({ data: new Map<string, Map<string, string>>(), error: String((err as Error)?.message ?? err) })),
  ]);
  const leave = leaveRes.data.get(nameKey(p.name)) ?? new Map<string, string>();
  const { issues, usage } = checkWork({ people, slots, months: [month], campaign, leave: new Map([[p.id, leave]]), range });
  const days = new Map<string, { date: string; hours: number; slots: number }>();
  for (const s of slots) {
    const d = days.get(s.date) ?? { date: s.date, hours: 0, slots: 0 };
    d.hours += s.hours;
    d.slots++;
    days.set(s.date, d);
  }
  return {
    today, month, role, rule: p.rule, usage: usage.get(p.id)?.[0] ?? null,
    days: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
    leave: [...leave].filter(([d]) => d.startsWith(`${month}-`)).sort().map(([date, text]) => ({ date, text })),
    campaign: [...campaign].filter(([d]) => d >= range.from && d <= range.to).sort().map(([date, name]) => ({ date, name })),
    issues: issues.map((x) => ({ ...x, past: x.to < today })),
    leaveError: leaveRes.error,
  };
}

/**
 * ตอนพนักงานประจำจองคิวเอง: จองคิวเหล่านี้แล้วจะผิดเกณฑ์เรื่องไหน (เตือน ไม่ห้ามจอง) · ไม่ใช่พนักงานประจำ = []
 *   targets = วัน + ชั่วโมงของคิวที่เลือก
 */
export async function myBookWarnings(role: WorkRole, pid: number, targets: { date: string; hours: number }[]) {
  if (!targets.length) return [];
  const db = createAdminClient();
  const { people } = await salaried(db, [role], [pid]);
  if (!people.length) return [];
  const months = [...new Set(targets.map((t) => t.date.slice(0, 7)))].sort();
  const range = workRange(months);
  const [slots, campaign] = await Promise.all([workSlots(db, people, range), loadCampaign(db, range)]);
  return assignWorkIssues({ people, slots, months, campaign, range }, targets.map((t) => ({ pid, ...t }))).map((x) => x.text);
}

/** เกณฑ์ที่ตั้งไว้ของคนนี้ (ไว้บันทึกประวัติตอนแก้) */
export async function workRuleOf(id: number): Promise<{ role: WorkRole; name: string; salaried: boolean; rule: WorkRule; raw: unknown } | null> {
  const { data, error } = await createAdminClient().from("staff").select("role, name, is_salaried, work_rule").eq("id", id).maybeSingle();
  if (error) throw new Error(/work_rule/.test(error.message) ? WORK_RULE_SQL : error.message);
  if (!data || (data.role !== "mc" && data.role !== "admin")) return null;
  return { role: data.role, name: data.name, salaried: !!data.is_salaried, rule: ruleOf(data.role, data.work_rule), raw: data.work_rule };
}
export const WORK_RULE_SQL = "ต้องรัน SQL 20261208000000_work_rule ใน Supabase ก่อน ถึงจะตั้งเกณฑ์ต่อคนได้";

// ---------- แจ้งเตือน ----------

/** แจ้ง Owner ตั้งแต่กี่โมงถึงกี่โมง (เวลาไทย) */
const ALERT_HOURS = [9, 21] as const;

/**
 * กระดิ่ง + เด้ง: เรื่องที่ยังไม่ผ่านไป → Owner ฝั่งนั้น (Mc ประจำ → Owner ฝั่ง Mc · Admin ประจำ → Owner ฝั่ง Admin)
 *   ขาดเป้าชั่วโมง = เฉพาะเดือนนี้ (เดือนหน้ายังจัดคิวไม่เสร็จ แจ้งไปก็ยังไม่ครบ)
 *   dedupe = เรื่อง + ข้อความ: เรื่องเดิมไม่แจ้งซ้ำ ตัวเลขเปลี่ยน (เช่น ชั่วโมงเพิ่ม) = แจ้งใหม่ · หลายเรื่องในรอบเดียว = เด้งข้อความเดียว
 */
export async function sendWorkAlerts(now = Date.now(), dryRun = false) {
  const hour = new Date(now + 7 * 3600_000).getUTCHours();
  if (hour < ALERT_HOURS[0] || hour > ALERT_HOURS[1]) return { sent: 0, items: [] as (Note & { email: string })[] };
  const today = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
  const report = await workReport(["mc", "admin"], today);
  if (!report.issues.length) return { sent: 0, items: [] };
  const owners = { mc: await ownerEmails("mc"), admin: await ownerEmails("admin") };
  // อีเมลของพนักงานประจำเอง: แจ้งเรื่องที่เกินเกณฑ์ (ไม่แจ้ง "ขาดเป้า") — ผู้ใช้ขอ 2026-12-04 · ใช้คำว่า "เกณฑ์" ไม่ใช่ "สุขภาพ"
  const { data: staffRows } = await createAdminClient().from("staff").select("id, email").in("id", report.people.map((p) => p.id));
  const selfEmail = new Map((staffRows ?? []).filter((s) => s.email).map((s) => [Number(s.id), String(s.email).trim().toLowerCase()]));
  const items: (Note & { email: string })[] = [];
  for (const x of report.issues) {
    if (x.past || (x.kind === "month_under" && !x.from.startsWith(today.slice(0, 7)))) continue;
    const p = report.people.find((y) => y.id === x.pid);
    if (!p) continue;
    const who = p.role === "mc" ? `Mc ${p.name}` : p.name;
    for (const email of owners[p.role]) {
      items.push({
        email, kind: "work", page: "home", dedupe: `work:${x.key}:${x.text}`,
        title: `${ISSUE_LABEL[x.kind]}: ${who}`, body: `${x.text}\nเกณฑ์ ${ruleText(p.rule)}`,
      });
    }
    const self = selfEmail.get(p.id);
    if (self && OVERLOAD_KINDS.includes(x.kind) && !owners[p.role].includes(self)) {
      items.push({
        // กดแล้วเปิดหน้าแรกของน้อง (มีการ์ดเกณฑ์การทำงานของฉัน)
        email: self, kind: "work", page: "me", dedupe: `workself:${x.key}:${x.text}`,
        title: `เกินเกณฑ์การทำงานของคุณ: ${ISSUE_LABEL[x.kind]}`,
        body: `${x.text}\nเกณฑ์ของคุณ ${ruleText(p.rule)}\nถ้าคิวนี้ไม่ได้ตั้งใจ แจ้งทีมงานได้เลย`,
      });
    }
  }
  if (dryRun) return { sent: 0, items };
  return { sent: await notifyMany(items, { group: "เกณฑ์ทำงานพนักงานประจำ" }), items: [] };
}
