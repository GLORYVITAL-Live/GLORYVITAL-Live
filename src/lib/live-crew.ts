import "server-only";
import { slotPlatformOf } from "@/lib/campaign-data";
import { fetchAll, gmvSources } from "@/lib/data";
import { platformLabel } from "@/lib/platform";
import { LIVE_OWNER_OURS } from "@/lib/live-owners";
import { crewKey, type LiveCrew } from "@/lib/live-stats";
import type { TrendSlot } from "@/lib/live-trend";
import { ownerText, spanMs } from "@/lib/plan-clash";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * ไลฟ์แต่ละไลฟ์ (ไฟล์ Export) ใครไลฟ์ / แคมเปญอะไร: จับคู่กับ slot ของช่องเดียวกันที่เวลาซ้อนกัน
 *   1) slot ของเรา (แท็บ Deal Mc / Admin เสริม) 2) แพลนในเว็บ (Agency TDH / Shopee In house / Infinite / MCN)
 *   บัญชี -> ช่องใน slot ใช้ตารางเดียวกับอันดับ Mc (lib/campaign-data) · ซ้อนกันน้อยกว่า 10 นาทีไม่นับ (คาบเกี่ยวรอยต่อ slot)
 *   ไลฟ์ที่นำเข้าจากชีต (ไม่มีเวลาเริ่มจริง ตั้งเป็น 00:0x) จับคู่ไม่ได้
 */

type SlotRow = {
  platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
  person: { name: string } | null;
};
type McRow = SlotRow & { id: number; campaign: string | null; gmv: number | string | null };
type AgencyRow = { agency: string; platform: string; live_date: string; start_time: string; end_time: string };
/** ช่วงที่ไลฟ์ (slot ของเรา / แพลนในเว็บ) ที่ใช้จับคู่ · admin = null คือแพลนกลุ่มภายนอก (id = null) · gmv = ยอดที่บันทึกไว้ใน slot */
type Hit = { id: number | null; startMs: number; endMs: number; start: string; end: string; mc: string; admin: string | null; campaign: string; gmv: number | null };

const MIN_OVERLAP_MS = 10 * 60_000;
const hm = (t: string) => t.slice(0, 5);
const bkkDate = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const slotKey = (r: SlotRow) => `${r.platform.trim().toLowerCase()}|${Date.parse(r.starts_at)}|${Date.parse(r.ends_at)}`;
/** ชื่อกลุ่มแพลนในเว็บ (เหมือนหน้า Plan Slot Live) */
const agencyLabel = (a: string) => ownerText(a);

/** ชื่อของช่วงที่ต่อกัน: คนเดียวทั้งไลฟ์ = ชื่ออย่างเดียว / หลายคน = ชื่อ (ช่วงเวลา) ชื่อเดิมที่ต่อกันรวมเป็นช่วงเดียว */
function names(list: { name: string; start: string; end: string }[]) {
  const runs: { name: string; start: string; end: string }[] = [];
  for (const x of list) {
    const last = runs.at(-1);
    if (last && last.name === x.name && last.end === x.start) last.end = x.end;
    else runs.push({ ...x });
  }
  return new Set(runs.map((r) => r.name)).size <= 1 ? (runs[0]?.name ?? "") : runs.map((r) => `${r.name} (${r.start}–${r.end})`).join(" · ");
}

/** slot ของเรา + แพลนในเว็บ ช่วงวัน [dayFrom, dayTo] แยกตามช่องใน slot (ตัวพิมพ์เล็ก) */
async function loadHits(db: ReturnType<typeof createAdminClient>, dayFrom: string, dayTo: string) {
  const [mcRows, adminRows, agencyRows] = await Promise.all([
    fetchAll<McRow>((a, b) =>
      db.from("mc_slots").select("id, platform, live_date, start_time, end_time, starts_at, ends_at, campaign, gmv, person:staff!mc_id(name)")
        .eq("is_cancelled", false).gte("live_date", dayFrom).lte("live_date", dayTo).order("id").range(a, b) as never),
    fetchAll<SlotRow>((a, b) =>
      db.from("admin_slots").select("platform, live_date, start_time, end_time, starts_at, ends_at, person:staff!admin_id(name)")
        .eq("is_cancelled", false).gte("live_date", dayFrom).lte("live_date", dayTo).order("id").range(a, b) as never),
    // ยังไม่ได้รัน SQL ตาราง agency_slots = ไม่ใช้แพลนในเว็บ
    fetchAll<AgencyRow>((a, b) =>
      db.from("agency_slots").select("agency, platform, live_date, start_time, end_time")
        .gte("live_date", dayFrom).lte("live_date", dayTo).order("id").range(a, b) as never).catch(() => [] as AgencyRow[]),
  ]);
  const admins = new Map(adminRows.map((r) => [slotKey(r), r.person?.name ?? ""]));
  const byPlatform = new Map<string, Hit[]>();
  const push = (platform: string, h: Hit) => {
    const p = platform.trim().toLowerCase();
    byPlatform.set(p, [...(byPlatform.get(p) ?? []), h]);
  };
  for (const r of mcRows) {
    push(r.platform, {
      id: Number(r.id), startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at), start: hm(r.start_time), end: hm(r.end_time),
      mc: r.person?.name ? `Mc ${r.person.name}` : "Mc ว่าง", admin: admins.get(slotKey(r)) || "Admin ว่าง", campaign: (r.campaign ?? "").trim(),
      gmv: r.gmv === null ? null : Number(r.gmv),
    });
  }
  for (const r of agencyRows) {
    const { startMs, endMs } = spanMs({ date: r.live_date, platform: r.platform, start: hm(r.start_time), end: hm(r.end_time) });
    push(r.platform, { id: null, startMs, endMs, start: hm(r.start_time), end: hm(r.end_time), mc: agencyLabel(r.agency), admin: null, campaign: "", gmv: null });
  }
  return byPlatform;
}

/**
 * คิวของไลฟ์หนึ่งไลฟ์ (หน้า "เจาะไลฟ์" ราย 30 นาที): slot ของช่องเดียวกันที่ซ้อนกับช่วงไลฟ์ เรียงตามเวลา
 *   บัญชีที่ไม่ได้ผูกกับช่องใน slot = ไม่มีคิว
 */
export async function sessionSlots(platform: string, accountId: string, fromMs: number, toMs: number): Promise<TrendSlot[]> {
  const ch = slotPlatformOf(platform, accountId);
  if (!ch) return [];
  const db = createAdminClient(), dayFrom = bkkDate(fromMs - 86400_000), dayTo = bkkDate(toMs + 86400_000);
  const [byPlatform, sources] = await Promise.all([loadHits(db, dayFrom, dayTo), gmvSources(db, dayFrom, dayTo)]);
  return (byPlatform.get(ch.toLowerCase()) ?? [])
    .filter((h) => h.endMs > fromMs && h.startMs < toMs)
    .sort((a, b) => a.startMs - b.startMs)
    .map((h) => ({
      start: h.startMs, end: h.endMs, label: `${h.start}–${h.end}`, mc: h.mc, admin: h.admin, campaign: h.campaign, gmv: h.gmv, ours: h.admin !== null,
      gmvSource: h.id === null ? null : sources.get(h.id) ?? null,
    }));
}

export async function liveCrew(fromMs: number, toMs: number): Promise<Record<string, LiveCrew>> {
  const db = createAdminClient();
  const from = new Date(fromMs).toISOString(), to = new Date(toMs).toISOString();
  // slot เผื่อวันก่อน / หลัง: ไลฟ์ข้ามเที่ยงคืน และ slot หลังเที่ยงคืนที่นับเป็นวันก่อน
  const dayFrom = bkkDate(fromMs - 86400_000), dayTo = bkkDate(toMs + 86400_000);
  const [sessions, byPlatform, ownerRows] = await Promise.all([
    fetchAll<{ platform: string; account_id: string; started_at: string; duration_sec: number }>((a, b) =>
      db.from("live_sessions").select("platform, account_id, started_at, duration_sec")
        .gte("started_at", from).lt("started_at", to).order("id").range(a, b) as never),
    loadHits(db, dayFrom, dayTo),
    // กลุ่มภายนอกที่บันทึกไว้กับไลฟ์ (ยังไม่ได้รัน SQL 20261127000000_live_owner = ไม่มี)
    fetchAll<{ platform: string; account_id: string; started_at: string; live_owner: string }>((a, b) =>
      db.from("live_sessions").select("platform, account_id, started_at, live_owner")
        .not("live_owner", "is", null).neq("live_owner", LIVE_OWNER_OURS)
        .gte("started_at", from).lt("started_at", to).order("id").range(a, b) as never).catch(() => []),
  ]);
  const fixedOwners = new Map(ownerRows.map((s) => [crewKey({ platform: s.platform, accountId: String(s.account_id), startedAt: s.started_at }), s.live_owner]));

  const out: Record<string, LiveCrew> = {};
  for (const s of sessions) {
    const key = crewKey({ platform: s.platform, accountId: String(s.account_id), startedAt: s.started_at });
    const empty = (note: string): LiveCrew => ({ mc: "", admin: "", campaign: "", slots: "", note });
    const fixed = fixedOwners.get(key);
    if (fixed) { out[key] = { mc: ownerText(fixed), admin: "", campaign: "", slots: "", note: "กลุ่มที่บันทึกไว้กับไลฟ์" }; continue; }
    const s0 = Date.parse(s.started_at), s1 = s0 + Number(s.duration_sec) * 1000;
    const local = new Date(s0 + 7 * 3600_000);
    if (local.getUTCHours() === 0 && local.getUTCMinutes() < 10) { out[key] = empty("ไม่มีเวลาเริ่มจริง (นำเข้าจากชีตรายวัน)"); continue; }
    const platform = slotPlatformOf(String(s.platform), String(s.account_id));
    if (!platform) { out[key] = empty("บัญชีนี้ไม่ได้ผูกกับช่องใน slot"); continue; }
    // ไลฟ์สั้นกว่า 20 นาที: นับ slot ที่ซ้อนกันเกินครึ่งของไลฟ์
    const need = Math.min(MIN_OVERLAP_MS, (s1 - s0) / 2);
    const hits = (byPlatform.get(platform.toLowerCase()) ?? [])
      .filter((h) => Math.min(s1, h.endMs) - Math.max(s0, h.startMs) >= need)
      .sort((a, b) => a.startMs - b.startMs);
    if (!hits.length) {
      out[key] = empty(platform === "Shopee"
        ? "ไม่พบ slot Shopee ในเวลานี้ (Shopee ลงตารางในแท็บ MC Shopee / แพลน Shopee ในหน้า Plan Slot Live)"
        : `ไม่พบ slot ${platformLabel(platform)} ในเวลานี้`);
      continue;
    }
    const ours = hits.filter((h) => h.admin !== null);
    out[key] = {
      mc: names(hits.map((h) => ({ name: h.mc, start: h.start, end: h.end }))),
      admin: names(ours.map((h) => ({ name: h.admin!, start: h.start, end: h.end }))),
      campaign: [...new Set(hits.map((h) => h.campaign).filter(Boolean))].join(", "),
      slots: hits.map((h) => `${h.start}–${h.end}`).join(", "),
      note: ours.length < hits.length ? "แพลนในเว็บ (ไม่ลงชีต)" : "",
    };
  }
  return out;
}
