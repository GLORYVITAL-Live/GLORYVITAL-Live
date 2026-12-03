// เทสมุมมอง "รายปี" ของหน้า Cost / ROI (bun test): ยอดทั้งปี / แยกแพลตฟอร์ม / ไฟล์ส่งออก / สไลด์ + สีโทนส้มดำ
import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { costTotals, type CostPoint, type CostRow, type CostSee } from "@/lib/cost-calc";
import { COST_HEX, shopeeGroupHex } from "@/lib/cost-colors";
import { costYear, costYearBook, yearDetail, yearRangeText } from "@/lib/cost-year";
import { buildCostYearDeck } from "@/lib/cost-year-slides";
import { hatchChartXml } from "@/lib/live-slides";

async function partsOf(blob: Blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  const pick = (re: RegExp) => Object.keys(files).filter((n) => re.test(n)).sort((a, b) => Number(a.match(/\d+/)![0]) - Number(b.match(/\d+/)![0])).map((n) => strFromU8(files[n]));
  return { slides: pick(/^ppt\/slides\/slide\d+\.xml$/), charts: pick(/^ppt\/charts\/chart\d+\.xml$/) };
}

const row = (o: Partial<CostRow>): CostRow => ({
  app: "TikTok", owner: null, label: "ของเรา", mc: 0, admin: 0, travel: 0, agency: 0, rate: null, planHours: 0, full: 0, gmv: null, sources: {}, forecast: 0, ...o,
});
const oct = [
  row({ mc: 10_000, admin: 3_000, travel: 500, full: 13_500, gmv: 200_000 }),
  row({ owner: "TDH", label: "Agency TDH", agency: 8_000, full: 8_000, gmv: 90_000 }),
  row({ app: "Shopee", owner: "In house", label: "In house", mc: 6_000, full: 6_000, gmv: 120_000 }),
  row({ app: "Shopee", owner: "Vis", label: "Vis (KOL)", gmv: 30_000 }),
];
const nov = [
  row({ mc: 12_000, admin: 3_000, full: 15_000, gmv: 240_000 }),
  row({ owner: "TDH", label: "Agency TDH", agency: 9_000, full: 9_000, gmv: 100_000, forecast: 9_000, sources: { agency: "forecast" } }),
  row({ app: "Shopee", owner: "In house", label: "In house", mc: 7_000, full: 7_000, gmv: 150_000 }),
];
const point = (month: string, rows: CostRow[], open = false): CostPoint => ({ ...costTotals(rows), month, open, rows });
const trend = [point("2026-10", oct), point("2026-11", nov, true)];
const ALL: CostSee = { mc: true, admin: true, agency: true, gmv: true };
const short = (k: string) => (k.endsWith("-10") ? "ต.ค." : "พ.ย.");

describe("ยอดทั้งปี", () => {
  const y = costYear(trend);
  test("รวมทุกเดือน + เดือนที่มี Cost + ประมาณการ", () => {
    // ต.ค. 13,500 + 8,000 + 6,000 · พ.ย. 15,000 + 9,000 + 7,000
    expect(y.total.cost).toBe(58_500);
    expect(y.total.gmv).toBe(930_000);
    expect(y.total.forecast).toBe(9_000);
    expect(y.counted).toBe(2);
  });
  test("แยกแพลตฟอร์มรายเดือน: TikTok / Shopee · กลุ่มที่ไม่มี Cost (Vis) ยังนับ GMV", () => {
    expect(y.apps.map((a) => a.app)).toEqual(["TikTok", "Shopee"]);
    const [tt, sp] = y.apps;
    expect(tt.months.map((m) => m.cost)).toEqual([21_500, 24_000]);
    expect(tt.total).toEqual({ cost: 45_500, gmv: 630_000, forecast: 9_000 });
    expect(sp.months.map((m) => m.gmv)).toEqual([150_000, 150_000]);
    expect(sp.total.cost).toBe(13_000);
  });
  test("กลุ่มทั้งปี เรียงแบบตารางหลัก (TikTok ก่อน · ทีมเราก่อน Agency) · Vis มีแค่ GMV", () => {
    expect(y.groups.map((r) => `${r.app}:${r.label}`)).toEqual(["TikTok:ของเรา", "TikTok:Agency TDH", "Shopee:In house", "Shopee:Vis (KOL)"]);
    expect(y.groups[1].agency).toBe(17_000);
    expect(y.groups[3].gmv).toBe(30_000);
  });
  test("ดูได้เฉพาะช่องทางเดียว (ไม่มี GMV รวม) = ไม่มี GMV รวมทั้งปี แต่ยังมี GMV ของช่องทางนั้น", () => {
    const only = trend.map((p) => ({ ...p, gmv: null, rows: p.rows.map((r) => (r.app === "TikTok" ? { ...r, gmv: null } : r)) }));
    const z = costYear(only);
    expect(z.total.gmv).toBeNull();
    expect(z.apps[0].total.gmv).toBeNull();
    expect(z.apps[1].total.gmv).toBe(300_000);
  });
  test("ช่วงเดือน + เดือนที่ยังไม่จบ · ที่มาของ Cost", () => {
    expect(yearRangeText(trend, short)).toBe("ต.ค.–พ.ย. (พ.ย. ยังไม่จบเดือน)");
    expect(yearRangeText([trend[0]], short)).toBe("ต.ค.");
    expect(yearRangeText([], short)).toBe("");
    const baht = (v: number) => `฿${v.toLocaleString("th-TH")}`;
    expect(yearDetail({ mc: 22_000, admin: 6_000, travel: 500, agency: 0 }, baht)).toBe("Mc ฿22,000 · Admin ฿6,000 · ค่ารถ ฿500");
    expect(yearDetail({ mc: 0, admin: 0, travel: 0, agency: 17_000 }, baht)).toBe("งบ Agency ฿17,000");
    expect(yearDetail({ mc: 0, admin: 0, travel: 0, agency: 0 }, baht)).toBe("ไม่มีค่าใช้จ่าย");
  });
});

describe("ไฟล์ส่งออกรายปี", () => {
  const book = costYearBook("2026", costYear(trend), (k) => k, short);
  test("4 แผ่น: แยกกลุ่มทั้งปี / รายเดือน / รายเดือนแยกแพลตฟอร์ม / แยกกลุ่มรายเดือน", () => {
    expect(book.title).toBe("GLORY Cost ROI 2026");
    expect(book.sheets.map((s) => s.name)).toEqual(["แยกกลุ่มทั้งปี", "รายเดือน", "รายเดือนแยกแพลตฟอร์ม", "แยกกลุ่มรายเดือน"]);
  });
  test("แยกกลุ่มทั้งปี: มีแถวรวมของแต่ละแพลตฟอร์ม + รวมทั้งหมด", () => {
    const rows = book.sheets[0].rows;
    const labels = rows.slice(2).map((r) => `${r[0]}|${r[1]}`);
    expect(labels).toEqual(["TikTok|ของเรา", "TikTok|Agency TDH", "TikTok|รวม", "Shopee|In house", "Shopee|Vis (KOL)", "Shopee|รวม", "รวมทั้งหมด|"]);
    expect(rows[rows.length - 1][6]).toEqual({ v: 58_500, f: "money" });
  });
  test("รายเดือนแยกแพลตฟอร์ม: Cost / GMV / ROI ของแต่ละแพลตฟอร์ม", () => {
    const rows = book.sheets[2].rows;
    expect(rows[1]).toEqual(["เดือน", "Cost TikTok", "GMV TikTok", "ROI TikTok", "Cost Shopee", "GMV Shopee", "ROI Shopee"]);
    expect(rows[2][1]).toEqual({ v: 21_500, f: "money" });
    expect(rows[rows.length - 1][0]).toBe("รวม");
  });
  test("แยกกลุ่มรายเดือน: แถวละเดือน × กลุ่ม + ที่มาของ Cost", () => {
    const rows = book.sheets[3].rows.slice(2);
    expect(rows).toHaveLength(7);
    expect(rows.find((r) => r[0] === "2026-11" && r[2] === "Agency TDH")?.[11]).toBe("ประมาณการ (Forecast)");
  });
});

describe("สไลด์รายปี", () => {
  const input = (see = ALL) => ({
    year: "2026", data: costYear(trend), see, shortMonth: short, monthLabel: (k: string) => k, exportedAt: "2 ธ.ค. 2026",
  });
  test("ครบทุกส่วน ทั้ง PowerPoint และ Google Slides", async () => {
    for (const target of ["pptx", "gslides"] as const) {
      const { slides } = await partsOf(await buildCostYearDeck(input(), target));
      const all = slides.join("");
      for (const title of [
        "ตัวเลขหลัก ปี 2026", "แยกตามแพลตฟอร์มและกลุ่ม ปี 2026", "Cost รายเดือน ปี 2026", "Cost รายเดือน ปี 2026 แยกแพลตฟอร์ม",
        "GMV รายเดือน ปี 2026 แยกแพลตฟอร์ม", "ROI รายเดือน ปี 2026", "Cost รายเดือน ปี 2026 (ตาราง)", "แยกแพลตฟอร์มรายเดือน ปี 2026 (ตาราง)", "Cost / GMV แยกกลุ่ม ปี 2026",
      ]) expect(all).toContain(title);
      expect(all).toContain("ต.ค.–พ.ย. (พ.ย. ยังไม่จบเดือน)");
      expect(all).toContain("เส้นประ = รวมทุกแพลตฟอร์ม");
      expect(all).toContain("งบ Agency ฿17,000");
      // สไลด์รายปีมีตารางกลุ่มของตัวเอง ไม่ซ้ำกับ "Cost แยกกลุ่ม" ของสไลด์รายเดือน
      expect(all).not.toContain("Cost แยกกลุ่ม ปี 2026<");
    }
  });
  test("สีโทนส้มดำ: แพลตฟอร์ม TikTok ดำ / Shopee ส้ม · เส้นรวมเป็นเส้นประ (PowerPoint)", async () => {
    const { charts, slides } = await partsOf(await buildCostYearDeck(input(), "pptx"));
    const platform = slides.find((s) => s.includes("Cost รายเดือน ปี 2026 แยกแพลตฟอร์ม"))!;
    expect(platform).toContain(COST_HEX.ink);
    expect(platform).toContain(COST_HEX.orange);
    const roi = charts.find((c) => c.includes("<c:lineChart>"))!;
    expect(roi).toContain('<a:prstDash val="dash"/>');
    expect(roi).not.toMatch(/[​‌⁠]/);
  });
  test("ไม่เห็น GMV = ไม่มีหน้า GMV / ROI", async () => {
    const { slides } = await partsOf(await buildCostYearDeck(input({ mc: true, admin: true, agency: true, gmv: false })));
    const all = slides.join("");
    expect(all).not.toContain("GMV รายเดือน ปี 2026 แยกแพลตฟอร์ม");
    expect(all).not.toContain("ROI รายเดือน ปี 2026");
    expect(all).toContain("Cost รายเดือน ปี 2026 แยกแพลตฟอร์ม");
  });
});

describe("สีกราฟหน้า Cost โทนส้มดำ", () => {
  test("กลุ่ม Shopee: In house ส้ม · Infinite ดำ · MCN เทา · Vis ส้มจาง · ไม่รู้จัก = เทา", () => {
    expect(["In house", "Infinite", "MCN", "Vis", "อื่น"].map(shopeeGroupHex)).toEqual([COST_HEX.orange, COST_HEX.ink, COST_HEX.gray, COST_HEX.peach, COST_HEX.gray]);
  });
  test("เส้นประในกราฟเส้นของ PowerPoint: เฉพาะชุดที่ทำเครื่องหมาย แล้วลบเครื่องหมายออก", () => {
    const ser = (name: string) => `<c:ser><c:tx><c:v>${name}</c:v></c:tx><c:spPr><a:ln><a:prstDash val="solid"/></a:ln></c:spPr></c:ser>`;
    const xml = hatchChartXml(`<c:lineChart>${ser("รวม⁠")}${ser("TikTok")}</c:lineChart>`);
    expect(xml.match(/prstDash val="dash"/g)).toHaveLength(1);
    expect(xml.match(/prstDash val="solid"/g)).toHaveLength(1);
    expect(xml).toContain("<c:v>รวม</c:v>");
  });
});
