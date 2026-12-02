// หน้า Analytics > Cost / ROI > "Shopee รายปี": Cost + GMV ของฝั่ง Shopee รายเดือนทั้งปี แยกกลุ่ม — ฟังก์ชันล้วน (เทสได้)
//   ตัวเลขชุดเดียวกับแนวโน้มทั้งปีของหน้า Cost (/api/cost?trend=YYYY · src/lib/cost.ts costTrend) แค่เลือกเฉพาะแถว Shopee
//   เลือกกลุ่มที่นับได้ — ปิดกลุ่ม = ไม่นับทั้ง Cost และ GMV ของกลุ่มนั้น ROI จึงไม่เพี้ยน
//   MCN: เซิร์ฟเวอร์ไม่ส่งให้บัญชีที่ดูได้จำกัด (สิง) เลย · เจ้าของเห็นและนับเป็นค่าเริ่มต้น (ผู้ใช้ขอ 2026-12-01) — cost-calc HIDDEN_FOR_LIMITED

import { costRatio, roiOf, rowCost, rowSource, type CostPoint, type CostRow } from "@/lib/cost-calc";
import type { ExportBook } from "@/lib/export";

/** กลุ่มที่ไม่นับเป็นค่าเริ่มต้น (ยังไม่เคยกดเลือก) — นับทุกกลุ่มที่บัญชีนี้เห็น */
export const SHOPEE_DEFAULT_OFF: string[] = [];

/** key ของกลุ่ม = owner ในแถวของหน้า Cost ("In house" = Mc Shopee ทีมเรา) */
export type ShopeeGroup = { key: string; label: string };
export type ShopeeCell = { cost: number; mc: number; agency: number; gmv: number | null; forecast: number; source: string };
export type ShopeeSum = { cost: number; mc: number; agency: number; gmv: number | null; forecast: number };
export type ShopeeMonth = ShopeeSum & { month: string; open: boolean; cells: Record<string, ShopeeCell> };
export type ShopeeYear = {
  /** กลุ่ม Shopee ทั้งหมดที่มีในปีนี้ (ไว้ทำปุ่มเลือก) */
  all: ShopeeGroup[];
  /** กลุ่มที่นับ (ตามลำดับเดียวกับ all) */
  groups: ShopeeGroup[];
  months: ShopeeMonth[];
  total: ShopeeSum;
  /** รวมทั้งปีต่อกลุ่มที่นับ */
  byGroup: (ShopeeGroup & ShopeeSum)[];
};

const keyOf = (r: Pick<CostRow, "owner">) => r.owner ?? "";
/** ลำดับกลุ่มคงที่ (สีตามกลุ่ม ไม่ตามยอด): ทีมเราก่อน แล้ว Agency ที่รู้จัก แล้วที่เหลือตามตัวอักษร */
const RANK = ["In house", "", "Infinite", "MCN", "Vis"];
const rankOf = (key: string) => (RANK.includes(key) ? RANK.indexOf(key) : 50);

const sumOf = (list: Pick<ShopeeSum, "cost" | "mc" | "agency" | "gmv" | "forecast">[]): ShopeeSum => ({
  cost: list.reduce((a, x) => a + x.cost, 0),
  mc: list.reduce((a, x) => a + x.mc, 0),
  agency: list.reduce((a, x) => a + x.agency, 0),
  gmv: list.some((x) => x.gmv !== null) ? list.reduce((a, x) => a + (x.gmv ?? 0), 0) : null,
  forecast: list.reduce((a, x) => a + x.forecast, 0),
});

/** กลุ่ม Shopee ทั้งหมดในแนวโน้มทั้งปี */
export function shopeeGroups(trend: CostPoint[]): ShopeeGroup[] {
  const out = new Map<string, ShopeeGroup>();
  for (const r of trend.flatMap((p) => p.rows)) {
    if (r.app === "Shopee" && !out.has(keyOf(r))) out.set(keyOf(r), { key: keyOf(r), label: r.label });
  }
  return [...out.values()].sort((a, b) => rankOf(a.key) - rankOf(b.key) || a.label.localeCompare(b.label));
}

/**
 * ยอด Shopee รายเดือน + ทั้งปี เฉพาะกลุ่มที่ไม่ได้ปิด (off = key ของกลุ่มที่ไม่นับ)
 *   cost = Mc / Admin ทีมเรา + งบ Agency (ตามหน้า Cost: Actual ในชีต > ระบบ > Forecast) · gmv = ไฟล์ Export แยกตามแพลน / กลุ่มที่บันทึกไว้
 */
export function shopeeYear(trend: CostPoint[], off: Iterable<string>): ShopeeYear {
  const skip = new Set(off);
  const all = shopeeGroups(trend);
  const groups = all.filter((g) => !skip.has(g.key));
  const months: ShopeeMonth[] = trend.map((p) => {
    const cells: Record<string, ShopeeCell> = {};
    for (const r of p.rows) {
      if (r.app !== "Shopee" || skip.has(keyOf(r))) continue;
      const prev = cells[keyOf(r)];
      const cell: ShopeeCell = { cost: rowCost(r), mc: r.mc + r.admin + r.travel, agency: r.agency, gmv: r.gmv, forecast: r.forecast, source: rowSource(r) };
      // กลุ่มเดียวกันซ้ำในเดือนเดียว (ไม่ควรเกิด) = รวมกัน
      cells[keyOf(r)] = prev ? { ...sumOf([prev, cell]), source: prev.source || cell.source } : cell;
    }
    return { month: p.month, open: p.open, cells, ...sumOf(Object.values(cells)) };
  });
  const byGroup = groups.map((g) => ({ ...g, ...sumOf(months.flatMap((m) => (m.cells[g.key] ? [m.cells[g.key]] : []))) }));
  return { all, groups, months, total: sumOf(months), byGroup };
}

/** กลุ่มที่นับที่มี Cost ในปีนี้ (คอลัมน์ / แท่ง Cost ต่อกลุ่ม · กลุ่มที่ไม่คิดค่าใช้จ่ายไม่ต้องมีคอลัมน์ ฿0) */
export const costGroups = (y: ShopeeYear) => y.byGroup.filter((g) => g.cost > 0);
/**
 * กลุ่มที่นับที่มี GMV แต่ไม่มี Cost ทั้งปี (เช่น Vis (KOL) ไม่คิดค่าใช้จ่าย) — GMV ยังรวมอยู่ ROI รวมจึงสูงขึ้นเล็กน้อย
 *   ข้อความเตือนใต้ตาราง / สไลด์ · ไม่มี = ""
 */
export function freeGroupText(y: ShopeeYear) {
  const list = y.byGroup.filter((g) => !g.cost && g.gmv);
  return list.length ? `${list.map((g) => g.label).join(", ")} ไม่มี Cost (ไม่คิดค่าใช้จ่าย) แต่ GMV นับรวมอยู่ด้วย` : "";
}

/** "ไม่รวม MCN" / "นับทุกกลุ่ม" ไว้ใส่หัวกราฟ / ไฟล์ */
export function shopeeScopeText(y: Pick<ShopeeYear, "all" | "groups">) {
  const out = y.all.filter((g) => !y.groups.some((x) => x.key === g.key));
  return out.length ? `ไม่รวม ${out.map((g) => g.label).join(", ")}` : "นับทุกกลุ่ม";
}

const money = (v: number | null) => ({ v, f: "money" as const });
const pct = (v: number | null) => ({ v, f: "pct" as const });
const dec = (v: number | null) => (v === null ? null : { v, f: "dec" as const });
const change = (a: number | null, b: number | null) => (a === null || b === null || !b ? null : pct(a / b - 1));

/**
 * ไฟล์ส่งออก "Shopee รายปี": รายเดือน (ยอดรวม) / แยกกลุ่มรายเดือน (แถวละเดือน × กลุ่ม ทำ Pivot / กราฟต่อได้) / แยกกลุ่มทั้งปี
 */
export function shopeeCostBook(year: string, y: ShopeeYear, monthLabel: (key: string) => string): ExportBook {
  const scope = shopeeScopeText(y);
  const free = freeGroupText(y);
  const note = `Shopee ปี ${year} · ${scope} · Cost = ค่าจ้าง In house + งบ Agency (ไม่รวมเงินเดือน Mc ประจำ) · GMV จากไฟล์ Export แยกตามกลุ่ม${free ? ` · ${free}` : ""}`;
  const rois = y.months.map((m) => roiOf(m.gmv, m.cost));
  const paid = costGroups(y);
  return {
    title: `GLORY Shopee Cost ${year} (${scope})`,
    sheets: [
      {
        name: "Shopee รายเดือน",
        header: 1,
        rows: [
          [note],
          ["เดือน", ...paid.map((g) => `Cost ${g.label}`), "Cost รวม", "GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ROI MoM", "ในนี้เป็นประมาณการ", "หมายเหตุ"],
          ...y.months.map((m, i) => [
            monthLabel(m.month), ...paid.map((g) => money(m.cells[g.key]?.cost ?? 0)), money(m.cost), money(m.gmv),
            pct(m.cost ? costRatio(m.cost, m.gmv) : null), dec(rois[i]), i ? change(rois[i], rois[i - 1]) : null,
            money(m.forecast || null), m.open ? "ยังไม่จบเดือน" : "",
          ]),
          [
            "รวม", ...paid.map((g) => money(g.cost)), money(y.total.cost), money(y.total.gmv),
            pct(y.total.cost ? costRatio(y.total.cost, y.total.gmv) : null), dec(roiOf(y.total.gmv, y.total.cost)), null, money(y.total.forecast || null), "",
          ],
        ],
      },
      {
        name: "แยกกลุ่มรายเดือน",
        header: 1,
        rows: [
          [note],
          ["เดือน", "กลุ่ม", "ค่าจ้าง In house", "งบ Agency", "Cost", "GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ที่มาของ Cost"],
          ...y.months.flatMap((m) => y.groups.flatMap((g) => {
            const c = m.cells[g.key];
            return c ? [[
              monthLabel(m.month), g.label, money(c.mc), money(c.agency), money(c.cost), money(c.gmv),
              pct(c.cost ? costRatio(c.cost, c.gmv) : null), dec(roiOf(c.gmv, c.cost)), c.source || "ระบบ",
            ]] : [];
          })),
        ],
      },
      {
        name: "แยกกลุ่มทั้งปี",
        header: 1,
        rows: [
          [note],
          ["กลุ่ม", "ค่าจ้าง In house", "งบ Agency", "Cost", "สัดส่วน Cost", "GMV", "สัดส่วน GMV", "Cost/GMV", "ROI (GMV ÷ Cost)", "ในนี้เป็นประมาณการ"],
          ...y.byGroup.map((g) => [
            g.label, money(g.mc), money(g.agency), money(g.cost), pct(costRatio(g.cost, y.total.cost)), money(g.gmv),
            pct(g.gmv !== null && y.total.gmv ? g.gmv / y.total.gmv : null), pct(g.cost ? costRatio(g.cost, g.gmv) : null), dec(roiOf(g.gmv, g.cost)), money(g.forecast || null),
          ]),
          [
            "รวม", money(y.total.mc), money(y.total.agency), money(y.total.cost), null, money(y.total.gmv), null,
            pct(y.total.cost ? costRatio(y.total.cost, y.total.gmv) : null), dec(roiOf(y.total.gmv, y.total.cost)), money(y.total.forecast || null),
          ],
        ],
      },
    ],
  };
}
