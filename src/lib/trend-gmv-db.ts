import "server-only";
import { fetchAll } from "@/lib/data";
import type { TrendRow } from "@/lib/live-trend";
import { spanMs } from "@/lib/plan-clash";
import { slotPlatformOf } from "@/lib/platform";
import type { createAdminClient } from "@/lib/supabase/server";
import { liveSpan, nextGmv, trendGmvBySlot, type GmvSource, type TrendLive } from "@/lib/trend-gmv";

/**
 * เติม GMV ของคิว Mc จากไฟล์เจาะไลฟ์ (กติกาอยู่ใน src/lib/trend-gmv.ts)
 *   เรียกตอนอัปโหลด / ลบไฟล์เจาะไลฟ์ + ล้างยอดที่แก้เอง + ทุกชั่วโมง (คิวเปลี่ยนเวลา / เพิ่งใส่ชื่อ Mc / ไฟล์ Export มาทีหลัง)
 *   เรียกซ้ำได้ ยอดไม่เปลี่ยน = ไม่เขียน · ยังไม่ได้รัน SQL 20261212000000_trend_gmv = ไม่ทำอะไร (คืน null)
 */
type Db = ReturnType<typeof createAdminClient>;

const PLATFORM = "TikTok";
const DAY = 86400_000;
/** ไลฟ์ยาวสุดที่เผื่อไว้ตอนหาไฟล์ที่คลุมเข้ามาในช่วงเวลาที่ดู */
const MAX_LIVE = 36 * 3600_000;
const bkkDate = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const hm = (t: string) => t.slice(0, 5);
const num = (v: number | string | null) => (v === null ? null : Number(v));

type SlotRow = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
  mc_id: number | null; confirmed: boolean | null; gmv: number | string | null; gmv_input: string | null; gmv_minus: number | string | null;
  gmv_source: GmvSource | null; person: { name: string } | null;
};
export type GmvChange = {
  id: number; platform: string; date: string; start: string; end: string; mc: string;
  /** ยอดเดิมใน slot + ที่มา · ยอดใหม่ (null = ไม่มีไฟล์แล้วและไม่เคยกรอก) */
  from: number | null; fromSource: GmvSource | null; to: number | null; source: GmvSource | null;
};

/** คิวที่ยอดต้องเปลี่ยน ในช่วงเวลา [fromMs, toMs] (อ่านอย่างเดียว) · ยังไม่ได้รัน SQL = null */
export async function trendGmvChanges(db: Db, fromMs: number, toMs: number): Promise<GmvChange[] | null> {
  const dayFrom = bkkDate(fromMs - DAY), dayTo = bkkDate(toMs + DAY);
  const since = new Date(fromMs - MAX_LIVE).toISOString(), until = new Date(toMs).toISOString();
  type Trend = { account_id: string; started_at: string; columns: string[]; rows: TrendRow[] };
  type Session = { account_id: string; started_at: string; duration_sec: number | string };
  type Agency = { platform: string; live_date: string; start_time: string; end_time: string };
  let mcRows: SlotRow[];
  try {
    mcRows = await fetchAll<SlotRow>((a, b) => db.from("mc_slots")
      .select("id, platform, live_date, start_time, end_time, starts_at, ends_at, mc_id, confirmed, gmv, gmv_input, gmv_minus, gmv_source, person:staff!mc_id(name)")
      .eq("is_cancelled", false).eq("sheet_tab", "mc").gte("live_date", dayFrom).lte("live_date", dayTo).order("id").range(a, b) as never);
  } catch (err) {
    if (/gmv_source/.test(String((err as { message?: string })?.message ?? ""))) return null;
    throw err;
  }
  const [trends, sessions, agency] = await Promise.all([
    fetchAll<Trend>((a, b) => db.from("live_trends").select("account_id, started_at, columns, rows")
      .eq("platform", PLATFORM).gte("started_at", since).lte("started_at", until).order("started_at").order("account_id").range(a, b) as never),
    fetchAll<Session>((a, b) => db.from("live_sessions").select("account_id, started_at, duration_sec")
      .eq("platform", PLATFORM).gte("started_at", since).lte("started_at", until).order("id").range(a, b) as never),
    // แพลนกลุ่มภายนอก (Agency TDH ฯลฯ): ยอดช่วงนั้นไม่ใช่ของ Mc เรา
    fetchAll<Agency>((a, b) => db.from("agency_slots").select("platform, live_date, start_time, end_time")
      .gte("live_date", dayFrom).lte("live_date", dayTo).order("id").range(a, b) as never).catch(() => [] as Agency[]),
  ]);

  const channel = (accountId: string) => slotPlatformOf(PLATFORM, String(accountId))?.toLowerCase() ?? null;
  const same = (p: string, ch: string) => p.trim().toLowerCase() === ch;
  const out: GmvChange[] = [];
  const channels = new Set([
    ...trends.map((t) => channel(t.account_id)),
    // ไม่มีไฟล์แล้วแต่ยังมี slot ที่เคยดึงไว้ = ต้องคืนยอดเดิม
    ...mcRows.filter((r) => r.gmv_source === "trend").map((r) => r.platform.trim().toLowerCase()),
  ].filter((c): c is string => !!c));
  for (const ch of channels) {
    const mine = mcRows.filter((r) => same(r.platform, ch));
    const slots = [
      ...mine.map((r) => ({ start: Date.parse(r.starts_at), end: Date.parse(r.ends_at) })),
      ...agency.filter((r) => same(r.platform, ch)).map((r) => {
        const s = spanMs({ date: r.live_date, platform: r.platform, start: hm(r.start_time), end: hm(r.end_time) });
        return { start: s.startMs, end: s.endMs };
      }),
    ];
    const exported = sessions.filter((s) => channel(s.account_id) === ch).map((s) => {
      const start = Date.parse(s.started_at);
      return { account: String(s.account_id), start, end: start + Number(s.duration_sec) * 1000 };
    });
    const lives: TrendLive[] = trends.filter((t) => channel(t.account_id) === ch).map((t) => {
      const start = Date.parse(t.started_at);
      const s = exported.find((x) => x.start === start && x.account === String(t.account_id));
      return { startedAt: new Date(start).toISOString(), endMs: s ? s.end : null, columns: t.columns, rows: t.rows };
    });
    // ไลฟ์ในไฟล์ Export ที่ไม่มีไฟล์เจาะไลฟ์ (เวลาเริ่มในสองไฟล์อาจต่างกันนาทีสองนาที = ดูว่าซ้อนกันเกินครึ่งไหม)
    const spans = lives.map(liveSpan);
    const gaps = exported.filter((s) => s.end > s.start
      && !spans.some((x) => Math.min(x.end, s.end) - Math.max(x.start, s.start) > (s.end - s.start) / 2));
    const gmv = trendGmvBySlot(lives, slots, gaps);
    mine.forEach((r, i) => {
      if (!r.mc_id || r.confirmed === false) return;
      if (slots[i].end <= fromMs || slots[i].start >= toMs) return;
      const next = nextGmv({ gmv: num(r.gmv), input: r.gmv_input, minus: num(r.gmv_minus), source: r.gmv_source }, gmv.get(i));
      if (!next) return;
      out.push({
        id: Number(r.id), platform: r.platform, date: r.live_date, start: hm(r.start_time), end: hm(r.end_time),
        mc: r.person?.name ? `Mc ${r.person.name}` : "", from: num(r.gmv), fromSource: r.gmv_source, to: next.gmv, source: next.source,
      });
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.id - b.id);
}

const baht = (n: number | null) => (n === null ? "ว่าง" : n.toLocaleString("en-US", { maximumFractionDigits: 2 }));
/** ข้อความในประวัติ: ยอดใหม่ + ยอดเดิมที่ถูกแทน */
const logText = (c: GmvChange) => (c.source === "trend"
  ? `GMV จากเจาะไลฟ์: ${baht(c.to)}${c.from === null ? "" : c.fromSource === "trend" ? ` (เดิม ${baht(c.from)})` : ` (เดิมกรอก ${baht(c.from)})`}`
  : `ไม่มีไฟล์เจาะไลฟ์ของคิวนี้แล้ว GMV กลับเป็น ${baht(c.to)} (เดิม ${baht(c.from)})`);

/**
 * เทียบแล้วเขียนยอดลง slot + ลงประวัติ คืนรายการที่เปลี่ยน (ยังไม่ได้รัน SQL = null)
 *   by = คนที่ทำให้ยอดเปลี่ยน (อัปโหลด / ลบไฟล์) · รอบอัตโนมัติ = ระบบ
 */
export async function syncTrendGmv(
  db: Db, fromMs: number, toMs: number, by: { email: string | null; role: string; name: string } = { email: null, role: "ระบบ", name: "เจาะไลฟ์" },
): Promise<GmvChange[] | null> {
  const changes = await trendGmvChanges(db, fromMs, toMs);
  if (!changes?.length) return changes;
  const done: GmvChange[] = [];
  for (const c of changes) {
    // Owner เพิ่งแก้เองระหว่างนี้ = ไม่เขียนทับ
    const { data, error } = await db.from("mc_slots").update({ gmv: c.to, gmv_source: c.source })
      .eq("id", c.id).or("gmv_source.is.null,gmv_source.eq.trend").select("id");
    if (error) throw error;
    if (data?.length) done.push(c);
  }
  if (done.length) {
    await db.from("booking_logs").insert(done.map((c) => ({
      email: by.email, role: by.role, name: by.name, action: logText(c), slot_table: "mc_slots", slot_id: c.id,
      platform: c.platform, live_date: c.date, time_range: `${c.start}-${c.end}`, result: "สำเร็จ",
    })));
  }
  return done;
}
