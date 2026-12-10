import { describe, expect, test } from "bun:test";
import {
  EXTRA_KEY, SUMMARY_COL, buildSummary, isLateEnd, offRules, parseSummary, personKey, sheetSerial, summaryInput, summarySig, usualDaysOff,
  type SummaryCell, type SummaryPrev, type SummarySlot, type SummaryTable,
} from "@/lib/room-summary";

const none: SummaryPrev = { team: new Map(), carry: new Map(), order: [], extent: 0 };
const people = [{ key: personKey("แพรวา"), name: "แพรวา" }, { key: personKey("เตย"), name: "เตย" }, { key: personKey("ปิ่น"), name: "ปิ่น" }];
const sl = (key: string, date: string, hours = 2, late = false): SummarySlot => ({ key, date, hours, late });
/** ช่องของสรุปที่สร้าง ตามแถว (นับจากแถวแรกของสรุป) + คอลัมน์ของแท็บ */
const cell = (t: SummaryTable, r: number, col: number) => t.rows[r][col - SUMMARY_COL];
const rowOf = (t: SummaryTable, label: string, nth = 0) => t.rows.map((r, i) => [r[0]?.v, i] as const).filter(([v]) => v === label)[nth][1];
const dayRow = (t: SummaryTable, date: string) => t.rows.findIndex((r) => r[1]?.v === sheetSerial(date));
const G = SUMMARY_COL + 2;

/** สรุปที่สร้าง -> ช่องแบบที่อ่านกลับจากชีต (วันที่แสดงเป็น MM/DD) */
function asSheet(t: SummaryTable): SummaryCell[][] {
  return t.rows.map((row) => [
    ...Array<SummaryCell>(SUMMARY_COL).fill({ text: "", input: "", web: false }),
    ...row.map((c) => {
      const input = summaryInput(c).replace(/\*$/, "");
      const text = c?.s.nf?.type === "DATE" && typeof c.v === "number"
        ? new Date(Date.UTC(1899, 11, 30) + c.v * 86400_000).toISOString().slice(5, 10).replace("-", "/") : input;
      return { text, input, web: !!c?.web };
    }),
  ]);
}

describe("สรุปวันทำงานใต้ตารางห้องไลฟ์", () => {
  test("คิวดึก = เลิก 23:30 · key ไม่สนคำว่า Mc / ช่องว่าง", () => {
    expect(isLateEnd("23:30:00")).toBe(true);
    expect(isLateEnd("01:30:00")).toBe(false);
    expect(personKey("Mc ปิ่น")).toBe(personKey("ปิ่น"));
    expect(personKey("Admin เสริม")).toBe(EXTRA_KEY);
  });

  test("วันหยุดประจำเดือน = คู่วันติดกันที่ off บ่อยสุด (ข้ามสัปดาห์ได้) · ไม่มีคู่ = ว่าง", () => {
    expect(usualDaysOff(["2026-12-04", "2026-12-05", "2026-12-10", "2026-12-11", "2026-12-18", "2026-12-19"])).toBe("Fri,Sat");
    expect(usualDaysOff(["2026-12-06", "2026-12-07", "2026-12-13", "2026-12-14", "2026-12-15"])).toBe("Sun,Mon");
    expect(usualDaysOff(["2026-12-01", "2026-12-03"])).toBe("");
  });

  test("บล็อก จ.–อา.: ธ.ค. 2569 = 5 บล็อก (บล็อกแรก อ.–อา. 6 วัน · บล็อกท้าย จ.–พฤ. 4 วัน) · หัว = ชื่อ + Adminเสริม", () => {
    const t = buildSummary("2026-12", people, [], none, 281);
    const heads = t.rows.map((r, i) => [r[1]?.v, i] as const).filter(([v]) => v === "Date").map(([, i]) => i);
    expect(heads.length).toBe(5);
    expect(t.rows[heads[0]].slice(2).map((c) => c?.v)).toEqual(["แพรวา", "เตย", "ปิ่น", "Adminเสริม"]);
    expect(t.rows[heads[0] + 1][0]?.v).toBe("อังคาร");
    expect(dayRow(t, "2026-12-06") - dayRow(t, "2026-12-01")).toBe(5);
    expect(t.rows[dayRow(t, "2026-12-31")][0]?.v).toBe("พฤ");
    expect(t.rows[0].every((c) => c === null)).toBe(true); // แถวว่างคั่นจากตาราง
    expect(t.rows[t.rows.length - 1][0]?.v).toBe("Slot Live ดึก ประจำเดือน");
    expect(t.width).toBe(6);
  });

  test("ช่องวัน: ข้อความของทีมชนะ · มีคิว = จำนวนคิว (ของเว็บ) · ไม่มีคิว = ตัวเลขที่ทีมพิมพ์ไว้ · ชั่วโมง = เวลาคิวจริง", () => {
    const prev: SummaryPrev = {
      ...none,
      team: new Map([
        [personKey("แพรวา"), new Map([["2026-12-01", "off"], ["2026-12-02", "3"]])],
        [personKey("เตย"), new Map([["2026-12-01", "5"]])],
      ]),
    };
    const slots = [
      sl(personKey("แพรวา"), "2026-12-01"), // มีคิวแต่ทีมพิมพ์ off = off
      sl(personKey("เตย"), "2026-12-01", 2, true), sl(personKey("เตย"), "2026-12-01", 1.5),
      sl(personKey("ปิ่น"), "2026-12-03", 2, true), sl(EXTRA_KEY, "2026-12-03"), sl(EXTRA_KEY, "2026-12-03"),
      sl(personKey("ภู"), "2026-12-03"), // ไม่ใช่คอลัมน์ไหน = ไม่นับ
      sl(personKey("เตย"), "2026-11-30"), // เดือนอื่น
    ];
    const t = buildSummary("2026-12", people, slots, prev, 281);
    const d1 = dayRow(t, "2026-12-01"), d2 = dayRow(t, "2026-12-02"), d3 = dayRow(t, "2026-12-03");
    expect(cell(t, d1, G)).toMatchObject({ v: "off" });
    expect(cell(t, d1, G)?.web).toBeUndefined();
    expect(cell(t, d1, G + 1)).toMatchObject({ v: 2, web: true }); // ตัวเลขของทีม 5 แต่เว็บมี 2 คิว = 2
    expect(cell(t, d2, G)).toMatchObject({ v: 3 }); // ทีมพิมพ์ล่วงหน้า ยังไม่มีคิว = คงไว้
    expect(cell(t, d2, G)?.web).toBeUndefined();
    expect(cell(t, d3, G + 2)).toMatchObject({ v: 1, web: true });
    expect(cell(t, d3, G + 3)).toMatchObject({ v: 2, web: true }); // Adminเสริม
    const hr = rowOf(t, "total / Hr");
    // ชั่วโมง = คิวจริงในเว็บ (แพรวาพิมพ์ off แต่มีคิว 2 ชม. = เห็นว่าไม่ตรงกัน)
    expect([cell(t, hr, G)?.v, cell(t, hr, G + 1)?.v, cell(t, hr, G + 2)?.v, cell(t, hr, G + 3)?.v]).toEqual([2, 3.5, 2, 4]);
    const late = rowOf(t, "Slot Live ดึก ประจำเดือน");
    expect([cell(t, late, G)?.v, cell(t, late, G + 1)?.v, cell(t, late, G + 2)?.v, cell(t, late, G + 3)?.v]).toEqual(["", "1", "3", undefined]);
  });

  test("สูตรอ้างแถวจริงในชีต · รวมเดือนรวมทุกสัปดาห์ · HOLIDAY / ลา นับทั้งเดือน", () => {
    const t = buildSummary("2026-12", people, [], none, 281);
    const abs = (r: number) => 281 + r + 1;
    const a = dayRow(t, "2026-12-01"), b = dayRow(t, "2026-12-06");
    expect(cell(t, rowOf(t, "total/slot"), G)?.f).toBe(`=SUM(G${abs(a)}:G${abs(b)})`);
    expect(cell(t, rowOf(t, "total day off/Wekk"), G + 1)?.f).toBe(`=ARRAYFORMULA(SUM(COUNTIF(H${abs(a)}:H${abs(b)}, {"off", "Holiday", "Sick leave","Business leave","AL"})))`);
    const weeks = t.rows.map((r, i) => [r[0]?.v, i] as const).filter(([v]) => v === "total/slot").map(([, i]) => i);
    expect(weeks.length).toBe(6); // 5 สัปดาห์ + รวมเดือน
    expect(cell(t, weeks[5], G)?.f).toBe(`=SUM(${weeks.slice(0, 5).map((r) => `G${abs(r)}`).join(",")})`);
    const last = dayRow(t, "2026-12-31");
    expect(cell(t, rowOf(t, "HOLIDAY"), G)?.f).toBe(`=COUNTIF(G${abs(a)}:G${abs(last)},"*holiday*")`);
    expect(cell(t, rowOf(t, "HOLIDAY"), G + 3)?.f).toBeUndefined(); // Adminเสริม ว่าง
    // ช่องชื่อแถวรวม E:F
    expect(t.merges).toContainEqual({ r0: rowOf(t, "HOLIDAY"), r1: rowOf(t, "HOLIDAY") + 1, c0: SUMMARY_COL, c1: SUMMARY_COL + 2 });
    // ยังไม่มีปฏิทินวันหยุดบริษัทของปี 2026 = ไม่มีแถวเหลือ HOLIDAY
    expect(t.rows.some((r) => String(r[0]?.v ?? "").startsWith("เหลือ HOLIDAY"))).toBe(false);
  });

  test("เหลือ HOLIDAY = วันหยุดบริษัทของเดือน − Holiday ที่พิมพ์ (ติดลบสีแดง) · ต่อจากแถว HOLIDAY", () => {
    const t = buildSummary("2027-01", people, [], none, 281);
    const abs = (r: number) => 281 + r + 1;
    const left = rowOf(t, "เหลือ HOLIDAY (ได้ 2 วัน)");
    expect(left).toBe(rowOf(t, "HOLIDAY") + 1);
    expect(cell(t, left, G + 1)?.f).toBe(`=2-COUNTIF(H${abs(dayRow(t, "2027-01-01"))}:H${abs(dayRow(t, "2027-01-31"))},"*holiday*")`);
    expect(cell(t, left, G + 1)?.s.nf).toEqual({ type: "NUMBER", pattern: "0;[Red]-0" });
    expect(cell(t, left, G + 3)?.f).toBeUndefined(); // Adminเสริม ว่าง
    // เดือนที่ไม่มีวันหยุดบริษัท (มี.ค. 2027) = ได้ 0 วัน
    const mar = buildSummary("2027-03", people, [], none, 281);
    expect(cell(mar, rowOf(mar, "เหลือ HOLIDAY (ได้ 0 วัน)"), G)?.f).toStartWith("=0-COUNTIF(");
  });

  test("อ่านสรุปของทีม: ลำดับคอลัมน์ · ข้อความ / ตัวเลขที่ทีมพิมพ์ · ตัวเลขของเว็บไม่เก็บ · วันหยุดที่ยกมา · ขอบล่าง", () => {
    const c = (text: string, web = false, input = text): SummaryCell => ({ text, input, web });
    const row = (...xs: SummaryCell[]) => [c(""), c(""), c(""), c(""), ...xs];
    const cells = [
      [],
      row(c(""), c("Date"), c("เตย"), c("Mc ปิ่น"), c("Adminเสริม")),
      row(c("อังคาร"), c("12/01", false, "46357"), c("off"), c("2", true), c("6", true)),
      row(c("พุธ"), c("12/02", false, "46358"), c("3"), c("Holiday"), c("")),
      [],
      row(c("total/slot"), c(""), c("3", false, "=SUM(G3:G4)")),
      [],
      row(c("วันหยุดที่ยกมา"), c(""), c("2"), c("1", false, "=1")),
      row(c("Slot Live ดึก ประจำเดือน"), c(""), c("1")),
      [],
      row(c("ของทีมใต้สรุป")),
    ];
    const prev = parseSummary(cells, "2026-12");
    expect(prev.order).toEqual([{ key: personKey("เตย"), name: "เตย" }, { key: personKey("ปิ่น"), name: "Mc ปิ่น" }]);
    expect([...prev.team.get(personKey("เตย"))!]).toEqual([["2026-12-01", "off"], ["2026-12-02", "3"]]);
    expect([...prev.team.get(personKey("ปิ่น"))!]).toEqual([["2026-12-02", "Holiday"]]);
    expect(prev.team.has(EXTRA_KEY)).toBe(false);
    expect(prev.carry.get(personKey("เตย"))).toEqual(["2", ""]);
    expect(prev.carry.get(personKey("ปิ่น"))).toEqual(["=1", ""]);
    expect(prev.extent).toBe(9);
  });

  test("ลำดับคอลัมน์เดิมก่อน คนใหม่ต่อท้าย · คนที่ไม่ใช่พนักงานประจำแล้ว: มีข้อความของทีม = คงคอลัมน์ · ไม่มี = ตัดออก", () => {
    const prev: SummaryPrev = {
      ...none,
      order: [{ key: personKey("เตย"), name: "เตย" }, { key: personKey("ออกแล้ว"), name: "ออกแล้ว" }, { key: personKey("ไม่มีอะไร"), name: "ไม่มีอะไร" }],
      team: new Map([[personKey("ออกแล้ว"), new Map([["2026-12-01", "AL"]])]]),
    };
    const t = buildSummary("2026-12", people, [], prev, 0);
    expect(t.rows[1].slice(2).map((x) => x?.v)).toEqual(["เตย", "ออกแล้ว", "แพรวา", "ปิ่น", "Adminเสริม"]);
    expect(cell(t, dayRow(t, "2026-12-01"), G + 1)?.v).toBe("AL");
  });

  test("เขียนแล้วอ่านกลับ = สร้างได้เหมือนเดิม (รอบถัดไปไม่ต้องเขียนซ้ำ) · คิวถูกยกเลิก = ตัวเลขของเว็บหายไป", () => {
    const prev: SummaryPrev = {
      ...none,
      team: new Map([[personKey("แพรวา"), new Map([["2026-12-04", "off"], ["2026-12-05", "off"], ["2026-12-09", "2"]])]]),
      carry: new Map([[personKey("เตย"), ["3", "1"]]]),
    };
    const slots = [sl(personKey("แพรวา"), "2026-12-01"), sl(personKey("เตย"), "2026-12-02", 2, true), sl(EXTRA_KEY, "2026-12-03")];
    const first = buildSummary("2026-12", people, slots, prev, 281);
    const sig = (t: SummaryTable) => summarySig(t.rows.map((r) => r.map(summaryInput)));
    const again = parseSummary(asSheet(first), "2026-12");
    expect(again.extent).toBe(first.rows.length);
    expect(sig(buildSummary("2026-12", people, slots, again, 281))).toEqual(sig(first));
    // วันหยุดประจำเดือนของแพรวา
    expect(cell(first, rowOf(first, "วันหยุดประจำเดือน"), G)?.v).toBe("Fri,Sat");
    expect(cell(first, rowOf(first, "วันหยุดที่ยกมา"), G + 1)?.v).toBe(3);
    // คิว 1 ธ.ค. ของแพรวาถูกยกเลิก = ช่องว่าง (ตัวเลขเดิมเป็นของเว็บ) · 9 ธ.ค. ที่ทีมพิมพ์ = ยังอยู่
    const later = buildSummary("2026-12", people, slots.slice(1), again, 281);
    expect(cell(later, dayRow(later, "2026-12-01"), G)?.v).toBeUndefined();
    expect(cell(later, dayRow(later, "2026-12-09"), G)?.v).toBe(2);
  });
});

describe("กฎสีหยุด / ลา", () => {
  const rule = (text: string, ...tops: number[]) => ({
    ranges: tops.map((r) => ({ startRowIndex: r, endRowIndex: r + 5 })), booleanRule: { condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: text }] } },
  });
  test("อยู่ในสรุปอย่างเดียว = ไม่ต้องตั้งใหม่ · ล้ำขึ้นไปในตาราง = ต้องตั้งใหม่", () => {
    expect(offRules([rule("AL", 374), rule("off", 374)], 374, 447)).toEqual({ drifted: false, remove: [0, 1] });
    // เคสจริง ม.ค. 2027: ตารางเพิ่มจาก 281 เป็น 374 แถว กฎเริ่มที่แถว 281 (หลายช่วงเพราะช่องรวม)
    expect(offRules([rule("AL", 281, 290, 365), rule("off", 281, 365)], 374, 447)).toEqual({ drifted: true, remove: [0, 1] });
  });
  test("กฎของทีมในตาราง / ใต้สรุป ไม่แตะ · กฎอื่นที่อยู่ในสรุป = ลบตามเดิม", () => {
    const blank = { ranges: [{ startRowIndex: 177, endRowIndex: 178 }], booleanRule: { condition: { type: "NOT_BLANK" } } };
    const inside = { ranges: [{ startRowIndex: 400, endRowIndex: 401 }], booleanRule: { condition: { type: "NOT_BLANK" } } };
    expect(offRules([rule("AL", 281), blank, rule("ลา", 100), inside, rule("AL", 460)], 374, 447)).toEqual({ drifted: true, remove: [0, 3] });
  });
});
