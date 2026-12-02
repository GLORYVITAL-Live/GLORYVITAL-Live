// Commit ชั่วโมง (Analytics > Cost / ROI > "Commit ชั่วโมง" · ผู้ใช้ขอ 2026-12-02) — ฟังก์ชันล้วน ใช้ทั้ง browser และ server
//   ชั่วโมงไลฟ์รวมของกลุ่ม (แถว Total ในตาราง HR ของแท็บ Sum 2) เทียบ Target (ชั่วโมงที่ commit) รายเดือน + ทั้งปี
//   เดือนที่ไม่ได้ใส่ Target = เปลี่ยนวิธี commit (เช่น TikTok ตั้งแต่ ก.ย. 2026) ไม่นับในยอดรวมทั้งปี
//   เดือนที่ยังไม่จบ / ยังไม่กรอก Actual = ใช้ Forecast เป็นแผน ไม่นับในยอดรวมทั้งปีเหมือนกัน

import { COMMIT_GROUPS, type CommitCell, type CommitGroup } from "@/lib/cost-sheet";

export { COMMIT_GROUPS, type CommitCell, type CommitGroup };

/**
 * met = ทำได้ตาม commit / เกิน · short = ขาด · plan = ยังไม่จบเดือน / ยังไม่กรอก Actual (ดูตามแผน Forecast)
 * changed = ไม่ได้ใส่ Target (เปลี่ยนวิธี commit)
 * awaiting = เดือนนี้ / เดือนหน้ายังไม่ได้ใส่ Target แต่เดือนก่อนยังมี Target (ยังไม่ได้กรอก ไม่ใช่เปลี่ยนวิธี)
 */
export type CommitStatus = "met" | "short" | "plan" | "changed" | "awaiting";

export type CommitMonth = CommitCell & {
  status: CommitStatus;
  /** ชั่วโมงที่ใช้เทียบ: Actual (เดือนที่จบและกรอกแล้ว) หรือ Forecast (แผน) */
  hours: number | null;
  /** ชั่วโมง - Target (บวก = เกิน commit) · ไม่มี Target / ชั่วโมง = null */
  diff: number | null;
  /** ชั่วโมง ÷ Target */
  pct: number | null;
};

export type CommitYear = {
  group: CommitGroup;
  months: CommitMonth[];
  /** รวมเฉพาะเดือนที่จบแล้ว มี Target และ Actual (met / short) */
  target: number;
  actual: number;
  diff: number;
  pct: number | null;
  counted: number;
  metCount: number;
  /** เดือนที่ไม่ได้ใส่ Target (เปลี่ยนวิธี commit) */
  changed: string[];
  /** เดือนที่ยังไม่จบ / ยังไม่กรอก Actual */
  planned: string[];
  /** เดือนนี้ / เดือนหน้าที่ยังไม่ได้ใส่ Target (เดือนก่อนยังมี Target) */
  awaiting: string[];
};

/** เดือนหนึ่งของกลุ่มหนึ่ง · thisMonth = "YYYY-MM" ของเวลาไทย (เดือนนี้ยังไม่จบ = แผน) */
export function commitMonth(c: CommitCell, thisMonth: string): CommitMonth {
  const done = c.month < thisMonth && c.actual !== null;
  const hours = done ? c.actual : c.actual ?? c.forecast;
  if (c.target === null) return { ...c, status: "changed", hours, diff: null, pct: null };
  const diff = hours === null ? null : hours - c.target;
  const pct = hours === null ? null : hours / c.target;
  return { ...c, status: !done ? "plan" : diff! >= 0 ? "met" : "short", hours, diff, pct };
}

/** ทั้งปีของแต่ละกลุ่ม (เฉพาะกลุ่มที่มีข้อมูล) เรียง Shopee / TikTok / Admin TikTok */
export function commitYear(cells: CommitCell[], thisMonth: string): CommitYear[] {
  return COMMIT_GROUPS.flatMap((group) => {
    const months = cells.filter((c) => c.group === group).sort((a, b) => a.month.localeCompare(b.month)).map((c) => commitMonth(c, thisMonth));
    if (!months.length) return [];
    // เดือนที่ยังไม่จบไม่มี Target แต่เดือนก่อนมี = ยังไม่ได้กรอก (ผู้ใช้เห็น Shopee ธ.ค. ขึ้นว่าเปลี่ยนวิธี commit 2026-12-02)
    for (let i = 1; i < months.length; i++) {
      const m = months[i];
      if (m.status === "changed" && m.month >= thisMonth && (months[i - 1].target !== null || months[i - 1].status === "awaiting")) months[i] = { ...m, status: "awaiting" };
    }
    const done = months.filter((m) => m.status === "met" || m.status === "short");
    const target = done.reduce((a, m) => a + m.target!, 0);
    const actual = done.reduce((a, m) => a + m.hours!, 0);
    return [{
      group, months, target, actual, diff: actual - target, pct: target ? actual / target : null,
      counted: done.length, metCount: done.filter((m) => m.status === "met").length,
      changed: months.filter((m) => m.status === "changed").map((m) => m.month),
      planned: months.filter((m) => m.status === "plan").map((m) => m.month),
      awaiting: months.filter((m) => m.status === "awaiting").map((m) => m.month),
    }];
  });
}

type Sum = { target: number; actual: number; diff: number; pct: number | null };
const sumOf = (target: number, actual: number): Sum => ({ target, actual, diff: actual - target, pct: target ? actual / target : null });
const isCounted = (m: Pick<CommitMonth, "status">) => m.status === "met" || m.status === "short";

export type CommitTotal = Sum & {
  /** กลุ่มที่มีเดือนให้เทียบ Target พร้อมเดือนที่นับของแต่ละกลุ่ม */
  parts: (Sum & { group: CommitGroup; months: string[] })[];
  /** กลุ่มที่ไม่มีเดือนให้เทียบ (เช่น Admin TikTok ไม่ได้ใส่ Target) */
  excluded: CommitGroup[];
  /** ช่วงเดียวกัน = เดือนที่ทุกกลุ่มนับได้ · null = ทุกกลุ่มนับเดือนเดียวกันอยู่แล้ว / ไม่มีเดือนร่วม */
  same: (Sum & { months: string[] }) | null;
};

/**
 * รวมทุกแพลตฟอร์ม (ผู้ใช้ขอการ์ดรวม 2026-12-02): รวมชั่วโมงจริง ÷ รวม Target ของเดือนที่นับของแต่ละกลุ่ม
 *   ถ่วงตามชั่วโมง ไม่ใช่เฉลี่ย % ของแต่ละกลุ่ม · มีกลุ่มที่นับได้ไม่ถึง 2 กลุ่ม = null (ซ้ำกับการ์ดของกลุ่มนั้น)
 *   แต่ละกลุ่มนับไม่เท่ากัน (TikTok เลิกใส่ Target ตั้งแต่ ก.ย.) = ให้ตัวเลขช่วงเดียวกันไว้เทียบด้วย
 */
export function commitTotal(groups: CommitYear[]): CommitTotal | null {
  const inc = groups.filter((g) => g.counted);
  if (inc.length < 2) return null;
  const parts = inc.map((g) => ({ group: g.group, months: g.months.filter(isCounted).map((m) => m.month), ...sumOf(g.target, g.actual) }));
  const common = parts[0].months.filter((k) => parts.every((p) => p.months.includes(k)));
  let same: CommitTotal["same"] = null;
  if (common.length && parts.some((p) => p.months.length !== common.length)) {
    const ms = inc.flatMap((g) => g.months.filter((m) => common.includes(m.month) && isCounted(m)));
    same = { months: common, ...sumOf(ms.reduce((a, m) => a + m.target!, 0), ms.reduce((a, m) => a + m.hours!, 0)) };
  }
  return {
    ...sumOf(inc.reduce((a, g) => a + g.target, 0), inc.reduce((a, g) => a + g.actual, 0)),
    parts, excluded: groups.filter((g) => !g.counted).map((g) => g.group), same,
  };
}

const nextMonth = (k: string) => {
  const [y, m] = k.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
};
/** ["2026-01" … "2026-08"] → "ม.ค.–ส.ค." · ไม่ต่อกัน = "ม.ค.–มี.ค., พ.ค." */
export function monthRanges(keys: string[], short: (key: string) => string): string {
  const runs: string[][] = [];
  for (const k of [...keys].sort()) {
    const last = runs[runs.length - 1];
    if (last && nextMonth(last[last.length - 1]) === k) last.push(k);
    else runs.push([k]);
  }
  return runs.map((r) => (r.length > 1 ? `${short(r[0])}–${short(r[r.length - 1])}` : short(r[0]))).join(", ");
}

/** +12.5 ชม. / -3 ชม. / 0 ชม. */
export const diffText = (v: number | null) => (v === null ? "-" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Math.round(v * 10) / 10).toLocaleString("th-TH")} ชม.`);
export const hoursText = (v: number | null) => (v === null ? "-" : `${(Math.round(v * 10) / 10).toLocaleString("th-TH")} ชม.`);
export const STATUS_TEXT: Record<CommitStatus, string> = {
  met: "ตาม commit", short: "ขาด commit", plan: "ยังไม่จบ (ตามแผน)", changed: "เปลี่ยนวิธี commit", awaiting: "ยังไม่ได้ใส่ Target",
};
/** เดือนที่ยังไม่จบ (แท่งลายทแยง / เครื่องหมาย *) */
export const isOpenMonth = (m: Pick<CommitMonth, "status">) => m.status === "plan" || m.status === "awaiting";
