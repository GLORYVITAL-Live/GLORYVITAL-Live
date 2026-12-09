import { after } from "next/server";
import { cleanAgency } from "@/lib/agency-budget";
import { platformLabel, platformRaw } from "@/lib/platform";
import { firstClash, ownerText, type PlanSpan } from "@/lib/plan-clash";
import { STUDIO_ROOMS, roomFull, usesRoom } from "@/lib/studio-rooms";
import { fail, monthRange, ok, requirePlanner } from "@/lib/api";
import { deleteCalendarEvent } from "@/lib/calendar";
import { canonicalCampaign } from "@/lib/campaign";
import { loanLiveIssues, sendLoanLiveAlerts } from "@/lib/loans-db";
import { notifyNewSlots, notifySlotChanges } from "@/lib/notifications";
import { deleteSheetRows } from "@/lib/sheet-sync";
import { groupOfPlatform, inGroup, outsideGroup, type SlotGroup } from "@/lib/slot-scope";
import { processSyncJobs } from "@/lib/sync";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me } from "@/lib/types";

// หน้า Plan Slot Live: แพลน slot ทั้งเดือน แล้วเขียนลงชีตทั้งแท็บ "ลงตาราง Deal Mc" และ "ลงตาราง Admin เสริม"
//   GET    ?month=YYYY-MM  slot ที่มีอยู่แล้วทั้งเดือน (จับคู่ Mc + Admin) + แพลตฟอร์ม / แคมเปญที่เคยใช้
//   POST   { create: [{ date, platform, start, end, campaign }], campaigns: [{ mcId, campaign }],
//            agencyCreate: [{ agency, date, platform, start, end, campaign? }], agencyDelete: [id], agencyAdjust: [{ agency, date, on }],
//            agencyCampaigns: [{ id, campaign }] }
//          สร้าง slot (ทั้งฝั่ง Mc + Admin ข้ามที่มีอยู่แล้ว) + แก้ Campaign ของ slot เดิม
//          + แพลนของ Agency (ตาราง agency_slots ไว้ดูภาพรวม / สรุปชั่วโมง ไม่เขียนลงชีต) + Campaign ของแพลน Shopee (agency_slots.campaign)
//          + สถานะ Adjusted รายวันของ Agency (ตาราง agency_adjusted)
//   DELETE { slots: [{ mcId?, adminId? }], release? }  ลบ slot ที่ยังว่าง (ไม่มีคน + ไม่มี event ในปฏิทิน)
//          release: true = ลบ slot ที่มีคนจองด้วย (ฝั่งที่ Owner มีสิทธิ์จัดการคน + ยังไม่เริ่มไลฟ์): ลบนัดในปฏิทิน -> ลบ slot + แถวในชีต -> แจ้งคนนั้น
// สิทธิ์: Owner ที่ติ๊ก "Plan Slot Live" เท่านั้น (เขียนได้ทั้งสองแท็บ)
// slot ของแท็บ "ลงตาราง MC Shopee" (mc_slots.sheet_tab = 'shopee') ไม่อยู่ในหน้านี้ — แพลน Shopee ยังเป็นแพลนในเว็บ (agency_slots)

export const maxDuration = 60;

type Table = "mc_slots" | "admin_slots";
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_CREATE = 1500;
const MAX_DELETE = 500;

const hm = (t: string) => t.slice(0, 5);
const keyOf = (x: { platform: string; live_date: string; start_time: string; end_time: string }) =>
  `${x.platform}|${x.live_date}|${hm(x.start_time)}|${hm(x.end_time)}`;
/** ยังไม่ได้รัน SQL 20261017000000_plan_slots (ไม่มีตาราง agency_slots) */
const noAgencyTable = (msg: string) => /agency_slots/.test(msg);
// ชื่อมาตรฐาน (10.1 -> 10.10, payday -> Pay Day ฯลฯ) ให้ทุก slot ใช้ชื่อเดียวกัน
const cleanCampaign = (v: unknown) => canonicalCampaign(v).slice(0, 100);

async function log(me: Me, action: string, table: Table, ids: number[]) {
  const db = createAdminClient();
  for (let i = 0; i < ids.length; i += 500) {
    await db.from("booking_logs").insert(ids.slice(i, i + 500).map((id) => ({
      email: me.email, role: "Owner", name: me.owner?.name ?? "", action, slot_table: table, slot_id: id, result: "สำเร็จ",
    })));
  }
}

/** อ่านทุกแถวของคำสั่ง select (ทีละ 1000) */
async function all<T>(run: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await run(from, from + 999);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}

// ---------- GET ----------

type SlotRow = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string;
  is_cancelled: boolean; calendar_event_id: string | null; person: { name: string } | null;
};

export async function GET(request: Request) {
  // ดูแพลนได้ทั้งคนที่จัดการได้และดูได้อย่างเดียว (บันทึก = POST ต้องจัดการได้)
  const r = await requirePlanner(undefined, "read");
  if ("res" in r) return r.res;
  const { key: month, first, last } = monthRange(new URL(request.url).searchParams.get("month"));
  const db = createAdminClient();
  const cols = "id, platform, live_date, start_time, end_time, is_cancelled, calendar_event_id";
  const since = new Date(Date.now() - 180 * 86400_000).toISOString().slice(0, 10);

  try {
    const [mc, admin, recent, regulars, adjusted] = await Promise.all([
      all<SlotRow & { mc_id: number | null; campaign: string }>((a, b) => db.from("mc_slots")
        .select(`${cols}, mc_id, campaign, person:staff!mc_id(name)`).eq("sheet_tab", "mc").gte("live_date", first).lte("live_date", last).order("id").range(a, b)),
      all<SlotRow & { admin_id: number | null; needs_extra_admin: boolean }>((a, b) => db.from("admin_slots")
        .select(`${cols}, admin_id, needs_extra_admin, person:staff!admin_id(name)`).gte("live_date", first).lte("live_date", last).order("id").range(a, b)),
      all<{ platform: string; campaign: string }>((a, b) => db.from("mc_slots")
        .select("platform, campaign").eq("sheet_tab", "mc").gte("live_date", since).order("id").range(a, b)),
      // Mc ประจำ (เงินเดือน) ให้เลือกลงชื่อตอนติ๊กแพลนได้เลย
      all<{ id: number; name: string }>((a, b) => db.from("staff")
        .select("id, name").eq("role", "mc").eq("is_salaried", true).order("name").range(a, b)),
      all<{ agency: string; live_date: string }>((a, b) => db.from("agency_adjusted")
        .select("agency, live_date").gte("live_date", first).lte("live_date", last).order("live_date").order("agency").range(a, b)),
    ]);

    // แพลนของ Agency (ยังไม่มีตาราง = ยังใช้ไม่ได้ ส่วนอื่นของหน้าใช้ได้ตามปกติ)
    let agencyReady = true;
    // agencyCampaignReady = false: ยังไม่ได้รัน SQL 20261210000000_agency_campaign (Campaign ของแพลน Shopee)
    let agencyCampaignReady = true;
    type AgencyRow = { id: number; agency: string; platform: string; live_date: string; start_time: string; end_time: string; campaign?: string };
    let agencyRows: AgencyRow[] = [];
    const agencyQuery = (cols: string) => all<AgencyRow>((a, b) => db.from("agency_slots").select(cols)
      .gte("live_date", first).lte("live_date", last).order("id").range(a, b) as never);
    try {
      agencyRows = await agencyQuery("id, agency, platform, live_date, start_time, end_time, campaign").catch((err: Error) => {
        if (!/campaign/.test(err.message)) throw err;
        agencyCampaignReady = false;
        return agencyQuery("id, agency, platform, live_date, start_time, end_time");
      });
    } catch (err) {
      if (!noAgencyTable((err as Error).message)) throw err;
      agencyReady = false;
    }

    // จับคู่ Mc + Admin ของ slot เดียวกันด้วย แพลตฟอร์ม + วัน + เวลาเริ่ม + เวลาจบ
    type Plan = {
      key: string; date: string; platform: string; start: string; end: string; campaign: string;
      mc: { id: number; personId: number | null; name: string; cancelled: boolean; free: boolean } | null;
      admin: { id: number; name: string; cancelled: boolean; free: boolean; extra: boolean } | null;
    };
    const rows = new Map<string, Plan>();
    const base = (x: SlotRow): Plan => ({
      key: keyOf(x), date: x.live_date, platform: x.platform, start: hm(x.start_time), end: hm(x.end_time), campaign: "", mc: null, admin: null,
    });
    for (const x of mc) {
      const row = rows.get(keyOf(x)) ?? base(x);
      if (!row.mc) {
        row.mc = { id: x.id, personId: x.mc_id, name: x.person?.name ?? "", cancelled: x.is_cancelled, free: !x.mc_id && !x.calendar_event_id };
        row.campaign = x.campaign ?? "";
      }
      rows.set(row.key, row);
    }
    for (const x of admin) {
      const row = rows.get(keyOf(x)) ?? base(x);
      if (!row.admin) {
        row.admin = {
          id: x.id, name: x.person?.name ?? "", cancelled: x.is_cancelled, free: !x.admin_id && !x.calendar_event_id, extra: x.needs_extra_admin,
        };
      }
      rows.set(row.key, row);
    }

    const count = (list: string[]) => {
      const m = new Map<string, number>();
      for (const v of list) if (v) m.set(v, (m.get(v) ?? 0) + 1);
      return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([v]) => v);
    };
    // Owner ที่ดูแลแพลตฟอร์มเดียว (staff.owner_platform): เห็นเฉพาะแพลนของกลุ่มนั้น (Agency Adjusted ตามช่องที่ Agency นั้นไลฟ์)
    const only = r.me.owner?.platform ?? null;
    const keep = (platform: string) => inGroup(only, groupOfPlatform(platform));
    const agencyKept = new Set(agencyRows.filter((x) => keep(x.platform)).map((x) => x.agency));
    const slots = [...rows.values()].filter((x) => keep(x.platform));
    return ok({
      month,
      slots: slots.sort((a, b) =>
        a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform) || a.start.localeCompare(b.start)),
      // ใช้บ่อยก่อน
      platforms: count([...recent.map((x) => x.platform), ...slots.map((x) => x.platform)].filter(keep)),
      campaigns: count(recent.map((x) => x.campaign)).slice(0, 30),
      agencySlots: agencyRows.filter((x) => keep(x.platform)).map((x) => ({
        id: x.id, agency: x.agency, platform: x.platform, date: x.live_date, start: hm(x.start_time), end: hm(x.end_time), campaign: x.campaign ?? "",
      })),
      agencyReady,
      agencyCampaignReady,
      agencyAdjusted: adjusted.filter((x) => !only || agencyKept.has(x.agency)).map((x) => ({ agency: x.agency, date: x.live_date })),
      regulars: regulars.map((x) => ({ id: x.id, name: x.name })),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

// ---------- POST: สร้าง slot + แก้ Campaign ----------

export async function POST(request: Request) {
  const r = await requirePlanner();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  // mcId = ลงชื่อ Mc ไว้เลยตอนสร้าง (Mc ประจำ) ไม่ระบุ = slot ว่างเปิดให้ Mc จอง
  const create: { date: string; platform: string; start: string; end: string; campaign: string; mcId: number | null }[] = [];
  for (const x of Array.isArray(body?.create) ? body.create : []) {
    // พิมพ์ชื่อที่แสดง (เช่น GLORY VITAL) = บันทึกเป็นชื่อในชีต (GLORY MALL)
    const platform = platformRaw(String(x?.platform ?? "").trim().slice(0, 60));
    const date = String(x?.date ?? "");
    const start = String(x?.start ?? "");
    const end = String(x?.end ?? "");
    if (!platform) return fail("มี slot ที่ไม่ได้ใส่แพลตฟอร์ม");
    if (!DATE_RE.test(date)) return fail("มี slot ที่วันที่ไม่ถูกต้อง");
    if (!TIME_RE.test(start) || !TIME_RE.test(end) || start === end) return fail(`ช่วงเวลา ${start}–${end} ไม่ถูกต้อง`);
    create.push({ date, platform, start, end, campaign: cleanCampaign(x?.campaign), mcId: Number.isInteger(x?.mcId) ? x.mcId : null });
  }
  const campaigns: { mcId: number; campaign: string }[] = [];
  for (const x of Array.isArray(body?.campaigns) ? body.campaigns : []) {
    if (!Number.isInteger(x?.mcId)) return fail("ข้อมูล Campaign ไม่ถูกต้อง");
    campaigns.push({ mcId: x.mcId, campaign: cleanCampaign(x?.campaign) });
  }
  // campaign = Campaign ของแพลน Shopee (ว่าง = ไม่ส่งช่องนี้ ยังบันทึกได้แม้ยังไม่ได้รัน SQL 20261210000000_agency_campaign)
  const agencyCreate: { agency: string; platform: string; live_date: string; start_time: string; end_time: string; created_by: string; campaign?: string }[] = [];
  for (const x of Array.isArray(body?.agencyCreate) ? body.agencyCreate : []) {
    const agency = cleanAgency(x?.agency);
    const platform = platformRaw(String(x?.platform ?? "").trim().slice(0, 60));
    const start = String(x?.start ?? "");
    const end = String(x?.end ?? "");
    if (!agency || !platform || !DATE_RE.test(String(x?.date ?? "")) || !TIME_RE.test(start) || !TIME_RE.test(end) || start === end) {
      return fail("ข้อมูลแพลนของ Agency ไม่ถูกต้อง");
    }
    const campaign = cleanCampaign(x?.campaign);
    agencyCreate.push({ agency, platform, live_date: x.date, start_time: start, end_time: end, created_by: r.me.email, ...(campaign ? { campaign } : {}) });
  }
  // แก้ Campaign ของแพลน Agency เดิม (แท็บ Shopee) { id (agency_slots), campaign (ว่าง = ล้าง) }
  const agencyCampaigns: { id: number; campaign: string }[] = [];
  for (const x of Array.isArray(body?.agencyCampaigns) ? body.agencyCampaigns : []) {
    if (!Number.isInteger(x?.id)) return fail("ข้อมูล Campaign ของแพลน Shopee ไม่ถูกต้อง");
    agencyCampaigns.push({ id: x.id, campaign: cleanCampaign(x?.campaign) });
  }
  const agencyDelete: number[] = (Array.isArray(body?.agencyDelete) ? body.agencyDelete : []).filter((id: unknown) => Number.isInteger(id));
  // สถานะ Adjusted รายวันของ Agency: on = ตั้ง / false = เอาออก
  const agencyAdjust: { agency: string; date: string; on: boolean }[] = [];
  for (const x of Array.isArray(body?.agencyAdjust) ? body.agencyAdjust : []) {
    const agency = cleanAgency(x?.agency);
    if (!agency || !DATE_RE.test(String(x?.date ?? "")) || typeof x?.on !== "boolean") return fail("ข้อมูลสถานะ Adjusted ไม่ถูกต้อง");
    agencyAdjust.push({ agency, date: x.date, on: x.on });
  }
  // ลงชื่อ Mc ใน slot เดิมที่ยังว่าง { slotId (mc_slots), personId (staff) }
  const assigns: { slotId: number; personId: number }[] = [];
  for (const x of Array.isArray(body?.assigns) ? body.assigns : []) {
    if (!Number.isInteger(x?.slotId) || !Number.isInteger(x?.personId)) return fail("ข้อมูลลงชื่อ Mc ไม่ถูกต้อง");
    assigns.push({ slotId: x.slotId, personId: x.personId });
  }
  // เอาชื่อ Mc ออกจาก slot เดิม (slot ยังอยู่) { slotId (mc_slots), personId = คนเดิม กันเอาคนที่เพิ่งเปลี่ยนเข้ามาออก }
  //   ต้องมีสิทธิ์จัดการ Mc · เฉพาะ slot ที่ยังไม่เริ่มไลฟ์
  const unassigns: { slotId: number; personId: number }[] = [];
  for (const x of Array.isArray(body?.unassigns) ? body.unassigns : []) {
    if (!Number.isInteger(x?.slotId) || !Number.isInteger(x?.personId)) return fail("ข้อมูลเอาชื่อ Mc ออกไม่ถูกต้อง");
    unassigns.push({ slotId: x.slotId, personId: x.personId });
  }
  if (unassigns.length && !r.me.owner?.mc) return fail("บัญชีนี้ไม่มีสิทธิ์จัดการ Mc จึงเอาชื่อ Mc ออกไม่ได้", 403);
  if (!create.length && !campaigns.length && !agencyCreate.length && !agencyDelete.length && !agencyAdjust.length && !agencyCampaigns.length
    && !assigns.length && !unassigns.length) return fail("ยังไม่มีอะไรให้บันทึก");
  if (agencyCampaigns.length > MAX_CREATE) return fail(`แก้ Campaign ได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);
  if (assigns.length > MAX_CREATE || unassigns.length > MAX_CREATE) return fail(`ลงชื่อ / เอาชื่อ Mc ได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);
  if (agencyCreate.length > MAX_CREATE || agencyDelete.length > MAX_CREATE || agencyAdjust.length > MAX_CREATE) return fail(`แก้แพลนของ Agency ได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);
  if (create.length > MAX_CREATE) return fail(`สร้างได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);
  if (campaigns.length > MAX_CREATE) return fail(`แก้ Campaign ได้ครั้งละไม่เกิน ${MAX_CREATE} slot`);

  const db = createAdminClient();
  // แยก TikTok / Shopee (ผู้ใช้ขอ 2026-12-08): slot ของเรา (สร้าง / Campaign / ลงชื่อ) = คิว TikTok เท่านั้น · ช่อง Shopee แพลนเป็นแพลน Agency ในแท็บ Shopee
  const shopeeOurs = create.find((x) => groupOfPlatform(x.platform) === "shopee");
  if (shopeeOurs) return fail("ช่อง Shopee แพลนที่แท็บ Shopee (แพลนของ Agency) — แท็บ TikTok สร้าง slot ช่อง Shopee ไม่ได้");
  // Owner ที่ดูแลแพลตฟอร์มเดียว: แก้ได้เฉพาะแพลนของกลุ่มนั้น
  const only = r.me.owner?.platform ?? null;
  if (only) {
    const deny = (group: SlotGroup) => outsideGroup(only, group, "แก้แพลน");
    if (create.length || campaigns.length || assigns.length || unassigns.length) {
      if (deny("tiktok")) return fail(deny("tiktok"), 403);
    }
    const hit = agencyCreate.find((x) => deny(groupOfPlatform(x.platform)));
    if (hit) return fail(deny(groupOfPlatform(hit.platform)), 403);
    if (agencyDelete.length || agencyAdjust.length || agencyCampaigns.length) {
      // กลุ่มของแพลน Agency เดิม (ลบ / แก้ Campaign) = จากช่องของแถวนั้น / สถานะ Adjusted = จากช่องที่ Agency นั้นไลฟ์
      const ids = [...agencyDelete, ...agencyCampaigns.map((x) => x.id)];
      const [del, adj] = await Promise.all([
        ids.length ? db.from("agency_slots").select("platform").in("id", ids.slice(0, MAX_CREATE * 2)) : { data: [], error: null },
        agencyAdjust.length ? db.from("agency_slots").select("platform").in("agency", [...new Set(agencyAdjust.map((x) => x.agency))]).limit(1000) : { data: [], error: null },
      ]);
      if (del.error || adj.error) return fail((del.error ?? adj.error)!.message, 500);
      const bad = [...(del.data ?? []), ...(adj.data ?? [])].find((x) => deny(groupOfPlatform(x.platform)));
      if (bad) return fail(deny(groupOfPlatform(bad.platform)), 403);
    }
  }
  // ช่องเดียวกัน (บัญชีเดียวกัน เช่น GLORY VITAL กับ Agency TDH) ไลฟ์ทับเวลากันไม่ได้เด็ดขาด (src/lib/plan-clash.ts)
  //   ตรวจ slot ใหม่ทุกตัวกับ slot ที่มีอยู่ (ของเราที่ไม่ยกเลิก + แพลน Agency ที่ไม่ได้ลบในคำขอนี้) และกับ slot ใหม่ด้วยกัน
  const fresh: PlanSpan[] = [
    ...create.map((x) => ({ date: x.date, platform: x.platform, start: x.start, end: x.end, owner: null })),
    ...agencyCreate.map((x) => ({ date: x.live_date, platform: x.platform, start: x.start_time, end: x.end_time, owner: x.agency })),
  ];
  if (fresh.length) {
    try {
      const dates = [...new Set(fresh.map((x) => x.date))], platforms = [...new Set(fresh.map((x) => x.platform))];
      type Row = { id?: number; agency?: string; platform: string; live_date: string; start_time: string; end_time: string };
      const [ours, theirs] = await Promise.all([
        all<Row>((a, b) => db.from("mc_slots").select("platform, live_date, start_time, end_time")
          .in("platform", platforms).in("live_date", dates).eq("is_cancelled", false).eq("sheet_tab", "mc").order("id").range(a, b)),
        all<Row>((a, b) => db.from("agency_slots").select("id, agency, platform, live_date, start_time, end_time")
          .in("platform", platforms).in("live_date", dates).order("id").range(a, b)).catch((err: Error) => {
          if (noAgencyTable(err.message)) return [] as Row[];
          throw err;
        }),
      ]);
      const dropped = new Set(agencyDelete);
      const span = (r: Row, owner: string | null): PlanSpan => ({ date: r.live_date, platform: r.platform, start: hm(r.start_time), end: hm(r.end_time), owner });
      const others = [...ours.map((r) => span(r, null)), ...theirs.filter((r) => !dropped.has(Number(r.id))).map((r) => span(r, r.agency ?? null))];
      for (let i = 0; i < fresh.length; i++) {
        const hit = firstClash(fresh[i], [...others, ...fresh.slice(i + 1)]);
        if (hit) {
          const a = fresh[i];
          return fail(`เวลาทับกันในช่องเดียวกัน: ${a.date} ${platformLabel(a.platform)} ${ownerText(a.owner)} ${a.start}–${a.end} ทับ ${ownerText(hit.owner)} ${hit.start}–${hit.end}`
            + " — บัญชีเดียวกันไลฟ์ต่อกันได้ แต่ทับกันไม่ได้ ยังไม่ได้บันทึกอะไร");
        }
      }
    } catch (err) {
      return fail((err as Error).message, 500);
    }
  }
  // ห้องสตูมี 3 ห้อง (ผู้ใช้ขอ 2026-12-09 · src/lib/studio-rooms.ts): slot ของเรา (ไม่ใช่ Shopee) ไลฟ์พร้อมกันเกินจำนวนห้องไม่ได้
  //   หน้าเว็บกันไว้ตอนติ๊กแล้ว ตรงนี้กันกรณีมีคนบันทึกช่องอื่นเข้ามาระหว่างนั้น · slot ที่จะลบ (DELETE) หน้าเว็บส่งมาก่อนคำขอนี้
  const roomUsers = create.filter((x) => usesRoom({ platform: x.platform, owner: null }));
  if (roomUsers.length) {
    try {
      const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
      // วันข้างเคียงด้วย (ไลฟ์หลังเที่ยงคืนนับเป็นวันไลฟ์เดิม จึงอาจทับกับวันถัดไป)
      const near = [...new Set(roomUsers.flatMap((x) => [shift(x.date, -1), x.date, shift(x.date, 1)]))];
      type Row = { platform: string; live_date: string; start_time: string; end_time: string };
      const rows = await all<Row>((a, b) => db.from("mc_slots").select("platform, live_date, start_time, end_time")
        .in("live_date", near).eq("is_cancelled", false).eq("sheet_tab", "mc").order("id").range(a, b));
      const taken: PlanSpan[] = rows.map((r) => ({ date: r.live_date, platform: r.platform, start: hm(r.start_time), end: hm(r.end_time), owner: null }));
      for (const x of roomUsers) {
        const span: PlanSpan = { date: x.date, platform: x.platform, start: x.start, end: x.end, owner: null };
        const full = roomFull(span, taken);
        if (full) {
          return fail(`ห้องสตูเต็ม (${STUDIO_ROOMS} ห้อง): ${x.date} ${platformLabel(x.platform)} ${x.start}–${x.end} — เวลานั้นมี `
            + `${full.map((f) => `${platformLabel(f.platform)} ${f.start}–${f.end}`).join(", ")} ใช้ห้องอยู่แล้ว ยังไม่ได้บันทึกอะไร`);
        }
        taken.push(span);
      }
    } catch (err) {
      return fail((err as Error).message, 500);
    }
  }
  // Mc ที่จะลงชื่อต้องมีอยู่จริงในรายชื่อ Mc
  const personIds = [...new Set([...create.map((x) => x.mcId), ...assigns.map((a) => a.personId)].filter((x): x is number => x !== null))];
  if (personIds.length) {
    const { data, error } = await db.from("staff").select("id").eq("role", "mc").in("id", personIds);
    if (error) return fail(error.message, 500);
    if ((data ?? []).length !== personIds.length) return fail("ไม่พบรายชื่อ Mc ที่เลือก");
  }
  try {
    // ข้าม slot ที่มีอยู่แล้ว (แพลตฟอร์ม + วัน + เวลาเดียวกัน) และที่ส่งมาซ้ำกัน แยกแต่ละฝั่ง
    const dates = [...new Set(create.map((x) => x.date))];
    const platforms = [...new Set(create.map((x) => x.platform))];
    const existing = async (table: Table) => {
      if (!create.length) return new Set<string>();
      const rows = await all<{ platform: string; live_date: string; start_time: string; end_time: string }>((a, b) => {
        const q = db.from(table).select("platform, live_date, start_time, end_time").in("platform", platforms).in("live_date", dates);
        return (table === "mc_slots" ? q.eq("sheet_tab", "mc") : q).order("id").range(a, b);
      });
      return new Set(rows.map(keyOf));
    };
    const [haveMc, haveAdmin] = await Promise.all([existing("mc_slots"), existing("admin_slots")]);
    const pick = (have: Set<string>) => {
      const seen = new Set(have);
      return create.filter((x) => {
        const k = keyOf({ platform: x.platform, live_date: x.date, start_time: x.start, end_time: x.end });
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    };
    const row = (x: (typeof create)[number]) => ({ live_date: x.date, start_time: x.start, end_time: x.end, platform: x.platform });
    const newMc = pick(haveMc).map((x) => ({ ...row(x), campaign: x.campaign, ...(x.mcId ? { mc_id: x.mcId, confirmed: true } : {}) }));
    const newAdmin = pick(haveAdmin).map((x) => ({ ...row(x), remark: "" }));

    const insert = async (table: Table, rows: object[]) => {
      const ids: number[] = [];
      for (let i = 0; i < rows.length; i += 500) {
        const { data, error } = await db.from(table).insert(rows.slice(i, i + 500)).select("id");
        if (error) throw new Error(error.message);
        ids.push(...(data ?? []).map((x) => x.id as number));
      }
      return ids;
    };
    const mcIds = await insert("mc_slots", newMc);
    const adminIds = await insert("admin_slots", newAdmin);

    // ลงชื่อ Mc ใน slot เดิม (เฉพาะที่ช่อง Mc ยังว่าง กันทับคนที่จองเข้ามาระหว่างนั้น)
    const assigned: number[] = [];
    const byPerson = new Map<number, number[]>();
    for (const a of assigns) byPerson.set(a.personId, [...(byPerson.get(a.personId) ?? []), a.slotId]);
    for (const [personId, ids] of byPerson) {
      for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await db.from("mc_slots").update({ mc_id: personId, confirmed: true })
          .in("id", ids.slice(i, i + 300)).is("mc_id", null).select("id");
        if (error) throw new Error(error.message);
        assigned.push(...(data ?? []).map((x) => x.id as number));
      }
    }
    // เอาชื่อ Mc ออก (slot ยังอยู่): เฉพาะที่ยังเป็นคนเดิมและยังไม่เริ่มไลฟ์ · ปฏิทิน = งานลงปฏิทินลบนัดให้ · ชีต = DB trigger
    const unassigned: { slotId: number; personId: number }[] = [];
    const nowIso = new Date().toISOString();
    const unByPerson = new Map<number, number[]>();
    for (const u of unassigns) unByPerson.set(u.personId, [...(unByPerson.get(u.personId) ?? []), u.slotId]);
    for (const [personId, ids] of unByPerson) {
      for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await db.from("mc_slots").update({ mc_id: null, confirmed: null })
          .in("id", ids.slice(i, i + 300)).eq("mc_id", personId).gt("starts_at", nowIso).select("id");
        if (error) throw new Error(error.message);
        unassigned.push(...(data ?? []).map((x) => ({ slotId: x.id as number, personId })));
      }
    }
    // ลงปฏิทินของ Mc ที่ลงชื่อไว้ (slot ใหม่ที่มีชื่อ + slot เดิมที่ลงชื่อ) + ลบนัดของ slot ที่เอาชื่อออก
    const withPerson = [...mcIds.filter((_, i) => newMc[i] && "mc_id" in newMc[i]), ...assigned];
    const calendarIds = [...withPerson, ...unassigned.map((u) => u.slotId)];
    for (let i = 0; i < calendarIds.length; i += 500) {
      const { error } = await db.from("calendar_jobs").insert(calendarIds.slice(i, i + 500).map((slot_id) => ({ slot_table: "mc_slots", slot_id })));
      if (error) throw new Error(error.message);
    }

    // แก้ Campaign ของ slot เดิม: รวมตามค่าที่ตั้ง (ยิงครั้งเดียวต่อ Campaign)
    const byCampaign = new Map<string, number[]>();
    for (const c of campaigns) byCampaign.set(c.campaign, [...(byCampaign.get(c.campaign) ?? []), c.mcId]);
    let updated = 0;
    for (const [campaign, ids] of byCampaign) {
      for (let i = 0; i < ids.length; i += 300) {
        const { data, error } = await db.from("mc_slots").update({ campaign }).in("id", ids.slice(i, i + 300)).neq("campaign", campaign).select("id");
        if (error) throw new Error(error.message);
        updated += data?.length ?? 0;
      }
    }

    // แพลนของ Agency: ลบก่อน แล้วเพิ่ม (ซ้ำ = ข้าม)
    let agencyAdded = 0, agencyRemoved = 0, agencyUpdated = 0;
    try {
      for (let i = 0; i < agencyDelete.length; i += 300) {
        const { data, error } = await db.from("agency_slots").delete().in("id", agencyDelete.slice(i, i + 300)).select("id");
        if (error) throw new Error(error.message);
        agencyRemoved += data?.length ?? 0;
      }
      for (let i = 0; i < agencyCreate.length; i += 500) {
        const { data, error } = await db.from("agency_slots")
          .upsert(agencyCreate.slice(i, i + 500), { onConflict: "agency,platform,live_date,start_time,end_time", ignoreDuplicates: true }).select("id");
        if (error) throw new Error(error.message);
        agencyAdded += data?.length ?? 0;
      }
      // Campaign ของแพลน Agency เดิม (แท็บ Shopee): รวมตามค่าที่ตั้ง ยิงครั้งเดียวต่อ Campaign
      const byAgencyCampaign = new Map<string, number[]>();
      for (const c of agencyCampaigns) byAgencyCampaign.set(c.campaign, [...(byAgencyCampaign.get(c.campaign) ?? []), c.id]);
      for (const [campaign, ids] of byAgencyCampaign) {
        for (let i = 0; i < ids.length; i += 300) {
          const { data, error } = await db.from("agency_slots").update({ campaign }).in("id", ids.slice(i, i + 300)).neq("campaign", campaign).select("id");
          if (error) throw new Error(error.message);
          agencyUpdated += data?.length ?? 0;
        }
      }
    } catch (err) {
      const msg = (err as Error).message;
      if (/campaign/.test(msg)) throw new Error("ยังบันทึก Campaign ของแพลน Shopee ไม่ได้: ต้องรัน SQL 20261210000000_agency_campaign ใน Supabase ก่อน");
      if (noAgencyTable(msg)) throw new Error("ยังบันทึกแพลนของ Agency ไม่ได้: ต้องรัน SQL 20261017000000_plan_slots ใน Supabase ก่อน");
      throw err;
    }

    // สถานะ Adjusted: ตั้ง = เพิ่มแถว (มีแล้ว = ข้าม) / เอาออก = ลบแถว
    const adjustOn = agencyAdjust.filter((x) => x.on).map((x) => ({ agency: x.agency, live_date: x.date, created_by: r.me.email }));
    if (adjustOn.length) {
      const { error } = await db.from("agency_adjusted").upsert(adjustOn, { onConflict: "agency,live_date", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    const adjustOff = agencyAdjust.filter((x) => !x.on);
    for (const agency of new Set(adjustOff.map((x) => x.agency))) {
      const { error } = await db.from("agency_adjusted").delete().eq("agency", agency)
        .in("live_date", adjustOff.filter((x) => x.agency === agency).map((x) => x.date));
      if (error) throw new Error(error.message);
    }

    // หลังตอบผู้ใช้: เขียนชีต (DB trigger จดงานเขียนชีตไว้ให้แล้ว)
    after(async () => {
      await processSyncJobs();
      await log(r.me, "Plan Slot Live: สร้าง slot", "mc_slots", mcIds);
      await log(r.me, "Plan Slot Live: สร้าง slot", "admin_slots", adminIds);
      if (updated) await log(r.me, "Plan Slot Live: แก้ Campaign", "mc_slots", campaigns.map((c) => c.mcId));
      if (withPerson.length) await log(r.me, "Plan Slot Live: ลงชื่อ Mc ประจำ", "mc_slots", withPerson);
      // แจ้งเตือน: slot ว่างใหม่ → Mc ที่จองได้ · ลงชื่อ Mc ประจำ → Mc คนนั้น "ได้รับคิวใหม่"
      await notifyNewSlots("mc", mcIds, r.me.email);
      const personOf = new Map<number, number>();
      mcIds.forEach((id, i) => { const p = (newMc[i] as { mc_id?: number }).mc_id; if (p) personOf.set(id, p); });
      for (const a of assigns) if (assigned.includes(a.slotId)) personOf.set(a.slotId, a.personId);
      await notifySlotChanges("mc_slots", [
        ...[...personOf].map(([id, p]) => ({ id, oldPerson: null, newPerson: p, oldCancelled: false })),
        // เอาชื่อออก = Mc คนนั้น "ถูกเอาออกจากคิว"
        ...unassigned.map((u) => ({ id: u.slotId, oldPerson: u.personId, newPerson: null, oldCancelled: false })),
      ], r.me.email);
      if (unassigned.length) await log(r.me, "Plan Slot Live: เอาชื่อ Mc ออก", "mc_slots", unassigned.map((u) => u.slotId));
      // ไลฟ์ใหม่ชนของที่อนุมัติให้ยืมไปแล้ว → คนจัดการอุปกรณ์ทันที (ไม่รอ cron)
      if (mcIds.length) await sendLoanLiveAlerts();
    });
    // ไลฟ์ใหม่ทำให้ไฟ / กล้องประจำห้องไม่พอ เพราะอนุมัติให้ยืมไปแล้ว → บอกคนแพลนทันที (ตรวจไม่ได้ = ไม่บอก)
    const loanWarnings = mcIds.length
      ? (await loanLiveIssues().catch(() => [])).map((x) => `${x.who} (คำขอยืม #${x.loan.id}): ${x.lines.join(" · ")}`)
      : [];
    return ok({
      created: mcIds.length, adminCreated: adminIds.length, skipped: create.length - Math.max(mcIds.length, adminIds.length), updated, agencyAdded, agencyRemoved, agencyUpdated,
      assigned: withPerson.length, assignSkipped: assigns.length - assigned.length, loanWarnings,
      unassigned: unassigned.length, unassignSkipped: unassigns.length - unassigned.length,
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

// ---------- DELETE: ลบ slot ที่ยังว่าง ----------

export async function DELETE(request: Request) {
  const r = await requirePlanner();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const ids: Record<Table, number[]> = { mc_slots: [], admin_slots: [] };
  for (const s of Array.isArray(body?.slots) ? body.slots : []) {
    if (Number.isInteger(s?.mcId)) ids.mc_slots.push(s.mcId);
    if (Number.isInteger(s?.adminId)) ids.admin_slots.push(s.adminId);
  }
  if (!ids.mc_slots.length && !ids.admin_slots.length) return fail("ไม่ได้เลือก slot");
  if (ids.mc_slots.length > MAX_DELETE || ids.admin_slots.length > MAX_DELETE) return fail(`ลบได้ครั้งละไม่เกิน ${MAX_DELETE} slot`);
  // slot ของหน้านี้ = คิว TikTok (แท็บ Deal Mc + Admin เสริม) — Owner ที่ดูแลเฉพาะ Shopee ลบไม่ได้
  const outside = outsideGroup(r.me.owner?.platform, "tiktok", "ลบ");
  if (outside) return fail(outside, 403);

  const db = createAdminClient();
  type Row = {
    id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    is_cancelled: boolean; confirmed: boolean | null; calendar_email: string | null; calendar_event_id: string | null; sheet_tab?: string | null;
  } & Record<string, unknown>;
  const removed: Record<Table, Row[]> = { mc_slots: [], admin_slots: [] };
  /** slot ที่มีคนจองและถูกลบ (เอาคนออก) — ใช้แจ้งเตือนคนนั้น */
  const released: Record<Table, Row[]> = { mc_slots: [], admin_slots: [] };
  // slot ที่มีคนจอง (release: true จากหน้าแพลนหลังผู้ใช้ยืนยันรายชื่อแล้ว): ฝั่งที่มีสิทธิ์จัดการคน + ยังไม่เริ่มไลฟ์เท่านั้น
  const release = body?.release === true;
  const canRelease: Record<Table, boolean> = { mc_slots: release && !!r.me.owner?.mc, admin_slots: release && !!r.me.owner?.admin };
  const now = Date.now();
  let kept = 0;
  try {
    for (const table of ["mc_slots", "admin_slots"] as const) {
      if (!ids[table].length) continue;
      const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
      const rows = await all<Row>((a, b) => db.from(table)
        .select(`id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed, calendar_email, calendar_event_id, ${personCol}${table === "mc_slots" ? ", sheet_tab" : ""}`)
        .in("id", ids[table]).order("id").range(a, b));
      // ลบได้เลย: slot ที่ไม่มีคนและไม่มี event ในปฏิทินค้าง
      const free = rows.filter((x) => !x[personCol] && !x.calendar_event_id);
      // มีคน / มีนัดค้าง: เอาออกได้เมื่อขอ + มีสิทธิ์ฝั่งนั้น + ยังไม่เริ่มไลฟ์ (คิวที่ไลฟ์แล้วต้องอยู่ให้คิดค่าจ้าง)
      const busy = rows.filter((x) => (x[personCol] || x.calendar_event_id) && canRelease[table] && Date.parse(x.starts_at) > now);
      kept += rows.length - free.length - busy.length;
      for (let i = 0; i < free.length; i += 300) {
        // ตรวจซ้ำตอนลบ กันมีคนจองเข้ามาระหว่างนั้น
        const { data, error } = await db.from(table).delete()
          .in("id", free.slice(i, i + 300).map((x) => x.id)).is(personCol, null).is("calendar_event_id", null).select("id");
        if (error) throw new Error(error.message);
        const done = new Set((data ?? []).map((x) => x.id as number));
        kept += free.slice(i, i + 300).length - done.size;
        removed[table].push(...free.slice(i, i + 300).filter((x) => done.has(x.id)));
      }
      for (const x of busy) {
        // ลบนัดในปฏิทินก่อน (ลบไม่สำเร็จ = ไม่ลบ slot กันนัดค้างในปฏิทินของคนนั้น) · นัดที่หายไปแล้ว = สำเร็จ
        if (x.calendar_email && x.calendar_event_id) {
          try {
            await deleteCalendarEvent(x.calendar_email, x.calendar_event_id);
          } catch (err) {
            console.warn(`ลบนัดในปฏิทินของ slot ${table} ${x.id} ไม่สำเร็จ:`, err);
            kept++;
            continue;
          }
        }
        // ลบเมื่อยังเป็นคนเดิม (มีการเปลี่ยนคนระหว่างนั้น = ไม่ลบ)
        const person = x[personCol] as number | null;
        const q = db.from(table).delete().eq("id", x.id);
        const { data, error } = await (person ? q.eq(personCol, person) : q.is(personCol, null)).select("id");
        if (error) throw new Error(error.message);
        if (!data?.length) { kept++; continue; }
        removed[table].push(x);
        if (person) released[table].push(x);
      }
    }
  } catch (err) {
    return fail((err as Error).message, 500);
  }

  after(async () => {
    for (const table of ["mc_slots", "admin_slots"] as const) {
      if (!removed[table].length) continue;
      const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
      // ลบแถวของ slot เหล่านี้ในชีตด้วย
      try { await deleteSheetRows(table, removed[table]); } catch (err) { console.warn("ลบแถวในชีตไม่สำเร็จ:", err); }
      const freeIds = removed[table].filter((x) => !released[table].includes(x)).map((x) => x.id);
      if (freeIds.length) await log(r.me, "Plan Slot Live: ลบ slot", table, freeIds);
      if (!released[table].length) continue;
      await log(r.me, "Plan Slot Live: ลบ slot + เอาคนออก", table, released[table].map((x) => x.id));
      // แจ้งคนที่ถูกเอาออก (ข้อมูล slot ก่อนลบ)
      await notifySlotChanges(table, released[table].map((x) => ({ id: x.id, oldPerson: x[personCol] as number, newPerson: null, oldCancelled: x.is_cancelled })), r.me.email,
        released[table].map((x) => ({
          id: x.id, platform: x.platform, live_date: x.live_date, start_time: x.start_time, end_time: x.end_time, starts_at: x.starts_at, ends_at: x.ends_at,
          is_cancelled: x.is_cancelled, confirmed: x.confirmed, person: x[personCol] as number, sheet_tab: x.sheet_tab ?? null,
        })));
    }
    // slot คู่ของอีกฝั่งที่ยังอยู่ (เช่น Admin ที่ไม่ได้ลบ): นัดในปฏิทินมีชื่อคนของ slot ที่ถูกลบ -> ลงนัดใหม่
    const jobs: { slot_table: Table; slot_id: number }[] = [];
    for (const table of ["mc_slots", "admin_slots"] as const) {
      const other: Table = table === "mc_slots" ? "admin_slots" : "mc_slots";
      const otherCol = other === "mc_slots" ? "mc_id" : "admin_id";
      const gone = new Set(removed[other].map((x) => x.id));
      for (const x of released[table]) {
        const { data } = await db.from(other).select("id").eq("platform", x.platform).eq("starts_at", x.starts_at).eq("ends_at", x.ends_at).not(otherCol, "is", null);
        for (const p of data ?? []) if (!gone.has(p.id as number)) jobs.push({ slot_table: other, slot_id: p.id as number });
      }
    }
    if (jobs.length) {
      await db.from("calendar_jobs").insert(jobs);
      await processSyncJobs();
    }
  });
  return ok({
    deleted: Math.max(removed.mc_slots.length, removed.admin_slots.length), kept,
    released: released.mc_slots.length + released.admin_slots.length,
  });
}
