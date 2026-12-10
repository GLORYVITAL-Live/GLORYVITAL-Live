import "server-only";
import { canonicalCampaign } from "@/lib/campaign";
import { BOOK_ACTION, UNDO_MINUTES } from "@/lib/cancel-rule";
import { gmvCoverage } from "@/lib/gmv";
import { lockedRates } from "@/lib/pay-rates";
import {
  bonusPaidMinutes, checkInOf, cleanTiers, lateCut, platformRates, proofMinutes, resolveLateBonus, slotPaidHours, travelPicks,
} from "@/lib/pay";
import { isShopeePlatform } from "@/lib/platform";
import type { Board } from "@/lib/live-team";
import { createAdminClient } from "@/lib/supabase/server";
import { isTestAccount } from "@/lib/staff-check";
import { addDays, bookRange, cleanWindow, periodFor, windowEnding, windowNotice } from "@/lib/window";
import type { GmvSource } from "@/lib/trend-gmv";
import type { BookingLimits, MyItem, OpenSlot, OwnerDetail, OwnerPerson, OwnerSummary, ProofInfo, SlotGmv } from "@/lib/types";

type Db = ReturnType<typeof createAdminClient>;

export type Settings = {
  site_notice: string;
  /** เดือนสุดท้ายที่เปิดจองของคิว TikTok (Mc + Admin เสริม) */
  schedule_cutoff_month: string | null;
  /** เดือนสุดท้ายที่เปิดจองของคิว Shopee แยกจาก TikTok (SQL 20261209000000_platform_split · ยังไม่ได้รัน = undefined ใช้ค่าของ TikTok) */
  schedule_cutoff_month_shopee?: string | null;
  schedule_notice: string;
  admin_chat_url: string;
  default_mc_rate: number;
  default_admin_rate: number;
  cancel_min_hours: number;
  max_per_request: number;
  // โควต้าต่อวัน (ฐานข้อมูลตรวจซ้ำตอนจองเสมอ)
  mc_max_slots_per_day: number;
  mc_max_hours_per_day: number;
  admin_max_slots_per_day: number;
  admin_max_hours_per_day?: number; // SQL 20261001000000_admin_rules
  admin_max_blocks_per_day?: number;
  rules_mc?: string | null; // กฎการทำงาน ส่วน "อื่นๆ" (null = ข้อความเริ่มต้น)
  rules_admin?: string | null;
  book_window_mc?: unknown; // ช่วงเปิดจอง (src/lib/window.ts) null = ไม่จำกัดเพิ่ม
  book_window_admin?: unknown;
  // หน้าจองคิว Shopee (SQL 20261114000000_shopee_slots): ช่วงเปิดจอง + โควต้าต่อวันแยกจาก TikTok (นับเฉพาะคิว Shopee)
  book_window_shopee?: unknown;
  shopee_max_slots_per_day?: number;
  shopee_max_hours_per_day?: number;
  mc_quota_on?: boolean; // จำกัดสิทธิ์จองของ Mc ต่อเดือนตามแร็งค์ (SQL 20261107000000_mc_quota · src/lib/mc-quota-db.ts)
  work_location_url?: string; // ลิงก์โลเคชั่นที่ทำงาน เห็นเฉพาะคนที่มีบัญชี (SQL 20261109000000_work_location) ว่าง = ไม่แสดง
  // ยกเลิกคิวตอนกลางคืน: LINE คนดูแลแต่ละฝ่าย (SQL 20261121000000_night_cancel · src/lib/cancel-rule.ts) ว่าง = ใช้ admin_chat_url
  cancel_line_mc_tiktok?: string | null;
  cancel_line_mc_shopee?: string | null;
  cancel_line_admin?: string | null;
  training_required?: boolean; // ต้องดูคลิปเทรนนิ่งที่บังคับให้ครบก่อนจอง (SQL 20261111000000_pay_sync · src/lib/training.ts)
};

type SlotRow = {
  id: number;
  platform: string;
  live_date: string;
  start_time: string;
  end_time: string;
  starts_at: string;
  ends_at: string;
  confirmed: boolean | null;
  status: string;
  is_cancelled: boolean;
  late_minutes: number | null;
  bonus_minutes: number | null;
};

const SLOT_COLS = "id, platform, live_date, start_time, end_time, starts_at, ends_at, confirmed, status, is_cancelled, late_minutes, bonus_minutes";

/** PostgREST คืนได้ครั้งละ 1000 แถว อ่านทีละหน้าจนหมด */
export async function fetchAll<T>(build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>) {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw error;
    out.push(...(data ?? []));
    if (!data || data.length < 1000) return out;
  }
}

type ProofRow = {
  id: number; started_at: string; ended_at: string; uploaded_by_name: string; uploaded_by_email: string;
  slots: { mc_slot_id: number; drive_url: string | null; drive_folder_id: string | null; slot: { starts_at: string; ends_at: string } | null }[] | null;
};

const numOrNull = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));

/**
 * ที่มาของ GMV ที่ไม่ได้กรอกเอง: Map<mc_slot_id, "trend" ดึงจากไฟล์เจาะไลฟ์ | "manual" Owner แก้เองหลังดึง>
 *   ยังไม่ได้รัน SQL 20261212000000_trend_gmv = ว่าง (ถือว่ากรอกเองทั้งหมด เหมือนเดิม)
 */
export async function gmvSources(db: Db, first: string, last: string) {
  type Row = { id: number; gmv_source: GmvSource };
  const rows = await fetchAll<Row>((from, to) =>
    db.from("mc_slots").select("id, gmv_source").not("gmv_source", "is", null).gte("live_date", first).lte("live_date", last)
      .order("id").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>).catch(() => [] as Row[]);
  return new Map(rows.map((r) => [Number(r.id), r.gmv_source]));
}

/**
 * ยอด GMV ของ slot ของ Mc ในช่วงวันที่: Map<mc_slot_id, GMV> (เฉพาะ slot ที่มียอดแล้ว)
 *   ยังไม่ได้รัน SQL 20261016000000_proof_gmv = ว่าง (หน้าอื่นใช้งานได้ตามเดิม)
 */
export async function gmvBySlot(db: Db, first: string, last: string) {
  const map = new Map<number, SlotGmv>();
  type Row = { id: number; gmv: number | string | null; gmv_input: string | null; gmv_minus: number | string | null };
  try {
    const [rows, sources] = await Promise.all([
      fetchAll<Row>((from, to) =>
        db.from("mc_slots").select("id, gmv, gmv_input, gmv_minus")
          .not("gmv", "is", null).gte("live_date", first).lte("live_date", last)
          .order("id").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>),
      gmvSources(db, first, last),
    ]);
    for (const r of rows) {
      map.set(Number(r.id), { value: Number(r.gmv), input: r.gmv_input ?? null, minus: numOrNull(r.gmv_minus), source: sources.get(Number(r.id)) ?? null });
    }
  } catch (err) {
    console.warn("โหลดยอด GMV ไม่สำเร็จ (รัน SQL 20261016000000_proof_gmv แล้วหรือยัง?):", (err as { message?: string })?.message ?? err);
  }
  return map;
}

/**
 * หลักฐานไลฟ์ที่ผูกกับ slot ของ Mc ในช่วงวันที่: Map<mc_slot_id, หลักฐาน> (ยังไม่ได้รัน SQL = ว่าง)
 *   firstStart / lastEnd = เวลาเริ่มของ slot แรก / เวลาจบของ slot สุดท้ายที่ผูกรูปนี้ (ใช้คิดสาย / ชดเชย)
 */
export async function proofsBySlot(db: Db, first: string, last: string) {
  const map = new Map<number, ProofInfo & { email: string; firstStart: number; lastEnd: number }>();
  const { data, error } = await db.from("live_proofs")
    .select("id, started_at, ended_at, uploaded_by_name, uploaded_by_email, slots:live_proof_slots(mc_slot_id, drive_url, drive_folder_id, slot:mc_slots(starts_at, ends_at))")
    // หลักฐานลงวันที่ของ slot แรก เผื่อ slot ที่ผูกไว้เป็นของวันถัดไป
    .gte("live_date", addDays(first, -1)).lte("live_date", last);
  if (error) {
    console.warn("โหลดหลักฐานไลฟ์ไม่สำเร็จ (รัน SQL live_proofs แล้วหรือยัง?):", error.message);
    return map;
  }
  for (const p of (data ?? []) as unknown as ProofRow[]) {
    const slots = p.slots ?? [];
    const starts = slots.map((s) => (s.slot ? ms(s.slot.starts_at) : NaN)).filter(Number.isFinite);
    const ends = slots.map((s) => (s.slot ? ms(s.slot.ends_at) : NaN)).filter(Number.isFinite);
    for (const s of slots) {
      map.set(Number(s.mc_slot_id), {
        id: Number(p.id), startedAt: p.started_at, endedAt: p.ended_at, by: p.uploaded_by_name, email: p.uploaded_by_email,
        driveUrl: s.drive_url ?? null,
        driveFolderUrl: s.drive_folder_id ? `https://drive.google.com/drive/folders/${s.drive_folder_id}` : null,
        firstStart: starts.length ? Math.min(...starts) : NaN, lastEnd: ends.length ? Math.max(...ends) : NaN,
      });
    }
  }
  return map;
}

/** นาทีสาย / ชดเชยของ slot ของ Mc: ค่าในชีตก่อน ช่องว่าง = คิดจากหลักฐานไลฟ์ */
function mcLateBonus(r: SlotRow, proof: { startedAt: string; endedAt: string; firstStart: number; lastEnd: number } | undefined) {
  return resolveLateBonus(
    { late: r.late_minutes ?? null, bonus: r.bonus_minutes ?? null },
    proof ? proofMinutes(proof, ms(r.starts_at), ms(r.ends_at)) : null,
  );
}

const hm = (t: string) => t.slice(0, 5);
const ms = (ts: string) => Date.parse(ts);
const hoursOf = (r: SlotRow) => (ms(r.ends_at) - ms(r.starts_at)) / 3600_000;

type LateBonus = ReturnType<typeof resolveLateBonus>;
/**
 * เวลาเข้างานจริงจากหมายเหตุ ("เข้า 10:00") -> ชั่วโมงที่ใช้คิดเงิน + สาย / ชดเชย
 *   ใช้ได้: ชั่วโมง = เวลาเข้า ถึงจบ slot และไม่หักสายที่คิดจากหลักฐานไลฟ์ (สายนับจากเวลาเริ่ม slot ซึ่งเวลาเข้าตัดชั่วโมงให้แล้ว)
 *     ค่าสายที่ Owner ใส่ในชีตเองยังหักตามเดิม (ตั้งใจหักเพิ่ม) · ไลฟ์ชดเชยท้าย slot คิดตามเดิม
 *   ใช้ไม่ได้ (bad) = ชั่วโมงเต็ม slot ตามเดิม + ข้อความเตือน
 */
function withCheckIn(r: SlotRow & { remark?: string | null }, lb: LateBonus) {
  const full = hoursOf(r);
  const c = checkInOf(r.remark, ms(r.starts_at), ms(r.ends_at));
  if (!c) return { hours: full, lb, checkIn: null, bad: null };
  if (c.bad) return { hours: full, lb, checkIn: null, bad: `${c.time}: ${c.reason}` };
  const late = lb.lateFromProof ? { lateMinutes: null, lateFromProof: false } : {};
  return { hours: c.hours, lb: { ...lb, ...late }, checkIn: { time: c.time, slotHours: full }, bad: null };
}
/** key จับคู่ slot ข้ามตาราง Mc <-> Admin (platform + เวลาเริ่ม + เวลาจบ) */
const slotKey = (r: Pick<SlotRow, "platform" | "starts_at" | "ends_at">) =>
  `${r.platform}|${ms(r.starts_at)}|${ms(r.ends_at)}`;
const isActive = (r: SlotRow) => r.confirmed !== false && !r.is_cancelled;

export function bkkToday() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}

export async function getSettings(db: Db = createAdminClient()): Promise<Settings> {
  const { data, error } = await db.from("settings").select("*").eq("id", 1).single();
  if (error) throw error;
  return data as Settings;
}

/**
 * เดือนสุดท้ายที่เปิดจอง "YYYY-MM" ของฝั่งนี้ (null = ไม่จำกัด) — แยก TikTok (Mc + Admin เสริม) / Shopee (ผู้ใช้ขอ 2026-12-08)
 *   ยังไม่ได้รัน SQL 20261209000000_platform_split = Shopee ใช้ค่าเดียวกับ TikTok ตามเดิม
 */
export function cutoffMonthOf(s: Settings, side: BookSide = "mc") {
  if (side === "shopee" && s.schedule_cutoff_month_shopee !== undefined) return s.schedule_cutoff_month_shopee || null;
  return s.schedule_cutoff_month || null;
}

/** วันสุดท้ายของเดือนสุดท้ายที่เปิดจองของฝั่งนี้ (null = ไม่จำกัด) */
export function cutoffDate(s: Settings, side: BookSide = "mc") {
  const month = cutoffMonthOf(s, side);
  if (!month) return null;
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

/**
 * ฝั่งที่มีกฎการจองของตัวเอง (ช่วงเปิดจอง / โควต้าต่อวัน)
 *   mc = Mc คิว TikTok (แท็บ Deal Mc) · admin = Admin เสริม · shopee = Mc คิว Shopee (แท็บ MC Shopee)
 */
export type BookSide = "mc" | "admin" | "shopee";
/** ฝั่งของหน้าจอง Mc */
export const sideOfBoard = (board: Board): BookSide => (board === "shopee" ? "shopee" : "mc");
/** ค่า mc_slots.sheet_tab ของหน้าจอง Mc */
export const sheetTabOfBoard = (board: Board) => (board === "shopee" ? "shopee" : "mc");

export const bookWindow = (s: Settings, side: BookSide) =>
  cleanWindow(side === "mc" ? s.book_window_mc : side === "admin" ? s.book_window_admin : s.book_window_shopee);

/** ช่วงเปิดจองที่ใช้กับคนนี้ (คนในรายชื่อจองก่อนได้ช่วงของตัวเอง / ไม่ระบุคน = ช่วงทั่วไป) */
export const personPeriod = (s: Settings, side: BookSide, personId?: number | null) =>
  periodFor(bookWindow(s, side), personId);

/** ช่วงวันที่คนนี้จองได้ตอนนี้ (ช่วงเปิดจอง + วันนี้ + เดือนสุดท้ายที่เปิดจอง) */
export const bookingRange = (s: Settings, side: BookSide, personId?: number | null) =>
  bookRange(personPeriod(s, side, personId), bkkToday(), cutoffDate(s, side));

/** ช่วงเปิดจอง (ทั่วไป) ของแต่ละฝั่งที่หมดภายใน 2 วัน / หมดแล้ว — หน้าแรก + กระดิ่งของ Owner */
export function windowAlerts(s: Settings, roles: BookSide[]) {
  const today = bkkToday();
  return roles.flatMap((role) => {
    const w = windowEnding(personPeriod(s, role), bookingRange(s, role), today, cutoffDate(s, role));
    return w ? [{ role, ...w }] : [];
  });
}

/** ข้อความแจ้งบนหน้าจอง: ตั้งช่วงเปิดจองไว้ = บอกช่วงนั้น / ไม่ได้ตั้ง = "เปิดจองถึงสิ้นเดือน ..." */
export function scheduleNotice(s: Settings, role: BookSide, personId?: number | null) {
  const p = personPeriod(s, role, personId);
  if (p.mode !== "off") return windowNotice(p, bookingRange(s, role, personId));
  const month = cutoffMonthOf(s, role);
  if (!month) return "";
  // ข้อความที่ตั้งเอง (schedule_notice) เขียนไว้สำหรับคิว TikTok · คิว Shopee ใช้ข้อความตามเดือนของตัวเอง
  if (s.schedule_notice && role !== "shopee") return s.schedule_notice;
  const [y, m] = month.split("-").map(Number);
  const label = new Intl.DateTimeFormat("th-TH-u-ca-gregory", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(y, m - 1, 1)));
  return `เปิดจองถึงสิ้นเดือน ${label} เท่านั้น ตารางเดือนถัดไปรออัพเดท`;
}

function toOpenSlot(r: SlotRow): OpenSlot {
  return {
    id: r.id, platform: r.platform, date: r.live_date,
    start: hm(r.start_time), end: hm(r.end_time), startMs: ms(r.starts_at), endMs: ms(r.ends_at),
  };
}

/** slot ของ Mc ที่ยังว่าง ของหน้าจองนี้ (TikTok / Shopee) เฉพาะในช่วงที่คนนี้จองได้ */
export async function openMcSlots(settings: Settings, personId?: number | null, board: Board = "tiktok") {
  const db = createAdminClient();
  const r = bookingRange(settings, sideOfBoard(board), personId);
  if (r.empty) return [];
  const rows = await fetchAll<SlotRow>((from, to) => {
    // slot ที่ "แคน" ในชีต (is_cancelled) ไม่เปิดให้จอง · slot ที่เริ่มไปแล้วแต่ยังไม่จบยังจองได้ (มาช่วยกลางไลฟ์)
    let q = db.from("mc_slots").select(SLOT_COLS).is("mc_id", null).eq("is_cancelled", false)
      .eq("sheet_tab", sheetTabOfBoard(board)).gte("live_date", r.from);
    if (r.to) q = q.lte("live_date", r.to);
    return q.order("starts_at").range(from, to);
  });
  return rows.map(toOpenSlot);
}

/** โควต้าการจองต่อวันของฝั่งนี้ (ตัวเลขเดียวกับที่ฐานข้อมูลใช้ตรวจ) */
export const bookingLimits = (s: Settings, side: BookSide): BookingLimits => side === "mc"
  ? { slotsPerDay: Number(s.mc_max_slots_per_day) || 2, hoursPerDay: Number(s.mc_max_hours_per_day) || 4, blocksPerDay: null, perRequest: Number(s.max_per_request) || 10 }
  : side === "shopee"
    ? { slotsPerDay: Number(s.shopee_max_slots_per_day) || 2, hoursPerDay: Number(s.shopee_max_hours_per_day) || 6, blocksPerDay: null, perRequest: Number(s.max_per_request) || 10 }
    : {
      slotsPerDay: Number(s.admin_max_slots_per_day) || 4, hoursPerDay: Number(s.admin_max_hours_per_day) || 8,
      blocksPerDay: Number(s.admin_max_blocks_per_day) || 2, perRequest: Number(s.max_per_request) || 10,
    };

/**
 * คิวที่คนนี้มีอยู่แล้วตั้งแต่วันนี้ (ไม่นับที่ยกเลิก) ใช้เช็กโควต้า / เวลาทับ ก่อนกดจอง
 *   board (Mc) = หน้าจองที่เปิดอยู่: คิวของอีกหน้าติด other (ตรวจเวลาทับ แต่ไม่นับโควต้าต่อวัน เหมือนฐานข้อมูล)
 */
export async function upcomingQueues(role: "mc" | "admin", personId: number, board: Board = "tiktok") {
  const table = role === "mc" ? "mc_slots" : "admin_slots";
  const col = role === "mc" ? "mc_id" : "admin_id";
  const rows = await fetchAll<SlotRow & { sheet_tab?: string }>((from, to) =>
    createAdminClient().from(table).select(`${SLOT_COLS}${role === "mc" ? ", sheet_tab" : ""}`).eq(col, personId).gte("live_date", addDays(bkkToday(), -1))
      .or("confirmed.is.null,confirmed.eq.true").order("starts_at").range(from, to) as unknown as PromiseLike<{ data: (SlotRow & { sheet_tab?: string })[] | null; error: unknown }>);
  return rows.filter((r) => !r.is_cancelled).map((r) => ({
    date: r.live_date, startMs: ms(r.starts_at), endMs: ms(r.ends_at),
    ...(role === "mc" && (r.sheet_tab ?? "mc") !== sheetTabOfBoard(board) ? { other: true } : {}),
  }));
}

/** slot ที่รอ Admin เสริม (เฉพาะในช่วงที่เปิดจอง) + ชื่อ Mc ที่ไลฟ์ใน slot นั้น */
export async function openAdminSlots(settings: Settings, personId?: number | null) {
  const db = createAdminClient();
  const r = bookingRange(settings, "admin", personId);
  if (r.empty) return [];
  const rows = await fetchAll<SlotRow>((from, to) => {
    let q = db.from("admin_slots").select(SLOT_COLS).is("admin_id", null).eq("needs_extra_admin", true).eq("is_cancelled", false)
      .gte("live_date", r.from);
    if (r.to) q = q.lte("live_date", r.to);
    return q.order("starts_at").range(from, to);
  });
  if (!rows.length) return [];

  const pairs = await pairMap("mc_slots", rows[0].live_date, rows[rows.length - 1].live_date);
  return rows.map((r) => {
    const mc = pairs.get(slotKey(r));
    return { ...toOpenSlot(r), pairName: mc ? `Mc ${mc.name}` : "" };
  });
}

/** { slotKey: { name, phone, campaign } } ของอีกฝั่งในช่วงวันที่ (เฉพาะคิวที่ยังไม่ยกเลิก) · campaign มีเฉพาะฝั่ง Mc */
async function pairMap(table: "mc_slots" | "admin_slots", firstDate: string, lastDate: string) {
  const db = createAdminClient();
  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  type Row = SlotRow & { person: { name: string; phone: string | null } | null; campaign?: string | null };
  const rows = await fetchAll<Row>((from, to) =>
    db.from(table)
      .select(`${SLOT_COLS}, ${table === "mc_slots" ? "campaign, " : ""}person:staff!${personCol}(name, phone)`)
      .not(personCol, "is", null)
      .gte("live_date", firstDate)
      // เผื่อ slot ข้ามเที่ยงคืนที่ไปตรงกับวันถัดไป
      .lte("live_date", lastDate)
      .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>,
  );
  const map = new Map<string, { name: string; phone: string; campaign: string }>();
  for (const r of rows) {
    if (r.person && isActive(r)) map.set(slotKey(r), { name: r.person.name, phone: r.person.phone ?? "", campaign: canonicalCampaign(r.campaign) });
  }
  return map;
}

/** คิวของฉันในเดือนที่เลือก (ไม่นับแถวที่ confirmed = false) */
export async function mySlots(role: "mc" | "admin", personId: number, first: string, last: string): Promise<MyItem[]> {
  const db = createAdminClient();
  const table = role === "mc" ? "mc_slots" : "admin_slots";
  const personCol = role === "mc" ? "mc_id" : "admin_id";
  type Row = SlotRow & { remark: string | null; campaign?: string | null; sheet_tab?: string | null };
  const rows = await fetchAll<Row>((from, to) =>
    db.from(table).select(`${SLOT_COLS}, remark${role === "mc" ? ", campaign, sheet_tab" : ""}`).eq(personCol, personId)
      .gte("live_date", first).lte("live_date", last)
      .or("confirmed.is.null,confirmed.eq.true")
      .order("starts_at").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>,
  );
  const [pairs, proofs] = await Promise.all([
    pairMap(role === "mc" ? "admin_slots" : "mc_slots", first, last),
    // Mc: สาย / ชดเชยที่ไม่ได้ใส่ในชีต คิดจากหลักฐานไลฟ์ (ตรงกับสรุปรายเดือนของเจ้าของ)
    role === "mc" ? proofsBySlot(db, first, last) : null,
  ]);
  return rows.map((r) => {
    const p = pairs.get(slotKey(r));
    const lb = role === "mc"
      ? mcLateBonus(r, proofs?.get(Number(r.id)))
      : { lateMinutes: r.late_minutes ?? null, bonusMinutes: r.bonus_minutes ?? null, lateFromProof: false, bonusFromProof: false };
    // เข้างานกลาง slot ("เข้า 10:00") = ชั่วโมง / เงินตามเวลาที่ทำจริง (ตรงกับสรุปของเจ้าของ)
    const ci = withCheckIn(r, lb);
    return {
      ...toOpenSlot(r),
      hours: ci.hours,
      status: r.status,
      cancelled: r.is_cancelled,
      ...ci.lb,
      checkIn: ci.checkIn,
      pairName: p ? (role === "admin" ? `Mc ${p.name}` : p.name) : "",
      pairPhone: p?.phone ?? "",
      // Campaign อยู่ที่ slot ของ Mc (Admin ใช้ของ slot Mc ที่ไลฟ์ด้วยกัน)
      campaign: role === "mc" ? canonicalCampaign(r.campaign) : p?.campaign ?? "",
      // คิว Shopee (แท็บ MC Shopee) คิดค่าจ้าง Shopee ถ้าตั้งแยกไว้
      ...(r.sheet_tab === "shopee" ? { shopee: true } : {}),
    };
  });
}

/**
 * คิวที่ยกเลิกผ่านเว็บในช่วงวันที่ (Mc / Admin เสริมกดยกเลิกเอง)
 *   ตอนยกเลิก ระบบเอาชื่อออกจาก slot (slot กลับไปว่างให้คนอื่นจอง) จึงไม่เหลือร่องรอยใน slot -> อ่านจากประวัติ booking_logs
 *   นับ 1 ครั้งต่อคนต่อ slot (ยกเลิกล่าสุด) · จองกลับมาเองหรือถูกใส่ชื่อกลับแล้ว = ไม่นับ
 */
async function webCancels(db: Db, first: string, last: string) {
  type Log = {
    at: string; email: string; name: string; action: string; slot_table: string; slot_id: number;
    platform: string | null; live_date: string | null; time_range: string | null;
  };
  const [logs, staff] = await Promise.all([
    fetchAll<Log>((from, to) =>
      db.from("booking_logs")
        .select("at, email, name, action, slot_table, slot_id, platform, live_date, time_range")
        .in("action", ["ยกเลิกคิว", "ยกเลิกคิว Admin"]).eq("result", "สำเร็จ")
        .gte("live_date", first).lte("live_date", last)
        .order("at", { ascending: false }).range(from, to) as unknown as PromiseLike<{ data: Log[] | null; error: unknown }>),
    fetchAll<{ id: number; role: string; name: string; email: string | null }>((from, to) =>
      db.from("staff").select("id, role, name, email").in("role", ["mc", "admin"]).range(from, to)),
  ]);
  if (!logs.length) return [];
  const byEmail = new Map(staff.filter((s) => s.email).map((s) => [`${s.role}|${s.email!.toLowerCase()}`, s]));
  const byName = new Map(staff.map((s) => [`${s.role}|${s.name}`, s]));

  // slot ตอนนี้: เวลาจริง + ใครอยู่ใน slot (ไว้ดูว่าจองกลับมาแล้วหรือยัง)
  type Cur = { id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string; who: number | null; is_cancelled: boolean };
  const slots = new Map<string, Cur>();
  for (const [table, col] of [["mc_slots", "mc_id"], ["admin_slots", "admin_id"]] as const) {
    const ids = [...new Set(logs.filter((l) => l.slot_table === table).map((l) => Number(l.slot_id)))];
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await db.from(table)
        .select(`id, platform, live_date, start_time, end_time, starts_at, ends_at, who:${col}, is_cancelled`)
        .in("id", ids.slice(i, i + 200)).overrideTypes<Cur[], { merge: false }>();
      for (const s of data ?? []) slots.set(`${table}|${s.id}`, s);
    }
  }

  const out: { type: "Mc" | "Admin"; name: string; at: string; platform: string; date: string; start: string; end: string; startMs: number; endMs: number }[] = [];
  const seen = new Set<string>();
  for (const l of logs) {
    const type = l.slot_table === "admin_slots" ? "Admin" : "Mc";
    const role = type === "Mc" ? "mc" : "admin";
    // คนที่ยกเลิก: จากอีเมล (ชื่อปัจจุบัน) ไม่เจอ = จากชื่อในประวัติ / ลบรายชื่อออกไปแล้ว = ไม่นับ
    const p = byEmail.get(`${role}|${String(l.email).toLowerCase()}`) ?? byName.get(`${role}|${String(l.name ?? "").replace(/^mc\s*/i, "").trim()}`);
    if (!p) continue;
    const s = slots.get(`${l.slot_table}|${l.slot_id}`);
    if (s && s.who === p.id && !s.is_cancelled) continue; // จองกลับมาแล้ว
    // slot ถูกลบไปแล้ว: ใช้เวลาที่จดไว้ในประวัติ
    const [a, b] = String(l.time_range ?? "").split("-").map((x) => x.trim().slice(0, 5));
    const date = s?.live_date ?? l.live_date;
    if (!date || (!s && !(a && b))) continue;
    const start = s ? hm(s.start_time) : a, end = s ? hm(s.end_time) : b;
    const startMs = s ? ms(s.starts_at) : Date.parse(`${date}T${start}:00+07:00`);
    let endMs = s ? ms(s.ends_at) : Date.parse(`${date}T${end}:00+07:00`);
    if (endMs <= startMs) endMs += 86400_000;
    const platform = s?.platform ?? l.platform ?? "";
    // ยกเลิกซ้ำ slot เดิม (หรือ slot เวลาเดียวกันที่ถูกสร้างใหม่) นับครั้งล่าสุดครั้งเดียว
    const once = `${role}|${p.id}|${platform}|${startMs}|${endMs}`;
    if (seen.has(once)) continue;
    seen.add(once);
    out.push({
      type, name: type === "Mc" ? `Mc ${p.name}` : p.name, at: l.at, platform, date, start, end, startMs, endMs,
    });
  }
  return out;
}

/** สรุปรายเดือนสำหรับเจ้าของ (ชั่วโมง/slot/วัน/ค่าจ้าง ของ Mc และ Admin) */
export async function ownerSummary(key: string, first: string, last: string): Promise<Omit<OwnerSummary, "scope">> {
  const db = createAdminClient();
  // เรทที่ล็อกไว้ของเดือนนี้ (เปลี่ยนเรทภายหลัง / โอนแล้ว — src/lib/pay-months.ts) ไม่มี = เรทปัจจุบัน
  // ค่าจ้าง Shopee รายคน (SQL 20261116000000_shopee_rate · ยังไม่ได้รัน = ไม่มี ไลฟ์ Shopee ใช้เรทเดียวกับ TikTok)
  const shopeeRates = db.from("staff").select("id, shopee_rate").eq("role", "mc").not("shopee_rate", "is", null)
    .then(({ data, error }) => new Map((error ? [] : data ?? []).map((s) => [Number(s.id), Number(s.shopee_rate) || null])));
  // จ่ายค่าตัวผ่าน Mc อีกคน (SQL 20261117000000_pay_to · ยังไม่ได้รัน = ทุกคนรับเงินเอง) Map<staff_id, คนรับเงิน>
  const payTos = db.from("staff").select("id, pay_to_id").eq("role", "mc").not("pay_to_id", "is", null)
    .then(async ({ data, error }) => {
      const rows = error ? [] : data ?? [];
      const ids = [...new Set(rows.map((r) => Number(r.pay_to_id)))];
      const { data: payees } = ids.length
        ? await db.from("staff").select("id, name, is_salaried").in("id", ids)
        : { data: [] as { id: number; name: string; is_salaried: boolean | null }[] };
      const byId = new Map((payees ?? []).map((p) => [Number(p.id), p]));
      return new Map(rows.flatMap((r) => (byId.has(Number(r.pay_to_id)) ? [[Number(r.id), byId.get(Number(r.pay_to_id))!] as const] : [])));
    });
  // ค่ารถ Admin รายคน (SQL 20261119000000_admin_travel · ยังไม่ได้รัน = ไม่มีใครได้ค่ารถ)
  const travels = db.from("staff").select("id, travel_allowance").eq("role", "admin").not("travel_allowance", "is", null)
    .then(({ data, error }) => new Map((error ? [] : data ?? []).map((s) => [Number(s.id), Number(s.travel_allowance) || null])));
  const [settings, locked, shopeeRateOf, payToOf, travelOf] = await Promise.all([getSettings(db), lockedRates(key), shopeeRates, payTos, travels]);
  type Person = { id: number; name: string; hourly_rate: number | null; commit_tiers: unknown; is_salaried: boolean | null };
  type Row = SlotRow & { person: Person | null; campaign?: string | null; remark?: string | null; sheet_tab?: string | null };

  const load = (table: "mc_slots" | "admin_slots", personCol: string) =>
    fetchAll<Row>((from, to) =>
      db.from(table)
        // Campaign อยู่ที่ slot ของ Mc (ฝั่ง Admin ใช้ของ slot Mc เดียวกัน) · แท็บของ slot Mc (MC Shopee = ไลฟ์ Shopee คิดเรท Shopee)
        .select(`${SLOT_COLS}, remark, ${table === "mc_slots" ? "campaign, sheet_tab, " : ""}person:staff!${personCol}(id, name, hourly_rate, commit_tiers, is_salaried)`)
        .not(personCol, "is", null)
        .gte("live_date", first).lte("live_date", last)
        .or("confirmed.is.null,confirmed.eq.true")
        .order("starts_at").range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>,
    );
  const [mcAll, adminAll, proofs, gmvs, cancelAll] = await Promise.all([
    load("mc_slots", "mc_id"), load("admin_slots", "admin_id"), proofsBySlot(db, first, last), gmvBySlot(db, first, last),
    webCancels(db, first, last),
  ]);
  // บัญชีทดสอบ (ชื่อมี "ทดสอบ" / "test") ไม่นับในสรุปรายเดือน / ไฟล์เบิก
  const real = (r: Row) => !r.person || !isTestAccount(r.person.name);
  const mcRows = mcAll.filter(real), adminRows = adminAll.filter(real);
  const cancels = cancelAll.filter((c) => !isTestAccount(c.name));
  // หลักฐานไลฟ์ผูกกับ slot ของ Mc -> ฝั่ง Admin ของ slot เดียวกันใช้หลักฐานเดียวกัน
  const proofOf = new Map<string, ProofInfo>();
  const gmvOf = new Map<string, number>();
  const campaignOf = new Map<string, string>();
  // slot ที่ Mc เป็น Mc ประจำ (เงินเดือน) = ไม่ต้องแนบหลักฐาน (ฝั่ง Admin ของ slot เดียวกันก็ไม่ต้อง)
  const salaried = new Set<string>();
  for (const r of mcRows) {
    if (r.campaign?.trim() && !r.is_cancelled) campaignOf.set(slotKey(r), r.campaign.trim());
    const p = proofs.get(Number(r.id));
    if (p) proofOf.set(slotKey(r), { id: p.id, startedAt: p.startedAt, endedAt: p.endedAt, by: p.by, driveUrl: p.driveUrl, driveFolderUrl: p.driveFolderUrl });
    if (r.person?.is_salaried && !r.is_cancelled) salaried.add(slotKey(r));
    // GMV กรอกที่ slot ของ Mc -> ฝั่ง Admin ของ slot เดียวกันใช้ยอดเดียวกัน
    const g = gmvs.get(Number(r.id));
    if (g && !r.is_cancelled) gmvOf.set(slotKey(r), g.value);
  }
  // Mc คนเดียวไลฟ์ต่อกันหลาย slot แล้วกรอก GMV แค่ slot สุดท้าย -> slot ก่อนหน้าที่ว่าง = "รวมใน GMV ของ slot นั้น"
  const live = mcRows.filter((r) => !r.is_cancelled && r.person);
  const coveredBy = new Map<string, string>(); // slotKey ของ slot ที่ว่าง -> "21:30–23:30"
  for (const [id, by] of gmvCoverage(live.map((r) => ({
    id: Number(r.id), platform: r.platform, startMs: ms(r.starts_at), endMs: ms(r.ends_at),
    gmv: gmvs.get(Number(r.id))?.value ?? null, who: r.person!.name,
  })))) {
    const r = live.find((x) => Number(x.id) === id)!, t = live.find((x) => Number(x.id) === by.id)!;
    coveredBy.set(slotKey(r), `${hm(t.start_time)}–${hm(t.end_time)}`);
  }

  const rates: OwnerSummary["rates"] = {
    mc: {}, admin: {}, shopee: {}, defaultMc: Number(settings.default_mc_rate) || 0, defaultAdmin: Number(settings.default_admin_rate) || 0,
  };
  const details: (OwnerDetail & { key: string })[] = [];
  const persons = new Map<string, Person>(); // "Mc|ชื่อ" -> ข้อมูลค่าจ้างของคนนั้น
  const collect = (rows: Row[], type: "Mc" | "Admin") => {
    for (const r of rows) {
      if (!r.person) continue;
      const name = type === "Mc" ? `Mc ${r.person.name}` : r.person.name;
      persons.set(`${type}|${name}`, r.person);
      // Mc: สาย / ชดเชยในชีตก่อน ช่องว่าง = คิดจากหลักฐานไลฟ์ / Admin: จากชีตอย่างเดียว
      const lb0 = type === "Mc"
        ? mcLateBonus(r, proofs.get(Number(r.id)))
        : { lateMinutes: r.late_minutes ?? null, bonusMinutes: r.bonus_minutes ?? null, lateFromProof: false, bonusFromProof: false };
      // เข้างานกลาง slot ("เข้า 10:00" ในหมายเหตุ): ชั่วโมง = เวลาเข้า ถึงจบ slot (ทุกที่ที่ใช้ชั่วโมง / เงินใช้ค่านี้)
      const ci = withCheckIn(r, lb0);
      details.push({
        type, name, date: r.live_date, start: hm(r.start_time), end: hm(r.end_time), platform: r.platform,
        hours: ci.hours, startMs: ms(r.starts_at), status: r.status, cancelled: r.is_cancelled, pair: "", key: slotKey(r),
        ...ci.lb, checkIn: ci.checkIn, checkInBad: ci.bad,
        proof: proofOf.get(slotKey(r)) ?? null,
        // ไม่ต้องแนบหลักฐาน: Mc ประจำ / คิว Shopee (ไม่มี Admin ของ slot ที่เป็นคนแนบ — เกณฑ์เดียวกับหน้าแรก)
        noProof: salaried.has(slotKey(r)) || (type === "Mc" && r.sheet_tab === "shopee"),
        gmv: gmvOf.get(slotKey(r)) ?? null,
        gmvCoveredBy: coveredBy.get(slotKey(r)) ?? null,
        campaign: (type === "Mc" ? r.campaign?.trim() : campaignOf.get(slotKey(r))) || "",
        // หมายเหตุในชีต ("Admin เสริม" เป็นป้ายเปิดรับ Admin ไม่ใช่หมายเหตุ)
        remark: String(r.remark ?? "").replace(/^\s*Admin เสริม\s*/, "").trim(),
        ...(type === "Mc" && r.sheet_tab === "shopee" ? { shopee: true } : {}),
        slotId: Number(r.id),
      });
    }
  };
  collect(mcRows, "Mc");
  collect(adminRows, "Admin");
  // ค่ารถ Admin: คิวเลิก 23:30 วันละครั้ง · เดือนที่ล็อกเรทไว้ใช้ค่ารถตอนล็อก · Admin ประจำ (เงินเดือน) ไม่คิด
  for (const [name, info] of persons) {
    if (!name.startsWith("Admin|")) continue;
    const lock = locked.get(Number(info.id));
    const amount = (lock ? lock.salaried : info.is_salaried) ? null : lock ? lock.travel : travelOf.get(Number(info.id));
    if (!amount) continue;
    for (const d of travelPicks(details.filter((x) => x.type === "Admin" && x.name === info.name))) d.travel = amount;
  }
  // ยกเลิกผ่านเว็บ: นับในช่อง "ยกเลิก" ของคนที่กดยกเลิก (ไม่มีชั่วโมง / ไม่มีเงิน)
  for (const c of cancels) {
    details.push({
      type: c.type, name: c.name, date: c.date, start: c.start, end: c.end, platform: c.platform,
      hours: (c.endMs - c.startMs) / 3600_000, startMs: c.startMs, status: "ยกเลิกผ่านเว็บ", cancelled: true, cancelledAt: c.at,
      pair: "", key: `${c.platform}|${c.startMs}|${c.endMs}`,
      lateMinutes: null, bonusMinutes: null, lateFromProof: false, bonusFromProof: false,
      proof: null, noProof: false, gmv: null, gmvCoveredBy: null, campaign: campaignOf.get(`${c.platform}|${c.startMs}|${c.endMs}`) ?? "",
      ...(c.type === "Mc" && isShopeePlatform(c.platform) ? { shopee: true } : {}),
    });
  }

  // จับคู่ Mc <-> Admin ของ slot เดียวกัน
  const byKey = new Map<string, { Mc?: string; Admin?: string }>();
  for (const d of details) if (!d.cancelled) byKey.set(d.key, { ...byKey.get(d.key), [d.type]: d.name });
  for (const d of details) d.pair = byKey.get(d.key)?.[d.type === "Mc" ? "Admin" : "Mc"] ?? "";
  details.sort((a, b) => a.type.localeCompare(b.type) || a.startMs - b.startMs);

  const summarize = (type: "Mc" | "Admin"): OwnerPerson[] => {
    const people = new Map<string, { slots: number; hours: number; shopeeHours: number; paid: number; late: number; bonus: number; days: Set<string>; cancelled: number }>();
    for (const d of details) {
      if (d.type !== type) continue;
      const p = people.get(d.name) ?? { slots: 0, hours: 0, shopeeHours: 0, paid: 0, late: 0, bonus: 0, days: new Set<string>(), cancelled: 0 };
      people.set(d.name, p);
      if (d.cancelled) { p.cancelled++; continue; }
      p.slots++;
      p.hours += d.hours;
      if (d.shopee) p.shopeeHours += d.hours;
      // ชั่วโมงที่ได้เงิน = หลังหักมาสาย + ไลฟ์ชดเชย (ปัดขึ้นทีละ 15 นาที)
      p.paid += slotPaidHours(d.hours, d.lateMinutes, d.bonusMinutes);
      p.bonus += bonusPaidMinutes(d.bonusMinutes);
      if (lateCut(d.lateMinutes) > 0) p.late++;
      p.days.add(d.date);
    }
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const defaultRate = type === "Mc" ? rates.defaultMc : rates.defaultAdmin;
    return [...people.entries()]
      .map(([name, p]) => {
        // ค่าจ้าง/ชม. ของเดือนนี้: รายคน (ไม่ตั้ง = ค่าเริ่มต้น) แล้วดูเทียร์ Commit จากชั่วโมงที่จองทั้งเดือน
        // Mc ประจำ / Admin ประจำ (เงินเดือน) ไม่คิดค่าจ้างรายชั่วโมง
        // Mc ที่ตั้งค่าจ้าง Shopee แยก: ไลฟ์ Shopee คิดเรทนั้นคงที่ · Commit นับเฉพาะชั่วโมง TikTok (src/lib/pay.ts platformRates)
        const info = persons.get(`${type}|${name}`);
        const lock = info ? locked.get(Number(info.id)) : undefined;
        const salaried = lock ? lock.salaried : !!info?.is_salaried;
        const base = salaried ? 0 : lock ? lock.rate : Number(info?.hourly_rate) || defaultRate;
        const shopeeRate = salaried || type !== "Mc" ? null : lock ? lock.shopeeRate : info ? shopeeRateOf.get(Number(info.id)) ?? null : null;
        const m = platformRates(base, salaried ? [] : lock ? lock.tiers : cleanTiers(info?.commit_tiers), shopeeRate, p.hours - p.shopeeHours, p.shopeeHours);
        if (m.rate) (type === "Mc" ? rates.mc : rates.admin)[name] = m.rate;
        if (type === "Mc" && p.shopeeHours > 0 && m.shopeeRate) rates.shopee![name] = m.shopeeRate;
        return {
          name, slots: p.slots, hours: r2(p.hours), paidHours: r2(p.paid), lateSlots: p.late, bonusMinutes: p.bonus,
          days: p.days.size, cancelled: p.cancelled, salaried,
          commit: m.hasCommit ? { tiers: m.tiers, baseRate: base, tier: m.tier, next: m.next, ...(m.split ? { hours: r2(m.commitHours) } : {}) } : null,
          ...(info ? { staffId: Number(info.id) } : {}),
          // จ่ายค่าตัวผ่าน Mc อีกคน (Mc ในเครือ): ยอดเงินรวมอยู่กับคนนั้น
          ...(type === "Mc" && info && payToOf.has(Number(info.id)) ? { payTo: `Mc ${payToOf.get(Number(info.id))!.name}` } : {}),
        } as OwnerPerson;
      })
      .sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name, "th"));
  };

  // คนรับเงินแทนที่เดือนนี้ไม่มีคิวของตัวเอง: ใส่แถวว่างไว้ (ไว้รวมยอด + บันทึกโอน)
  const mc = summarize("Mc");
  for (const payee of new Map([...payToOf.values()].map((p) => [Number(p.id), p])).values()) {
    const name = `Mc ${payee.name}`;
    if (mc.some((p) => p.payTo === name) && !mc.some((p) => p.name === name)) {
      mc.push({ name, slots: 0, hours: 0, paidHours: 0, lateSlots: 0, bonusMinutes: 0, days: 0, cancelled: 0, salaried: !!payee.is_salaried, commit: null, staffId: Number(payee.id) });
    }
  }

  return {
    ok: true, month: key, rates, mc, admin: summarize("Admin"),
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    details: details.map(({ key, ...d }) => d),
  };
}

/**
 * slot ที่คนนี้เพิ่งจอง / รับเองผ่านเว็บไม่เกิน UNDO_MINUTES นาที -> Map(slot id, เวลาที่จองล่าสุด ms)
 *   ใช้ยกเลิกคิวที่กดพลาดได้แม้ช่วงกลางคืน (src/lib/cancel-rule.ts) · อ่านไม่ได้ = ว่าง (กลับไปใช้กฎกลางคืนตามเดิม)
 */
export async function recentBookings(email: string, role: "mc" | "admin", slotIds?: number[]) {
  const out = new Map<number, number>();
  if (!email) return out;
  let q = createAdminClient().from("booking_logs").select("at, slot_id")
    .eq("email", email).eq("action", BOOK_ACTION[role]).eq("result", "สำเร็จ")
    .eq("slot_table", role === "mc" ? "mc_slots" : "admin_slots")
    .gte("at", new Date(Date.now() - (UNDO_MINUTES + 1) * 60_000).toISOString());
  if (slotIds?.length) q = q.in("slot_id", slotIds);
  const { data, error } = await q.order("at", { ascending: false }).limit(200);
  if (error) return out;
  for (const x of data ?? []) {
    const id = Number(x.slot_id);
    if (!out.has(id)) out.set(id, Date.parse(String(x.at)));
  }
  return out;
}

/** บันทึกประวัติ (พลาดก็ไม่ให้การจองล้ม) */
export async function writeLogs(entries: {
  email: string; role: string; name: string; action: string; slot_table: string; slot_id: number; result: string;
}[]) {
  if (!entries.length) return;
  const db = createAdminClient();
  try {
    const ids = entries.map((e) => e.slot_id);
    const { data } = await db.from(entries[0].slot_table).select("id, platform, live_date, start_time, end_time").in("id", ids);
    const info = new Map((data ?? []).map((r) => [r.id as number, r]));
    await db.from("booking_logs").insert(entries.map((e) => {
      const s = info.get(e.slot_id);
      return {
        ...e,
        platform: s?.platform ?? null,
        live_date: s?.live_date ?? null,
        time_range: s ? `${hm(s.start_time)}-${hm(s.end_time)}` : null,
      };
    }));
  } catch (err) {
    console.warn("เขียน Log ไม่สำเร็จ:", err);
  }
}
