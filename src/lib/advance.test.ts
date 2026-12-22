// เทสแผ่นแปะ Advance Payment: ชื่อแท็บ / หาแถว / สิ่งที่ต้องเขียน / แท็บเดือนใหม่ / ไฟล์ Excel (bun test)
//   ตัวเลขทั้งหมดเป็นตัวเลขสมมติ (repo เป็น public ไม่ใส่ยอดจริงของทีม)
import { describe, expect, test } from "bun:test";
import {
  advanceDays, advanceLayout, advanceMonthOf, advanceNewTab, advancePlan, advanceSig, advanceTabName, advanceTemplates, daysIn, patchAdvanceBook, patchAdvanceXml,
  type AdvanceCell,
} from "@/lib/advance";

const serial = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 86400_000);

/** แท็บจำลอง: แถว 7 = วันที่ 1 · แล้วแถวเบิกย้อนหลัง (ถ้ามี) · แถวว่าง · แถวรวม */
function sheet({ month, dates = month, days = daysIn(month), amounts = {}, extra = [], blank = 0, totalFormula = true }: {
  month: string; dates?: string; days?: number; amounts?: Record<number, number>; extra?: [string, number][]; blank?: number; totalFormula?: boolean;
}) {
  const values: AdvanceCell[][] = [[], ["", "ตารางคุม Advance Payment"], ["", "ประจำเดือน"], [], ["", "NO", "Date"], []];
  for (let d = 1; d <= days; d++) values.push(["", d, serial(`${dates}-01`) + d - 1, "Live", "", "ค่าตัว Mc Live,Admin Live", amounts[d] ?? "", 0, 0, 0]);
  for (const [t, n] of extra) values.push(["", "", "", "Live", "", t, n, 0, 0, 0]);
  for (let i = 0; i < blank; i++) values.push(["", "", "", "", "", "", "", 0, 0, 0]);
  const end = values.length, formulas = values.map((r) => [...r]);
  values.push(["", "", "", "", "", "", totalFormula ? 0 : "", 0]);
  formulas.push(["", "", "", "", "", "", totalFormula ? `=SUM(G7:G${end})` : "", `=SUM(H7:H${end})`]);
  values.push([], [], ["", "", "", "", "", "รวม ค่าใช้จ่าย", 0]);
  formulas.push([], [], ["", "", "", "", "", "รวม ค่าใช้จ่าย", "=+H1+I1"]);
  return advanceLayout(values, formulas);
}
const web = (month: string, by: Record<number, number>) =>
  advanceDays(month, Object.entries(by).map(([d, amount]) => ({ date: `${month}-${d.padStart(2, "0")}`, kind: "tiktok" as const, amount })));

describe("ชื่อแท็บ", () => {
  test("ชื่อย่อ / ชื่อเต็ม / ช่องว่างท้ายชื่อ", () => {
    expect(advanceMonthOf("ตารางคุม Advance Payment Dec 2026 ")).toBe("2026-12");
    expect(advanceMonthOf("ตารางคุม Advance Payment July 2026")).toBe("2026-07");
    expect(advanceMonthOf(advanceTabName("2027-06"))).toBe("2027-06");
  });
  test("แท็บอื่นในไฟล์ไม่นับ", () => {
    for (const t of ["Ex>ตารางคุม Advance Payment", "หลักการ Advance Payment", "Summary Petty Cash & Advance", "ตารางคุม Advance Payment Xyz 2026"]) expect(advanceMonthOf(t)).toBeNull();
  });
  test("ต้นแบบ = เดือนล่าสุดก่อนหน้า ไม่ใช่เดือนหลัง", () => {
    const tabs = ["2026-11", "2027-02", "2026-12"].map((month) => ({ title: month, month, ref: null }));
    expect(advanceTemplates(tabs, "2027-01").map((t) => t.month)).toEqual(["2026-12", "2026-11"]);
  });
});

describe("รวมรายวัน", () => {
  test("แยกช่องทางแล้วรวม · นอกเดือนไม่นับ", () => {
    const d = advanceDays("2027-01", [
      { date: "2027-01-02", kind: "shopee", amount: 100 }, { date: "2027-01-02", kind: "admin", amount: 50.5 },
      { date: "2027-01-02", kind: "tiktok", amount: 200 }, { date: "2027-02-02", kind: "tiktok", amount: 999 },
    ]);
    expect(d).toHaveLength(31);
    expect(d[1]).toEqual({ day: 2, date: "2027-01-02", shopee: 100, tiktok: 200, admin: 50.5, total: 350.5 });
    expect(d.reduce((a, x) => a + x.total, 0)).toBe(350.5);
  });
});

describe("แท็บที่มีอยู่แล้ว", () => {
  test("เขียนเฉพาะวันที่ต่าง ถึงวันที่เลือก · แถวย้อนหลังไม่แตะ", () => {
    const l = sheet({ month: "2027-04", amounts: { 1: 100, 2: 200, 20: 5 }, extra: [["ย้อนหลัง", 500]] });
    expect(l).toMatchObject({ start: 7, totalRow: 38, totalFormula: true, grandRow: 41 });
    const p = advancePlan(l, "2027-04", web("2027-04", { 1: 100, 2: 250, 3: 300, 20: 9 }), 10);
    expect(p.changes).toEqual([{ day: 2, from: 200, to: 250, formula: false }, { day: 3, from: null, to: 300, formula: false }]);
    expect(p.writes).toEqual([{ col: "G", row: 8, value: 250 }, { col: "G", row: 9, value: 300 }]);
    expect(p.extras).toEqual([{ row: 37, text: "ย้อนหลัง", amount: 500 }]);
    expect(p.fixDates).toBe(false);
  });
  test("ตรงกันแล้ว / ชีตว่างและเว็บเป็น 0 = ไม่มีอะไรต้องเขียน", () => {
    const p = advancePlan(sheet({ month: "2027-01", amounts: { 1: 100 } }), "2027-01", web("2027-01", { 1: 100 }), 31);
    expect(p.writes).toEqual([]);
    expect(advanceSig(p.writes)).toBe("");
  });
  test("วันที่ยังเป็นของเดือนอื่น + ไม่มีสูตรรวม = แก้ให้", () => {
    const p = advancePlan(sheet({ month: "2026-12", dates: "2026-10", totalFormula: false }), "2026-12", web("2026-12", {}), 31);
    expect(p.fixDates).toBe(true);
    expect(p.writes).toHaveLength(32);
    expect(p.writes[0]).toEqual({ col: "C", row: 7, value: serial("2026-12-01") });
    expect(p.writes.at(-1)).toEqual({ col: "G", row: 38, value: "=SUM(G7:G37)" });
  });
  test("มีคนแทรกแถวจนวันที่เลื่อน = ไม่เดา", () => {
    const l = sheet({ month: "2027-01" });
    l.lines.splice(5, 0, { ...l.lines[4] });
    expect(() => advancePlan(l, "2027-01", web("2027-01", {}), 31)).toThrow("แทรกหรือลบแถว");
  });
  test("ไม่ใช่รูปแบบแผ่นแปะ = throw", () => expect(() => advanceLayout([["a"]], [["a"]])).toThrow("รูปแบบแท็บ"));
});

describe("แท็บเดือนใหม่", () => {
  test("เดือน 30 วันจากต้นแบบ 31 แถว: แถวเกินเว้นว่าง ไม่มียอดเก่าค้าง", () => {
    const l = sheet({ month: "2027-03", amounts: { 1: 111, 31: 999 } });
    const w = advanceNewTab(l, "2027-04", web("2027-04", { 1: 50, 2: 60 }), 1);
    const at = (ref: string) => w.find((x) => `${x.col}${x.row}` === ref)?.value;
    expect(at("B3")).toBe("ประจำเดือน เมษายน 2027");
    expect([at("G7"), at("G8"), at("G36"), at("G37")]).toEqual([50, null, null, null]);
    expect([at("B36"), at("C36"), at("B37"), at("C37"), at("F37")]).toEqual([30, serial("2027-04-30"), null, null, null]);
    expect(at("G38")).toBeUndefined();
  });
  test("ต้นแบบที่มีแถวเว้นว่าง (ก.พ.) ยังใช้กับเดือน 31 วันได้ และหาแถวรวมเจอ", () => {
    const l = sheet({ month: "2027-02", blank: 3 });
    expect(l).toMatchObject({ totalRow: 38, lines: { length: 28 } });
    expect(advanceNewTab(l, "2027-03", web("2027-03", { 31: 70 }), 31).find((x) => x.col === "G" && x.row === 37)?.value).toBe(70);
  });
  test("ต้นแบบแถวไม่พอ = throw", () => {
    expect(() => advanceNewTab(sheet({ month: "2026-09" }), "2026-10", web("2026-10", {}), 31)).toThrow("ไม่ครบ 31 วัน");
  });
});

describe("ไฟล์ Excel", () => {
  const cell = (ref: string, body: string, attrs = ' s="5"') => (body ? `<c r="${ref}"${attrs}>${body}</c>` : `<c r="${ref}"${attrs}/>`);
  const l = sheet({ month: "2027-01", amounts: { 1: 100, 2: 40 } });
  let xml = cell("B3", "<v>3</v>", ' s="1" t="s"');
  for (let r = 7; r <= 37; r++) xml += cell(`G${r}`, r === 7 ? "<v>100</v>" : r === 8 ? "<v>40</v>" : "") + cell(`H${r}`, `<f>SUM(G${r}-I${r})</f><v>1</v>`) + cell(`I${r}`, r === 7 ? '<f t="shared" ref="I7:I37" si="2">G7*0.03</f><v>3</v>' : '<f t="shared" si="2"/><v>0</v>');
  xml += cell("G38", '<f t="shared" ref="G38:I38" si="4">SUM(G7:G37)</f><v>140</v>') + cell("H38", '<f t="shared" si="4"/><v>1</v>') + cell("I38", "<v>7</v>", ' s="9" t="s"') + cell("G41", "<f>+H38+I38</f><v>1</v>");

  test("ใส่ยอด + ผลของสูตรในไฟล์เปลี่ยนตาม · สไตล์และสูตรเดิมอยู่ครบ", () => {
    const out = patchAdvanceXml(xml, l, [{ col: "G", row: 8, value: 200 }, { col: "G", row: 9, value: 1 }, { col: "B", row: 3, value: "ก & <ข>" }]);
    expect(out).toContain('<c r="G8" s="5"><v>200</v></c>');
    expect(out).toContain('<c r="G9" s="5"><v>1</v></c>');
    expect(out).toContain('<c r="H8" s="5"><f>SUM(G8-I8)</f><v>194</v></c>');
    expect(out).toContain('<f t="shared" ref="G38:I38" si="4">SUM(G7:G37)</f><v>301</v>');
    expect(out).toContain('<c r="G41" s="5"><f>+H38+I38</f><v>301</v></c>');
    expect(out).toContain('<c r="B3" s="1" t="inlineStr"><is><t xml:space="preserve">ก &amp; &lt;ข&gt;</t></is></c>');
    // ช่องที่คนพิมพ์ทับสูตรไว้ = คงเดิม (รวม t="s")
    expect(out).toContain('<c r="I38" s="9" t="s"><v>7</v></c>');
  });
  test("ล้างช่อง · ไม่มีช่องในไฟล์ / ทับต้นทางสูตรที่ลากต่อกัน = throw", () => {
    expect(patchAdvanceXml(xml, l, [{ col: "G", row: 7, value: null }])).toContain('<c r="G7" s="5"/>');
    expect(() => patchAdvanceXml(xml, l, [{ col: "Z", row: 7, value: 1 }])).toThrow("Z7");
    expect(() => patchAdvanceXml(xml, l, [{ col: "I", row: 7, value: 1 }])).toThrow("สูตรที่ลากต่อกัน");
  });
  test("ชื่อแท็บในไฟล์ + คิดสูตรใหม่ตอนเปิด", () => {
    expect(patchAdvanceBook('<sheets><sheet state="visible" name="เก่า" sheetId="1"/></sheets><calcPr/>', "2027-01"))
      .toBe('<sheets><sheet state="visible" name="Advance Payment Jan 2027" sheetId="1"/></sheets><calcPr fullCalcOnLoad="1"/>');
  });
});