import "server-only";
import { bandOf, type Band } from "@/lib/campaign";
import { loadCampaignContext, type CtxSlot } from "@/lib/campaign-data";
import { slotUnits } from "@/lib/campaign-report";
import { bkkToday, bookingLimits, fetchAll, getSettings } from "@/lib/data";
import { onBoard, withLiveTeam } from "@/lib/live-team";
import { rankSuggestions, type SaleStat, type SuggestInput, type SuggestResult } from "@/lib/mc-suggest";
import { platformLabel } from "@/lib/platform";
import { groupOfPlatform, groupOfTab, inGroup, type SlotGroup } from "@/lib/slot-scope";
import { assignWarnings, isTestAccount, overlaps } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/window";
import { workFitOf } from "@/lib/work-rules-db";

/**
 * แนะนำ Mc ให้ slot ว่าง (ปุ่มในหน้าจัดการ slot)
 *   ยอดขาย = 90 วันล่าสุด หน่วยเดียวกับอันดับ Mc (เทียบค่าที่คาดหวังของ slot แบบเดียวกัน) เก็บผลรวมไว้ 15 นาที (โหลดหนัก)
 *   รายชื่อ = Mc ทีมที่ไลฟ์คิวนี้ได้ ที่ยังไลฟ์อยู่ (มีคิวใน 60 วันล่าสุด / ข้างหน้า) หรือยังไม่เคยมีคิวเลย (Mc ใหม่ มีอีเมล)
 */

const SALES_DAYS = 90, ACTIVE_DAYS = 60;
const TTL = 15 * 60_000;
type Sales = Map<string, SaleStat>;
let cache: { at: number; day: string; data: Promise<Sales> } | null = null;

const sameKey = (mc: string, platform: string, band: Band) => `${mc}|${platform.toLowerCase()}|${band}`;
const allKey = (mc: string, group: SlotGroup) => `${mc}|*${group}`;

async function loadSales(today: string): Promise<Sales> {
  const out: Sales = new Map();
  const ctx = await loadCampaignContext(addDays(today, -SALES_DAYS), today);
  const add = (k: string, u: SaleStat) => {
    const c = out.get(k) ?? { hours: 0, actual: 0, expected: 0 };
    c.hours += u.hours; c.actual += u.actual; c.expected += u.expected;
    out.set(k, c);
  };
  const all = [...ctx.values()], now = Date.now();
  for (const u of slotUnits(all, now).units) add(allKey(u.mc, groupOfPlatform(u.platform)), u);
  // แยกช่วงเวลา: หน่วยยอดไม่มีช่วงเวลาติดมา จึงคิดทีละช่วง
  const bands = new Map<Band, CtxSlot[]>();
  for (const s of all) bands.set(s.band, [...(bands.get(s.band) ?? []), s]);
  for (const [band, list] of bands) for (const u of slotUnits(list, now).units) add(sameKey(u.mc, u.platform, band), u);
  return out;
}

function sales() {
  const day = bkkToday();
  if (cache && cache.day === day && Date.now() - cache.at < TTL) return cache.data;
  const data = loadSales(day);
  cache = { at: Date.now(), day, data };
  // โหลดพลาด = ไม่เก็บผลพลาดไว้
  data.catch(() => { if (cache?.data === data) cache = null; });
  return data;
}

const hm = (t: string) => t.slice(0, 5);

/** คืนข้อความ = ทำไม่ได้เพราะอะไร */
export async function suggestMc(slotId: number, platform: SlotGroup | null): Promise<SuggestResult | string> {
  const db = createAdminClient();
  type Slot = {
    id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    mc_id: number | null; is_cancelled: boolean; sheet_tab: string | null;
  };
  const { data: s, error } = await db.from("mc_slots")
    .select("id, platform, live_date, start_time, end_time, starts_at, ends_at, mc_id, is_cancelled, sheet_tab").eq("id", slotId).maybeSingle<Slot>();
  if (error) throw new Error(error.message);
  if (!s) return "ไม่พบ slot นี้ (อาจถูกลบไปแล้ว)";
  const board = groupOfTab(s.sheet_tab);
  if (!inGroup(platform, board)) return "คิวนี้อยู่นอกแพลตฟอร์มที่บัญชีนี้ดูแล";
  if (s.is_cancelled) return "slot นี้ถูกยกเลิกไปแล้ว";

  const today = bkkToday(), month = s.live_date.slice(0, 7);
  // คิวที่ต้องใช้: 60 วันล่าสุดขึ้นไป (ใครยังไลฟ์อยู่) + เดือนของ slot (นับคิว) + วันข้างเคียง (เวลาทับ)
  const from = [addDays(today, -ACTIVE_DAYS), `${month}-01`, addDays(s.live_date, -1)].sort()[0];
  type Q = { mc_id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string; confirmed: boolean | null; sheet_tab: string | null };
  type Staff = { id: number; name: string; email: string | null; is_salaried: boolean | null; live_platform?: string | null };
  const span = { date: s.live_date, startMs: Date.parse(s.starts_at), endMs: Date.parse(s.ends_at) };
  const [staffRes, queues, settings, stat, fit] = await Promise.all([
    withLiveTeam((extra) => db.from("staff").select(`id, name, email, is_salaried${extra}`).eq("role", "mc").overrideTypes<Staff[], { merge: false }>()),
    fetchAll<Q>((a, b) => db.from("mc_slots").select("mc_id, platform, live_date, start_time, end_time, starts_at, ends_at, confirmed, sheet_tab")
      .not("mc_id", "is", null).eq("is_cancelled", false).gte("live_date", from).order("id").range(a, b) as never),
    getSettings(db),
    sales(),
    board === "shopee" ? null : workFitOf({ date: s.live_date, hours: (span.endMs - span.startMs) / 3600_000 }),
  ]);
  if (staffRes.error) throw new Error(staffRes.error.message);
  const byMc = new Map<number, Q[]>();
  for (const q of queues) if (q.confirmed !== false) byMc.set(Number(q.mc_id), [...(byMc.get(Number(q.mc_id)) ?? []), q]);

  const team = (staffRes.data ?? []).filter((p) => !isTestAccount(p.name) && onBoard(p.live_platform, board));
  // คนที่ไม่มีคิวช่วงนี้: เคยมีคิวเก่า = เลิกไลฟ์แล้ว ไม่แนะนำ · ไม่เคยมีเลย + มีอีเมล = Mc ใหม่
  const quiet = team.filter((p) => !byMc.has(Number(p.id)) && p.email?.trim()).map((p) => Number(p.id));
  const known = new Set<number>();
  await Promise.all(quiet.map(async (id) => {
    const { data, error: e } = await db.from("mc_slots").select("id").eq("mc_id", id).limit(1);
    if (e || data?.length) known.add(id);
  }));

  const limits = bookingLimits(settings, board === "shopee" ? "shopee" : "mc");
  const band = bandOf(s.start_time);
  const input = team.filter((p) => byMc.has(Number(p.id)) || (quiet.includes(Number(p.id)) && !known.has(Number(p.id)))).map((p): SuggestInput => {
    const id = Number(p.id), mine = byMc.get(id) ?? [], name = `Mc ${p.name.replace(/^mc\s*/i, "")}`, key = `Mc ${p.name}`;
    const near = mine.filter((q) => q.live_date >= addDays(s.live_date, -1) && q.live_date <= addDays(s.live_date, 1))
      .map((q) => ({ date: q.live_date, startMs: Date.parse(q.starts_at), endMs: Date.parse(q.ends_at), tab: groupOfTab(q.sheet_tab), label: `${platformLabel(q.platform)} ${hm(q.start_time)}–${hm(q.end_time)}` }));
    const clash = near.find((q) => overlaps(span, q));
    const leave = fit?.leave.get(id);
    return {
      id, name, salaried: !!p.is_salaried, hasEmail: !!p.email?.trim(),
      sales: { same: stat.get(sameKey(key, s.platform, band)) ?? null, all: stat.get(allKey(key, board)) ?? null },
      busy: clash ? `มีคิว ${clash.label}` : leave ? `หยุด (${leave})` : "",
      warnings: [...assignWarnings(span, near.filter((q) => q.tab === board), limits), ...(fit?.issues.get(id) ?? [])],
      monthSlots: mine.filter((q) => q.live_date.startsWith(month) && groupOfTab(q.sheet_tab) === board).length,
    };
  });
  return {
    slot: { id: slotId, date: s.live_date, start: hm(s.start_time), end: hm(s.end_time), platform: platformLabel(s.platform), band },
    ...rankSuggestions(input), leaveError: fit?.leaveError ?? null,
  };
}
