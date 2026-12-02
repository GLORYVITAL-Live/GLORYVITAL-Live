// เทส "Shopee รายปี" ของหน้า Cost (bun test): เลือกเฉพาะแถว Shopee · ไม่นับกลุ่มที่ปิดทั้ง Cost และ GMV · ไฟล์ส่งออก
import { describe, expect, test } from "bun:test";
import { HIDDEN_FOR_LIMITED, costTotals, visibleRows, type CostApp, type CostPoint, type CostRow } from "@/lib/cost-calc";
import { SHOPEE_DEFAULT_OFF, costGroups, freeGroupText, shopeeCostBook, shopeeGroups, shopeeScopeText, shopeeYear } from "@/lib/cost-shopee";

const NO_MCN = ["MCN"];

const row = (app: CostApp, owner: string | null, label: string, x: Partial<CostRow> = {}): CostRow => ({
  app, owner, label, mc: 0, admin: 0, travel: 0, agency: 0, rate: null, planHours: 0, full: 0, gmv: null, sources: {}, forecast: 0, ...x,
});
const point = (month: string, rows: CostRow[], open = false): CostPoint => ({ ...costTotals(rows), month, open, rows });

const trend = [
  point("2026-10", [
    row("TikTok", null, "ของเรา", { mc: 400_000, gmv: 9_000_000 }),
    row("Shopee", "In house", "In house", { mc: 100_000, gmv: 3_000_000, sources: { mc: "sheet" } }),
    row("Shopee", "MCN", "MCN", { agency: 50_000, gmv: 500_000 }),
    row("Shopee", "Infinite", "Agency Infinite", { agency: 30_000, gmv: 600_000, forecast: 30_000, sources: { agency: "forecast" } }),
  ]),
  point("2026-11", [
    row("Shopee", "Vis", "Vis (KOL)", { agency: 2_000, gmv: null }),
    row("Shopee", "In house", "In house", { mc: 120_000, gmv: 2_000_000 }),
    row("Shopee", "MCN", "MCN", { agency: 60_000, gmv: 700_000 }),
  ], true),
];

describe("Shopee รายปี", () => {
  test("กลุ่มเรียงตายตัว: In house > Infinite > MCN > Vis (ไม่ตามยอด) · ไม่มีแถว TikTok", () => {
    expect(shopeeGroups(trend).map((g) => g.key)).toEqual(["In house", "Infinite", "MCN", "Vis"]);
  });

  test("ค่าเริ่มต้นนับทุกกลุ่ม (รวม MCN สำหรับเจ้าของ)", () => {
    expect(shopeeYear(trend, SHOPEE_DEFAULT_OFF).groups.map((g) => g.key)).toEqual(["In house", "Infinite", "MCN", "Vis"]);
  });

  test("บัญชีที่ดูได้จำกัด: เซิร์ฟเวอร์ตัดแถว MCN (ทุกช่องทาง) ก่อนส่ง = ไม่มีกลุ่ม MCN ให้เลือก", () => {
    const see = { hideOwners: HIDDEN_FOR_LIMITED };
    const rows = [row("TikTok", null, "ของเรา"), row("TikTok", "MCN", "MCN"), row("Shopee", "MCN", "MCN"), row("Shopee", "In house", "In house")];
    expect(visibleRows(rows, see).map((r) => `${r.app}|${r.owner}`)).toEqual(["TikTok|null", "Shopee|In house"]);
    expect(visibleRows(rows, {})).toHaveLength(4);
    const limited = trend.map((p) => ({ ...p, rows: visibleRows(p.rows, see) }));
    expect(shopeeGroups(limited).map((g) => g.key)).toEqual(["In house", "Infinite", "Vis"]);
  });

  test("ปิด MCN: ทั้ง Cost และ GMV ของ MCN หายไป", () => {
    const y = shopeeYear(trend, NO_MCN);
    expect(y.groups.map((g) => g.key)).toEqual(["In house", "Infinite", "Vis"]);
    expect(y.months[0]).toMatchObject({ month: "2026-10", cost: 130_000, mc: 100_000, agency: 30_000, gmv: 3_600_000, forecast: 30_000, open: false });
    expect(y.months[1]).toMatchObject({ month: "2026-11", cost: 122_000, gmv: 2_000_000, open: true });
    expect(y.total).toEqual({ cost: 252_000, mc: 220_000, agency: 32_000, gmv: 5_600_000, forecast: 30_000 });
    expect(y.months[0].cells.MCN).toBeUndefined();
    expect(y.months[0].cells["In house"].source).toBe("ยอดจริงจากชีต");
    expect(shopeeScopeText(y)).toBe("ไม่รวม MCN");
  });

  test("รวมทั้งปีต่อกลุ่ม · กลุ่มที่ไม่มี GMV เลย = null (ไม่ใช่ 0)", () => {
    const y = shopeeYear(trend, NO_MCN);
    expect(y.byGroup.map((g) => [g.key, g.cost, g.gmv])).toEqual([["In house", 220_000, 5_000_000], ["Infinite", 30_000, 600_000], ["Vis", 2_000, null]]);
  });

  test("นับทุกกลุ่ม = ยอด Shopee ทั้งหมดของหน้า Cost", () => {
    const y = shopeeYear(trend, []);
    expect(y.total.cost).toBe(362_000);
    expect(y.total.gmv).toBe(6_800_000);
    expect(shopeeScopeText(y)).toBe("นับทุกกลุ่ม");
  });

  test("ปิดทุกกลุ่ม = ไม่มีตัวเลข", () => {
    const y = shopeeYear(trend, ["In house", "Infinite", "MCN", "Vis"]);
    expect(y.groups).toEqual([]);
    expect(y.total).toEqual({ cost: 0, mc: 0, agency: 0, gmv: null, forecast: 0 });
  });

  test("กลุ่มไม่คิดค่าใช้จ่ายแต่มี GMV (Vis): ไม่มีคอลัมน์ Cost ฿0 + มีข้อความเตือน", () => {
    const free = [point("2026-10", [
      row("Shopee", "In house", "In house", { mc: 100, gmv: 5000 }),
      row("Shopee", "Vis", "Vis (KOL)", { gmv: 300 }),
    ])];
    const y = shopeeYear(free, []);
    expect(costGroups(y).map((g) => g.key)).toEqual(["In house"]);
    expect(freeGroupText(y)).toBe("Vis (KOL) ไม่มี Cost (ไม่คิดค่าใช้จ่าย) แต่ GMV นับรวมอยู่ด้วย");
    expect(freeGroupText(shopeeYear(free, ["Vis"]))).toBe("");
    const monthly = shopeeCostBook("2026", y, (k) => k).sheets[0];
    expect(monthly.rows[1].slice(0, 3)).toEqual(["เดือน", "Cost In house", "Cost รวม"]);
  });

  test("ไฟล์ส่งออก: 3 แผ่น · หัวตารางแถวที่ 2 · รายเดือนมีคอลัมน์ต่อกลุ่ม + แถวรวม · แยกกลุ่มรายเดือนเฉพาะกลุ่มที่มีในเดือนนั้น", () => {
    const y = shopeeYear(trend, NO_MCN);
    const book = shopeeCostBook("2026", y, (k) => k);
    expect(book.title).toBe("GLORY Shopee Cost 2026 (ไม่รวม MCN)");
    expect(book.sheets.map((s) => s.name)).toEqual(["Shopee รายเดือน", "แยกกลุ่มรายเดือน", "แยกกลุ่มทั้งปี"]);
    const [monthly, long] = book.sheets;
    expect(monthly.header).toBe(1);
    expect(monthly.rows[1].slice(0, 5)).toEqual(["เดือน", "Cost In house", "Cost Agency Infinite", "Cost Vis (KOL)", "Cost รวม"]);
    expect(monthly.rows.at(-1)![0]).toBe("รวม");
    expect(monthly.rows.at(-1)![4]).toEqual({ v: 252_000, f: "money" });
    // ต.ค. In house + Infinite · พ.ย. Vis + In house
    expect(long.rows.slice(2).map((r) => `${r[0]}|${r[1]}`)).toEqual(["2026-10|In house", "2026-10|Agency Infinite", "2026-11|In house", "2026-11|Vis (KOL)"]);
  });
});
