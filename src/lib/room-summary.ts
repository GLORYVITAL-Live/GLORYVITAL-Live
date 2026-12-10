import { companyHolidays } from "@/lib/holidays";
import { nameKey, summaryDate } from "@/lib/room-sheet";

// สรุปวันทำงาน / วันหยุดของพนักงานประจำ ใต้ตารางห้องไลฟ์ทุกแท็บ "(เว็บ)" (ผู้ใช้ขอ 2026-12-04 · แบบที่ทีมทำมือในแท็บ Dec)
//   เว็บสร้างทั้งบล็อกเอง: สัปดาห์ละบล็อก (จ.–อา.) แถวหัว "Date" | ชื่อ Admin ประจำ... | Mc ประจำ... | Adminเสริม แล้วแถววัน
//   ช่องวัน = จำนวนคิวของคนนั้นในวันนั้นจากเว็บ · ข้อความที่ทีมพิมพ์ (off / AL / Holiday / Sick leave / Business leave) = เก็บไว้
//     เว็บไม่ใส่ off ให้ (ผู้ใช้เลือก: ทีมพิมพ์เอง) · ตัวเลขที่ทีมพิมพ์ล่วงหน้าแต่ในเว็บยังไม่มีคิว = เก็บไว้ (แบบเดิม 2026-11-16)
//     ตัวเลขที่เว็บเขียนใช้สีตัวอักษร WEB_FG (ดำเกือบสนิท) แยกจากตัวเลขที่ทีมพิมพ์ → คิวถูกยกเลิก = ล้างตัวเลขของเว็บออก
//   ท้ายบล็อก: total/slot (สูตร) · total / Hr (ชั่วโมงจากเวลาคิวจริง) · total day off/Wekk (สูตรนับ off / ลา)
//   ท้ายเดือน: รวมทุกสัปดาห์ · วันหยุดที่ยกมา / เหลือวันหยุด (ทีมกรอก เว็บเก็บไว้) · HOLIDAY · เหลือ HOLIDAY (ได้เท่าวันหยุดบริษัท)
//     · SICK + BUSINESS LEAVE (สูตร)
//     · วันหยุดประจำเดือน (คู่วันติดกันที่ off บ่อยสุด เช่น "Fri,Sat") · Slot Live ดึก (วันที่มีคิวเลิก 23:30)
//   ฟังก์ชันล้วน (ทดสอบได้) · อ่านคิว + เขียนชีตอยู่ที่ src/lib/room-sheet-sync.ts

/** คอลัมน์แรกของสรุป (E: ชื่อวัน · F: วันที่ · G เป็นต้นไป: คน) แบบที่ทีมวางไว้ */
export const SUMMARY_COL = 4;
export const EXTRA_LABEL = "Adminเสริม";
export const EXTRA_KEY = nameKey(EXTRA_LABEL);
/** สีตัวอักษรของตัวเลขที่เว็บเขียน (ตาเปล่าเห็นเป็นดำ) */
export const WEB_FG = "#000001";
/** คิวที่เลิกเวลานี้ = คิวดึก (แบบค่ารถ Admin) */
const LATE_END = "23:30";

/** ชื่อในหัวคอลัมน์ -> key (ไม่สนช่องว่าง / ตัวพิมพ์ / คำว่า Mc ข้างหน้า) */
export const personKey = (s: string) => nameKey(String(s ?? "").replace(/^mc\s*/i, ""));
export const isLateEnd = (endTime: string) => String(endTime ?? "").slice(0, 5) === LATE_END;

/** พนักงานประจำ 1 คน (เรียง Admin ก่อน Mc) */
export type SummaryPerson = { key: string; name: string };
/** คิวที่นับ 1 คิว · key = personKey ของเจ้าของคิว หรือ EXTRA_KEY (แอดมินเสริม) */
export type SummarySlot = { key: string; date: string; hours: number; late: boolean };

/** ช่องในชีตตอนนี้: ข้อความที่เห็น · ค่าที่กรอก (สูตร / ตัวเลข / ข้อความ) · web = ตัวเลขที่เว็บเขียน (สี WEB_FG) */
export type SummaryCell = { text: string; input: string; web: boolean };

export type SummaryPrev = {
  /** ค่าที่ทีมพิมพ์ในช่องวัน: key -> วัน -> ค่าที่กรอก */
  team: Map<string, Map<string, string>>;
  /** วันหยุดที่ยกมา / เหลือวันหยุด ที่ทีมกรอก: key -> [ยกมา, เหลือ] */
  carry: Map<string, [string, string]>;
  /** คอลัมน์เดิมตามลำดับ (ไม่รวม Adminเสริม) */
  order: { key: string; name: string }[];
  /** แถวสุดท้ายของสรุปเดิม + 1 (นับจากแถวแรกใต้ตาราง) · ไม่มีสรุป = 0 */
  extent: number;
};

const NUMBER = /^\d+(\.\d+)?$/;
/** ข้อความที่บอกว่าแถวนี้เป็นส่วนของสรุป (หาขอบล่างของสรุปที่ทีมทำมือ) */
const SUMMARY_TEXT = /^(date$|total|วันหยุ|เหลือวันหยุด|holiday$|sick leave|slot live)/i;
const CARRY = [/^วันหยุดที่ยกมา/, /^เหลือวันหยุด/] as const;

/** อ่านสรุปที่มีอยู่ (ของทีมหรือของเว็บ — หน้าตาเดียวกัน) · cells = ช่องตั้งแต่แถวแรกใต้ตาราง (คอลัมน์ A เป็นต้นไป) */
export function parseSummary(cells: (SummaryCell | null | undefined)[][], month: string): SummaryPrev {
  const team = new Map<string, Map<string, string>>();
  const carry = new Map<string, [string, string]>();
  const order: SummaryPrev["order"] = [];
  const at = (r: number, c: number) => cells[r]?.[c] ?? null;
  const text = (r: number, c: number) => String(at(r, c)?.text ?? "").trim();
  let extent = 0;
  let cols: { col: number; key: string }[] = [];
  for (let r = 0; r < cells.length; r++) {
    const row = cells[r] ?? [];
    if (row.some((c) => SUMMARY_TEXT.test(String(c?.text ?? "").trim()))) extent = r + 1;
    // แถววันหยุดที่ยกมา / เหลือวันหยุด: ค่าในคอลัมน์ของคนตามหัวบล็อกล่าสุด
    const k = CARRY.findIndex((re) => row.some((c) => re.test(String(c?.text ?? "").trim())));
    if (k >= 0) {
      for (const x of cols) {
        const v = String(at(r, x.col)?.input ?? "").trim();
        if (!v || x.key === EXTRA_KEY) continue;
        const cur = carry.get(x.key) ?? ["", ""];
        cur[k] = v;
        carry.set(x.key, cur);
      }
      continue;
    }
    const c = row.findIndex((x) => String(x?.text ?? "").trim().toLowerCase() === "date");
    if (c < 0) continue;
    cols = [];
    for (let k2 = c + 1; text(r, k2); k2++) {
      const key = personKey(text(r, k2));
      cols.push({ col: k2, key });
      if (key !== EXTRA_KEY && !order.some((o) => o.key === key)) order.push({ key, name: text(r, k2) });
    }
    for (let rr = r + 1; rr < cells.length; rr++) {
      const date = summaryDate(text(rr, c), month);
      if (!date) {
        if (/^\d{1,2}\/\d{1,2}/.test(text(rr, c))) continue; // วันที่ของเดือนอื่นในบล็อกเดียวกัน
        break;
      }
      extent = Math.max(extent, rr + 1);
      for (const x of cols) {
        const cell = at(rr, x.col);
        const v = String(cell?.input ?? "").trim();
        if (!v || (cell?.web && NUMBER.test(v))) continue; // ตัวเลขที่เว็บเขียนเอง = คำนวณใหม่
        const m = team.get(x.key) ?? new Map<string, string>();
        team.set(x.key, m);
        m.set(date, v);
      }
    }
  }
  return { team, carry, order, extent };
}

// ---------- หน้าตา (สีตามแท็บ Dec ที่ทีมทำ) ----------

export type SummaryStyle = {
  bg: string; fg?: string; bold?: boolean; size?: number;
  /** รูปแบบตัวเลข */
  nf?: { type: "DATE" | "NUMBER"; pattern: string };
  /** head = เส้นล่างหนา (แถวหัวบล็อก) · box = เส้นบน + ล่าง (แถวท้ายเดือน) */
  line?: "head" | "box";
};
export type SummaryOut = { v?: string | number; f?: string; s: SummaryStyle; web?: boolean } | null;
export type SummaryTable = {
  rows: SummaryOut[][];
  /** ช่องรวม (แถวนับจากแถวแรกของสรุป · คอลัมน์จริงของแท็บ · end ไม่นับ) */
  merges: { r0: number; r1: number; c0: number; c1: number }[];
  /** จำนวนคอลัมน์ของสรุป (นับจาก SUMMARY_COL) · คอลัมน์คนเริ่มที่ SUMMARY_COL + 2 */
  width: number;
};

const CELL: SummaryStyle = { bg: "#cfe2f3", bold: true, size: 12 };
const COUNT: SummaryStyle = { ...CELL, nf: { type: "NUMBER", pattern: "#,##0" } };
const DAY_NAMES = ["อาทิตย์", "จันทร์", "อังคาร", "พุธ", "พฤ", "ศุกร์", "เสาร์"];
const DAY_STYLE: SummaryStyle[] = [
  { bg: "#ff0000", fg: "#ffffff", size: 12 }, { bg: "#ffff00", size: 12 }, { bg: "#ead1dc", size: 12 }, { bg: "#00ff00", size: 12 },
  { bg: "#ff9900", size: 12 }, { bg: "#00ffff", size: 12 }, { bg: "#d9d2e9", size: 12 },
];
const EN_DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const label = (bg: string, fg?: string): SummaryStyle => ({ bg, ...(fg ? { fg } : {}), bold: true, size: 13 });
const BOTTOM = (bg: string, fg?: string): SummaryStyle => ({ bg, ...(fg ? { fg } : {}), size: 12, line: "box" });
/** คำที่นับเป็นวันหยุด / ลาในแถว total day off (แบบสูตรของทีม) */
const OFF_WORDS = `{"off", "Holiday", "Sick leave","Business leave","AL"}`;

// ---------- กฎสีช่องหยุด / ลา (conditional formatting ของชีต) ----------

/** สีช่องที่พิมพ์หยุด / ลา: ช่องที่มีคำนี้ = พื้นสีนี้ (แบบกฎสีที่ทีมตั้งไว้ในแท็บ Dec) */
export const OFF_COLORS: [text: string, bg: string][] = [
  ["AL", "#b7e1cd"], ["off", "#f4cccc"], ["sick leave", "#f4cccc"], ["Holiday", "#b7e1cd"], ["business leave", "#b7e1cd"],
];
type ColorRule = {
  ranges?: { startRowIndex?: number | null; endRowIndex?: number | null }[] | null;
  booleanRule?: { condition?: { type?: string | null; values?: { userEnteredValue?: string | null }[] | null } | null } | null;
};
const isOffRule = (r: ColorRule) => {
  const c = r.booleanRule?.condition;
  return c?.type === "TEXT_CONTAINS" && OFF_COLORS.some(([t]) => t === c.values?.[0]?.userEnteredValue);
};

/**
 * กฎสีของแท็บที่ต้องจัดการ (แถวนับจาก 0 · สรุปอยู่แถว start ถึงก่อน end)
 *   ตารางเพิ่มแถว (เช่น ตอนเคยมีแถว "อื่นๆ") = Google ขยายกฎของสรุปขึ้นมาคลุมตารางด้วย แล้วกฎ "AL" ระบายช่อง "GLORY VITAL" เป็นสีเขียว (เจอ 2026-12-10)
 *   drifted = มีกฎหยุด / ลาล้ำขึ้นมาในตาราง (ต้องตั้งใหม่แม้สรุปไม่เปลี่ยน)
 *   remove = ลำดับกฎที่ลบก่อนตั้งใหม่: กฎหยุด / ลาที่แตะตารางหรือสรุป + กฎอื่นที่อยู่ในสรุปทั้งหมด · กฎของทีมในตาราง / ใต้สรุปไม่แตะ
 */
export function offRules(rules: ColorRule[], start: number, end: number) {
  const top = (g: { startRowIndex?: number | null }) => g.startRowIndex ?? 0;
  const remove: number[] = [];
  let drifted = false;
  rules.forEach((r, i) => {
    const ranges = r.ranges ?? [];
    if (!ranges.length) return;
    if (isOffRule(r) && ranges.some((g) => top(g) < start)) drifted = true;
    if (isOffRule(r) ? ranges.some((g) => top(g) < end) : ranges.every((g) => top(g) >= start && top(g) < end)) remove.push(i);
  });
  return { drifted, remove };
}

/** วันที่ -> เลขวันที่ของ Google Sheets (นับจาก 30 ธ.ค. 1899) */
export const sheetSerial = (date: string) => Math.round((Date.parse(`${date}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400_000);
const colName = (i: number) => (i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(64 + Math.floor(i / 26)) + String.fromCharCode(65 + (i % 26)));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** คู่วันติดกันที่ off บ่อยสุดในเดือน เช่น "Fri,Sat" (เท่ากัน = คู่ที่เจอก่อน) · ไม่มีคู่ = "" */
export function usualDaysOff(offDates: string[]) {
  const set = new Set(offDates);
  const count = new Map<number, { n: number; first: string }>();
  for (const d of [...set].sort()) {
    const next = new Date(Date.parse(`${d}T00:00:00Z`) + 86400_000).toISOString().slice(0, 10);
    if (!set.has(next)) continue;
    const dow = new Date(`${d}T00:00:00Z`).getUTCDay();
    const cur = count.get(dow) ?? { n: 0, first: d };
    cur.n++;
    count.set(dow, cur);
  }
  const best = [...count].sort((a, b) => b[1].n - a[1].n || a[1].first.localeCompare(b[1].first))[0];
  return best ? `${EN_DAYS[best[0]]},${EN_DAYS[(best[0] + 1) % 7]}` : "";
}

/** ค่าที่ทีมกรอก -> ช่อง (สูตร / ตัวเลข / ข้อความ) */
const typed = (v: string, s: SummaryStyle): SummaryOut =>
  v.startsWith("=") ? { f: v, s } : NUMBER.test(v) ? { v: Number(v), s } : { v, s };

/**
 * สร้างสรุปทั้งเดือน
 *   people = พนักงานประจำตามลำดับ (Admin ก่อน Mc) · slots = คิวที่นับ (ของคนเหล่านี้ + แอดมินเสริม)
 *   prev = สรุปเดิมในแท็บ (ค่าที่ทีมพิมพ์ + ลำดับคอลัมน์) · startRow = แถวแรกของสรุปในแท็บ (นับจาก 0 · ไว้เขียนสูตร)
 *   คนที่ไม่ใช่พนักงานประจำแล้วแต่ทีมพิมพ์อะไรไว้ในเดือนนี้ = คงคอลัมน์ไว้ (ข้อความไม่หาย)
 */
export function buildSummary(month: string, people: SummaryPerson[], slots: SummarySlot[], prev: SummaryPrev, startRow: number): SummaryTable {
  const [y, m] = month.split("-").map(Number);
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const dates = Array.from({ length: daysIn }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);

  // คอลัมน์: ลำดับเดิมในแท็บก่อน แล้วคนใหม่ต่อท้าย · Adminเสริม ท้ายสุด
  const now = new Map(people.map((p) => [p.key, p]));
  const cols: SummaryPerson[] = [];
  for (const o of prev.order) {
    if (now.has(o.key)) cols.push(now.get(o.key)!);
    else if (prev.team.get(o.key)?.size || prev.carry.has(o.key)) cols.push(o);
  }
  for (const p of people) if (!cols.some((c) => c.key === p.key)) cols.push(p);
  const keys = [...cols.map((c) => c.key), EXTRA_KEY];
  const width = 2 + keys.length;
  const firstCol = SUMMARY_COL + 2;
  const colOf = (i: number) => colName(firstCol + i);

  // คิวต่อคนต่อวัน
  const count = new Map<string, number>(), hours = new Map<string, number>(), late = new Map<string, Set<number>>();
  for (const s of slots) {
    if (!s.date.startsWith(`${month}-`) || !keys.includes(s.key)) continue;
    const k = `${s.key}|${s.date}`;
    count.set(k, (count.get(k) ?? 0) + 1);
    hours.set(k, (hours.get(k) ?? 0) + s.hours);
    if (s.late && s.key !== EXTRA_KEY) late.set(s.key, (late.get(s.key) ?? new Set()).add(Number(s.date.slice(8))));
  }

  const rows: SummaryOut[][] = [];
  const merges: SummaryTable["merges"] = [];
  const empty = () => Array<SummaryOut>(width).fill(null);
  const abs = (r: number) => startRow + r + 1; // เลขแถวในชีต
  const labelRow = (text: string, s: SummaryStyle, cells: (i: number, key: string) => SummaryOut) => {
    const r = rows.length;
    const row = empty();
    row[0] = { v: text, s };
    row[1] = { s };
    keys.forEach((key, i) => { row[2 + i] = cells(i, key); });
    rows.push(row);
    merges.push({ r0: r, r1: r + 1, c0: SUMMARY_COL, c1: SUMMARY_COL + 2 });
    return r;
  };

  rows.push(empty()); // แถวว่างคั่นจากตาราง
  const offDates = new Map<string, string[]>();
  const weeks: { slot: number; hr: number; off: number }[] = [];
  let firstDay = 0, lastDay = 0;
  for (let i = 0; i < dates.length;) {
    // สัปดาห์ จ.–อา. (สัปดาห์แรก / สุดท้ายอาจไม่ครบ 7 วัน)
    const week: string[] = [];
    do week.push(dates[i++]);
    while (i < dates.length && new Date(`${dates[i]}T00:00:00Z`).getUTCDay() !== 1);

    const head = empty();
    head[0] = { s: { bg: "#ffffff" } };
    head[1] = { v: "Date", s: { bg: "#999999", fg: "#ffffff", size: 12, line: "head" } };
    cols.forEach((c, k) => { head[2 + k] = { v: c.name, s: { bg: "#fce5cd", size: 12, line: "head" } }; });
    head[width - 1] = { v: EXTRA_LABEL, s: { bg: "#fce5cd", size: 12, line: "head" } };
    rows.push(head);

    const a = rows.length;
    for (const date of week) {
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
      const row = empty();
      row[0] = { v: DAY_NAMES[dow], s: DAY_STYLE[dow] };
      row[1] = { v: sheetSerial(date), s: { bg: "#fff2cc", size: 12, nf: { type: "DATE", pattern: "mm/dd" } } };
      keys.forEach((key, k) => {
        const t = prev.team.get(key)?.get(date) ?? "";
        const n = count.get(`${key}|${date}`) ?? 0;
        // ข้อความของทีม (off / ลา) ชนะเสมอ · มีคิวในเว็บ = จำนวนคิว · ไม่มี = ตัวเลขที่ทีมพิมพ์ไว้ (ถ้ามี)
        const cell: SummaryOut = t && !NUMBER.test(t) ? typed(t, CELL) : n ? { v: n, s: CELL, web: true } : t ? typed(t, CELL) : { s: CELL };
        row[2 + k] = cell;
        if (typeof cell?.v === "string" && cell.v.trim().toLowerCase() === "off") offDates.set(key, [...(offDates.get(key) ?? []), date]);
      });
      rows.push(row);
    }
    const b = rows.length - 1;
    if (!firstDay) firstDay = a;
    lastDay = b;
    rows.push(empty());
    const range = (k: number) => `${colOf(k)}${abs(a)}:${colOf(k)}${abs(b)}`;
    const slot = labelRow("total/slot", label("#00ffff"), (k) => ({ f: `=SUM(${range(k)})`, s: COUNT }));
    const hr = labelRow("total / Hr", label("#00ffff"), (k, key) => ({
      v: round2(week.reduce((t, d) => t + (hours.get(`${key}|${d}`) ?? 0), 0)), s: CELL,
    }));
    const off = labelRow("total day off/Wekk", label("#f4cccc"), (k) => ({ f: `=ARRAYFORMULA(SUM(COUNTIF(${range(k)}, ${OFF_WORDS})))`, s: COUNT }));
    weeks.push({ slot, hr, off });
    rows.push(empty());
  }

  // รวมทั้งเดือน
  const sumOf = (k: number, pick: (w: (typeof weeks)[number]) => number) => `=SUM(${weeks.map((w) => `${colOf(k)}${abs(pick(w))}`).join(",")})`;
  labelRow("total/slot", label("#00ffff"), (k) => ({ f: sumOf(k, (w) => w.slot), s: COUNT }));
  labelRow("total / Hr", label("#00ffff"), (k) => ({ f: sumOf(k, (w) => w.hr), s: CELL }));
  labelRow("total day off/Month", label("#f4cccc"), (k) => ({ f: sumOf(k, (w) => w.off), s: COUNT }));
  rows.push(empty());

  // ท้ายเดือน (Adminเสริม = ช่องว่าง)
  const box: SummaryStyle = { ...CELL, line: "box" };
  const days = (k: number) => `${colOf(k)}${abs(firstDay)}:${colOf(k)}${abs(lastDay)}`;
  const person = (fn: (k: number, key: string) => SummaryOut) => (k: number, key: string) => (key === EXTRA_KEY ? { s: box } : fn(k, key));
  labelRow("วันหยุดที่ยกมา", BOTTOM("#ffe599"), person((k, key) => typed(prev.carry.get(key)?.[0] ?? "", box)));
  labelRow("เหลือวันหยุด", BOTTOM("#a4c2f4"), person((k, key) => typed(prev.carry.get(key)?.[1] ?? "", box)));
  labelRow("HOLIDAY", BOTTOM("#d5a6bd"), person((k) => ({ f: `=COUNTIF(${days(k)},"*holiday*")`, s: box })));
  // Holiday ที่ได้เดือนนี้ = จำนวนวันหยุดบริษัท (src/lib/holidays.ts) · เหลือติดลบ = จัดเกิน (สีแดง) · ยังไม่มีปฏิทินของปีนั้น = ไม่มีแถวนี้
  const company = companyHolidays(month);
  if (company) {
    const n = company.length;
    const left: SummaryStyle = { ...box, nf: { type: "NUMBER", pattern: "0;[Red]-0" } };
    labelRow(`เหลือ HOLIDAY (ได้ ${n} วัน)`, BOTTOM("#d5a6bd"), person((k) => ({ f: `=${n}-COUNTIF(${days(k)},"*holiday*")`, s: left })));
  }
  labelRow("SICK LEAVE,BUSINESS LEAVE", BOTTOM("#ffff00"), person((k) => ({ f: `=COUNTIF(${days(k)},"*sick*")+COUNTIF(${days(k)},"*business*")`, s: box })));
  labelRow("วันหยุดประจำเดือน", BOTTOM("#76a5af", "#ffffff"), person((k, key) => ({ v: usualDaysOff(offDates.get(key) ?? []), s: box })));
  labelRow("Slot Live ดึก ประจำเดือน", BOTTOM("#6aa84f", "#ffffff"), person((k, key) => ({
    v: [...(late.get(key) ?? [])].sort((p, q) => p - q).join(","), s: box,
  })));
  return { rows, merges, width };
}

/** ค่าที่กรอกของช่อง (ไว้เทียบกับในชีต · ตัวเลขของเว็บต่อท้าย "*") */
export const summaryInput = (c: SummaryOut) => (c ? (c.f ?? (c.v === undefined || c.v === "" ? "" : String(c.v))) + (c.web ? "*" : "") : "");

/** ข้อความทั้งสรุปตั้งแต่คอลัมน์ SUMMARY_COL (ตัดช่องว่างท้ายแถว) ไว้เทียบว่าต้องเขียนใหม่ไหม */
export function summarySig(rows: string[][]) {
  return rows.map((row) => {
    const t = [...row];
    while (t.length && t[t.length - 1] === "") t.pop();
    return t;
  });
}
