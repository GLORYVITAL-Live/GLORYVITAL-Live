// มุมมอง "รายปี" ของ Analytics > Cost / ROI (ผู้ใช้ขอ 2026-12-02): Cost + GMV ทุกช่องทางทั้งปี แยกประเภท / แพลตฟอร์ม / กลุ่ม — ฟังก์ชันล้วน (เทสได้)
//   ตัวเลขชุดเดียวกับ "Cost ปี ..." ท้ายหน้ารายเดือน (/api/cost?trend=YYYY · src/lib/cost.ts costTrend)
//   ไม่เทียบปีก่อน: ปีก่อนมีแค่ค่าจ้าง Mc ที่ระบบคิดบางเดือน (ไม่มีชีต / Agency / GMV) เทียบแล้วผิดความจริง

import { costRatio, costTotals, roiOf, rowCost, rowSource, yearRows, type CostApp, type CostPoint, type CostRow, type CostTotals } from "@/lib/cost-calc";
import type { ExportBook } from "@/lib/export";

export const COST_APPS: CostApp[] = ["TikTok", "Shopee"];
export type AppSum = { cost: number; gmv: number | null; forecast: number };
export type AppYear = { app: CostApp; months: AppSum[]; total: AppSum };
export type CostYearData = {
  months: CostPoint[];
  /** รวมทั้งปี · GMV null = ไม่มี GMV / ดูได้เฉพาะช่องทางเดียว (ไม่มี GMV รวม) */
  total: CostTotals;
  /** เดือนที่มี Cost (ไว้หาค่าเฉลี่ยต่อเดือน) */
  counted: number;
  /** แยกแพลตฟอร์มรายเดือน เฉพาะแพลตฟอร์มที่มีแถวในปีนี้ */
  apps: AppYear[];
  /** รวมทั้งปีต่อกลุ่ม (เรียงแบบตารางหลัก) เฉพาะกลุ่มที่มี Cost หรือ GMV */
  groups: CostRow[];
};

const sumApp = (list: AppSum[]): AppSum => ({
  cost: list.reduce((a, x) => a + x.cost, 0),
  gmv: list.some((x) => x.gmv !== null) ? list.reduce((a, x) => a + (x.gmv ?? 0), 0) : null,
  forecast: list.reduce((a, x) => a + x.forecast, 0),
});
const appSum = (rows: CostRow[]): AppSum => {
  const t = costTotals(rows);
  return { cost: t.cost, gmv: t.gmv, forecast: t.forecast };
};

export function costYear(trend: CostPoint[]): CostYearData {
  const sum = (f: (p: CostPoint) => number) => trend.reduce((a, p) => a + f(p), 0);
  const total: CostTotals = {
    mc: sum((p) => p.mc), admin: sum((p) => p.admin), travel: sum((p) => p.travel), agency: sum((p) => p.agency),
    cost: sum((p) => p.cost), full: sum((p) => p.full), forecast: sum((p) => p.forecast),
    gmv: trend.some((p) => p.gmv !== null) ? sum((p) => p.gmv ?? 0) : null,
  };
  const apps = COST_APPS.filter((app) => trend.some((p) => p.rows.some((r) => r.app === app))).map((app) => {
    const months = trend.map((p) => appSum(p.rows.filter((r) => r.app === app)));
    return { app, months, total: sumApp(months) };
  });
  return { months: trend, total, counted: trend.filter((p) => p.cost > 0).length, apps, groups: yearRows(trend).filter((r) => rowCost(r) || r.gmv) };
}

/** "ม.ค.–ธ.ค. (ธ.ค. ยังไม่จบเดือน)" · ไม่มีเดือน = "" */
export function yearRangeText(months: Pick<CostPoint, "month" | "open">[], shortMonth: (key: string) => string) {
  const first = months[0], last = months[months.length - 1];
  if (!first || !last) return "";
  return `${shortMonth(first.month)}${first === last ? "" : `–${shortMonth(last.month)}`}${last.open ? ` (${shortMonth(last.month)} ยังไม่จบเดือน)` : ""}`;
}

/** ที่มาของ Cost ทั้งปีของกลุ่ม (สั้น): "Mc ฿… · Admin ฿… · ค่ารถ ฿…" / "งบ Agency ฿…" · ไม่มี Cost = "ไม่มีค่าใช้จ่าย" */
export function yearDetail(r: Pick<CostRow, "mc" | "admin" | "travel" | "agency">, baht: (v: number) => string) {
  const parts = ([[r.mc, "Mc"], [r.admin, "Admin"], [r.travel, "ค่ารถ"], [r.agency, "งบ Agency"]] as const).filter(([v]) => v).map(([v, n]) => `${n} ${baht(v)}`);
  return parts.join(" · ") || "ไม่มีค่าใช้จ่าย";
}

const money = (v: number | null) => ({ v, f: "money" as const });
const pct = (v: number | null) => ({ v, f: "pct" as const });
const dec = (v: number | null) => (v === null ? null : { v, f: "dec" as const });
const change = (a: number | null, b: number | null) => (a === null || b === null || !b ? null : pct(a / b - 1));

/**
 * ไฟล์ส่งออก "รายปี": แยกกลุ่มทั้งปี (+ รวมแต่ละแพลตฟอร์ม) / รายเดือนตามประเภท / รายเดือนแยกแพลตฟอร์ม
 *   / แยกกลุ่มรายเดือน (แถวละเดือน × กลุ่ม ทำ Pivot / กราฟต่อได้)
 */
export function costYearBook(year: string, y: CostYearData, monthLabel: (key: string) => string, shortMonth: (key: string) => string): ExportBook {
  const range = yearRangeText(y.months, shortMonth);
  const note = `Cost / ROI ปี ${year}${range ? ` (${range})` : ""} · Cost = ค่าจ้าง Mc / Admin + ค่ารถ + งบ Agency (ไม่รวมเงินเดือน Mc / Admin ประจำ) · ลำดับตัวเลข: ยอดจริงในชีต > ระบบคำนวณ > ประมาณการ · GMV จากไฟล์ Export แยกตามเวลาในแพลน`;
  const rois = y.months.map((p) => roiOf(p.gmv, p.cost));
  const line = (app: string, label: string, r: Pick<CostRow, "mc" | "admin" | "travel" | "agency" | "gmv" | "forecast">) => [
    app, label, money(r.mc), money(r.admin), money(r.travel), money(r.agency), money(rowCost(r)), pct(costRatio(rowCost(r), y.total.cost)),
    money(r.gmv), pct(rowCost(r) ? costRatio(rowCost(r), r.gmv) : null), dec(roiOf(r.gmv, rowCost(r))), money(r.forecast || null),
  ];
  return {
    title: `GLORY Cost ROI ${year}`,
    sheets: [
      {
        name: "แยกกลุ่มทั้งปี",
        header: 1,
        rows: [
          [note],
          ["แพลตฟอร์ม", "กลุ่ม", "Mc", "Admin", "ค่ารถ", "Agency", "Cost รวม", "สัดส่วน Cost", "GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ในนี้เป็นประมาณการ"],
          ...y.apps.flatMap((a) => {
            const list = y.groups.filter((r) => r.app === a.app);
            return [...list.map((r) => line(a.app, r.label, r)), line(a.app, "รวม", costTotals(list))];
          }),
          line("รวมทั้งหมด", "", y.total),
        ],
      },
      {
        name: "รายเดือน",
        header: 1,
        rows: [
          [note],
          ["เดือน", "Mc", "Admin + ค่ารถ", "Agency", "Cost รวม", "GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ROI MoM", "ในนี้เป็นประมาณการ", "หมายเหตุ"],
          ...y.months.map((p, i) => [
            monthLabel(p.month), money(p.mc), money(p.admin + p.travel), money(p.agency), money(p.cost), money(p.gmv),
            pct(p.cost ? costRatio(p.cost, p.gmv) : null), dec(rois[i]), i ? change(rois[i], rois[i - 1]) : null, money(p.forecast || null), p.open ? "ยังไม่จบเดือน" : "",
          ]),
          [
            "รวม", money(y.total.mc), money(y.total.admin + y.total.travel), money(y.total.agency), money(y.total.cost), money(y.total.gmv),
            pct(y.total.cost ? costRatio(y.total.cost, y.total.gmv) : null), dec(roiOf(y.total.gmv, y.total.cost)), null, money(y.total.forecast || null), "",
          ],
        ],
      },
      {
        name: "รายเดือนแยกแพลตฟอร์ม",
        header: 1,
        rows: [
          [note],
          ["เดือน", ...y.apps.flatMap((a) => [`Cost ${a.app}`, `GMV ${a.app}`, `ROI ${a.app}`])],
          ...y.months.map((p, i) => [
            monthLabel(p.month), ...y.apps.flatMap((a) => [money(a.months[i].cost), money(a.months[i].gmv), dec(roiOf(a.months[i].gmv, a.months[i].cost))]),
          ]),
          ["รวม", ...y.apps.flatMap((a) => [money(a.total.cost), money(a.total.gmv), dec(roiOf(a.total.gmv, a.total.cost))])],
        ],
      },
      {
        name: "แยกกลุ่มรายเดือน",
        header: 1,
        rows: [
          [note],
          ["เดือน", "แพลตฟอร์ม", "กลุ่ม", "Mc", "Admin", "ค่ารถ", "Agency", "Cost", "GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ที่มาของ Cost"],
          ...y.months.flatMap((p) => p.rows.filter((r) => rowCost(r) || r.gmv).map((r) => [
            monthLabel(p.month), r.app, r.label, money(r.mc), money(r.admin), money(r.travel), money(r.agency), money(rowCost(r)), money(r.gmv),
            pct(rowCost(r) ? costRatio(rowCost(r), r.gmv) : null), dec(roiOf(r.gmv, rowCost(r))), rowSource(r) || "ระบบ",
          ])),
        ],
      },
    ],
  };
}
