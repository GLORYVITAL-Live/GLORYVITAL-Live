import "server-only";
import { isStandby } from "@/lib/campaign";
import { loadCampaignContext } from "@/lib/campaign-data";
import { bkkToday, fetchAll } from "@/lib/data";
import { loadSessions } from "@/lib/live-stats-db";
import type { TrendRow } from "@/lib/live-trend";
import { MY_GMV_MONTHS, MY_GMV_START, shiftMonth, toMyGmvSlots, type MyGmvData } from "@/lib/my-gmv";
import { platformRaw, slotPlatformOf, withPlatformLabels } from "@/lib/platform";
import { liveBlocks, statsBySpan, type ExportLive, type LiveStatsMap } from "@/lib/slot-lives";
import { createAdminClient } from "@/lib/supabase/server";
import { trendGaps, type TrendLive } from "@/lib/trend-gmv";
import type { Me } from "@/lib/types";

/**
 * ยอดขาย (GMV) ของตัวเอง — เปิดให้ Mc ประจำ (staff.is_salaried) เท่านั้น เห็นเฉพาะ slot ของตัวเอง
 *   (ผู้ใช้ขอ 2026-11-26 ให้ Mc ประจำทำสไลด์ส่วนตัวไว้ present · ตอนนั้นมี Mc ประจำคนเดียว)
 */
export async function ownGmvMc(me: Me): Promise<{ id: number; name: string } | null> {
  if (!me.mc) return null;
  const { data } = await createAdminClient().from("staff").select("id, name, is_salaried").eq("id", me.mc.id).maybeSingle();
  return data?.is_salaried === true ? { id: Number(data.id), name: String(data.name) } : null;
}

const lastDayOf = (month: string) => {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
};

/** slot ของ Mc คนนี้ ย้อนหลังไม่เกิน 12 เดือน ถึงสิ้นเดือนนี้ (ค่าเฉลี่ย / การแบ่งยอดจาก Export ใช้ slot ของทุกคนในช่องเดียวกัน) */
export async function myGmvData(mc: { id: number; name: string }): Promise<MyGmvData> {
  const today = bkkToday();
  const cur = today.slice(0, 7);
  const back = shiftMonth(cur, -(MY_GMV_MONTHS - 1));
  const first = back > MY_GMV_START ? back : MY_GMV_START;
  const ctx = await loadCampaignContext(`${first}-01`, lastDayOf(cur));
  const mine = [...ctx.values()].filter((s) => s.mcId === mc.id);
  return { name: `Mc ${mc.name}`, today, first, last: cur, slots: withPlatformLabels(toMyGmvSlots(mine, Date.now())) };
}

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
/** ?lives=YYYY-MM ของ API ยอดขาย (ไฟล์ "ยอดรายคิว") · ไม่ส่ง / ผิดรูปแบบ = null */
export const livesMonth = (request: Request) => {
  const m = new URL(request.url).searchParams.get("lives") ?? "";
  return MONTH_RE.test(m) ? m : null;
};

/** ไลฟ์ยาวสุดที่เผื่อไว้ตอนหาไลฟ์ที่คลุมเข้ามาในเดือน */
const MAX_LIVE = 36 * 3600_000;
const hhmm = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(11, 16);

/** ออเดอร์ / ผู้ชม / Views / CTR ต่อคิวและต่อไลฟ์ของ Mc คนนี้ในเดือน (กติกาอยู่ใน src/lib/slot-lives.ts) · โหลดตอนกดส่งออกเท่านั้น */
export async function myLiveStats(mcId: number, month: string): Promise<LiveStatsMap> {
  const db = createAdminClient();
  type Row = { id: number; platform: string; live_date: string; starts_at: string; ends_at: string; remark: string | null };
  // คิวชุดเดียวกับ loadCampaignContext
  const rows = await fetchAll<Row>((a, b) => db.from("mc_slots").select("id, platform, live_date, starts_at, ends_at, remark")
    .eq("mc_id", mcId).eq("is_cancelled", false).or("confirmed.is.null,confirmed.eq.true")
    .gte("live_date", `${month}-01`).lte("live_date", lastDayOf(month)).order("starts_at").order("id").range(a, b) as never);
  const now = Date.now();
  const slots = rows.filter((r) => Date.parse(r.starts_at) <= now && !isStandby(r.remark)).map((r) => {
    const startMs = Date.parse(r.starts_at), endMs = Date.parse(r.ends_at);
    return { id: Number(r.id), platform: platformRaw(r.platform).trim().toLowerCase(), date: r.live_date, start: hhmm(startMs), end: hhmm(endMs), startMs, endMs };
  });
  const out: LiveStatsMap = { blocks: {}, slots: {} };
  if (!slots.length) return out;
  const since = new Date(slots[0].startMs - MAX_LIVE).toISOString();
  const until = new Date(Math.max(...slots.map((s) => s.endMs))).toISOString();
  type Trend = { account_id: string; started_at: string; columns: string[]; rows: TrendRow[] };
  const [sessions, trends] = await Promise.all([
    loadSessions(since, until),
    fetchAll<Trend>((a, b) => db.from("live_trends").select("account_id, started_at, columns, rows")
      .eq("platform", "TikTok").gte("started_at", since).lte("started_at", until).order("started_at").order("account_id").range(a, b) as never),
  ]);
  const channel = (platform: string, accountId: string) => slotPlatformOf(platform, accountId)?.toLowerCase() ?? null;
  for (const ch of new Set(slots.map((s) => s.platform))) {
    const mine = slots.filter((s) => s.platform === ch);
    const exported = sessions.filter((s) => channel(s.platform, s.accountId) === ch).map((s): ExportLive & { account: string } => {
      const start = Date.parse(s.startedAt);
      return {
        account: s.accountId, start, end: start + s.durationSec * 1000, orders: s.orders, viewers: s.viewers, views: s.views,
        impressions: s.impressions, clicks: s.clicks, avgViewSec: s.avgViewSec,
      };
    });
    const lives = trends.filter((t) => channel("TikTok", String(t.account_id)) === ch).map((t): TrendLive => {
      const start = Date.parse(t.started_at);
      return {
        startedAt: new Date(start).toISOString(), endMs: exported.find((x) => x.start === start && x.account === String(t.account_id))?.end ?? null,
        columns: t.columns, rows: t.rows,
      };
    });
    const gaps = trendGaps(exported, lives);
    const blocks = liveBlocks(mine);
    for (const [i, x] of statsBySpan(blocks.map((b) => ({ start: b[0].startMs, end: b[b.length - 1].endMs })), exported, lives, gaps)) out.blocks[blocks[i][0].id] = x;
    for (const [i, x] of statsBySpan(mine.map((s) => ({ start: s.startMs, end: s.endMs })), exported, lives, gaps)) out.slots[mine[i].id] = x;
  }
  return out;
}
