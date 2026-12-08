import "server-only";
import { hasBudget, type MonthRate } from "@/lib/agency-budget";
import { rateMapOf, ratesOf } from "@/lib/agency-rates";
import { monthRange } from "@/lib/api";
import { costCut, costRows, costTotals, visibleRows, type CostPlanSlot, type CostPoint, type CostReport, type CostRow, type CostSee } from "@/lib/cost-calc";
import { withLockedForecasts } from "@/lib/cost-forecast";
import { lockedForecasts, sheetWrittenAt } from "@/lib/cost-forecast-sync";
import { parseCommitHours, parseCostSheet, sheetCoversPay, type CommitCell, type CostSheetEntry } from "@/lib/cost-sheet";
import { sameTimePrevMonth } from "@/lib/dashboard-calc";
import { fetchAll, ownerSummary } from "@/lib/data";
import { monthKey } from "@/lib/format";
import { spreadsheetIdOf } from "@/lib/frames";
import { ownerSpanOf } from "@/lib/live-owners";
import { loadSessions } from "@/lib/live-stats-db";
import { applyPeriods } from "@/lib/periods";
import { ownerText, spanLen } from "@/lib/plan-clash";
import { sheetsApi } from "@/lib/sheet";
import { createAdminClient } from "@/lib/supabase/server";
import type { TiktokMcMonth } from "@/lib/tiktok-mc-calc";

/** อ่านชีตของทีมจำไว้กี่นาที (ทีมกรอกเพิ่ม = หน้า Cost อัปเดตภายในเวลานี้) */
const SHEET_TTL = 5 * 60_000;

const addDays = (date: string, by: number) => new Date(Date.parse(`${date}T00:00:00Z`) + by * 86400_000).toISOString().slice(0, 10);
const NO_PAY = { rates: { mc: {}, admin: {}, shopee: {}, defaultMc: 0, defaultAdmin: 0 }, mc: [], admin: [], details: [] };

let sheetCache: { at: number; id: string; months: Map<string, CostSheetEntry[]>; commit: CommitCell[] } | null = null;

/**
 * ค่าใช้จ่ายรายเดือนจากแท็บ "Sum 2" (ลิงก์อยู่ที่ settings.cost_sheet_id ไม่อยู่ในโค้ด เพราะ repo เป็น public · SQL 20261126000000_cost_sheet)
 *   ยังไม่ตั้งลิงก์ / ยังไม่รัน SQL = ใช้ตัวเลขระบบอย่างเดียว · อ่านไม่ได้ชั่วคราว = ใช้ชุดเดิมที่จำไว้ ไม่มีก็แจ้ง error แล้วใช้ตัวเลขระบบ
 */
async function costSheet(): Promise<{ months: Map<string, CostSheetEntry[]>; commit: CommitCell[]; ready: boolean; error: string | null }> {
  const res = await readCostSheet();
  // เดือนที่ล็อค Forecast แล้ว: ใช้ชุดที่ล็อค (ตัวเลขในชีตเปลี่ยนทีหลังได้) · ยังไม่ได้รัน SQL = ใช้ชีตตามเดิม
  return { ...res, months: withLockedForecasts(res.months, await lockedForecasts().catch(() => [])) };
}

async function readCostSheet(): Promise<{ months: Map<string, CostSheetEntry[]>; commit: CommitCell[]; ready: boolean; error: string | null }> {
  const none = new Map<string, CostSheetEntry[]>();
  const { data, error } = await createAdminClient().from("settings").select("cost_sheet_id").eq("id", 1).maybeSingle();
  if (error) return { months: none, commit: [], ready: false, error: null };
  const raw = String(data?.cost_sheet_id ?? "").trim();
  if (!raw) return { months: none, commit: [], ready: false, error: null };
  const id = spreadsheetIdOf(raw);
  if (!id) return { months: none, commit: [], ready: true, error: "ลิงก์ชีตค่าใช้จ่ายไม่ถูกต้อง (settings.cost_sheet_id)" };
  // เว็บเพิ่งเขียน Forecast ลงชีต (บันทึกแพลน / เรท) = อ่านใหม่เลย ไม่รอครบ 5 นาที
  if (sheetCache?.id === id && Date.now() - sheetCache.at < SHEET_TTL && sheetCache.at > sheetWrittenAt()) {
    return { months: sheetCache.months, commit: sheetCache.commit, ready: true, error: null };
  }
  try {
    const api = sheetsApi();
    const meta = await api.spreadsheets.get({ spreadsheetId: id, fields: "sheets.properties.title" });
    const tab = (meta.data.sheets ?? []).map((s) => s.properties?.title ?? "").find((t) => /^sum\s*2$/i.test(t.trim()));
    if (!tab) throw new Error('ไม่พบแท็บ "Sum 2"');
    // อ่านตามที่แสดงในชีต: หัวเดือนเก็บเป็นวันที่ ค่าดิบเป็นเลขวันที่ ไม่ใช่ "Nov 2026"
    const res = await api.spreadsheets.values.get({ spreadsheetId: id, range: `'${tab}'!A1:AZ200` });
    const values = res.data.values ?? [];
    const months = parseCostSheet(values);
    const commit = parseCommitHours(values);
    sheetCache = { at: Date.now(), id, months, commit };
    return { months, commit, ready: true, error: null };
  } catch (err) {
    if (sheetCache?.id === id) return { months: sheetCache.months, commit: sheetCache.commit, ready: true, error: null };
    const msg = String((err as Error)?.message ?? err);
    return { months: none, commit: [], ready: true, error: /permission/i.test(msg) ? "บัญชีระบบเปิดชีตค่าใช้จ่ายไม่ได้ ต้องแชร์ชีตให้บัญชีที่เว็บใช้อยู่" : `อ่านชีตค่าใช้จ่ายไม่สำเร็จ: ${msg.slice(0, 160)}` };
  }
}

/**
 * ข้อมูลของเดือนหนึ่ง เฉพาะส่วนที่บัญชีนี้ดูได้ · ฝั่งที่ปิดงวดแล้ว = ตัวเลขตอนปิด (ตรงกับหน้าเจ้าของ / ไฟล์เบิก)
 *   skipPay = ไม่ต้องโหลดสรุปค่าจ้าง (ชีตมียอดจริงครบแล้ว)
 */
async function monthData(month: string | null, see: CostSee, skipPay = false) {
  const range = monthRange(month);
  const { key, first, last } = range;
  const db = createAdminClient();
  const sides = [...(see.mc ? ["mc" as const] : []), ...(see.admin ? ["admin" as const] : [])];
  type PlanRow = { agency: string; platform: string; live_date: string; start_time: string; end_time: string };
  const [summary, planRows, rateRows, sessions] = await Promise.all([
    sides.length && !skipPay
      ? ownerSummary(key, first, last).then(async (s) => { await applyPeriods(s, key, sides); return s; })
      : NO_PAY,
    fetchAll<PlanRow>((a, b) => db.from("agency_slots").select("agency, platform, live_date, start_time, end_time")
      .gte("live_date", addDays(first, -1)).lte("live_date", last).order("id").range(a, b) as never),
    // เรทของเดือนนี้ ไม่ได้ตั้ง = ยึดเรทเดือนก่อน (src/lib/agency-rates.ts)
    see.agency ? ratesOf(key) : new Map<string, MonthRate>(),
    // อ่านไฟล์ Export ไม่ได้ = ไม่แสดง GMV (ค่าใช้จ่ายยังแสดง) · ดูได้เฉพาะช่องทางเดียว = เฉพาะไลฟ์ของช่องทางนั้น (แถวอีกช่องทางไม่มี GMV)
    see.gmv
      ? loadSessions(new Date(Date.parse(`${first}T00:00:00+07:00`)).toISOString(), new Date(Date.parse(`${addDays(last, 1)}T00:00:00+07:00`)).toISOString())
        .then((list) => (see.gmvApp ? list.filter((s) => s.platform === see.gmvApp) : list)).catch(() => null)
      : null,
  ]);
  const plan: CostPlanSlot[] = planRows.filter((x) => x.live_date >= first).map((x) => (
    { agency: x.agency, platform: x.platform, date: x.live_date, start: x.start_time.slice(0, 5), end: x.end_time.slice(0, 5) }
  ));
  return { range, summary, plan, rates: rateMapOf(rateRows), rateFrom: rateRows, sessions, spans: planRows.map(ownerSpanOf) };
}

/** ยอดรวม · ดู GMV ได้เฉพาะช่องทางเดียว = ไม่มี GMV รวม (ค่าใช้จ่ายรวมทุกช่องทาง หารกันแล้ว ROI ผิด) */
const scopedTotals = (rows: CostRow[], see: CostSee) => {
  const t = costTotals(rows);
  return see.gmvApp ? { ...t, gmv: null } : t;
};

/** รายงานของเดือน (ไม่ส่ง = เดือนนี้) เทียบเดือนก่อน · เดือนที่ยังไม่จบ: เดือนก่อนนับถึงเวลาเดียวกัน */
export async function costReport(month: string | null, see: CostSee): Promise<CostReport> {
  const [cur, sheet] = await Promise.all([monthData(month, see), costSheet()]);
  const prevKey = monthKey(-1, cur.range.key);
  const prev = await monthData(prevKey, see);
  const cut = costCut(Date.now(), cur.range.last, cur.sessions);
  const prevCut = cut === Infinity ? Infinity : sameTimePrevMonth(cut, prev.range.last)[0];
  // เดือนที่ยังไม่เริ่ม: ค่าจ้างทีมเรายังมีแค่คิวที่จองแล้วบางส่วน ยอดทั้งเดือนใช้ Forecast ตามแพลนในชีตแทน (cost-calc.ts)
  const upcoming = cut < Date.parse(`${cur.range.first}T00:00:00+07:00`);
  const { rows: allRows, salaried, unrated } = costRows({ ...cur, cut, see, sheet: sheet.months.get(cur.range.key), upcoming });
  const rows = visibleRows(allRows, see);
  // เดือนก่อนนับถึงเวลาเดียวกัน: ยอดในชีตเป็นยอดทั้งเดือน เทียบกันไม่ได้ ใช้ตัวเลขระบบ
  //   เดือนนี้ยังไม่เริ่ม = เทียบยอดทั้งเดือนตามแพลน: เดือนก่อนคิดแบบเดียวกับที่หน้าของเดือนนั้นแสดง (รวม Forecast ในชีต)
  const prevOwnCut = costCut(Date.now(), prev.range.last, prev.sessions);
  const prevRows = visibleRows((upcoming
    ? costRows({
      ...prev, cut: prevOwnCut, see, sheet: sheet.months.get(prevKey),
      upcoming: prevOwnCut < Date.parse(`${prev.range.first}T00:00:00+07:00`),
    })
    : costRows({ ...prev, cut: prevCut, see, sheet: prevCut === Infinity ? sheet.months.get(prevKey) : null })).rows, see);
  // ช่องใส่เรท: กลุ่มในแพลนของเดือนนี้ + กลุ่มที่เคยตั้งเรทไว้ (ชั่วโมงตามแพลน ไม่ใช่ชั่วโมงในชีต)
  const hours = new Map<string, number>();
  for (const s of cur.plan) if (hasBudget(s.agency)) hours.set(s.agency, (hours.get(s.agency) ?? 0) + spanLen(s) / 60);
  const names = new Set([...hours.keys(), ...cur.rates.keys()].filter((a) => !see.hideOwners?.includes(a)));
  return {
    month: cur.range.key, prevMonth: prevKey, upTo: cut === Infinity ? null : cut, upcoming, see,
    rows, totals: scopedTotals(rows, see), prev: scopedTotals(prevRows, see), prevRows,
    salaried, unrated,
    agencies: see.agency
      ? [...names].sort().map((agency) => {
        const from = cur.rateFrom.get(agency)?.from;
        return { agency, label: ownerText(agency), rate: cur.rates.get(agency) ?? null, hours: hours.get(agency) ?? 0, ...(from && from !== cur.range.key ? { from } : {}) };
      })
      : [],
    sheet: { ready: sheet.ready, error: sheet.error },
  };
}

/**
 * สรุป Mc TikTok ทีมเรา รายเดือนของทั้งปี (src/lib/tiktok-mc-calc.ts) · โหลดทีละเดือนเหมือน costTrend
 *   ค่าจ้าง Mc + GMV ของเรา = แถว "TikTok ของเรา" ของหน้า Cost (ต้องคิดแถว Agency ด้วย GMV ของเราจึงถูก แต่ไม่ส่งตัวเลข Agency ออกไป)
 *   ชั่วโมง = คิว Mc แท็บ Deal Mc ที่เริ่มแล้ว (ถึงจุดตัดเดียวกับค่าจ้าง) · เป้า = live_targets ของช่อง TikTok (ยังไม่ได้รัน SQL = ไม่มีเป้า)
 */
export async function tiktokMcTrend(year: string): Promise<TiktokMcMonth[]> {
  const see: CostSee = { mc: true, admin: false, agency: true, gmv: true };
  const sheet = await costSheet();
  const now = monthKey();
  const last = year < now.slice(0, 4) ? 12 : year === now.slice(0, 4) ? Number(now.slice(5)) : 0;
  const db = createAdminClient();
  type SlotRow = { live_date: string; starts_at: string; ends_at: string; mc: { is_salaried: boolean | null } | null };
  const [targetRes, slots] = await Promise.all([
    db.from("live_targets").select("account_id, month, monthly").eq("platform", "TikTok").gte("month", `${year}-01`).lte("month", `${year}-12`),
    fetchAll<SlotRow>((a, b) => db.from("mc_slots").select("live_date, starts_at, ends_at, mc:staff!mc_id(is_salaried)")
      .eq("sheet_tab", "mc").eq("is_cancelled", false).not("mc_id", "is", null).or("confirmed.is.null,confirmed.eq.true")
      .gte("live_date", `${year}-01-01`).lte("live_date", `${year}-12-31`).order("id").range(a, b) as never),
  ]);
  const targets = targetRes.error ? [] : targetRes.data ?? [];
  const out: TiktokMcMonth[] = [];
  for (let i = 0; i < last; i++) {
    const key = monthKey(i, `${year}-01`), entries = sheet.months.get(key);
    const m = await monthData(key, see, sheetCoversPay(entries));
    const cut = costCut(Date.now(), m.range.last, m.sessions);
    const ours = costRows({ ...m, cut, see, sheet: entries }).rows.find((r) => r.app === "TikTok" && !r.owner);
    const monthTargets = targets.filter((t) => t.month === key && Number(t.monthly) > 0);
    const accounts = new Set(monthTargets.map((t) => String(t.account_id)));
    const lived = slots.filter((s) => s.live_date.startsWith(key) && Date.parse(s.starts_at) <= Math.min(cut, Date.now()));
    const hoursOf = (list: SlotRow[]) => Math.round(list.reduce((a, s) => a + (Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 3600_000, 0) * 100) / 100;
    out.push({
      month: m.range.key, open: cut !== Infinity,
      cost: ours?.mc ?? 0, source: ours?.sources.mc ?? "system", gmv: ours?.gmv ?? null,
      hours: hoursOf(lived), salariedHours: hoursOf(lived.filter((s) => s.mc?.is_salaried)), slots: lived.length,
      target: monthTargets.length ? monthTargets.reduce((a, t) => a + Number(t.monthly), 0) : null,
      targetGmv: monthTargets.length && m.sessions
        ? m.sessions.filter((s) => s.platform === "TikTok" && accounts.has(s.accountId)).reduce((a, s) => a + s.gmv, 0)
        : null,
    });
  }
  return out;
}

/**
 * ยอดรายเดือนของทั้งปี (ถึงเดือนนี้) · โหลดทีละเดือนไม่ให้กินแรมพร้อมกัน (เว็บจริงมีแรม 512 MB)
 *   เดือนที่ชีตมียอดจริงครบไม่ต้องโหลดสรุปค่าจ้าง จึงเร็วกว่าโหลดทุกเดือน
 */
export async function costTrend(year: string, see: CostSee): Promise<CostPoint[]> {
  const sheet = await costSheet();
  const now = monthKey();
  const last = year < now.slice(0, 4) ? 12 : year === now.slice(0, 4) ? Number(now.slice(5)) : 0;
  const out: CostPoint[] = [];
  for (let i = 0; i < last; i++) {
    const key = monthKey(i, `${year}-01`), entries = sheet.months.get(key);
    const m = await monthData(key, see, sheetCoversPay(entries));
    const cut = costCut(Date.now(), m.range.last, m.sessions);
    const rows = visibleRows(costRows({ ...m, cut, see, sheet: entries }).rows, see);
    out.push({ ...scopedTotals(rows, see), month: m.range.key, open: cut !== Infinity, rows });
  }
  return out;
}

/**
 * Commit ชั่วโมงของปี (ตาราง HR ในแท็บ Sum 2: แถว Total เทียบ Target) — src/lib/commit-hours.ts คิดต่อ
 *   apps = ช่องทางที่ดูได้ (ดู Data analytics ได้เฉพาะ Shopee = เฉพาะกลุ่ม Shopee)
 */
export async function commitHours(year: string, apps: ("Shopee" | "TikTok")[]) {
  const sheet = await readCostSheet();
  const cells = sheet.commit.filter((c) => c.month.startsWith(`${year}-`) && apps.includes(c.group === "Shopee" ? "Shopee" : "TikTok"));
  return { cells, ready: sheet.ready, error: sheet.error };
}
