// ไฟล์ "ยอดรายคิว" ของ Mc (ผู้ใช้ขอ 2026-12-16: ส่งออกยอด GMV เป็นราย slot ไลฟ์ หน้าตาเหมือนชีตที่ Mc ประจำจดเอง)
//   แผ่น "รายไลฟ์" = คิวที่ต่อกันของช่องเดียวกันรวมเป็นแถวเดียว (09:30–11:30 + 11:30–13:30 = 09:30–13:30) · แผ่น "ราย slot" = 1 แถวต่อ 1 คิว
//   GMV / ชั่วโมง = ชุดเดียวกับหน้ายอดขาย (src/lib/my-gmv.ts)
//   ออเดอร์ / ผู้ชม / Views / CTR: ใส่เฉพาะที่รู้จริง ไม่ประมาณ
//     1) มีไฟล์เจาะไลฟ์ (ราย 30 นาที · ตั้งแต่ ธ.ค. 2026) = ผลรวมของช่วงในแถวนี้ ได้ทุกคิวแม้ไลฟ์ยาวหลาย Mc
//     2) ไม่มี แต่ไลฟ์ในไฟล์ Export อยู่ในเวลาของแถวนี้ทั้งไลฟ์ (Mc คนนี้ไลฟ์คนเดียว) = ตัวเลขของทั้งไลฟ์
//     3) นอกนั้น = ว่าง · ผู้ชม (ไม่ซ้ำคน) / เวลาดูเฉลี่ย รวมข้ามช่วงไม่ได้ มีเฉพาะข้อ 2 แบบทั้งไลฟ์

import type { Cell, ExportBook, ExportSheet } from "@/lib/export";
import { aggregate, dayText, inMonth, monShort, monText, rateOf, statusText, type MyGmvData, type MyGmvSlot } from "@/lib/my-gmv";
import { GAP_MS, TREND_COVER, trendSumBySlot, type TrendLive } from "@/lib/trend-gmv";

export type LiveStats = {
  orders: number;
  viewers: number | null;
  views: number | null;
  /** สินค้าถูกเห็น / คลิกสินค้า (CTR = คลิก ÷ ถูกเห็น) */
  impressions: number | null;
  clicks: number | null;
  avgViewSec: number | null;
};
/** key = id ของคิว · blocks = คิวแรกของแต่ละแถวในแผ่นรายไลฟ์ */
export type LiveStatsMap = { blocks: Record<number, LiveStats>; slots: Record<number, LiveStats> };

type Span = { start: number; end: number };
/** ไลฟ์ในไฟล์ Export ของช่องเดียวกัน */
export type ExportLive = Span & LiveStats;

/** รวมคิวที่ต่อกัน (วันเดียวกัน ช่องเดียวกัน เวลาจบ = เวลาเริ่มของคิวถัดไป) · slots เรียงตามเวลาแล้ว */
export function liveBlocks<T extends { date: string; start: string; end: string; platform: string }>(slots: T[]): T[][] {
  const out: T[][] = [];
  for (const s of slots) {
    const open = out.find((b) => {
      const last = b[b.length - 1];
      return last.date === s.date && last.platform === s.platform && last.end === s.start;
    });
    if (open) open.push(s);
    else out.push([s]);
  }
  return out;
}

const overlap = (a: Span, b: Span) => Math.min(a.end, b.end) - Math.max(a.start, b.start);
/** เปิดไลฟ์ก่อน / ปิดหลังเวลาคิวได้ไม่เกินนี้ ยังถือว่าเป็นไลฟ์ของคิวนี้ */
const SLACK_MS = 15 * 60_000;
const addNull = (list: (number | null)[]) => (list.some((v) => v === null) ? null : list.reduce<number>((a, v) => a + (v ?? 0), 0));

/** ตัวเลขทั้งไลฟ์ เมื่อทุกไลฟ์ในช่วงนี้อยู่ในช่วงทั้งหมด (ไลฟ์หลุดแล้วเปิดใหม่ = รวมกัน) · มีไลฟ์ที่ยาวเลยช่วง / ไลฟ์ซ้อนกันเอง = null */
export function wholeLiveStats(lives: ExportLive[], span: Span): LiveStats | null {
  const hit = lives.filter((l) => overlap(l, span) >= GAP_MS).sort((a, b) => a.start - b.start);
  if (!hit.length || hit.some((l) => l.start < span.start - SLACK_MS || l.end > span.end + SLACK_MS)) return null;
  if (hit.some((l, i) => i > 0 && overlap(l, hit[i - 1]) >= GAP_MS)) return null;
  if (hit.reduce((a, l) => a + overlap(l, span), 0) < (span.end - span.start) * TREND_COVER) return null;
  const views = addNull(hit.map((l) => l.views));
  return {
    orders: hit.reduce((a, l) => a + l.orders, 0),
    // ผู้ชมไม่ซ้ำคน: หลายไลฟ์บวกกันไม่ได้
    viewers: hit.length === 1 ? hit[0].viewers : null,
    views,
    impressions: addNull(hit.map((l) => l.impressions)),
    clicks: addNull(hit.map((l) => l.clicks)),
    avgViewSec: hit.length === 1 ? hit[0].avgViewSec : null,
  };
}

/** ออเดอร์ในไฟล์ Export (Orders Paid) นับเป็น SKU order: เทียบ 33 ไลฟ์ ธ.ค. 2026 ตรงกับคอลัมน์นี้ ไม่ใช่ "Attributed orders" (ต่ำกว่าราวครึ่ง) */
const TREND_ORDERS = "Attributed SKU orders";

/** ตัวเลขของแต่ละช่วง (ช่องเดียวกัน): จากไฟล์เจาะไลฟ์ก่อน (แผ่นรายไลฟ์กับราย slot บวกกันลงตัว) ไม่มี = ทั้งไลฟ์ · ไม่มีทั้งคู่ = ไม่อยู่ใน Map */
export function statsBySpan(spans: Span[], lives: ExportLive[], trends: TrendLive[], gaps: Span[]): Map<number, LiveStats> {
  const sum = (key: string) => trendSumBySlot(trends, spans, gaps, key);
  const orders = sum(TREND_ORDERS), views = sum("Views"), impressions = sum("Product Impressions"), clicks = sum("Product Clicks");
  const out = new Map<number, LiveStats>();
  spans.forEach((span, i) => {
    const whole = wholeLiveStats(lives, span);
    const o = orders.get(i);
    if (o !== undefined) {
      out.set(i, {
        orders: o, views: views.get(i) ?? null, impressions: impressions.get(i) ?? null, clicks: clicks.get(i) ?? null,
        viewers: whole?.viewers ?? null, avgViewSec: whole?.avgViewSec ?? null,
      });
    } else if (whole) out.set(i, whole);
  });
  return out;
}

const HEAD = [
  "วันที่", "วัน", "เวลา", "ช่อง", "ชั่วโมง", "GMV", "GMV/ชม.", "Order", "Viewers", "Views", "Product Click (CTR)", "Avg. Viewing (วินาที)",
  "แคมเปญ", "ที่มาของยอด", "หมายเหตุ",
];
const NO_STATS = "ไม่มี Order / Views แยกของคิวนี้ (ไลฟ์รวมหลาย Mc หรือยังไม่มีไฟล์)";

/** ยอดใน slot มาได้ทั้งจากที่กรอกและไฟล์เจาะไลฟ์ (ธ.ค. 2026 เป็นต้นไป) */
const sourceText = (s: MyGmvSlot) => (s.status === "entered" && !s.merged ? "ยอดใน slot" : statusText(s));

/** ไฟล์ยอดรายคิวของเดือน · คิวที่ไลฟ์แล้วเท่านั้น (ไม่รวมรอไลฟ์ / สแตนด์บาย) */
export function slotLivesBook(d: Pick<MyGmvData, "name" | "slots">, month: string, stats: LiveStatsMap): ExportBook {
  const list = inMonth(d.slots, month).filter((s) => s.status !== "upcoming" && s.status !== "standby");
  const dec = (v: number): Cell => ({ v, f: "dec" });
  const int = (v: number | null): Cell => ({ v: v === null ? null : Math.round(v), f: "int" });
  const statCells = (x: LiveStats | undefined): Cell[] => [
    int(x?.orders ?? null), int(x?.viewers ?? null), int(x?.views ?? null),
    x?.impressions && x.clicks !== null ? { v: x.clicks / x.impressions, f: "pct" } : null,
    int(x?.avgViewSec ?? null),
  ];
  const camps = (b: MyGmvSlot[]) => [...new Set(b.map((s) => s.campaign).filter(Boolean))].join(" · ") || "วันปกติ";
  const hours = (b: MyGmvSlot[]) => b.reduce((a, s) => a + s.hours, 0);
  const all = aggregate(list, () => "all")[0];
  // แถวรวมท้ายแผ่น: เทียบกับ GMV ของเดือนในหน้าเว็บได้
  const total: Cell[] = ["รวม", null, null, null, dec(hours(list)), int(all?.gmv ?? null), int(all ? rateOf(all) : null)];
  const sheet = (name: string, rows: Cell[][]): ExportSheet => ({
    name, rows: [HEAD, ...rows, total], rowStyles: { [rows.length + 1]: { bg: "FDE8F0", bold: true } },
  });

  const lives = liveBlocks(list).map((b): Cell[] => {
    const a = aggregate(b, () => "live")[0];
    const x = stats.blocks[b[0].id];
    return [
      b[0].date, dayText(b[0].date), `${b[0].start}–${b[b.length - 1].end}`, b[0].platform, dec(hours(b)), int(a?.gmv ?? null), int(a ? rateOf(a) : null),
      ...statCells(x), camps(b), [...new Set(b.filter((s) => s.status !== "covered").map((s) => sourceText({ ...s, merged: undefined })))].join(" · "), x ? "" : NO_STATS,
    ];
  });
  const slots = list.map((s): Cell[] => {
    const x = stats.slots[s.id];
    return [
      s.date, dayText(s.date), `${s.start}–${s.end}`, s.platform, dec(s.hours), int(s.gmv), int(s.gmv !== null && s.gmvHours > 0 ? s.gmv / s.gmvHours : null),
      ...statCells(x), camps([s]), sourceText(s), x ? "" : NO_STATS,
    ];
  });
  return { title: `${d.name} ยอดรายคิว ${monText(month)}`, sheets: [sheet(`รายไลฟ์ ${monShort(month)}`, lives), sheet(`ราย slot ${monShort(month)}`, slots)] };
}
