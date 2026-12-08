import { after } from "next/server";
import { canTable, fail, ok, requireOwner as requireOwnerScope, type Access } from "@/lib/api";
import { bookingLimits, getSettings } from "@/lib/data";
import { isShopeePlatform, platformLabel, platformRaw } from "@/lib/platform";
import { assignWarnings } from "@/lib/staff-check";
import { addDays } from "@/lib/window";
import { notifyNewSlots, notifySlotChanges } from "@/lib/notifications";
import { deleteSheetRows } from "@/lib/sheet-sync";
import { groupOfPlatform, groupOfTab, outsideGroup, type SlotGroup } from "@/lib/slot-scope";
import { processSyncJobs } from "@/lib/sync";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me } from "@/lib/types";
import { workAssignWarnings } from "@/lib/work-rules-db";

// จัดการ slot สำหรับเจ้าของ (แทนการพิมพ์ในแท็บ "ลงตาราง Deal Mc" / "ลงตาราง Admin เสริม" / "ลงตาราง MC Shopee")
//   GET    ?date=YYYY-MM-DD  slot ทั้งหมดของวันนั้น (จับคู่ Mc + Admin) + รายชื่อคน + แพลตฟอร์มที่เคยใช้
//   POST   สร้าง slot หลายวัน x หลายช่วงเวลา (ข้ามที่มีอยู่แล้ว · ช่อง Shopee = แท็บ MC Shopee มีแต่ฝั่ง Mc)
//   PATCH  แก้ slot เดียว: คน / สถานะ / เปิดรับ Admin เสริม
//   DELETE ลบ slot ที่ยังไม่มีคน
// ทุกคำสั่งทำได้เฉพาะฝั่งที่ Owner คนนี้มีสิทธิ์ (Mc / Admin)

type Table = "mc_slots" | "admin_slots";
const EXTRA = "Admin เสริม";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_CREATE = 500;

const requireOwner = (access: Access = "write") => requireOwnerScope("บัญชีนี้ไม่มีสิทธิ์จัดการ slot", access);
const noScope = (table: Table) => fail(`บัญชีนี้ไม่มีสิทธิ์จัดการฝั่ง ${table === "mc_slots" ? "Mc" : "Admin"}`, 403);

const hm = (t: string) => t.slice(0, 5);

async function log(me: Me, action: string, table: Table, ids: number[], result: string) {
  if (!ids.length) return;
  await createAdminClient().from("booking_logs").insert(ids.map((id) => ({
    email: me.email, role: "Owner", name: me.owner?.name ?? "", action, slot_table: table, slot_id: id, result,
  })));
}

async function queueCalendar(jobs: { slot_table: Table; slot_id: number }[]) {
  if (!jobs.length) return;
  await createAdminClient().from("calendar_jobs").insert(jobs);
}

/** slot นี้อยู่นอกแพลตฟอร์มที่ Owner ดูแลไหม (ข้อความปฏิเสธ / "" = จัดการได้) — Admin มีแต่คิว TikTok */
async function outsideSlot(platform: SlotGroup | null, table: Table, id: number, what = "แก้") {
  if (!platform) return "";
  if (table === "admin_slots") return outsideGroup(platform, "tiktok", what);
  const { data } = await createAdminClient().from("mc_slots").select("sheet_tab").eq("id", id).maybeSingle();
  return data ? outsideGroup(platform, groupOfTab(data.sheet_tab), what) : "";
}

// หลังตอบผู้ใช้: ลงปฏิทิน + เขียนชีต (DB trigger จดงานเขียนชีตไว้ให้แล้ว)
const syncLater = () => after(() => processSyncJobs().then(() => undefined));

// ---------- GET ----------

export async function GET(request: Request) {
  // ดูได้อย่างเดียวก็เปิดดู slot ได้ (แก้ / เพิ่ม / ลบ = ต้องจัดการได้)
  const r = await requireOwner("read");
  if ("res" in r) return r.res;
  const date = new URL(request.url).searchParams.get("date") ?? "";
  if (!DATE_RE.test(date)) return fail("วันที่ไม่ถูกต้อง");

  const db = createAdminClient();
  const cols = "id, platform, start_time, end_time, starts_at, ends_at, confirmed, status, is_cancelled, calendar_event_id";
  const since = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10);
  // Owner ที่ดูแลแพลตฟอร์มเดียว (staff.owner_platform): เห็นเฉพาะคิวกลุ่มนั้น (Shopee = แท็บ MC Shopee · TikTok = Deal Mc + Admin)
  const only = r.scope.platform;
  const tabs = only === "shopee" ? ["shopee"] : only === "tiktok" ? ["mc"] : ["mc", "shopee"];
  const [mc, admin, staff, recent] = await Promise.all([
    db.from("mc_slots").select(`${cols}, mc_id, person:staff!mc_id(name)`).eq("live_date", date).in("sheet_tab", tabs).order("starts_at"),
    only === "shopee" ? { data: [], error: null }
      : db.from("admin_slots").select(`${cols}, admin_id, remark, needs_extra_admin, person:staff!admin_id(name)`).eq("live_date", date).order("starts_at"),
    db.from("staff").select("id, role, name, email, is_extra_admin").in("role", ["mc", "admin"]).order("name"),
    db.from("mc_slots").select("platform").gte("live_date", since).in("sheet_tab", tabs).limit(5000),
  ]);
  for (const x of [mc, admin, staff, recent]) if (x.error) return fail(x.error.message, 500);

  type Row = {
    id: number; platform: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    confirmed: boolean | null; status: string; is_cancelled: boolean; calendar_event_id: string | null;
    person: { name: string } | null;
  };
  const side = (x: Row, personId: number | null) => ({
    id: x.id, personId, name: x.person?.name ?? "", status: x.status, cancelled: x.is_cancelled,
    confirmed: x.confirmed, onCalendar: !!x.calendar_event_id,
  });

  // จับคู่ Mc + Admin ของ slot เดียวกันด้วย platform + เวลาเริ่ม + เวลาจบ
  const rows = new Map<string, {
    key: string; platform: string; start: string; end: string; startMs: number;
    mc: ReturnType<typeof side> | null;
    admin: (ReturnType<typeof side> & { extra: boolean }) | null;
  }>();
  const keyOf = (x: Row) => `${x.platform}|${Date.parse(x.starts_at)}|${Date.parse(x.ends_at)}`;
  const base = (x: Row) => ({
    key: keyOf(x), platform: x.platform, start: hm(x.start_time), end: hm(x.end_time), startMs: Date.parse(x.starts_at),
    mc: null, admin: null,
  });
  for (const x of (mc.data ?? []) as unknown as (Row & { mc_id: number | null })[]) {
    const k = keyOf(x);
    const row = rows.get(k) ?? base(x);
    if (!row.mc) row.mc = side(x, x.mc_id);
    rows.set(k, row);
  }
  for (const x of (admin.data ?? []) as unknown as (Row & { admin_id: number | null; needs_extra_admin: boolean })[]) {
    const k = keyOf(x);
    const row = rows.get(k) ?? base(x);
    if (!row.admin) row.admin = { ...side(x, x.admin_id), extra: x.needs_extra_admin };
    rows.set(k, row);
  }

  // ซ่อนฝั่งที่ไม่มีสิทธิ์ (slot ที่มีแต่ฝั่งนั้นไม่แสดงเลย)
  const { mc: canMc, admin: canAdmin } = r.scope;
  const visible = [...rows.values()]
    .map((x) => ({ ...x, mc: canMc ? x.mc : null, admin: canAdmin ? x.admin : null }))
    .filter((x) => x.mc || x.admin);

  const platforms = [...new Set((recent.data ?? []).map((p) => p.platform).filter(Boolean))].sort();
  return ok({
    date,
    // เรียงแพลตฟอร์มก่อน แล้วค่อยเวลา (เหมือนในชีต)
    slots: visible.sort((a, b) => a.platform.localeCompare(b.platform) || a.startMs - b.startMs),
    staff: {
      mc: canMc ? (staff.data ?? []).filter((s) => s.role === "mc").map((s) => ({ id: s.id, name: s.name, hasEmail: !!s.email })) : [],
      admin: canAdmin
        ? (staff.data ?? []).filter((s) => s.role === "admin").map((s) => ({ id: s.id, name: s.name, hasEmail: !!s.email, extra: s.is_extra_admin }))
        : [],
    },
    platforms,
  });
}

// ---------- POST: สร้าง slot ----------

export async function POST(request: Request) {
  const r = await requireOwner();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  // พิมพ์ชื่อที่แสดง (เช่น GLORY VITAL) = บันทึกเป็นชื่อในชีต (GLORY MALL)
  const platform = platformRaw(String(body?.platform ?? "").trim());
  const dates: string[] = Array.isArray(body?.dates) ? [...new Set<string>(body.dates.map(String))] : [];
  const times: { start: string; end: string }[] = Array.isArray(body?.times) ? body.times : [];
  const extraAdmin = !!body?.extraAdmin;

  if (!platform) return fail("กรุณาใส่แพลตฟอร์ม");
  const outside = outsideGroup(r.scope.platform, groupOfPlatform(platform), "สร้าง");
  if (outside) return fail(outside, 403);
  if (!dates.length || !dates.every((d) => DATE_RE.test(d))) return fail("กรุณาเลือกวันที่");
  if (!times.length || !times.every((t) => TIME_RE.test(t?.start) && TIME_RE.test(t?.end) && t.start !== t.end)) {
    return fail("ช่วงเวลาไม่ถูกต้อง (รูปแบบ HH:MM และเวลาเริ่มต้องไม่เท่ากับเวลาจบ)");
  }
  if (dates.length * times.length > MAX_CREATE) return fail(`สร้างได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);

  const db = createAdminClient();
  const k = (d: string, s: string, e: string) => `${d}|${hm(s)}|${hm(e)}`;
  const existing = async (table: Table) => {
    const { data, error } = await db.from(table).select("live_date, start_time, end_time")
      .eq("platform", platform).in("live_date", dates);
    if (error) throw error;
    return new Set((data ?? []).map((x) => k(x.live_date, x.start_time, x.end_time)));
  };
  const [haveMc, haveAdmin] = await Promise.all([existing("mc_slots"), existing("admin_slots")]);
  // ช่อง Shopee = คิวของหน้าจอง Shopee (ลงแท็บ "ลงตาราง MC Shopee") มีแต่ฝั่ง Mc ไม่สร้างแถว Admin
  const shopee = isShopeePlatform(platform);

  // สร้างเฉพาะฝั่งที่มีสิทธิ์ (Owner ที่มีสิทธิ์ทั้งคู่ได้ทั้ง Mc + Admin เหมือนเดิม)
  const wanted = dates.flatMap((d) => times.map((t) => ({ live_date: d, start_time: t.start, end_time: t.end })));
  const newMc = !r.scope.mc ? [] : wanted.filter((w) => !haveMc.has(k(w.live_date, w.start_time, w.end_time)))
    .map((w) => ({ ...w, platform, ...(shopee ? { sheet_tab: "shopee" } : {}) }));
  const newAdmin = !r.scope.admin || shopee ? [] : wanted.filter((w) => !haveAdmin.has(k(w.live_date, w.start_time, w.end_time)))
    .map((w) => ({ ...w, platform, remark: extraAdmin ? EXTRA : "" }));

  const insMc = newMc.length ? await db.from("mc_slots").insert(newMc).select("id") : { data: [], error: null };
  if (insMc.error) return fail(insMc.error.message, 500);
  const insAdmin = newAdmin.length ? await db.from("admin_slots").insert(newAdmin).select("id") : { data: [], error: null };
  if (insAdmin.error) return fail(insAdmin.error.message, 500);

  syncLater();
  after(async () => {
    await log(r.me, "สร้าง slot", "mc_slots", (insMc.data ?? []).map((x) => x.id), "สำเร็จ");
    await log(r.me, "สร้าง slot", "admin_slots", (insAdmin.data ?? []).map((x) => x.id), "สำเร็จ");
    // แจ้ง Mc / Admin เสริม ที่จอง slot ใหม่ได้
    await notifyNewSlots("mc", (insMc.data ?? []).map((x) => x.id), r.me.email);
    if (extraAdmin) await notifyNewSlots("admin", (insAdmin.data ?? []).map((x) => x.id), r.me.email);
  });
  const created = r.scope.mc ? newMc.length : newAdmin.length;
  return ok({ created, skipped: wanted.length - created, adminCreated: newAdmin.length });
}

/**
 * คำเตือนก่อนใส่คนนี้ใน slot นี้ (ไม่บล็อก): เวลาทับกับคิวอื่นของคนนั้น (ดูวันก่อน / วันถัดไปด้วย เผื่อ slot ข้ามเที่ยงคืน)
 *   + เกินโควต้าต่อวัน (bookingLimits ตัวเดียวกับหน้าจอง) เฉพาะ Mc และ Admin เสริม — Admin ประจำทำงานทั้งวันได้ จึงเช็กแค่เวลาทับ
 */
async function assignCheck(table: Table, id: number, pid: number) {
  const db = createAdminClient();
  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  const role = table === "mc_slots" ? "mc" : "admin";
  type Row = {
    id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    is_cancelled: boolean; confirmed: boolean | null; sheet_tab?: string;
  };
  const cols = `id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed${role === "mc" ? ", sheet_tab" : ""}`;
  const { data: s } = await db.from(table).select(cols).eq("id", id).maybeSingle<Row>();
  if (!s) return [];
  const [{ data: others }, { data: person }, settings] = await Promise.all([
    db.from(table).select(cols).eq(personCol, pid).neq("id", id)
      .gte("live_date", addDays(s.live_date, -1)).lte("live_date", addDays(s.live_date, 1)).overrideTypes<Row[], { merge: false }>(),
    db.from("staff").select("is_extra_admin, is_salaried").eq("id", pid).maybeSingle(),
    getSettings(db),
  ]);
  const span = (r: Row) => ({
    date: r.live_date, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at),
    label: `${platformLabel(r.platform)} ${hm(r.start_time)}–${hm(r.end_time)}`,
  });
  const active = (others ?? []).filter((r) => !r.is_cancelled && r.confirmed !== false);
  // เวลาทับ = ทุกคิว · โควต้าต่อวัน = เฉพาะคิวของหน้าเดียวกัน (TikTok / Shopee นับแยกกัน เหมือนตอนจอง)
  const tab = s.sheet_tab ?? "mc";
  const side = role === "admin" ? "admin" : tab === "shopee" ? "shopee" : "mc";
  const quota = role === "mc" || person?.is_extra_admin ? bookingLimits(settings, side) : null;
  const clash = assignWarnings(span(s), active.map(span), null);
  const daily = quota ? assignWarnings(span(s), active.filter((r) => (r.sheet_tab ?? "mc") === tab).map(span), quota).filter((w) => !w.startsWith("เวลาทับ")) : [];
  // พนักงานประจำ: เกณฑ์ทำงาน (ชั่วโมง / slot ต่อวัน ต่อเดือน · วันทำงานต่อสัปดาห์ · วันหยุดติดกัน) — ตรวจไม่ได้ = ไม่เตือน (ไม่บล็อกการใส่คน)
  // คิว Shopee ไม่นับเกณฑ์ (Mc ประจำมีแค่ทีม TikTok — ผู้ใช้ยืนยัน 2026-12-08)
  const work = person?.is_salaried && tab !== "shopee"
    ? await workAssignWarnings(role, pid, { date: s.live_date, hours: (Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 3600_000 }).catch((err) => {
      console.warn("ตรวจเกณฑ์ทำงานไม่สำเร็จ:", err);
      return [];
    })
    : [];
  return [...clash, ...daily, ...work];
}

// ---------- PATCH: แก้ slot ----------

export async function PATCH(request: Request) {
  const r = await requireOwner();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const table = body?.table as Table;
  const id = Number(body?.id);
  if ((table !== "mc_slots" && table !== "admin_slots") || !Number.isInteger(id)) return fail("ข้อมูล slot ไม่ถูกต้อง");
  if (!canTable(r.scope, table)) return noScope(table);
  const outside = await outsideSlot(r.scope.platform, table, id);
  if (outside) return fail(outside, 403);

  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  const role = table === "mc_slots" ? "mc" : "admin";

  // ตรวจก่อนใส่คน (ไม่บันทึก): เวลาทับกับคิวอื่นของคนนั้น / เกินโควต้าต่อวัน -> หน้าเว็บถามยืนยัน (ไม่บล็อก)
  if (body?.check === true) {
    const pid = Number(body?.personId);
    if (!Number.isInteger(pid) || pid < 1) return ok({ warnings: [] });
    return ok({ warnings: await assignCheck(table, id, pid) });
  }

  const changes: Record<string, unknown> = {};
  const what: string[] = [];

  if ("personId" in (body ?? {})) {
    const pid = body.personId === null || body.personId === "" ? null : Number(body.personId);
    if (pid !== null) {
      const { data: p } = await createAdminClient().from("staff").select("id").eq("id", pid).eq("role", role).maybeSingle();
      if (!p) return fail("ไม่พบรายชื่อนี้");
    }
    changes[personCol] = pid;
    changes.confirmed = pid === null ? null : true;
    what.push(pid === null ? "เอาคนออก" : "กำหนดคน");
  }
  if (typeof body?.status === "string") {
    changes.status = body.status.trim().slice(0, 100);
    what.push(`สถานะ "${changes.status}"`);
  }
  if (table === "admin_slots" && typeof body?.extraAdmin === "boolean") {
    // เปิดรับ = หมายเหตุต้องเป็น "Admin เสริม" พอดี (ฐานข้อมูลใช้เป็นธง) / ปิดรับ = เอาเฉพาะคำนั้นออก หมายเหตุอื่น (เช่น "เข้า 10:00") คงไว้
    const { data: cur } = await createAdminClient().from(table).select("remark").eq("id", id).maybeSingle();
    changes.remark = body.extraAdmin ? EXTRA : String(cur?.remark ?? "").replace(/^\s*Admin เสริม\s*/, "").trim();
    what.push(body.extraAdmin ? "เปิดรับ Admin เสริม" : "ปิดรับ Admin เสริม");
  }
  if (!what.length) return fail("ไม่มีอะไรเปลี่ยน");

  // ค่าก่อนแก้ (ใช้แจ้งเตือนคนที่ได้ / เสียคิว)
  const { data: before } = await createAdminClient().from(table).select(`${personCol}, is_cancelled`).eq("id", id).maybeSingle();
  const { error } = await createAdminClient().from(table).update(changes).eq("id", id);
  if (error) return fail(error.message, 500);

  // มีผลกับปฏิทินเมื่อเปลี่ยนคนหรือสถานะ (เช่น แคน = ลบ event)
  if (personCol in changes || "status" in changes) await queueCalendar([{ slot_table: table, slot_id: id }]);
  syncLater();
  after(async () => {
    await log(r.me, `แก้ slot: ${what.join(", ")}`, table, [id], "สำเร็จ");
    if (before && (personCol in changes || "status" in changes)) {
      const old = (before as Record<string, unknown>)[personCol] as number | null;
      await notifySlotChanges(table, [{
        id, oldPerson: old, newPerson: personCol in changes ? (changes[personCol] as number | null) : old, oldCancelled: !!before.is_cancelled,
      }], r.me.email);
    }
    // เพิ่งเปิดรับ Admin เสริม = slot ว่างให้ Admin เสริมรับคิว
    if (table === "admin_slots" && body?.extraAdmin === true) await notifyNewSlots("admin", [id], r.me.email);
  });
  return ok({ message: "บันทึกแล้ว" });
}

// ---------- DELETE: ลบ slot ที่ยังว่าง ----------

export async function DELETE(request: Request) {
  const r = await requireOwner();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  type SlotRow = { id: number; platform: string; live_date: string; start_time: string; end_time: string; sheet_tab?: string };
  const targets: { table: Table; id: number; row?: SlotRow }[] = [];
  if (Number.isInteger(body?.mcId)) targets.push({ table: "mc_slots", id: body.mcId });
  if (Number.isInteger(body?.adminId)) targets.push({ table: "admin_slots", id: body.adminId });
  if (!targets.length) return fail("ไม่ได้เลือก slot");
  const denied = targets.find((t) => !canTable(r.scope, t.table));
  if (denied) return noScope(denied.table);
  for (const t of targets) {
    const outside = await outsideSlot(r.scope.platform, t.table, t.id, "ลบ");
    if (outside) return fail(outside, 403);
  }

  const db = createAdminClient();
  // ลบได้เฉพาะ slot ที่ไม่มีคนและไม่มี event ในปฏิทินค้าง (ไม่งั้น event จะค้างในปฏิทิน)
  // เก็บแพลตฟอร์ม/วัน/เวลา (+ แท็บของ slot Mc) ไว้ใช้หาแถวในชีตหลังลบ (กันลบแถวคัดลอกที่รหัสซ้ำ)
  for (const t of targets) {
    const personCol = t.table === "mc_slots" ? "mc_id" : "admin_id";
    const { data, error } = await db.from(t.table)
      .select(`id, platform, live_date, start_time, end_time, ${personCol}, calendar_event_id${t.table === "mc_slots" ? ", sheet_tab" : ""}`).eq("id", t.id).maybeSingle();
    if (error) return fail(error.message, 500);
    const row = data as Record<string, unknown> | null;
    if (row && (row[personCol] || row.calendar_event_id)) {
      return fail("slot นี้มีคนอยู่ หรือยังมี event ในปฏิทิน ให้เอาคนออกก่อน แล้วรอ 1 นาทีค่อยลบ");
    }
    if (row) t.row = row as unknown as SlotRow;
  }
  for (const t of targets) {
    const { error } = await db.from(t.table).delete().eq("id", t.id);
    if (error) return fail(error.message, 500);
  }
  after(async () => {
    // ลบแถวของ slot นี้ในชีตด้วย
    for (const t of targets) {
      try { if (t.row) await deleteSheetRows(t.table, [t.row]); } catch (err) { console.warn("ลบแถวในชีตไม่สำเร็จ:", err); }
      await log(r.me, "ลบ slot", t.table, [t.id], "สำเร็จ");
    }
  });
  return ok({ message: "ลบ slot แล้ว" });
}
