// ข้อมูลส่งออกของหน้าสถิติไลฟ์ (ภาพรวมรายเดือน / ทั้งปี / เทียบช่วง / แคมเปญ) -> ExportBook
//   ทุกไฟล์มีแผ่น "ข้อมูล" (ช่วงเวลา ตัวกรอง นิยามตัวชี้วัด) ตัวเลขเป็นตัวเลขจริง คำนวณต่อใน Excel / Google Sheet ได้

import type { Cell, ExportBook, ExportSheet, RowStyle } from "@/lib/export";
import { breakdownRows, mainLeg, type BreakdownRow } from "@/lib/live-breakdown";
import { dayKindLabel, dayKindStats, liveDay, type DayTag } from "@/lib/live-days";
import {
  HEAT_WEEKDAY_NAMES, heatGrid, heatHour, heatImpressionsPerHour, heatOrdersPerHour, heatPerHour, heatViewersPerHour, type HeatCell,
} from "@/lib/live-heat";
import { splitByOwner, type AgencyTrend, type OwnerSpan } from "@/lib/live-owners";
import { planVsActual, type PlanGroupCheck } from "@/lib/live-plan";
import { accountLabel, accountsOf, bkkParts, changeOf, crewKey, METRICS, totalsOf, type LiveCrew, type LiveSession, type Platform, type Totals, itemsMissing } from "@/lib/live-stats";

type Kind = (typeof METRICS)[number]["kind"];

const num = (kind: Kind, v: number | null): Cell =>
  v === null || !Number.isFinite(v) ? null
    : { v, f: kind === "pct" ? "pct" : kind === "baht" ? "money" : kind === "hours" ? "dec" : "int" };
const metricCells = (t: Totals): Cell[] => METRICS.map((m) => (t.lives ? num(m.kind, m.value(t)) : null));
const pct = (cur: number | null, prev: number | null): Cell => {
  const c = changeOf(cur, prev);
  return c === null ? null : { v: c, f: "pct" };
};
const METRIC_HEADERS = METRICS.map((m) => m.label);
const pad = (n: number) => String(n).padStart(2, "0");
export const bkkStamp = (iso: string) => {
  const p = bkkParts(iso);
  return `${p.y}-${pad(p.m)}-${pad(p.d)} ${pad(p.h)}:${pad(p.mi)}`;
};
const keyOf = (s: LiveSession) => `${s.platform}|${s.accountId}`;

export type ExportFilter = { platform: string; account: string; sessions: LiveSession[] };
/** ใครไลฟ์ / แคมเปญ ของแต่ละไลฟ์ (key = crewKey) null = โหลดไม่สำเร็จ / ไม่ระบุ = ไม่ใส่คอลัมน์ */
export type CrewMap = Record<string, LiveCrew> | null;

/** ข้อความตัวกรองที่ใช้อยู่ (แพลตฟอร์ม / บัญชี) */
export function filterText(f: ExportFilter) {
  const acc = f.account ? accountsOf(f.sessions).find((a) => a.key === f.account) : null;
  return [f.platform || "ทุกแพลตฟอร์ม", acc ? accountLabel(acc) : "ทุกบัญชี"];
}

/** แผ่น "ข้อมูล": รายงานอะไร ช่วงไหน กรองอะไร + นิยามตัวชี้วัด */
function infoSheet(lines: [string, string][], f: ExportFilter): ExportSheet {
  const [platform, account] = filterText(f);
  return {
    name: "ข้อมูล",
    rows: [
      ["หัวข้อ", "รายละเอียด"],
      ...lines,
      ["แพลตฟอร์ม", platform],
      ["บัญชี", account],
      ["ส่งออกเมื่อ", bkkStamp(new Date().toISOString())],
      [],
      ["นิยามตัวชี้วัด", ""],
      ["GMV", "TikTok = LIVE-attributed GMV · Shopee = ยอดขายคำสั่งซื้อที่ยืนยันแล้ว"],
      ["ออเดอร์", "TikTok = Orders Paid · Shopee = คำสั่งซื้อที่ยืนยันแล้ว"],
      ["Impressions / ชม.", "Product Impressions ÷ ชั่วโมงไลฟ์ (เฉพาะไลฟ์ TikTok · Shopee ไม่มี Impressions)"],
      ["CTR", "Product Clicks ÷ Product Impressions (TikTok)"],
      ["CO", "TikTok = ออเดอร์ ÷ Product Clicks · Shopee = ออเดอร์ ÷ Viewers (รวมสองแพลตฟอร์มไม่คำนวณ)"],
      ["หมายเหตุ", "ไลฟ์นับตามเวลาเริ่มไลฟ์ (เวลาไทย) · ค่าที่เป็นอัตราคำนวณจากยอดรวม"],
      ["Mc / Admin / Campaign (แผ่นไลฟ์)", "จับคู่ไลฟ์กับ slot ของช่องเดียวกันที่เวลาซ้อนกันอย่างน้อย 10 นาที · ไลฟ์ยาวหลาย slot = หลายชื่อพร้อมช่วงเวลา · ไลฟ์ที่นำเข้าจากชีตรายวันไม่มีเวลาเริ่มจริง จับคู่ไม่ได้"],
    ],
  };
}

/**
 * รายการไลฟ์ทีละไลฟ์ + ใครไลฟ์ (Mc / Admin) / Campaign / slot ที่ตรงกัน (จับคู่กับ slot ตามเวลา)
 *   crew = undefined: ไม่มีคอลัมน์คนไลฟ์ / null: โหลดไม่สำเร็จ (คอลัมน์ว่าง + หมายเหตุ)
 */
function sessionSheet(name: string, list: LiveSession[], crew?: CrewMap): ExportSheet {
  const withCrew = crew !== undefined;
  const crewCells = (s: LiveSession): Cell[] => {
    if (!withCrew) return [];
    const c = crew?.[crewKey(s)];
    return [c?.mc ?? "", c?.admin ?? "", c?.campaign ?? "", c?.slots ?? "", crew === null ? "โหลดข้อมูล slot ไม่สำเร็จ" : c?.note ?? "ไม่พบ slot"];
  };
  return {
    name,
    rows: [
      [
        "เริ่มไลฟ์ (เวลาไทย)", "แพลตฟอร์ม", "บัญชี", "ชื่อไลฟ์",
        ...(withCrew ? ["Mc", "Admin", "Campaign", "slot ที่ตรงกัน", "หมายเหตุ (จับคู่ slot)"] : []),
        "ชั่วโมง", "GMV", "ออเดอร์", "ชิ้นที่ขาย", "Viewers", "Views", "Product Impressions", "Impressions / ชม.", "Product Clicks", "CTR", "CO",
      ],
      ...list.map((s): Cell[] => {
        const coBase = s.platform === "TikTok" ? s.clicks : s.viewers;
        return [
          bkkStamp(s.startedAt), s.platform, s.accountName, s.title, ...crewCells(s),
          { v: s.durationSec / 3600, f: "dec" }, { v: s.gmv, f: "money" }, s.orders, itemsMissing(s) ? null : s.itemsSold, s.viewers, s.views, s.impressions,
          s.impressions !== null && s.durationSec ? { v: s.impressions / (s.durationSec / 3600), f: "int" } : null, s.clicks,
          s.impressions ? { v: (s.clicks ?? 0) / s.impressions, f: "pct" } : null,
          coBase ? { v: s.orders / coBase, f: "pct" } : null,
        ];
      }),
    ],
  };
}

/** แยกตามบัญชี (ช่วงเดียว) + GMV เทียบช่วงก่อน */
function accountSheet(cur: LiveSession[], prev: LiveSession[], prevLabel: string): ExportSheet {
  const accounts = accountsOf([...cur, ...prev]);
  const row = (label: string, platform: string, a: LiveSession[], b: LiveSession[]): Cell[] => {
    const t = totalsOf(a), p = totalsOf(b);
    return [label, platform, ...metricCells(t), p.lives ? { v: p.gmv, f: "money" } : null, pct(t.lives ? t.gmv : null, p.lives ? p.gmv : null)];
  };
  return {
    name: "แยกบัญชี",
    rows: [
      ["บัญชี", "แพลตฟอร์ม", ...METRIC_HEADERS, `GMV ${prevLabel}`, `GMV เปลี่ยน`],
      ...accounts.map((a) => row(a.name, a.platform, cur.filter((s) => keyOf(s) === a.key), prev.filter((s) => keyOf(s) === a.key))),
      row("รวม", "", cur, prev),
    ],
  };
}

/**
 * เทียบ 2 ช่วงทีละกลุ่ม (วัน / ไตรมาส / บัญชี): หัวตาราง 2 ชั้น อ่านง่าย
 *   แถว 1 = ช่วงหลัก / ช่วงเทียบ คืออะไร · แถว 2 = ชื่อตัวชี้วัด (ระบายสีสลับทีละกลุ่ม) · แถว 3 = ช่วงหลัก | ช่วงเทียบ | เปลี่ยน
 *   (เดิมหัวคอลัมน์ยาว "GMV 19–22 ต.ค. 2026 (4 วัน)" ซ้ำทุกคอลัมน์ อ่านภาพรวมยาก)
 *   ตัวชี้วัดเรียงแบบตารางที่ทีมใช้ (GMV, ชั่วโมง, GMV/ชม., ออเดอร์, Viewers ...) · CTR / CO เปลี่ยนเป็น pp · ช่องเปลี่ยน: บวก = เขียว / ลบ = แดง
 *   total = แถว "รวม" ท้ายตาราง (ตัวหนา)
 */
function pairSheet(
  name: string, first: string, aName: string, bName: string, groups: { label: string; a: LiveSession[]; b: LiveSession[] }[],
  total?: { a: LiveSession[]; b: LiveSession[] },
): ExportSheet {
  return pairTotalsSheet(name, first, aName, bName, [
    ...groups.map((g) => ({ label: g.label, ta: totalsOf(g.a), tb: totalsOf(g.b) })),
    ...(total ? [{ label: "รวม", ta: totalsOf(total.a), tb: totalsOf(total.b), total: true }] : []),
  ]);
}

/**
 * แกนของ pairSheet จากยอดรวม (เช่น ส่วนของกลุ่มที่แบ่งตามนาที) · total = แถวสรุปตัวหนา · band = แถวหัวกลุ่ม (เช่น รวมแพลตฟอร์ม)
 *   extra = คอลัมน์ท้ายตาราง (เช่น ขาที่ทำให้ GMV เปลี่ยนมากสุด)
 */
type PairRow = { label: string; ta: Totals; tb: Totals; total?: boolean; band?: boolean; extra?: Cell };
function pairTotalsSheet(name: string, first: string, aName: string, bName: string, list: PairRow[], extraHead?: string): ExportSheet {
  const metrics = MULTI_ORDER.map((k) => METRICS.find((m) => m.key === k)!);
  const TINT = ["FDE8F0", "EEF1F6"];
  const rowStyles: Record<number, RowStyle> = {};
  const cellStyles: Record<string, RowStyle> = {};
  metrics.forEach((_, i) => {
    for (let j = 0; j < 3; j++) {
      const col = 1 + i * 3 + j;
      cellStyles[`1:${col}`] = { bg: TINT[i % 2], bold: true, align: j === 0 ? "left" : "center" };
      cellStyles[`2:${col}`] = { bg: TINT[i % 2], bold: true, align: "center" };
    }
  });
  cellStyles["1:0"] = { bg: "FFFFFF", bold: true };
  cellStyles["2:0"] = { bg: TINT[0], bold: true };
  const all = list;
  const body = all.map((g, gi): Cell[] => {
    const { ta, tb } = g;
    const r = 3 + gi;
    if (g.total) rowStyles[r] = { bg: "FFF7E6", bold: true, border: true };
    else if (g.band) rowStyles[r] = { bg: "F6EEF2", bold: true };
    return [g.label, ...metrics.flatMap((m, i) => {
      const va = ta.lives ? m.value(ta) : null, vb = tb.lives ? m.value(tb) : null;
      const d = deltaOf(m.kind, va, vb);
      if (d && Math.abs(d.value) >= (m.kind === "pct" ? 0.005 : 0.0005)) {
        cellStyles[`${r}:${1 + i * 3 + 2}`] = d.value > 0
          ? { bg: g.total ? "FFF7E6" : "EAF6EE", color: "1E7B3A", bold: g.total }
          : { bg: g.total ? "FFF7E6" : "FDECEC", color: "B42318", bold: g.total };
      }
      return [num(m.kind, va), num(m.kind, vb), m.kind === "pct" ? d?.text ?? null : d ? { v: d.value, f: "pct" as const } : null];
    }), ...(extraHead ? [g.extra ?? null] : [])];
  });
  return {
    name,
    header: 2,
    rows: [
      [`ช่วงหลัก = ${aName}   ·   ช่วงเทียบ = ${bName}   ·   เปลี่ยน = ช่วงหลักเทียบช่วงเทียบ (CTR / CO เป็น pp)`],
      ["", ...metrics.flatMap((m) => [m.note && m.note.length <= 8 ? `${m.label} (${m.note})` : m.label, "", ""]), ...(extraHead ? [""] : [])],
      [first, ...metrics.flatMap(() => ["ช่วงหลัก", "ช่วงเทียบ", "เปลี่ยน"]), ...(extraHead ? [extraHead] : [])],
      ...body,
    ],
    rowStyles,
    cellStyles,
    colWidths: [Math.min(36, Math.max(12, ...all.map((g) => g.label.length + 2), first.length + 2)), ...metrics.flatMap(() => [13, 13, 10]), ...(extraHead ? [30] : [])],
  };
}

// ---------- ส่วนเสริมที่หน้าเว็บแสดง (กลุ่มผู้ไลฟ์ / เทียบรายกลุ่ม / แยก Agency / ช่วงเวลาขายดี / วันแคมเปญ) ----------

/**
 * ส่วนเสริมของไฟล์ส่งออก ให้ครบเหมือนหน้าเว็บ (ไม่ใส่ = ไม่มีแผ่นนั้น)
 *   owners = ตาราง "แยกตามกลุ่มผู้ไลฟ์" (ต้องมี spans) · breakdown = เทียบรายกลุ่ม / รายบัญชีทุกตัวชี้วัด (b ว่าง = ค่าของช่วงหลักอย่างเดียว)
 *   agency = แผ่น GMV / GMV/ชม. แยก Agency ตามเวลา · heat = ช่วงเวลาไหนขายดี · tags = วันปกติ vs วันแคมเปญ
 */
export type ExportExtras = {
  spans?: OwnerSpan[] | null;
  owners?: boolean;
  breakdown?: { b: LiveSession[]; aName: string; bName: string };
  agency?: { name: string; first: string; labels: string[]; trend: AgencyTrend[] }[];
  heat?: boolean;
  tags?: Map<string, DayTag> | null;
  /** แพลน vs ไลฟ์จริง (src/lib/live-plan.ts) ของช่วงนี้ (ต้องมี spans) */
  plan?: { fromMs: number; toMs: number };
};

/** แพลน vs ไลฟ์จริง: สรุปรายกลุ่ม + รายการ slot ที่ไม่ได้ไลฟ์ / ไลฟ์ไม่ครบ */
function planSheet(sessions: LiveSession[], spans: OwnerSpan[], range: { fromMs: number; toMs: number }): ExportSheet | null {
  const groups = planVsActual(sessions, spans, range);
  if (!groups.length) return null;
  const split = splitByOwner(sessions, spans);
  const gmvOf = (g: PlanGroupCheck) => split.find((c) => c.channel.trim().toLowerCase() === g.channel.trim().toLowerCase())?.rows.find((r) => (r.owner ?? "") === g.owner)?.gmv ?? null;
  const when = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
  const t = (ms: number) => when.format(new Date(ms)).replace(",", "");
  const issues = groups.flatMap((g) => [...g.missed.map((s) => ({ g, s, kind: "ไม่ได้ไลฟ์" })), ...g.partial.map((s) => ({ g, s, kind: "ไลฟ์ไม่ครบ" }))])
    .sort((a, b) => a.s.startMs - b.s.startMs);
  return {
    name: "แพลน vs ไลฟ์จริง",
    rows: [
      ["ช่อง", "กลุ่ม", "slot ที่ตรวจแล้ว", "ชม. ในแพลน", "ชม. ไลฟ์จริง", "% ตามแพลน", "ไม่ได้ไลฟ์ (slot)", "ไลฟ์ไม่ครบ (slot)", "รอไฟล์ (slot)", "GMV", "GMV / ชม. แพลน"],
      ...groups.map((g): Cell[] => {
        const gmv = gmvOf(g);
        return [
          g.channelLabel, g.ownerLabel, g.slots, { v: g.planSec / 3600, f: "dec" }, { v: g.liveSec / 3600, f: "dec" }, g.coverage === null ? null : { v: g.coverage, f: "pct" },
          g.missed.length, g.partial.length, g.pending, num("baht", gmv), num("baht", gmv !== null && g.planSec ? gmv / (g.planSec / 3600) : null),
        ];
      }),
      [],
      ["ไม่ได้ไลฟ์ = ไลฟ์จริงไม่ถึงครึ่ง slot · ไลฟ์ไม่ครบ = ไม่ถึง 90% · รอไฟล์ = slot ที่ยังไม่ถึง / ยังไม่อัปโหลดไฟล์ Export · แพลน = Agency TDH (TikTok) + แพลน Shopee"],
      [],
      ...(issues.length ? [
        ["เริ่ม (แพลน)", "จบ (แพลน)", "ช่อง", "กลุ่ม", "ไลฟ์จริง (นาที)", "% ของ slot", "สถานะ"],
        ...issues.map(({ g, s, kind }): Cell[] => [t(s.startMs), t(s.endMs), g.channelLabel, g.ownerLabel, Math.round(s.liveSec / 60), { v: s.share, f: "pct" }, kind]),
      ] : []),
    ],
  };
}

/** ตาราง "แยกตามกลุ่มผู้ไลฟ์": ช่อง (ตัวหนา) + กลุ่ม · สัดส่วน = ของช่องนั้น */
function ownersSheet(sessions: LiveSession[], spans: OwnerSpan[]): ExportSheet | null {
  const channels = splitByOwner(sessions, spans);
  if (!channels.length) return null;
  const rowStyles: Record<number, RowStyle> = {};
  const rows: Cell[][] = [["ช่อง", "กลุ่ม", "ไลฟ์", "ชั่วโมง", "GMV", "สัดส่วน", "GMV/ชม."]];
  for (const c of channels) {
    rowStyles[rows.length] = { bg: "F6EEF2", bold: true };
    rows.push([c.label, "รวม", c.lives, { v: c.sec / 3600, f: "dec" }, { v: c.gmv, f: "money" }, { v: 1, f: "pct" }, c.sec ? { v: c.gmv / (c.sec / 3600), f: "money" } : null]);
    for (const r of c.rows) {
      rows.push([c.label, r.label, r.lives, { v: r.sec / 3600, f: "dec" }, { v: r.gmv, f: "money" }, c.gmv ? { v: r.gmv / c.gmv, f: "pct" } : null, r.sec ? { v: r.gmv / (r.sec / 3600), f: "money" } : null]);
    }
  }
  const split = channels.reduce((a, c) => a + c.splitLives, 0);
  rows.push([], [`ไลฟ์ที่ไม่ใช่ Agency = ทีมเรา (TikTok ของเรา / Shopee In house)${split ? ` · ${split} ไลฟ์คร่อมหลายกลุ่ม แบ่งตัวเลขตามนาที (ประมาณ)` : ""}`]);
  return { name: "แยกกลุ่มผู้ไลฟ์", rows, rowStyles };
}

/** เทียบรายกลุ่ม / รายบัญชีทุกตัวชี้วัด (เหมือนส่วน "เทียบรายกลุ่มและรายบัญชี" บนเว็บ) */
function breakdownSheets(a: LiveSession[], x: NonNullable<ExportExtras["breakdown"]>, spans: OwnerSpan[] | null): ExportSheet[] {
  const { groups, accounts } = breakdownRows(a, x.b, spans);
  if (!groups.length) return [];
  const label = (r: BreakdownRow) => (r.level === "group" ? `   ${r.label}` : r.level === "account" && r.label !== r.platform ? `${r.label} (${r.platform})` : r.label);
  if (!x.b.length) {
    // ไม่มีช่วงเทียบ: ค่าของช่วงหลักอย่างเดียว
    const flat = (name: string, first: string, rows: BreakdownRow[]): ExportSheet => ({
      name,
      rows: [[first, ...METRIC_HEADERS], ...rows.map((r): Cell[] => [label(r), ...metricCells(r.a)])],
      rowStyles: Object.fromEntries(rows.flatMap((r, i) => (r.level === "platform" ? [[i + 1, { bg: "F6EEF2", bold: true }]] : []))),
    });
    return [...(groups.some((r) => r.level === "group") ? [flat("เทียบรายกลุ่ม", "กลุ่ม", groups)] : []), flat("รายบัญชี ทุกตัวชี้วัด", "บัญชี", accounts)];
  }
  const pairRows = (rows: BreakdownRow[]): PairRow[] => rows.map((r) => {
    const leg = mainLeg(r.a, r.b);
    return {
      label: label(r), ta: r.a, tb: r.b, band: r.level === "platform",
      extra: leg ? `${leg.label} ${leg.change > 0 ? "+" : ""}${(leg.change * 100).toFixed(1)}% (GMV ${leg.gmv > 0 ? "+" : ""}${(leg.gmv * 100).toFixed(1)}%)` : null,
    };
  });
  return [
    ...(groups.some((r) => r.level === "group") ? [pairTotalsSheet("เทียบรายกลุ่ม", "กลุ่ม", x.aName, x.bName, pairRows(groups), "ขาที่ทำให้ GMV เปลี่ยนมากสุด")] : []),
    pairTotalsSheet("เทียบรายบัญชี", "บัญชี", x.aName, x.bName, pairRows(accounts), "ขาที่ทำให้ GMV เปลี่ยนมากสุด"),
  ];
}

/** GMV และ GMV/ชม. แยก Agency ตามเวลา (แถว = วัน / เดือน · คอลัมน์ = แพลตฟอร์ม · กลุ่ม) */
function agencySheet(o: NonNullable<ExportExtras["agency"]>[number]): ExportSheet | null {
  if (!o.trend.some((t) => t.gmv.some((v) => v !== null))) return null;
  const name = (t: AgencyTrend) => `${t.platform} · ${t.label}`;
  return {
    name: o.name,
    rows: [
      [o.first, ...o.trend.map((t) => `GMV ${name(t)}`), ...o.trend.map((t) => `GMV/ชม. ${name(t)}`), ...o.trend.map((t) => `ชม. ${name(t)}`)],
      ...o.labels.map((l, i): Cell[] => [
        l,
        ...o.trend.map((t) => num("baht", t.gmv[i])),
        ...o.trend.map((t) => num("baht", t.perHour[i])),
        ...o.trend.map((t) => num("hours", t.hours[i])),
      ]),
    ],
  };
}

/** ช่วงเวลาไหนขายดี: ตาราง ชั่วโมง × วัน (GMV · ออเดอร์ · Viewers · Impressions ทั้งต่อชั่วโมง + รวม · ชั่วโมงไลฟ์) เฉพาะชั่วโมงที่มีไลฟ์ */
function heatSheet(sessions: LiveSession[]): ExportSheet | null {
  const grid = heatGrid(sessions.map((s) => ({
    startedAt: s.startedAt, durationSec: s.durationSec, gmv: s.gmv, orders: s.orders, viewers: s.viewers, impressions: s.impressions,
  })));
  const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => grid.some((col) => col[h].sec || col[h].gmv));
  if (!hours.length) return null;
  const intCell = (v: number | null): Cell => (v === null ? null : { v: Math.round(v), f: "int" });
  const block = (title: string, cell: (c: HeatCell) => Cell): Cell[][] => [
    [title, ...HEAT_WEEKDAY_NAMES],
    ...hours.map((h): Cell[] => [`${heatHour(h)}–${heatHour(h + 1)}`, ...grid.map((col) => cell(col[h]))]),
    [],
  ];
  const rows: Cell[][] = [
    ["ไฟล์ Export ไม่มียอดรายชั่วโมง: กระจายยอดของแต่ละไลฟ์เท่าๆ กันตามเวลาไลฟ์ (ประมาณ) · ไลฟ์หลังเที่ยงคืนนับเป็นคืนของวันก่อน · ช่องที่ไลฟ์รวมไม่ถึง 2 ชม. เป็นตัวอย่างน้อย · Viewers = คนดูของแต่ละไลฟ์รวมกัน (นับซ้ำได้) · Impressions มีเฉพาะ TikTok (ต่อชั่วโมงคิดจากชั่วโมงไลฟ์ TikTok)"],
    [],
    ...block("GMV/ชม.", (c) => num("baht", heatPerHour(c))),
    ...block("GMV รวม", (c) => (c.gmv ? { v: c.gmv, f: "money" } : null)),
    ...block("ออเดอร์/ชม.", (c) => intCell(heatOrdersPerHour(c))),
    ...block("ออเดอร์รวม", (c) => intCell(c.orders || null)),
    ...block("Viewers/ชม.", (c) => intCell(heatViewersPerHour(c))),
    ...block("Viewers รวม", (c) => intCell(c.viewers || null)),
    ...(grid.some((col) => col.some((c) => c.impSec)) ? [
      ...block("Impressions/ชม. (TikTok)", (c) => intCell(heatImpressionsPerHour(c))),
      ...block("Impressions รวม (TikTok)", (c) => intCell(c.impressions || null)),
    ] : []),
    ...block("ชั่วโมงไลฟ์", (c) => (c.sec ? { v: c.sec / 3600, f: "dec" } : null)),
  ];
  return { name: "ช่วงเวลาขายดี", rows, colWidths: [14, ...HEAT_WEEKDAY_NAMES.map(() => 13)] };
}

/** วันปกติ vs วันแคมเปญ: ตัวเลขของแต่ละชนิดวันต่อแพลตฟอร์ม + รายการวันที่มีป้าย */
function dayKindSheet(sessions: LiveSession[], tags: Map<string, DayTag>): ExportSheet | null {
  const per = (["TikTok", "Shopee"] as Platform[]).map((p) => ({ p, ...dayKindStats(sessions, tags, p) })).filter((x) => x.stats.length);
  if (!per.length) return null;
  const rows: Cell[][] = [["แพลตฟอร์ม", "ชนิดวัน", "วัน", "ไลฟ์", "GMV", "GMV/วัน", "เทียบวันปกติ (เท่า)", "GMV/ชม.", "เทียบวันปกติ (เท่า)"]];
  for (const x of per) {
    const bau = x.stats.find((s) => s.kind === "bau");
    for (const s of x.stats) {
      rows.push([
        x.p, dayKindLabel(s.kind), s.days, s.lives, { v: s.gmv, f: "money" }, num("baht", s.perDay),
        s.kind !== "bau" && bau?.perDay && s.perDay !== null ? { v: s.perDay / bau.perDay, f: "dec" } : null,
        num("baht", s.perHour),
        s.kind !== "bau" && bau?.perHour && s.perHour !== null ? { v: s.perHour / bau.perHour, f: "dec" } : null,
      ]);
    }
  }
  const untagged = per.reduce((a, x) => a + x.untagged, 0);
  rows.push([], [`ป้ายวันจากชีตของทีม · วัน = วันที่มีไลฟ์ นับตามเวลาเริ่มไลฟ์${untagged ? ` · ${untagged} ไลฟ์อยู่ในวันที่ยังไม่มีป้าย จึงไม่นับ` : ""}`], []);
  // วันที่มีป้าย (ไม่ใช่วันปกติ) ทีละวัน
  const days = [...new Set(sessions.map((s) => `${s.platform}|${liveDay(s)}`))].sort((a, b) => a.slice(-10).localeCompare(b.slice(-10)) || a.localeCompare(b));
  const tagged = days.flatMap((k) => { const t = tags.get(k); return t && t.kind !== "bau" ? [t] : []; });
  if (tagged.length) {
    rows.push(["วันที่", "แพลตฟอร์ม", "ป้าย", "ชนิดวัน", "GMV"]);
    for (const t of tagged) {
      const gmv = sessions.filter((s) => s.platform === t.platform && liveDay(s) === t.day).reduce((a, s) => a + s.gmv, 0);
      rows.push([t.day, t.platform, t.label || dayKindLabel(t.kind), dayKindLabel(t.kind), { v: gmv, f: "money" }]);
    }
  }
  return { name: "วันปกติ vs วันแคมเปญ", rows };
}

/** แผ่นส่วนเสริมทั้งหมดของช่วงหลัก a (เรียงตามหน้าเว็บ) */
function extraSheets(a: LiveSession[], x?: ExportExtras): ExportSheet[] {
  if (!x) return [];
  const spans = x.spans ?? null;
  return [
    x.owners && spans ? ownersSheet(a, spans) : null,
    x.plan && spans ? planSheet(a, spans, x.plan) : null,
    ...(x.breakdown ? breakdownSheets(a, x.breakdown, spans) : []),
    ...(x.agency ?? []).map(agencySheet),
    x.heat ? heatSheet(a) : null,
    x.tags ? dayKindSheet(a, x.tags) : null,
  ].filter((s): s is ExportSheet => !!s);
}

/**
 * สรุปตัวชี้วัด: ช่วงหลัก + ช่วงเทียบแต่ละช่วง (ค่า + เปลี่ยน %)
 *   A1 = ชื่อแพลตฟอร์ม ("TikTok" / "Shopee" / "รวม") · หัวคอลัมน์เปลี่ยน = "VS" (เทียบช่วงเดียว) หรือ "VS ชื่อช่วง"
 *   ชื่อตัวชี้วัดไม่มีวงเล็บบอกแพลตฟอร์ม เช่น "Views (TikTok)" = "Views"
 */
function summarySheet(name: string, curLabel: string, cur: Totals, compare: { label: string; totals: Totals }[], title = "รวม"): ExportSheet {
  const vs = (label: string) => (compare.length > 1 ? `VS ${label}` : "VS");
  return {
    name,
    rows: [
      [title, curLabel, ...compare.flatMap((c) => [c.label, vs(c.label)])],
      ...METRICS.map((m): Cell[] => {
        const v = cur.lives ? m.value(cur) : null;
        // ไม่ใส่วงเล็บบอกแพลตฟอร์ม (นิยามเต็มอยู่ในแผ่น "ข้อมูล") เหลือแค่สูตร CTR เช่น "CTR (คลิก ÷ Impressions)" / "Views" / "CO"
        const note = m.key === "ctr" ? "คลิก ÷ Impressions" : "";
        return [note ? `${m.label} (${note})` : m.label, num(m.kind, v), ...compare.flatMap((c) => {
          const p = c.totals.lives ? m.value(c.totals) : null;
          return [num(m.kind, p), pct(v, p)];
        })];
      }),
    ],
  };
}

const PLATFORM_ORDER = ["TikTok", "Shopee"] as const;

/**
 * สรุปแยกแพลตฟอร์ม: แผ่น "TikTok" / "Shopee" (ตัวชี้วัดเดียวกับแผ่นสรุป เฉพาะไลฟ์ของแพลตฟอร์มนั้น)
 *   ทำเฉพาะแพลตฟอร์มที่มีไลฟ์ในช่วงใดช่วงหนึ่ง
 */
function platformSheets(curLabel: string, cur: LiveSession[], compare: { label: string; list: LiveSession[] }[]): ExportSheet[] {
  return PLATFORM_ORDER
    .filter((p) => [cur, ...compare.map((c) => c.list)].some((l) => l.some((s) => s.platform === p)))
    .map((p) => summarySheet(p, curLabel, totalsOf(cur.filter((s) => s.platform === p)),
      compare.map((c) => ({ label: c.label, totals: totalsOf(c.list.filter((s) => s.platform === p)) })), p));
}

// ---------- รายงานแต่ละแบบ ----------

/** ภาพรวมรายเดือน: เดือนนี้ vs เดือนก่อน (MoM) vs ปีก่อน (YoY) + 13 เดือน + แยกบัญชี + รายการไลฟ์ */
export function monthBook(o: {
  month: string; monthLabel: (k: string) => string; months13: string[]; byMonth: Map<string, LiveSession[]>; filter: ExportFilter;
  crew?: CrewMap;
  extras?: ExportExtras;
  /**
   * เดือนที่ยังไม่จบ: เดือนก่อน / ปีก่อน นับถึงวันเดียวกัน (เหมือนหน้าเว็บ) — text = " 1–9"
   *   ไม่ส่ง = เทียบทั้งเดือน (เดิมเทียบทั้งเดือนตอนเดือนยังไม่จบ MoM ใน Excel จึงดูตกหนักเกินจริง)
   */
  cut?: { prev: LiveSession[]; yoy: LiveSession[]; text: string };
}): ExportBook {
  const { month, monthLabel, months13, byMonth } = o;
  const prevKey = months13[11], yoyKey = months13[0];
  const t = (k: string) => totalsOf(byMonth.get(k) ?? []);
  const prevList = o.cut?.prev ?? byMonth.get(prevKey) ?? [], yoyList = o.cut?.yoy ?? byMonth.get(yoyKey) ?? [];
  const cutText = o.cut?.text ?? "";
  const prevName = `${monthLabel(prevKey)}${cutText}`, yoyName = `${monthLabel(yoyKey)}${cutText}`;
  return {
    title: `GLORY สถิติไลฟ์ ${monthLabel(month)}`,
    sheets: [
      infoSheet([
        ["รายงาน", "ภาพรวมรายเดือน (MoM / YoY)"], ["เดือน", `${monthLabel(month)}${cutText ? ` (ยังไม่จบเดือน ข้อมูลวันที่${cutText})` : ""}`],
        ["MoM เทียบกับ", prevName], ["YoY เทียบกับ", yoyName],
      ], o.filter),
      summarySheet("สรุป", monthLabel(month), t(month), [{ label: prevName, totals: totalsOf(prevList) }, { label: yoyName, totals: totalsOf(yoyList) }]),
      ...platformSheets(monthLabel(month), byMonth.get(month) ?? [], [{ label: prevName, list: prevList }, { label: yoyName, list: yoyList }]),
      {
        name: "13 เดือน",
        rows: [
          ["เดือน", ...METRIC_HEADERS, "GMV MoM"],
          ...months13.map((k, i): Cell[] => [monthLabel(k), ...metricCells(t(k)), i ? pct(t(k).lives ? t(k).gmv : null, t(months13[i - 1]).lives ? t(months13[i - 1]).gmv : null) : null]),
        ],
      },
      accountSheet(byMonth.get(month) ?? [], prevList, prevName),
      ...extraSheets(byMonth.get(month) ?? [], o.extras),
      sessionSheet("ไลฟ์", byMonth.get(month) ?? [], o.crew),
    ],
  };
}

/** ภาพรวมทั้งปี: สรุปปี + YoY / รายเดือนเทียบปีก่อน / รายไตรมาส / แยกบัญชี / รายการไลฟ์ */
export function yearBook(o: {
  aName: string; bName: string; rangeText: string; monthLabel: (k: string) => string; curKeys: string[]; prevKeys: string[];
  /** ไลฟ์รายเดือน (มีเดือนก่อนช่วงด้วย ใช้คิด MoM ของเดือนแรก) */
  byMonth: Map<string, LiveSession[]>; curList: LiveSession[]; prevList: LiveSession[];
  quarters: { label: string; a: LiveSession[]; b: LiveSession[] }[]; filter: ExportFilter;
  crew?: CrewMap;
  extras?: ExportExtras;
}): ExportBook {
  const { aName, bName, curKeys, prevKeys, byMonth, monthLabel } = o;
  const t = (k: string) => totalsOf(byMonth.get(k) ?? []);
  const gmv = (key: string) => (t(key).lives ? t(key).gmv : null);
  const before = (k: string) => { const [y, m] = k.split("-").map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
  return {
    title: `GLORY สถิติไลฟ์ ${aName}`,
    sheets: [
      infoSheet([["รายงาน", "ภาพรวม (YoY / QoQ / MoM)"], ["ช่วง", `${aName} (${o.rangeText})`], ["YoY เทียบกับ", `${bName} ช่วงเดียวกัน`]], o.filter),
      summarySheet("สรุป", aName, totalsOf(o.curList), [{ label: bName, totals: totalsOf(o.prevList) }]),
      {
        name: "รายเดือน",
        rows: [
          ["เดือน", ...METRIC_HEADERS, "GMV ปีก่อน", "GMV YoY", "GMV MoM"],
          ...curKeys.map((k, i): Cell[] => [monthLabel(k), ...metricCells(t(k)), num("baht", gmv(prevKeys[i])), pct(gmv(k), gmv(prevKeys[i])), pct(gmv(k), gmv(before(k)))]),
        ],
      },
      pairSheet("รายไตรมาส", "ไตรมาส", aName, bName, o.quarters, { a: o.curList, b: o.prevList }),
      accountSheet(o.curList, o.prevList, bName),
      ...extraSheets(o.curList, o.extras),
      sessionSheet("ไลฟ์", o.curList, o.crew),
    ],
  };
}

/** ลำดับตัวชี้วัดของตารางเทียบหลายเดือน (ตามตารางที่ทีมใช้: GMV, Duration, GMV/hr, Order, Viewer, View, Impressions, CTR, CO) */
export const MULTI_ORDER = ["gmv", "duration", "gmvPerHour", "orders", "viewers", "viewersPerHour", "views", "impressions", "impressionsPerHour", "ctr", "co", "lives"] as const;

/** ผลต่าง: อัตรา (CTR / CO) = pp / อื่น ๆ = % เช่น "+1.14pp" / "-12.7%" */
export function deltaOf(kind: Kind, a: number | null, b: number | null) {
  if (a === null || b === null) return null;
  if (kind === "pct") {
    const pp = (a - b) * 100;
    return { value: pp, text: `${pp >= 0 ? "+" : ""}${pp.toFixed(2)}pp` };
  }
  const c = changeOf(a, b);
  return c === null ? null : { value: c, text: `${c >= 0 ? "+" : ""}${(c * 100).toFixed(1)}%` };
}

/**
 * เทียบหลายเดือน: ค่าของทุกเดือน + เดือนหลัก vs เดือนอื่นทีละเดือน (เช่น ก.ย. vs ก.ค. / ก.ย. vs ส.ค.)
 *   อัตรา (CTR / CO) เทียบเป็น pp ค่าอื่นเป็น %
 */
export function multiBook(o: {
  rangeText: string; monthLabel: (k: string) => string; shortLabel: (k: string) => string;
  keys: string[]; focus: string; byMonth: Map<string, LiveSession[]>; filter: ExportFilter;
  crew?: CrewMap;
  /** ช่วงวันเดียวกันหลายเดือน: รายวันของแต่ละเดือน (labels = "วันที่ 19" ... · byDay = เดือน -> ไลฟ์ของวันที่ 1, 2, ...) */
  daily?: { labels: string[]; byDay: Map<string, LiveSession[][]> };
  extras?: ExportExtras;
}): ExportBook {
  const { keys, byMonth, monthLabel, shortLabel, focus } = o;
  const list = (k: string) => byMonth.get(k) ?? [];
  const others = keys.filter((k) => k !== focus);
  const metrics = MULTI_ORDER.map((k) => METRICS.find((m) => m.key === k)!);
  const valueAt = (k: string, m: (typeof METRICS)[number], sel?: (s: LiveSession) => boolean) => {
    const t = totalsOf(sel ? list(k).filter(sel) : list(k));
    return t.lives ? m.value(t) : null;
  };
  // หัวคอลัมน์สั้น: ช่วงวันเดียวกันทุกเดือน (เช่น "18–22 มิ.ย.") = ตัดช่วงวันออก เหลือชื่อเดือน (ช่วงวันอยู่ในแถวบนสุดแล้ว)
  const dayPrefix = keys.every((k) => /^\d+–\d+ /.test(shortLabel(k))) && new Set(keys.map((k) => shortLabel(k).match(/^\d+–\d+ /)![0])).size === 1;
  const col = (k: string) => (dayPrefix ? shortLabel(k).replace(/^\d+–\d+ /, "") : shortLabel(k));
  const legend = `${o.rangeText}   ·   ช่วงหลัก = ${shortLabel(focus)}   ·   เปลี่ยน = ช่วงหลักเทียบแต่ละเดือน (CTR / CO เป็น pp)${keys.some((k) => shortLabel(k).endsWith("*")) ? "   ·   * = ยังไม่จบ" : ""}`;
  /**
   * ตารางเทียบหลายเดือนแบบอ่านง่าย: หัว 2 ชั้น "ค่าแต่ละเดือน" | "ช่วงหลัก เทียบกับ" (สีต่างกัน) · หัวคอลัมน์สั้น (มิ.ย. / vs มิ.ย.)
   *   คอลัมน์ช่วงหลักตัวหนา · เปลี่ยน: บวก = เขียว / ลบ = แดง · total = แถวรวมท้ายตาราง
   */
  const wideSheet = (name: string, first: string, items: { label: string; m: (typeof METRICS)[number]; sel?: (s: LiveSession) => boolean }[], total?: (typeof items)[number]): ExportSheet => {
    const V = "FDE8F0", D = "EEF1F6";
    const cellStyles: Record<string, RowStyle> = { "1:0": { bg: "FFFFFF", bold: true }, "2:0": { bg: V, bold: true } };
    keys.forEach((k, j) => {
      cellStyles[`1:${1 + j}`] = { bg: V, bold: true, align: j === 0 ? "left" : "center" };
      cellStyles[`2:${1 + j}`] = { bg: V, bold: true, align: "center", ...(k === focus ? { color: "9D174D" } : {}) };
    });
    others.forEach((_, j) => {
      cellStyles[`1:${1 + keys.length + j}`] = { bg: D, bold: true, align: j === 0 ? "left" : "center" };
      cellStyles[`2:${1 + keys.length + j}`] = { bg: D, bold: true, align: "center" };
    });
    const all = [...items, ...(total ? [total] : [])];
    const fi = keys.indexOf(focus);
    const rows = all.map((it, ri): Cell[] => {
      const r = 3 + ri;
      const isTotal = !!total && ri === all.length - 1;
      if (fi >= 0) cellStyles[`${r}:${1 + fi}`] = { bg: isTotal ? "FFF7E6" : "FFFFFF", bold: true, ...(isTotal ? { border: true } : {}) };
      return [
        it.label,
        ...keys.map((k) => num(it.m.kind, valueAt(k, it.m, it.sel))),
        ...others.map((k, j) => {
          const d = deltaOf(it.m.kind, valueAt(focus, it.m, it.sel), valueAt(k, it.m, it.sel));
          if (d && Math.abs(d.value) >= (it.m.kind === "pct" ? 0.005 : 0.0005)) {
            cellStyles[`${r}:${1 + keys.length + j}`] = d.value > 0
              ? { bg: isTotal ? "FFF7E6" : "EAF6EE", color: "1E7B3A", bold: isTotal, ...(isTotal ? { border: true } : {}) }
              : { bg: isTotal ? "FFF7E6" : "FDECEC", color: "B42318", bold: isTotal, ...(isTotal ? { border: true } : {}) };
          }
          return it.m.kind === "pct" ? d?.text ?? null : d ? { v: d.value, f: "pct" as const } : null;
        }),
      ];
    });
    return {
      name,
      header: 2,
      rows: [
        [legend],
        ["", "ค่าแต่ละเดือน", ...Array<string>(keys.length - 1).fill(""), `${col(focus)} เทียบกับ`, ...Array<string>(Math.max(0, others.length - 1)).fill("")],
        [first, ...keys.map(col), ...others.map((k) => `vs ${col(k)}`)],
        ...rows,
      ],
      ...(total ? { rowStyles: { [2 + all.length]: { bg: "FFF7E6", bold: true, border: true } } } : {}),
      cellStyles,
      colWidths: [Math.min(36, Math.max(14, first.length + 2, ...all.map((it) => it.label.length + 2))), ...keys.map(() => 14), ...others.map(() => 11)],
    };
  };
  const metricLabel = (m: (typeof METRICS)[number]) => (m.note && m.note.length <= 8 ? `${m.label} (${m.note})` : m.label);
  const gmv = METRICS.find((m) => m.key === "gmv")!;
  return {
    title: `GLORY สถิติไลฟ์ เทียบหลายเดือน ${o.rangeText}`,
    sheets: [
      infoSheet([["รายงาน", "เทียบหลายเดือน"], ["ช่วง", o.rangeText], ["เดือนหลัก", `${monthLabel(focus)} เทียบกับทุกเดือนที่เหลือ (CTR / CO เทียบเป็น pp)`]], o.filter),
      wideSheet("เทียบ", "ตัวชี้วัด (รวม)", metrics.map((m) => ({ label: metricLabel(m), m }))),
      ...PLATFORM_ORDER
        .filter((p) => keys.some((k) => list(k).some((s) => s.platform === p)))
        .map((p) => wideSheet(p, `ตัวชี้วัด (${p})`, metrics.map((m) => ({ label: metricLabel(m), m, sel: (s: LiveSession) => s.platform === p })))),
      ...(o.daily ? [dailySheet(keys, col, focus, metrics, o.daily, o.rangeText)] : []),
      wideSheet("แยกบัญชี GMV", "บัญชี (GMV)",
        accountsOf(keys.flatMap(list)).map((a) => ({ label: accountLabel(a), m: gmv, sel: (s: LiveSession) => keyOf(s) === a.key })),
        { label: "รวม", m: gmv }),
      ...extraSheets(keys.flatMap(list), o.extras),
      sessionSheet("ไลฟ์", keys.flatMap(list), o.crew),
    ],
  };
}

/**
 * รายวันของแต่ละเดือน (ช่วงวันเดียวกันหลายเดือน): แถว = วันที่ · หัวตาราง 2 ชั้น = ตัวชี้วัด (สีสลับทีละกลุ่ม) > เดือน
 *   แถว "รวม" ท้ายตาราง · เดือนหลักตัวหนา
 */
function dailySheet(
  keys: string[], shortLabel: (k: string) => string, focus: string, metrics: (typeof METRICS)[number][],
  daily: { labels: string[]; byDay: Map<string, LiveSession[][]> }, rangeText: string,
): ExportSheet {
  const TINT = ["FDE8F0", "EEF1F6"];
  const w = keys.length;
  const cellStyles: Record<string, RowStyle> = {};
  metrics.forEach((_, i) => keys.forEach((k, j) => {
    const col = 1 + i * w + j;
    cellStyles[`1:${col}`] = { bg: TINT[i % 2], bold: true, align: j === 0 ? "left" : "center" };
    cellStyles[`2:${col}`] = { bg: TINT[i % 2], bold: true, align: "center", ...(k === focus ? { color: "9D174D" } : {}) };
  }));
  cellStyles["1:0"] = { bg: "FFFFFF", bold: true };
  cellStyles["2:0"] = { bg: TINT[0], bold: true };
  const raw = (m: (typeof METRICS)[number], list: LiveSession[]) => { const t = totalsOf(list); return t.lives ? m.value(t) : null; };
  const value = (m: (typeof METRICS)[number], list: LiveSession[]) => num(m.kind, raw(m, list));
  const rows: Cell[][] = daily.labels.map((l, d) => [l, ...metrics.flatMap((m) => keys.map((k) => value(m, daily.byDay.get(k)?.[d] ?? [])))]);
  const totalRow = 3 + rows.length;
  const changeRow = totalRow + 1;
  // แถว "% เปลี่ยน": ยอดรวมของช่วงหลัก เทียบยอดรวมของแต่ละเดือน (ลด = แดง / เพิ่ม = เขียว · CTR / CO เป็น pp)
  const sum = (k: string) => (daily.byDay.get(k) ?? []).flat();
  const change: Cell[] = [`${shortLabel(focus)} เทียบ (%)`, ...metrics.flatMap((m, i) => keys.map((k, j): Cell => {
    const at = `${changeRow}:${1 + i * w + j}`;
    if (k === focus) {
      cellStyles[at] = { bg: "FFF7E6", bold: true, align: "center", border: true };
      return "ช่วงหลัก";
    }
    const d = deltaOf(m.kind, raw(m, sum(focus)), raw(m, sum(k)));
    const base: RowStyle = { bg: "FFF7E6", bold: true, border: true, align: "right" };
    cellStyles[at] = !d || Math.abs(d.value) < (m.kind === "pct" ? 0.005 : 0.0005) ? base
      : d.value > 0 ? { ...base, bg: "EAF6EE", color: "1E7B3A" } : { ...base, bg: "FDECEC", color: "B42318" };
    return m.kind === "pct" ? d?.text ?? null : d ? { v: d.value, f: "pct" } : null;
  }))];
  return {
    name: "รายวัน",
    header: 2,
    rows: [
      [`${rangeText}   ·   แต่ละแถว = วันที่เดียวกันของแต่ละเดือน   ·   ช่วงหลัก = ${shortLabel(focus)}   ·   แถวล่างสุด = ช่วงหลักเพิ่ม / ลดกี่ % เทียบแต่ละเดือน`],
      ["", ...metrics.flatMap((m) => [m.note && m.note.length <= 8 ? `${m.label} (${m.note})` : m.label, ...Array<string>(w - 1).fill("")])],
      ["วัน", ...metrics.flatMap(() => keys.map(shortLabel))],
      ...rows,
      ["รวม", ...metrics.flatMap((m) => keys.map((k) => value(m, sum(k))))],
      change,
    ],
    rowStyles: { [totalRow]: { bg: "FFF7E6", bold: true, border: true }, [changeRow]: { bg: "FFF7E6", bold: true, border: true } },
    cellStyles,
    colWidths: [16, ...metrics.flatMap(() => keys.map(() => 13))],
  };
}

/** ช่วงเดียว ไม่เทียบ (เช่น ดูรายวัน): สรุป + แยกแพลตฟอร์ม + แยกบัญชี + ตามเวลา + รายการไลฟ์ */
export function singleBook(o: {
  title: string; report: string; aName: string; aRange: string; a: LiveSession[];
  timeName: string; time: { label: string; a: LiveSession[] }[]; filter: ExportFilter; crew?: CrewMap;
  extras?: ExportExtras;
}): ExportBook {
  const groupSheet = (name: string, first: string, groups: { label: string; a: LiveSession[] }[]): ExportSheet => ({
    name,
    rows: [[first, ...METRIC_HEADERS], ...groups.map((g): Cell[] => [g.label, ...metricCells(totalsOf(g.a))])],
  });
  const accounts = accountsOf(o.a);
  return {
    title: o.title,
    sheets: [
      infoSheet([["รายงาน", o.report], [`ช่วง ${o.aName}`, o.aRange]], o.filter),
      summarySheet("สรุป", o.aName, totalsOf(o.a), []),
      ...platformSheets(o.aName, o.a, []),
      groupSheet("แยกบัญชี", "บัญชี", [
        ...accounts.map((acc) => ({ label: accountLabel(acc), a: o.a.filter((s) => keyOf(s) === acc.key) })),
        { label: "รวม", a: o.a },
      ]),
      ...(o.time.length > 1 ? [groupSheet(o.timeName, o.timeName, o.time)] : []),
      ...extraSheets(o.a, o.extras),
      sessionSheet(`ไลฟ์ ${o.aName}`, o.a, o.crew),
    ],
  };
}

/** เทียบ 2 ช่วง (เดือน / ไตรมาส / แคมเปญ): สรุป + แยกบัญชี + ตามเวลา + รายการไลฟ์ทั้งสองช่วง */
export function compareBook(o: {
  title: string; report: string; aName: string; bName: string; aRange: string; bRange: string;
  a: LiveSession[]; b: LiveSession[]; timeName: string; time: { label: string; a: LiveSession[]; b: LiveSession[] }[]; filter: ExportFilter;
  crew?: CrewMap;
  extras?: ExportExtras;
}): ExportBook {
  const accounts = accountsOf([...o.a, ...o.b]);
  return {
    title: o.title,
    sheets: [
      infoSheet([["รายงาน", o.report], [`ช่วง ${o.aName}`, o.aRange], [`เทียบกับ ${o.bName}`, o.bRange]], o.filter),
      summarySheet("สรุปเทียบ", o.aName, totalsOf(o.a), [{ label: o.bName, totals: totalsOf(o.b) }]),
      ...platformSheets(o.aName, o.a, [{ label: o.bName, list: o.b }]),
      pairSheet("แยกบัญชี", "บัญชี", o.aName, o.bName,
        accounts.map((acc) => ({ label: accountLabel(acc), a: o.a.filter((s) => keyOf(s) === acc.key), b: o.b.filter((s) => keyOf(s) === acc.key) })),
        { a: o.a, b: o.b }),
      ...(o.time.length > 1 ? [pairSheet(o.timeName, o.timeName, o.aName, o.bName, o.time, { a: o.a, b: o.b })] : []),
      ...extraSheets(o.a, o.extras),
      sessionSheet(`ไลฟ์ ${o.aName}`, o.a, o.crew),
      sessionSheet(`ไลฟ์ ${o.bName}`, o.b, o.crew),
    ],
  };
}
