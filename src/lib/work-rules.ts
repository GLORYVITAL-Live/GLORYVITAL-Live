// เกณฑ์การทำงานของ Mc / Admin ประจำ + ตรวจตารางคิวว่าผิดเกณฑ์ไหม — ฟังก์ชันล้วน (เทสได้ · ใช้ได้ทั้ง server และ browser)
//   ผู้ใช้ขอ 2026-12-04 ("ถ้าเกิน มีปัญหาเกี่ยวกับวันหยุดที่หยุดไม่ติด หรือทำเกินชั่วโมง ให้เว็บ Alert บอก")
//   Mc ประจำ: ≤ 6 ชม./วัน · เดือนละ 120 ชม. เตือนทั้งเกินและขาด (ขาดเพราะลาป่วย = ไม่เตือน: ลดเป้าวันละ dayHours)
//   Admin ประจำ: ทำ 5 วัน หยุด 2 วันติดกัน · สัปดาห์ที่มีวันแคมเปญทำได้ 6 วัน (7 วันเตือนเสมอ)
//     เกณฑ์ต่อคน (เช่น ≤ 4 ชม. 2 slot ต่อวัน + ≤ 80 ชม./เดือน) ตั้งใน staff.work_rule · ไม่ได้ตั้ง = DEFAULT_RULE ตามบทบาท
//   วันของคิว = live_date (คิวหลังเที่ยงคืนนับเป็นวันเดิม) · สัปดาห์ = จันทร์–อาทิตย์ (แบบสรุปวันหยุดของทีมในชีตห้องไลฟ์)
//   วันทำงาน = วันที่มีคิว · วันที่ไม่มีคิว (หยุด / ลา / ยังไม่ได้จัด) = วันหยุด
//   วันลา: อ่านจากสรุปวันหยุดใต้ตารางห้องไลฟ์ในชีต (ช่องที่พิมพ์ off / Holiday / AL / Sick leave ...) — ใช้เฉพาะลาป่วยของเป้าชั่วโมง

import { fmtDayMonth, fmtMonthShort, parseKey } from "@/lib/format";
import { dayKindOf, type DayKind } from "@/lib/live-days";
import { nameKey, summaryDate } from "@/lib/room-sheet";
import { addDays, weekStart } from "@/lib/window";

export type WorkRole = "mc" | "admin";

export type WorkRule = {
  /** ชม./วัน ไม่เกิน */
  dayHours: number | null;
  /** slot/วัน ไม่เกิน */
  daySlots: number | null;
  /** ชม./เดือน: monthTarget = เป้าที่ต้องทำให้ครบ (เตือนทั้งขาดและเกิน) · ไม่ใช่ = เพดาน (เตือนเฉพาะเกิน) */
  monthHours: number | null;
  monthTarget: boolean;
  /** slot/เดือน ไม่เกิน */
  monthSlots: number | null;
  /** วันทำงาน/สัปดาห์ ไม่เกิน (สัปดาห์ปกติ) */
  weekDays: number | null;
  /** วันทำงาน/สัปดาห์ ไม่เกิน ในสัปดาห์ที่มีวันแคมเปญ (ว่าง = เท่าสัปดาห์ปกติ) */
  campaignWeekDays: number | null;
  /** วันหยุดในสัปดาห์ต้องติดกัน */
  restTogether: boolean;
};

export const DEFAULT_RULE: Record<WorkRole, WorkRule> = {
  mc: { dayHours: 6, daySlots: null, monthHours: 120, monthTarget: true, monthSlots: null, weekDays: null, campaignWeekDays: null, restTogether: false },
  admin: { dayHours: 6, daySlots: null, monthHours: null, monthTarget: false, monthSlots: null, weekDays: 5, campaignWeekDays: 6, restTogether: true },
};

/** ช่องตัวเลขของเกณฑ์: ชื่อที่แสดง + ค่าที่รับได้ */
export const RULE_FIELDS: { key: Exclude<keyof WorkRule, "monthTarget" | "restTogether">; label: string; unit: string; max: number }[] = [
  { key: "dayHours", label: "ชั่วโมงต่อวัน ไม่เกิน", unit: "ชม.", max: 24 },
  { key: "daySlots", label: "slot ต่อวัน ไม่เกิน", unit: "slot", max: 12 },
  { key: "monthHours", label: "ชั่วโมงต่อเดือน", unit: "ชม.", max: 400 },
  { key: "monthSlots", label: "slot ต่อเดือน ไม่เกิน", unit: "slot", max: 200 },
  { key: "weekDays", label: "วันทำงานต่อสัปดาห์ ไม่เกิน", unit: "วัน", max: 7 },
  { key: "campaignWeekDays", label: "สัปดาห์ที่มีวันแคมเปญ ไม่เกิน", unit: "วัน", max: 7 },
];

/**
 * ค่าจากฐานข้อมูล / ที่ส่งมาจากหน้าเว็บ -> เกณฑ์ที่ใช้ได้ (เฉพาะช่องที่มี · ว่าง / 0 = ไม่จำกัด)
 *   ผิดรูปแบบ = { error } บอกช่องที่ผิด
 */
export function cleanRule(raw: unknown): { rule: Partial<WorkRule> } | { error: string } {
  if (raw === null || raw === undefined) return { rule: {} };
  if (typeof raw !== "object" || Array.isArray(raw)) return { error: "รูปแบบเกณฑ์ไม่ถูกต้อง" };
  const src = raw as Record<string, unknown>;
  const rule: Partial<WorkRule> = {};
  for (const f of RULE_FIELDS) {
    if (!(f.key in src)) continue;
    const v = src[f.key];
    if (v === null || v === "" || v === 0 || v === "0") { rule[f.key] = null; continue; }
    const n = typeof v === "number" ? v : Number(String(v).replace(/[,\s]/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > f.max) return { error: `${f.label}: ใส่ตัวเลข 1–${f.max} (ว่าง = ไม่จำกัด)` };
    rule[f.key] = Math.round(n * 100) / 100;
  }
  for (const k of ["monthTarget", "restTogether"] as const) if (k in src) rule[k] = src[k] === true;
  return { rule };
}

/** เกณฑ์ที่ใช้จริงของคนนี้ (ช่องที่ตั้งไว้ทับค่าตั้งต้นของบทบาท) */
export function ruleOf(role: WorkRole, raw: unknown): WorkRule {
  const c = cleanRule(raw);
  return { ...DEFAULT_RULE[role], ...("rule" in c ? c.rule : {}) };
}

const hrs = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1).replace(/\.0$/, ""));

/** สัปดาห์ที่มีวันแคมเปญทำได้ต่างจากสัปดาห์ปกติไหม (เช่น Admin ประจำ ปกติ 5 วัน · ช่วงแคมเปญ 6 วัน) · null = ไม่ต่าง */
export const campaignWeekLimit = (r: WorkRule) =>
  r.weekDays && r.campaignWeekDays && r.campaignWeekDays !== r.weekDays ? r.campaignWeekDays : null;

/** สรุปเกณฑ์เป็นข้อความสั้น เช่น "≤ 4 ชม. · 2 slot/วัน · ≤ 80 ชม./เดือน · ทำ ≤ 5 วัน/สัปดาห์ (ช่วงแคมเปญ D-Day / PayDay 6 วัน) · หยุดติดกัน" */
export function ruleText(r: WorkRule) {
  const day = [r.dayHours ? `${hrs(r.dayHours)} ชม.` : "", r.daySlots ? `${r.daySlots} slot` : ""].filter(Boolean).join(" · ");
  const month = [
    r.monthHours ? (r.monthTarget ? `${hrs(r.monthHours)} ชม.` : `≤ ${hrs(r.monthHours)} ชม.`) : "",
    r.monthSlots ? `≤ ${r.monthSlots} slot` : "",
  ].filter(Boolean).join(" · ");
  const camp = campaignWeekLimit(r);
  const week = r.weekDays ? `ทำ ≤ ${r.weekDays} วัน/สัปดาห์${camp ? ` (ช่วงแคมเปญ D-Day / PayDay ${camp} วัน)` : ""}` : "";
  return [
    day ? `≤ ${day}/วัน` : "",
    month ? `${month}/เดือน` : "",
    week,
    r.restTogether ? "หยุดติดกัน" : "",
  ].filter(Boolean).join(" · ") || "ไม่มีเกณฑ์";
}

// ---------- วันแคมเปญ / วันลา ----------

/** ชนิดวันที่นับเป็น "วันแคมเปญ" (สัปดาห์นั้น Admin ประจำทำได้ campaignWeekDays วัน) — วัน D-Day (เช่น 12.12 / Mid Month) + PayDay */
export const CAMPAIGN_KINDS: DayKind[] = ["dday", "payday"];

/**
 * วันแคมเปญ: วัน -> ชื่อ
 *   tags = ป้ายวันจากชีตของทีม (live_day_tags) · slots = ชื่อแคมเปญที่ตั้งใน slot (หน้า Plan Slot Live) ใช้ตอนป้ายวันยังไม่มี
 */
export function campaignDays(tags: { day: string; kind: string; label?: string | null }[], slots: { date: string; campaign: string | null }[]) {
  const out = new Map<string, string>();
  for (const t of tags) {
    if (CAMPAIGN_KINDS.includes(t.kind as DayKind) && !out.has(t.day)) out.set(t.day, String(t.label ?? "").trim() || "แคมเปญ");
  }
  for (const s of slots) {
    const name = String(s.campaign ?? "").trim();
    const kind = name ? dayKindOf(name) : null;
    if (kind && CAMPAIGN_KINDS.includes(kind) && !out.has(s.date)) out.set(s.date, name);
  }
  return out;
}

/**
 * ช่องลาในสรุปวันหยุดใต้ตารางห้องไลฟ์ (แท็บ "Live <เดือน> <ปี> (เว็บ)")
 *   ทีมวางบล็อกรายสัปดาห์: แถวหัว "Date" | ชื่อ... | Adminเสริม แล้วแถววันที่ (MM/DD) · ช่องตัวเลข = จำนวนคิว · ข้อความ = หยุด / ลา
 *   คืน ชื่อ (nameKey) -> วัน -> ข้อความ (off / Holiday / AL / Sick leave ...)
 */
export function leaveFromGrid(grid: string[][], month: string) {
  const out = new Map<string, Map<string, string>>();
  const text = (r: number, c: number) => String(grid[r]?.[c] ?? "").trim();
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < (grid[r]?.length ?? 0); c++) {
      if (text(r, c).toLowerCase() !== "date") continue;
      const cols: { col: number; key: string }[] = [];
      for (let k = c + 1; text(r, k); k++) {
        if (/^admin\s*เสริม$/i.test(text(r, k))) continue;
        cols.push({ col: k, key: nameKey(text(r, k).replace(/^mc\s*/i, "")) });
      }
      for (let rr = r + 1; rr < grid.length; rr++) {
        const date = summaryDate(text(rr, c), month);
        if (!date) {
          if (/^\d{1,2}\/\d{1,2}/.test(text(rr, c))) continue; // วันที่ของเดือนอื่นในบล็อกเดียวกัน
          break;
        }
        for (const x of cols) {
          const v = text(rr, x.col);
          if (!v || /^[\d.=]+$/.test(v)) continue;
          const m = out.get(x.key) ?? new Map<string, string>();
          out.set(x.key, m);
          m.set(date, v);
        }
      }
    }
  }
  return out;
}

/** ข้อความในช่องลา = ลาป่วย */
export const isSick = (text: string) => /sick|ป่วย/i.test(text);

// ---------- ตรวจ ----------

export type WorkSlot = { pid: number; date: string; hours: number };
export type WorkPerson = { id: number; name: string; role: WorkRole; rule: WorkRule };
export type WorkIssueKind = "day" | "month_over" | "month_under" | "week_days" | "rest_split";
export type WorkIssue = {
  /** ไม่ซ้ำต่อเรื่อง (ชนิด + คน + วัน / สัปดาห์ / เดือน) */
  key: string;
  pid: number;
  kind: WorkIssueKind;
  /** ช่วงของเรื่อง: วันนั้น / จันทร์–อาทิตย์ / ทั้งเดือน */
  from: string;
  to: string;
  /** ข้อความสั้น เช่น "พ. 9 ธ.ค. 6 ชม. (เกิน 4 ชม./วัน)" */
  text: string;
};
export type WorkMonth = {
  month: string; hours: number; slots: number; days: number;
  /** วันลาป่วย (จากชีต) · target = เป้าชั่วโมงหลังหักลาป่วย (เฉพาะเกณฑ์ที่ชั่วโมงเป็นเป้า) */
  sick: number; target: number | null;
};

const EPS = 1e-6;
/** ชื่อวันแบบย่อ (เขียนเอง: Intl ของ server / เบราว์เซอร์ให้ "พ." กับ "พุธ" ไม่เหมือนกัน) */
const WEEKDAY = ["อา.", "จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส."];
const weekday = (d: string) => WEEKDAY[parseKey(d).getUTCDay()];
const dayText = (d: string) => `${weekday(d)} ${fmtDayMonth.format(parseKey(d))}`;
const monthShort = (m: string) => fmtMonthShort.format(parseKey(`${m}-01`));
const lastDay = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};
/** "7–13 ธ.ค." / "30 พ.ย.–6 ธ.ค." */
export function weekText(from: string, to: string) {
  return from.slice(0, 7) === to.slice(0, 7)
    ? `${Number(from.slice(8))}–${fmtDayMonth.format(parseKey(to))}`
    : `${fmtDayMonth.format(parseKey(from))}–${fmtDayMonth.format(parseKey(to))}`;
}

/**
 * สัปดาห์ (จันทร์–อาทิตย์) ที่มีวันแคมเปญและคาบเดือนนี้ = สัปดาห์ที่ทำงานได้ campaignWeekDays วัน
 *   คืน [{ from: จันทร์, to: อาทิตย์, text: "7–13 ธ.ค.", names: ["12.12"] }] เรียงตามวัน
 */
export function campaignWeeks(campaign: { date: string; name: string }[], month: string) {
  const first = `${month}-01`, last = lastDay(month);
  const weeks = new Map<string, string[]>();
  for (const c of [...campaign].sort((a, b) => a.date.localeCompare(b.date))) {
    const mon = weekStart(c.date), sun = addDays(mon, 6);
    if (sun < first || mon > last) continue;
    const names = weeks.get(mon) ?? [];
    if (!names.includes(c.name)) names.push(c.name);
    weeks.set(mon, names);
  }
  return [...weeks].sort(([a], [b]) => a.localeCompare(b))
    .map(([mon, names]) => ({ from: mon, to: addDays(mon, 6), text: weekText(mon, addDays(mon, 6)), names }));
}

/** ช่วงวันที่ต้องโหลดคิวมาตรวจเดือนเหล่านี้: ตั้งแต่วันก่อนจันทร์แรก ถึงวันหลังอาทิตย์สุดท้าย (ดูวันหยุดติดกันข้ามสัปดาห์) */
export function workRange(months: string[]) {
  const sorted = [...months].sort();
  return { from: addDays(weekStart(`${sorted[0]}-01`), -1), to: addDays(weekStart(lastDay(sorted[sorted.length - 1])), 7) };
}

/**
 * ตรวจคิวของพนักงานประจำในเดือนที่ระบุ
 *   slots = คิวที่นับ (ไม่ยกเลิก ไม่ติ๊กไม่นับ) ในช่วง range · range = ช่วงที่โหลดมา (วันนอกช่วง = ไม่รู้ ถือว่าหยุด)
 *   campaign = วันแคมเปญ (campaignDays) · leave = คน -> วัน -> ข้อความลา (ใช้เฉพาะลาป่วยของเป้าชั่วโมง)
 *   สัปดาห์ที่ตรวจ = จันทร์–อาทิตย์ที่มีวันอยู่ในเดือนเหล่านี้
 */
export function checkWork(input: {
  people: WorkPerson[]; slots: WorkSlot[]; months: string[];
  campaign: Map<string, string>; leave?: Map<number, Map<string, string>>; range: { from: string; to: string };
}) {
  const { people, months, campaign, range } = input;
  const issues: WorkIssue[] = [];
  const usage = new Map<number, WorkMonth[]>();
  const byPerson = new Map<number, Map<string, { hours: number; slots: number }>>();
  for (const s of input.slots) {
    const days = byPerson.get(s.pid) ?? new Map<string, { hours: number; slots: number }>();
    byPerson.set(s.pid, days);
    const d = days.get(s.date) ?? { hours: 0, slots: 0 };
    d.hours += s.hours;
    d.slots++;
    days.set(s.date, d);
  }
  const sorted = [...months].sort();
  const first = `${sorted[0]}-01`, last = lastDay(sorted[sorted.length - 1]);

  for (const p of people) {
    const r = p.rule;
    const days = byPerson.get(p.id) ?? new Map<string, { hours: number; slots: number }>();
    const leave = input.leave?.get(p.id);

    // ---- รายวัน ----
    for (const [date, d] of [...days].sort((a, b) => a[0].localeCompare(b[0]))) {
      if (date < first || date > last) continue;
      const overH = r.dayHours !== null && d.hours > r.dayHours + EPS;
      const overS = r.daySlots !== null && d.slots > r.daySlots;
      if (!overH && !overS) continue;
      const limit = [overH ? `${hrs(r.dayHours!)} ชม.` : "", overS ? `${r.daySlots} slot` : ""].filter(Boolean).join(" / ");
      issues.push({
        key: `day:${p.id}:${date}`, pid: p.id, kind: "day", from: date, to: date,
        text: `${dayText(date)} ${hrs(d.hours)} ชม. ${d.slots} slot (เกิน ${limit}/วัน)`,
      });
    }

    // ---- รายเดือน ----
    const list: WorkMonth[] = [];
    for (const m of sorted) {
      const inMonth = [...days].filter(([date]) => date.startsWith(`${m}-`));
      const hours = inMonth.reduce((t, [, d]) => t + d.hours, 0), slots = inMonth.reduce((t, [, d]) => t + d.slots, 0);
      const sick = leave ? [...leave].filter(([date, t]) => date.startsWith(`${m}-`) && isSick(t)).length : 0;
      const target = r.monthTarget && r.monthHours !== null ? Math.max(0, r.monthHours - (r.dayHours ?? 0) * sick) : null;
      list.push({ month: m, hours, slots, days: inMonth.length, sick, target });
      const span = { from: `${m}-01`, to: lastDay(m) };
      const overH = r.monthHours !== null && hours > r.monthHours + EPS;
      const overS = r.monthSlots !== null && slots > r.monthSlots;
      if (overH || overS) {
        issues.push({
          key: `month_over:${p.id}:${m}`, pid: p.id, kind: "month_over", ...span,
          text: `${monthShort(m)} ${[overH ? `${hrs(hours)} ชม. (เกิน ${hrs(r.monthHours!)} ชม.)` : "", overS ? `${slots} slot (เกิน ${r.monthSlots} slot)` : ""].filter(Boolean).join(" · ")}`,
        });
      }
      // ขาดเป้า: เฉพาะเดือนที่เริ่มจัดคิวให้คนนี้แล้ว (ยังไม่มีคิวเลย = ยังไม่ได้จัด ไม่เตือน)
      if (target !== null && slots && hours < target - EPS) {
        issues.push({
          key: `month_under:${p.id}:${m}`, pid: p.id, kind: "month_under", ...span,
          text: `${monthShort(m)} จัดไว้ ${hrs(hours)} ชม. ขาดอีก ${hrs(target - hours)} ชม. (เป้า ${hrs(target)} ชม.${sick ? ` หักลาป่วย ${sick} วันแล้ว` : ""})`,
        });
      }
    }
    usage.set(p.id, list);

    // ---- รายสัปดาห์ (จันทร์–อาทิตย์) ----
    if (r.weekDays === null && !r.restTogether) continue;
    const works = (d: string) => days.has(d);
    // วันนอกช่วงที่โหลด = ไม่รู้ ถือว่าหยุด (ไม่เตือนวันหยุดไม่ติดกันจากข้อมูลที่ไม่มี)
    const off = (d: string) => d < range.from || d > range.to || !works(d);
    for (let mon = weekStart(first); mon <= last; mon = addDays(mon, 7)) {
      const week = Array.from({ length: 7 }, (_, i) => addDays(mon, i));
      const sun = week[6];
      const worked = week.filter(works).length;
      const camp = week.find((d) => campaign.has(d));
      const limit = r.weekDays === null ? null : camp ? (r.campaignWeekDays ?? r.weekDays) : r.weekDays;
      if (limit !== null && worked > limit) {
        issues.push({
          key: `week_days:${p.id}:${mon}`, pid: p.id, kind: "week_days", from: mon, to: sun,
          text: `${weekText(mon, sun)} ทำ ${worked} วัน (เกิน ${limit} วัน/สัปดาห์${camp ? ` แม้มีวันแคมเปญ ${campaign.get(camp)}` : ""})`,
        });
      }
      // วันหยุด 2 วันขึ้นไปในสัปดาห์ แต่ไม่มีวันไหนติดกับวันหยุดอีกวัน (นับข้ามสัปดาห์ เช่น หยุด อา. + จ. ถัดไป = ติดกัน)
      //   สัปดาห์ที่หยุดวันเดียว (ทำ 6 วันช่วงแคมเปญ) ไม่นับ · หยุดทั้งสัปดาห์ = ติดกันอยู่แล้ว
      const rest = week.filter((d) => !works(d));
      if (r.restTogether && rest.length >= 2 && !rest.some((d) => off(addDays(d, -1)) || off(addDays(d, 1)))) {
        issues.push({
          key: `rest_split:${p.id}:${mon}`, pid: p.id, kind: "rest_split", from: mon, to: sun,
          text: `${weekText(mon, sun)} วันหยุดไม่ติดกัน (หยุด ${rest.map((d) => `${weekday(d)} ${Number(d.slice(8))}`).join(", ")})`,
        });
      }
    }
  }
  const order: Record<WorkIssueKind, number> = { day: 0, week_days: 1, rest_split: 2, month_over: 3, month_under: 4 };
  issues.sort((a, b) => a.pid - b.pid || a.from.localeCompare(b.from) || order[a.kind] - order[b.kind]);
  return { issues, usage };
}

/**
 * ตอนจะใส่คนนี้ในคิวใหม่ (คิวเดียว หรือหลายคิวพร้อมกันตอน Mc จองเอง): เรื่องที่จะเกิดขึ้นใหม่ / แย่ลง (ข้อความเปลี่ยน)
 *   ที่เกี่ยวกับวัน / สัปดาห์ / เดือนของคิวเหล่านั้น · ไม่รวม "ขาดเป้า" (ใส่คิวเพิ่มไม่ทำให้ขาด)
 */
export function assignWorkIssues(input: Parameters<typeof checkWork>[0], target: WorkSlot | WorkSlot[]) {
  const list = Array.isArray(target) ? target : [target];
  const before = new Map(checkWork(input).issues.map((x) => [x.key, x.text]));
  const after = checkWork({ ...input, slots: [...input.slots, ...list] }).issues;
  return after.filter((x) => x.kind !== "month_under" && list.some((t) => x.pid === t.pid && x.from <= t.date && x.to >= t.date)
    && before.get(x.key) !== x.text);
}

// ---------- เทียบเกณฑ์ของตัวเอง (การ์ด "เกณฑ์การทำงานของฉัน" ของพนักงานประจำ · ผู้ใช้ขอ 2026-12-04 "แจ้งเตือน ไม่ overload")
//   คำที่แสดงใช้ "อยู่ในเกณฑ์ / ใกล้ถึงเกณฑ์ / เกินเกณฑ์" (ผู้ใช้ไม่เอาคำว่า "สุขภาพการทำงาน") ----------

/** เรื่องที่แปลว่าทำงานหนักเกิน (แจ้งพนักงานเอง) — "ขาดเป้า" ไม่ใช่ */
export const OVERLOAD_KINDS: WorkIssueKind[] = ["day", "week_days", "rest_split", "month_over"];
/** ใช้ไปตั้งแต่สัดส่วนนี้ของเพดานต่อเดือน = ใกล้เต็ม */
export const NEAR_RATIO = 0.9;

export type HealthLevel = "ok" | "near" | "over";
/** แถบเทียบเกณฑ์ต่อเดือน: under = ยังไม่ถึงเป้า (ข้อมูล ไม่ใช่ปัญหาสุขภาพ) · done = ถึงเป้าแล้ว */
export type HealthMeter = { key: "hours" | "slots"; value: number; limit: number; target: boolean; state: "ok" | "near" | "over" | "under" | "done" };

/**
 * เดือนนี้เทียบเกณฑ์ของตัวเอง
 *   over = เกินเกณฑ์ (มีเรื่องทำงานหนักเกินที่ยังไม่ผ่านไป) · near = ใกล้ถึงเกณฑ์ (ชั่วโมง / slot ต่อเดือน ≥ 90% ของเพดาน) · ok = อยู่ในเกณฑ์
 *   เป้าชั่วโมง (Mc ประจำ): เกิน "เป้าเต็ม" (ไม่หักลาป่วย) = over แบบเดียวกับ checkWork · ยังไม่ถึงเป้า = under (ไม่ลดระดับ)
 */
export function workHealth(rule: WorkRule, month: WorkMonth | null, openIssues: Pick<WorkIssue, "kind">[]) {
  const meters: HealthMeter[] = [];
  const cap = (key: HealthMeter["key"], value: number, limit: number): HealthMeter => ({
    key, value, limit, target: false, state: value > limit + EPS ? "over" : value >= limit * NEAR_RATIO - EPS ? "near" : "ok",
  });
  if (month && rule.monthHours !== null) {
    if (rule.monthTarget) {
      const goal = month.target ?? rule.monthHours;
      meters.push({
        key: "hours", value: month.hours, limit: goal, target: true,
        state: month.hours > rule.monthHours + EPS ? "over" : month.hours >= goal - EPS ? "done" : "under",
      });
    } else meters.push(cap("hours", month.hours, rule.monthHours));
  }
  if (month && rule.monthSlots !== null) meters.push(cap("slots", month.slots, rule.monthSlots));
  const level: HealthLevel = openIssues.some((x) => OVERLOAD_KINDS.includes(x.kind)) || meters.some((m) => m.state === "over") ? "over"
    : meters.some((m) => m.state === "near") ? "near" : "ok";
  return { level, meters };
}

/** การ์ดเกณฑ์ทำงานของตัวเอง (/api/my/work) */
export type MyWork = {
  today: string;
  month: string;
  role: WorkRole;
  rule: WorkRule;
  usage: WorkMonth | null;
  /** วันที่มีคิวในช่วงที่โหลด (ตั้งแต่จันทร์ก่อนวันที่ 1 ถึงอาทิตย์หลังสิ้นเดือน) */
  days: { date: string; hours: number; slots: number }[];
  /** ข้อความที่ทีมพิมพ์ในสรุปวันหยุดใต้ตารางห้องไลฟ์ (off / AL / Holiday / Sick leave ...) */
  leave: { date: string; text: string }[];
  /** วันแคมเปญ (สัปดาห์นั้น Admin ประจำทำได้มากกว่าปกติ) */
  campaign: { date: string; name: string }[];
  /** เรื่องที่ผิดเกณฑ์ของเดือนนี้ · past = ผ่านไปแล้วทั้งช่วง */
  issues: (WorkIssue & { past: boolean })[];
  leaveError: string | null;
};

/** คนในรายงาน: custom = ตั้งเกณฑ์ของตัวเองไว้ (ไม่ใช่ค่าตั้งต้น) */
export type WorkPersonRow = WorkPerson & { custom: boolean };

/** รายงานเกณฑ์ทำงาน (การ์ดในหน้าแรก · /api/owner/work-rules) */
export type WorkReport = {
  today: string;
  /** เดือนนี้ + เดือนหน้า */
  months: string[];
  /** รัน SQL 20261208000000_work_rule แล้ว (ตั้งเกณฑ์ต่อคนได้) */
  ruleReady: boolean;
  /** อ่านวันลาจากชีตไม่ได้ (ไม่หักลาป่วยออกจากเป้า) */
  leaveError: string | null;
  people: (WorkPersonRow & { months: WorkMonth[]; leave: { date: string; text: string }[] })[];
  /** past = เรื่องที่ผ่านไปแล้วทั้งช่วง */
  issues: (WorkIssue & { past: boolean })[];
};

/** ชื่อเรื่องสั้น (หัวข้อแจ้งเตือน) */
export const ISSUE_LABEL: Record<WorkIssueKind, string> = {
  day: "ทำเกินชั่วโมงต่อวัน", month_over: "ทำเกินเกณฑ์ต่อเดือน", month_under: "ชั่วโมงยังไม่ครบเป้า",
  week_days: "ทำงานเกินวันต่อสัปดาห์", rest_split: "วันหยุดไม่ติดกัน",
};
