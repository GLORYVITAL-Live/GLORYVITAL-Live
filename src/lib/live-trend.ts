// ข้อมูลราย 30 นาทีของไลฟ์ TikTok (ไฟล์ <handle>_<room id>_trend_stats.xlsx · ผู้ใช้ขอ 2026-12-09: เก็บ data ละเอียดของไลฟ์ช่องหลัก GLORY VITAL)
//   ไฟล์ไม่มีวันที่ มีแค่เวลาเริ่มของแต่ละช่วง (HH:MM) → ชื่อไฟล์บอกบัญชี + เลขไลฟ์ (เลขไลฟ์บอกวัน-เวลาเปิดห้อง · locateTrend)
//   จับคู่กับไลฟ์ในไฟล์ Export (live_sessions) ด้วยบัญชี + เวลาเริ่ม · ใช้ได้ทั้งฝั่ง server และ browser

import { bkkIso, bkkParts } from "@/lib/live-stats";
import type { GmvSource } from "@/lib/trend-gmv";

export type TrendKind = "money" | "int" | "rate";
/** sum = บวกกันได้ข้ามช่วง (ยอด / จำนวน) · ไม่ใช่ = อัตรา / ค่าเฉลี่ย / ผู้ชม ณ ช่วงนั้น (รวมไม่ได้) */
export type TrendCol = { key: string; label: string; kind: TrendKind; sum: boolean };
export type TrendRow = { t: string; v: (number | null)[] };
export type ParsedTrend = { handle: string; roomId: string; columns: string[]; rows: TrendRow[] };

/** คอลัมน์ที่รู้จัก (ชื่อตามไฟล์ TikTok) · ลำดับ = ลำดับในตาราง / ตัวเลือกกราฟ · คอลัมน์อื่นที่ TikTok เพิ่มมาเก็บไว้ด้วย ใช้ชื่อเดิม */
const KNOWN: [string, string, TrendKind, boolean][] = [
  ["Attributed GMV", "GMV", "money", true],
  ["Attributed orders", "ออเดอร์", "int", true],
  ["Attributed SKU orders", "ออเดอร์ SKU", "int", true],
  ["Attributed items sold", "ชิ้นที่ขาย", "int", true],
  ["Customers", "ลูกค้า", "int", true],
  ["AOV", "AOV", "money", false],
  ["Viewers", "ผู้ชม (Viewers)", "int", false],
  ["Views", "ยอดเข้าชม (Views)", "int", true],
  ["Impressions", "Impressions ไลฟ์", "int", true],
  ["LIVE CTR", "LIVE CTR", "rate", false],
  ["Product Impressions", "สินค้าถูกเห็น", "int", true],
  ["Product Clicks", "คลิกสินค้า", "int", true],
  ["Tap-through rate", "Tap-through rate", "rate", false],
  ["CTOR", "CTOR", "rate", false],
  ["CTOR (SKU orders)", "CTOR (SKU)", "rate", false],
  ["Order rate (SKU orders)", "Order rate (SKU)", "rate", false],
  ["Payment Rate", "Payment rate", "rate", false],
  ["Watch GPM", "Watch GPM", "money", false],
  ["Show GPM", "Show GPM", "money", false],
  ["New followers", "ผู้ติดตามใหม่", "int", true],
  ["Follow rate", "Follow rate", "rate", false],
  ["Likes", "ไลก์", "int", true],
  ["Like rate", "Like rate", "rate", false],
  ["Comments", "คอมเมนต์", "int", true],
  ["Comment rate", "Comment rate", "rate", false],
  ["Shares", "แชร์", "int", true],
  ["Share rate", "Share rate", "rate", false],
];
const KNOWN_BY = new Map(KNOWN.map(([key, label, kind, sum], i) => [key.toLowerCase(), { col: { key, label, kind, sum }, order: i }]));
/** คอลัมน์ที่ไม่รู้จัก: ชื่อมีคำว่า rate / CTR / CTOR = อัตรา · GMV / GPM / AOV = เงิน (ไม่บวก) · อื่น ๆ = จำนวน (ไม่บวก กันพลาด) */
function guessCol(key: string): TrendCol {
  const k = key.toLowerCase();
  if (/rate|ctr|ctor|%/.test(k)) return { key, label: key, kind: "rate", sum: false };
  if (/gmv|gpm|aov|price/.test(k)) return { key, label: key, kind: "money", sum: false };
  return { key, label: key, kind: "int", sum: false };
}
export const trendCol = (key: string): TrendCol => KNOWN_BY.get(key.toLowerCase())?.col ?? guessCol(key);
/** คอลัมน์ของไฟล์เรียงตามลำดับที่อ่านง่าย (ที่รู้จักก่อนตาม KNOWN แล้วตามด้วยที่ไม่รู้จักตามลำดับในไฟล์) → ลำดับในไฟล์ */
export function trendOrder(columns: string[]) {
  return columns.map((c, i) => ({ i, o: KNOWN_BY.get(c.toLowerCase())?.order ?? 1000 + i })).sort((a, b) => a.o - b.o).map((x) => x.i);
}
/** ลำดับคอลัมน์ของชื่อนี้ในไฟล์ (ไม่มี = -1) */
export const colAt = (columns: string[], key: string) => columns.findIndex((c) => c.toLowerCase() === key.toLowerCase());

const TIME_RE = /^(\d{1,2}):(\d{2})(?::\d{2})?$/;
const MAX_ROWS = 400;
const MAX_COLS = 80;

/** ตัวเลขในไฟล์: "1,234.5" / "12.3%" (→ 0.123) / "฿99" · ว่าง / อ่านไม่ได้ = null */
function num(s: string | undefined): number | null {
  const t = String(s ?? "").trim();
  if (!t || t === "-" || t === "--") return null;
  const pct = t.endsWith("%");
  const n = Number(t.replace(/[฿,%\s]/g, ""));
  return Number.isFinite(n) ? (pct ? n / 100 : n) : null;
}

/** "glory_vital_officialth_7716723365234379540_trend_stats.xlsx" → บัญชี + room id (ชื่อไฟล์ไม่ตามแบบ = ว่าง) */
export function trendFileName(fileName: string) {
  const m = fileName.replace(/^.*[\\/]/, "").match(/^(.+?)_(\d{6,})_trend_stats/i);
  return m ? { handle: m[1].trim(), roomId: m[2] } : { handle: "", roomId: "" };
}

/** ตารางจากไฟล์ (ชีตแรก) → ข้อมูลราย 30 นาที · ไม่ใช่ไฟล์ trend = error */
export function parseTrend(fileName: string, rows: string[][]): ParsedTrend | { error: string } {
  const h = rows.slice(0, 10).findIndex((r) => String(r[0] ?? "").trim().toLowerCase() === "time");
  if (h < 0) return { error: "ไม่ใช่ไฟล์ข้อมูลรายช่วงของไลฟ์ (ไม่พบคอลัมน์ Time) — ใช้ไฟล์ ..._trend_stats.xlsx จาก TikTok" };
  const head = rows[h].map((c) => String(c ?? "").trim());
  const cols = head.slice(1).map((c, i) => ({ c, i: i + 1 })).filter((x) => x.c).slice(0, MAX_COLS);
  if (!cols.some((x) => /gmv/i.test(x.c) && !/gpm/i.test(x.c))) return { error: "ไฟล์นี้ไม่มีคอลัมน์ GMV" };
  const out: TrendRow[] = [];
  for (const r of rows.slice(h + 1)) {
    const m = String(r[0] ?? "").trim().match(TIME_RE);
    if (!m || +m[1] > 23 || +m[2] > 59) continue;
    out.push({ t: `${m[1].padStart(2, "0")}:${m[2]}`, v: cols.map((x) => num(r[x.i])) });
    if (out.length >= MAX_ROWS) break;
  }
  if (!out.length) return { error: "ไม่พบข้อมูลรายช่วงในไฟล์" };
  return { ...trendFileName(fileName), columns: cols.map((x) => x.c), rows: out };
}

/** ข้อมูลที่ส่งมาจากเบราว์เซอร์ → ตรวจรูปแบบ (ไม่ผ่าน = null) */
export function cleanTrend(v: unknown): ParsedTrend | null {
  const x = v as Partial<ParsedTrend> | null;
  if (!x || !Array.isArray(x.columns) || !Array.isArray(x.rows)) return null;
  const columns = x.columns.slice(0, MAX_COLS).map((c) => String(c ?? "").trim().slice(0, 80));
  if (!columns.length || columns.some((c) => !c)) return null;
  const rows: TrendRow[] = [];
  for (const r of x.rows.slice(0, MAX_ROWS)) {
    const t = String((r as TrendRow)?.t ?? "");
    const vals = (r as TrendRow)?.v;
    if (!/^\d{2}:\d{2}$/.test(t) || !Array.isArray(vals)) return null;
    rows.push({ t, v: columns.map((_, i) => (typeof vals[i] === "number" && Number.isFinite(vals[i]) ? vals[i] : null)) });
  }
  if (!rows.length) return null;
  const handle = String(x.handle ?? "").trim().slice(0, 100);
  const roomId = String(x.roomId ?? "").replace(/\D/g, "").slice(0, 30);
  return { handle, roomId, columns, rows };
}

const hhmm = (iso: string) => {
  const p = bkkParts(iso);
  return `${String(p.h).padStart(2, "0")}:${String(p.mi).padStart(2, "0")}`;
};

/**
 * ไลฟ์ที่ตรงกับไฟล์: เวลาเริ่ม (เวลาไทย) = ช่วงแรกในไฟล์ · หลายไลฟ์เวลาเดียวกัน (คนละวัน) = ยอด Views รวมใกล้สุด
 *   (ไม่มีคอลัมน์ Views = ไลฟ์ล่าสุด) · ไม่มีไลฟ์ไหนตรง = null
 */
export function pickSession<T extends { startedAt: string; views: number | null }>(list: T[], trend: Pick<ParsedTrend, "columns" | "rows">): T | null {
  const first = trend.rows[0]?.t;
  const same = list.filter((s) => hhmm(s.startedAt) === first);
  if (!same.length) return null;
  const vi = colAt(trend.columns, "Views");
  const views = vi < 0 ? null : trend.rows.reduce((a, r) => a + (r.v[vi] ?? 0), 0);
  return [...same].sort((a, b) => (views === null || a.views === null || b.views === null
    ? 0 : Math.abs(a.views - views) - Math.abs(b.views - views)) || Date.parse(b.startedAt) - Date.parse(a.startedAt))[0];
}

const DAY_MS = 86400_000;
/**
 * เวลาที่เปิดห้องไลฟ์ (ms) จากเลขไลฟ์ในชื่อไฟล์: เลขของ TikTok เก็บเวลาไว้ในตัว (32 บิตบน = วินาทีแบบ Unix)
 *   เทียบกับไฟล์ Export 17 ไลฟ์ (2026-12-01 ถึง 08) ตรงทุกไลฟ์ เปิดห้องก่อนเวลาเริ่ม 5–85 วินาที · อ่านไม่ได้ = null
 */
export function roomTime(roomId: string) {
  if (!/^\d{17,20}$/.test(roomId)) return null;
  const ms = Number(BigInt(roomId) >> BigInt(32)) * 1000;
  return ms >= Date.UTC(2020, 0, 1) && ms < Date.UTC(2100, 0, 1) ? ms : null;
}

/** เวลาเริ่มไลฟ์ (ISO) = เวลาของช่วงแรกในไฟล์ ในวันที่ตามเลขไลฟ์ · ห่างจากเวลาเปิดห้องเกิน 30 นาที / อ่านเลขไลฟ์ไม่ได้ = null */
export function trendStart(roomId: string, first: string) {
  const room = roomTime(roomId);
  const m = first.match(/^(\d{2}):(\d{2})$/);
  if (room === null || !m) return null;
  const p = bkkParts(new Date(room).toISOString());
  const gap = (iso: string) => Math.abs(Date.parse(iso) - room);
  const near = [-1, 0, 1].map((d) => bkkIso(p.y, p.m, p.d + d, +m[1], +m[2])).sort((a, b) => gap(a) - gap(b))[0];
  return gap(near) <= 30 * 60_000 ? near : null;
}

/**
 * ไฟล์นี้เป็นไลฟ์ไหน: เวลาเริ่มจากเลขไลฟ์ (ไม่ต้องรอไฟล์ Export · session = null คือยังไม่มีในไฟล์ Export จับคู่เองภายหลังด้วยเวลาเริ่ม)
 *   อ่านเวลาจากเลขไลฟ์ไม่ได้ = หาในไฟล์ Export แบบเดิม (รู้วันจากเลขไลฟ์ = ดูเฉพาะไลฟ์ที่ห่างไม่เกิน 1 วัน) · ไม่เจอ = null
 */
export function locateTrend<T extends { startedAt: string; views: number | null }>(list: T[], trend: ParsedTrend): { startedAt: string; session: T | null } | null {
  const start = trendStart(trend.roomId, trend.rows[0]?.t ?? "");
  if (start) return { startedAt: start, session: list.find((s) => s.startedAt === start) ?? null };
  const room = roomTime(trend.roomId);
  const hit = pickSession(room === null ? list : list.filter((s) => Math.abs(Date.parse(s.startedAt) - room) < DAY_MS), trend);
  return hit ? { startedAt: hit.startedAt, session: hit } : null;
}

/**
 * เวลาจบไลฟ์โดยประมาณ (ms) ตอนที่ยังไม่มีไฟล์ Export
 *   ไฟล์ของ TikTok มีแถวท้ายเป็นเศษไม่ถึงนาที (Views ไม่ถึง 10% ของช่วงก่อน ทั้ง 17 ไลฟ์ที่มี) = จบตอนเริ่มแถวนั้น · ไม่ใช่เศษ = +30 นาที
 */
export function trendEnd(startedAt: string, columns: string[], rows: TrendRow[]) {
  const last = trendSpans(startedAt, rows.map((r) => r.t), null).at(-1);
  if (!last) return Date.parse(startedAt);
  const vi = colAt(columns, "Views");
  const cur = vi < 0 ? null : rows.at(-1)!.v[vi], prev = vi < 0 ? null : rows.at(-2)?.v[vi];
  return prev && (cur ?? 0) < prev * 0.15 ? last.start : last.end;
}

/**
 * เวลาจริงของแต่ละช่วง (ms) จากเวลาเริ่มไลฟ์:เวลาในไฟล์น้อยกว่าช่วงก่อน = ข้ามเที่ยงคืน
 *   end = ช่วงถัดไป · ช่วงสุดท้าย = เวลาจบไลฟ์ (รู้เวลาจบ · ไม่เกิน 30 นาที) ไม่รู้ = +30 นาที
 *   ช่วงสุดท้ายที่เริ่มตอนไลฟ์จบพอดี (ไลฟ์ 24 ชม. ไฟล์มีเศษนาทีท้าย) = 1 นาที
 */
export function trendSpans(startedAt: string, times: string[], endMs: number | null) {
  const s = bkkParts(startedAt);
  let day = 0, prev = -1;
  const starts = times.map((t) => {
    const [h, mi] = t.split(":").map(Number);
    const m = h * 60 + mi;
    if (prev >= 0 && m < prev) day++;
    prev = m;
    return Date.parse(bkkIso(s.y, s.m, s.d + day, h, mi));
  });
  return starts.map((start, i) => {
    const next = starts[i + 1] ?? start + 30 * 60_000;
    const end = i === starts.length - 1 && endMs !== null ? Math.min(next, Math.max(endMs, start + 60_000)) : next;
    return { start, end };
  });
}

/** คิวที่ใช้แบ่งช่วง (จาก slot ของช่องนี้) · gmv = GMV ที่บันทึกไว้ใน slot (แพลนกลุ่มภายนอก = null) */
export type TrendSlot = {
  start: number; end: number; label: string; mc: string; admin: string | null; campaign: string; gmv: number | null; ours: boolean;
  /** ที่มาของ gmv: trend = ดึงจากไฟล์นี้ · manual = Owner แก้เองหลังดึง · null = กรอกในหน้าหลักฐานไลฟ์ */
  gmvSource?: GmvSource | null;
};

/** ช่วงนี้เป็นคิวไหน: ใช้กลางช่วง (ไฟล์ตัดที่ :29 / :59 ส่วน slot ตัดที่ :30 / :00) · ไม่มีคิว = -1 */
export function slotOf(slots: { start: number; end: number }[], span: { start: number; end: number }) {
  const mid = (span.start + span.end) / 2;
  return slots.findIndex((s) => s.start <= mid && mid < s.end);
}

export type TrendGroup = {
  slot: TrendSlot | null; rows: number[]; minutes: number;
  /** ยอดรวมของคอลัมน์ที่บวกได้ (ลำดับตาม columns · คอลัมน์ที่บวกไม่ได้ = null) · peak = ค่าสูงสุดของคอลัมน์ที่บวกไม่ได้ */
  sums: (number | null)[]; peak: (number | null)[];
};

/** รวมช่วงตามคิว (ตามลำดับเวลา · ช่วงที่ไม่มีคิวต่อกัน = กลุ่ม "ไม่มีคิว" เดียวกัน) */
export function groupBySlot(columns: string[], rows: TrendRow[], spans: { start: number; end: number }[], slots: TrendSlot[]): TrendGroup[] {
  const cols = columns.map(trendCol);
  const out: TrendGroup[] = [];
  let last = NaN;
  rows.forEach((r, i) => {
    const at = slotOf(slots, spans[i]);
    let g = out.at(-1);
    if (!g || last !== at) {
      g = { slot: at >= 0 ? slots[at] : null, rows: [], minutes: 0, sums: cols.map((c) => (c.sum ? 0 : null)), peak: cols.map(() => null) };
      out.push(g);
      last = at;
    }
    g.rows.push(i);
    g.minutes += (spans[i].end - spans[i].start) / 60_000;
    r.v.forEach((v, j) => {
      if (v === null) return;
      if (cols[j].sum) g!.sums[j] = (g!.sums[j] ?? 0) + v;
      else g!.peak[j] = Math.max(g!.peak[j] ?? -Infinity, v);
    });
  });
  return out;
}

// ---------- vs รายวัน (ผู้ใช้ขอ 2026-12-09: เทียบได้เหมือน Analytics รายเดือน) ----------

/** นาทีนับจาก 00:00 (เวลาไทย) ของวันที่ไลฟ์เริ่ม · ข้ามเที่ยงคืน = เกิน 1440 — ใช้วางไลฟ์คนละวันให้ตรงเวลาของวัน */
export function dayMinute(startedAt: string, ms: number) {
  const s = bkkParts(startedAt);
  return Math.round((ms - Date.parse(bkkIso(s.y, s.m, s.d))) / 60_000);
}

/**
 * จับแถวของไลฟ์ที่เทียบเข้าช่วงของไลฟ์หลักตามเวลาของวัน
 *   ช่วงหลัก i = [starts[i], starts[i + 1]) · ช่วงสุดท้ายถึง end (นาทีของวัน)
 *   คืน index ช่วงหลักของแต่ละแถวที่เทียบ (-1 = นอกช่วงเวลาที่ดู)
 */
export function alignByClock(starts: number[], end: number, other: number[]) {
  return other.map((m) => {
    if (!starts.length || m < starts[0] || m >= end) return -1;
    let i = starts.length - 1;
    while (i > 0 && starts[i] > m) i--;
    return i;
  });
}

export type CompareKind = "dod" | "wow" | "mom";
/** วันที่ใช้เทียบ "YYYY-MM-DD": วันก่อน / วันเดียวกันสัปดาห์ก่อน / วันเดียวกันเดือนก่อน (เดือนก่อนสั้นกว่า = วันสุดท้ายของเดือนนั้น) */
export function compareDay(day: string, kind: CompareKind) {
  const [y, m, d] = day.split("-").map(Number);
  if (kind === "mom") {
    const last = new Date(Date.UTC(y, m - 1, 0)).getUTCDate();
    return new Date(Date.UTC(y, m - 2, Math.min(d, last))).toISOString().slice(0, 10);
  }
  return new Date(Date.UTC(y, m - 1, d - (kind === "dod" ? 1 : 7))).toISOString().slice(0, 10);
}

/** ไลฟ์ของบัญชีเดียวกันในวันนั้น (day = วันที่เริ่มตามเวลาไทย) ที่เริ่มเวลาของวันใกล้สุด · ไม่มี = null */
export function sameTimeLive<T extends { accountId: string; startedAt: string }>(list: T[], of: T, day: string): T | null {
  const dayOfIso = (iso: string) => { const p = bkkParts(iso); return `${p.y}-${String(p.m).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`; };
  const at = (l: T) => dayMinute(l.startedAt, Date.parse(l.startedAt));
  const same = list.filter((l) => l.accountId === of.accountId && l !== of && dayOfIso(l.startedAt) === day);
  return same.sort((a, b) => Math.abs(at(a) - at(of)) - Math.abs(at(b) - at(of)))[0] ?? null;
}

/** ยอดรวมทั้งไลฟ์ของคอลัมน์ (บวกได้ = ผลรวม · บวกไม่ได้ = null) */
export function trendTotal(columns: string[], rows: TrendRow[], key: string) {
  const i = colAt(columns, key);
  if (i < 0 || !trendCol(key).sum) return null;
  return rows.reduce((a, r) => a + (r.v[i] ?? 0), 0);
}

/**
 * ไฟล์ราย 30 นาทีเป็นกฎตั้งแต่วันนี้ (เวลาไทย) — ช่องรอง 1–9 ธ.ค. ใช้ยอดที่กรอกไว้ (ผู้ใช้ตัดสินใจ 2026-12-14) ไม่นับว่าขาดไฟล์
 *   ก่อนหน้านี้ไม่มีไฟล์ = ปกติ ไม่ต้องเตือน
 */
export const TREND_FILES_FROM = "2026-12-10";
/** ไลฟ์สั้นกว่านี้ (วินาที) ไม่นับว่าขาดไฟล์ — แถวไลฟ์ 0 นาที / ทดสอบเปิดห้องในไฟล์ Export */
const MIN_LIVE_SEC = 5 * 60;
/** เวลาเริ่มห่างกันไม่เกินนี้ = ไลฟ์เดียวกัน (ไฟล์ที่อัปโหลดก่อนมีไฟล์ Export ใช้เวลาเริ่มจากเลขไลฟ์ อาจคลาดเป็นนาที) */
const SAME_LIVE_MS = 15 * 60_000;

/**
 * ไลฟ์ในไฟล์ Export ที่ยังไม่มีไฟล์ราย 30 นาที (ผู้ใช้ขอ 2026-12-21: ปฏิทินเจาะไลฟ์เตือน "ขาดไฟล์")
 *   มีแล้ว = บัญชีเดียวกัน เวลาเริ่มห่างไม่เกิน 15 นาที · เรียงเก่า → ใหม่
 */
export function missingTrends<T extends { accountId: string; startedAt: string; durationSec: number }>(
  sessions: T[], have: { accountId: string; startedAt: string }[],
): T[] {
  const starts = new Map<string, number[]>();
  for (const h of have) starts.set(h.accountId, [...(starts.get(h.accountId) ?? []), Date.parse(h.startedAt)]);
  return sessions
    .filter((s) => s.durationSec >= MIN_LIVE_SEC)
    .filter((s) => !(starts.get(s.accountId) ?? []).some((t) => Math.abs(t - Date.parse(s.startedAt)) <= SAME_LIVE_MS))
    .sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt));
}