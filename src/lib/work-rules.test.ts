import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RULE, assignWorkIssues, campaignDays, checkWork, cleanRule, leaveFromGrid, ruleOf, ruleText, workRange,
  type WorkPerson, type WorkSlot,
} from "@/lib/work-rules";

const admin = (id: number, rule: object | null = null): WorkPerson => ({ id, name: `A${id}`, role: "admin", rule: ruleOf("admin", rule) });
const mc = (id: number): WorkPerson => ({ id, name: `M${id}`, role: "mc", rule: ruleOf("mc", null) });
/** คิวของคนนี้: วันที่ (ของเดือน ธ.ค. 2026) -> จำนวน slot 2 ชม. */
const days = (pid: number, map: Record<number, number>, hours = 2): WorkSlot[] =>
  Object.entries(map).flatMap(([d, n]) => Array.from({ length: n }, () => ({ pid, date: `2026-12-${String(d).padStart(2, "0")}`, hours })));
const DEC = ["2026-12"];
const run = (people: WorkPerson[], slots: WorkSlot[], extra: Partial<Parameters<typeof checkWork>[0]> = {}) =>
  checkWork({ people, slots, months: DEC, campaign: new Map(), range: workRange(DEC), ...extra });
const kinds = (r: ReturnType<typeof run>) => r.issues.map((x) => `${x.kind}:${x.from}`);

describe("เกณฑ์ต่อคน", () => {
  test("ค่าตั้งต้น + ช่องที่ตั้งไว้ทับ · ว่าง / 0 = ไม่จำกัด", () => {
    expect(ruleOf("mc", null)).toEqual(DEFAULT_RULE.mc);
    expect(ruleOf("admin", { dayHours: 4, daySlots: 2, monthHours: 80 })).toMatchObject({ dayHours: 4, daySlots: 2, monthHours: 80, weekDays: 5, restTogether: true });
    expect(ruleOf("admin", { weekDays: "", monthSlots: "60" })).toMatchObject({ weekDays: null, monthSlots: 60 });
    expect(cleanRule({ dayHours: 30 })).toEqual({ error: "ชั่วโมงต่อวัน ไม่เกิน: ใส่ตัวเลข 1–24 (ว่าง = ไม่จำกัด)" });
    expect(cleanRule([1])).toEqual({ error: "รูปแบบเกณฑ์ไม่ถูกต้อง" });
    // ค่าเสียในฐานข้อมูล = ใช้ค่าตั้งต้น ไม่ล้ม
    expect(ruleOf("admin", "x")).toEqual(DEFAULT_RULE.admin);
  });
  test("ข้อความสรุปเกณฑ์", () => {
    expect(ruleText(DEFAULT_RULE.mc)).toBe("≤ 6 ชม./วัน · 120 ชม./เดือน");
    expect(ruleText(ruleOf("admin", { dayHours: 4, daySlots: 2, monthHours: 80 }))).toBe("≤ 4 ชม. · 2 slot/วัน · ≤ 80 ชม./เดือน · ทำ ≤ 5 วัน/สัปดาห์ (แคมเปญ 6) · หยุดติดกัน");
  });
});

describe("ตรวจตารางคิว", () => {
  test("เกินชั่วโมง / slot ต่อวัน", () => {
    const r = run([admin(1, { dayHours: 4, daySlots: 2 })], days(1, { 2: 3, 3: 2 }));
    expect(r.issues.filter((x) => x.kind === "day").map((x) => x.text)).toEqual(["พ. 2 ธ.ค. 6 ชม. 3 slot (เกิน 4 ชม. / 2 slot/วัน)"]);
  });

  test("เกินต่อเดือน: ชั่วโมง (เพดาน) / slot", () => {
    // 21 วัน x 2 slot x 2 ชม. = 84 ชม. 42 slot
    const work = Object.fromEntries([1, 2, 3, 4, 5, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 21, 22, 23, 24, 25, 28].map((d) => [d, 2]));
    const r = run([admin(1, { monthHours: 80, monthSlots: 40 })], days(1, work));
    const over = r.issues.find((x) => x.kind === "month_over")!;
    expect(over.text).toBe("ธ.ค. 84 ชม. (เกิน 80 ชม.) · 42 slot (เกิน 40 slot)");
    expect(r.issues.some((x) => x.kind === "month_under")).toBe(false); // เพดาน ไม่ใช่เป้า
  });

  test("Mc ประจำ: ขาดเป้า 120 ชม. · ลาป่วยลดเป้า · ยังไม่มีคิวเลย = ไม่เตือน", () => {
    // 19 วัน x 6 ชม. = 114 ชม.
    const work = Object.fromEntries([2, 3, 7, 8, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21, 25, 26, 27, 28, 29].map((d) => [d, 1]));
    const slots = days(1, work, 6);
    const under = run([mc(1)], slots).issues.find((x) => x.kind === "month_under")!;
    expect(under.text).toBe("ธ.ค. จัดไว้ 114 ชม. ขาดอีก 6 ชม. (เป้า 120 ชม.)");
    const sick = run([mc(1)], slots, { leave: new Map([[1, new Map([["2026-12-04", "Sick leave"], ["2026-12-05", "off"]])]]) });
    expect(sick.issues.some((x) => x.kind === "month_under")).toBe(false);
    expect(sick.usage.get(1)![0]).toMatchObject({ hours: 114, sick: 1, target: 114, days: 19 });
    expect(run([mc(1)], []).issues).toEqual([]);
    // เกินเป้า
    const more = run([mc(1)], [...slots, ...days(1, { 4: 1, 5: 1 }, 6)]);
    expect(more.issues.map((x) => x.text)).toEqual(["ธ.ค. 126 ชม. (เกิน 120 ชม.)"]);
  });

  test("Admin: ทำ 6 วันในสัปดาห์ปกติ = เตือน · สัปดาห์ที่มีวันแคมเปญ = ได้ · 7 วัน = เตือนเสมอ", () => {
    // 7–13 ธ.ค. ทำ อ.–อา. (6 วัน) หยุด จ. 7 + อา. 6 (ติดกัน)
    const six = days(1, { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1 });
    expect(kinds(run([admin(1)], six))).toContain("week_days:2026-12-07");
    const camp = new Map([["2026-12-12", "12.12"]]);
    expect(kinds(run([admin(1)], six, { campaign: camp }))).not.toContain("week_days:2026-12-07");
    const seven = days(1, { 7: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 13: 1 });
    expect(run([admin(1)], seven, { campaign: camp }).issues.find((x) => x.kind === "week_days")!.text)
      .toBe("7–13 ธ.ค. ทำ 7 วัน (เกิน 6 วัน/สัปดาห์ แม้มีวันแคมเปญ 12.12)");
  });

  test("Admin: วันหยุดไม่ติดกัน · หยุด อา. + จ. ถัดไป = ติดกัน (ข้ามสัปดาห์) · หยุดเกิน 2 วันที่มีคู่ติดกัน = ได้", () => {
    // 7–13 ธ.ค. หยุด จ. 7 + พ. 9 (ทำ อา. 6 และ จ. 14 ด้วย)
    const split = days(1, { 6: 1, 8: 1, 10: 1, 11: 1, 12: 1, 13: 1, 14: 1 });
    const r = run([admin(1)], split);
    expect(r.issues.find((x) => x.kind === "rest_split" && x.from === "2026-12-07")!.text).toBe("7–13 ธ.ค. วันหยุดไม่ติดกัน (หยุด จ. 7, พ. 9)");
    // หยุด จ. ทุกสัปดาห์ + อา. ทุกสัปดาห์ (เตยในข้อมูลจริง พ.ย.) = อา.–จ. ติดกัน
    const sunMon = days(1, { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 8: 1, 9: 1, 10: 1, 11: 1, 12: 1, 15: 1, 16: 1, 17: 1, 18: 1, 19: 1 });
    expect(run([admin(1)], sunMon).issues.filter((x) => x.kind === "rest_split" && x.from <= "2026-12-14")).toEqual([]);
    // หยุด จ. + พฤ. + ศ. (พฤ.–ศ. ติดกัน)
    expect(kinds(run([admin(1)], days(1, { 6: 1, 8: 1, 9: 1, 12: 1, 13: 1, 14: 1 })))).not.toContain("rest_split:2026-12-07");
    // สัปดาห์ที่ยังไม่ได้จัดคิวเลย = ไม่เตือน
    expect(run([admin(1)], []).issues).toEqual([]);
  });

  test("ใส่คนในคิวใหม่: บอกเฉพาะเรื่องที่เกิดใหม่ / แย่ลง ของวัน สัปดาห์ เดือนนั้น", () => {
    const base = { people: [admin(1, { dayHours: 4 })], months: DEC, campaign: new Map<string, string>(), range: workRange(DEC) };
    const slots = days(1, { 6: 1, 7: 1, 8: 1, 9: 1, 10: 1, 11: 2 });
    // เพิ่มวัน ส. 12 = ทำ 6 วัน (7–13) · วันที่ 11 เกินอยู่แล้ว (ไม่เกี่ยวกับวันที่ 12) ไม่บอก
    expect(assignWorkIssues({ ...base, slots }, { pid: 1, date: "2026-12-12", hours: 2 }).map((x) => x.kind)).toEqual(["week_days"]);
    // เพิ่มวันที่ 11 อีก slot = ชั่วโมงวันนั้นเพิ่ม (ข้อความเปลี่ยน) → บอก
    expect(assignWorkIssues({ ...base, slots }, { pid: 1, date: "2026-12-11", hours: 2 }).map((x) => x.text)).toEqual(["ศ. 11 ธ.ค. 6 ชม. 3 slot (เกิน 4 ชม./วัน)"]);
  });
});

describe("วันแคมเปญ / วันลา", () => {
  test("วันแคมเปญจากป้ายวัน + ชื่อแคมเปญใน slot (เฉพาะ D-Day / PayDay)", () => {
    const c = campaignDays(
      [{ day: "2026-11-25", kind: "payday", label: "PayDay Campaign" }, { day: "2026-11-24", kind: "bau", label: "" }],
      [{ date: "2026-12-12", campaign: "12.12" }, { date: "2026-12-17", campaign: "Brand Prime Day" }, { date: "2026-12-18", campaign: "Ceo Live Phone in" }, { date: "2026-12-26", campaign: "Pay Day" }],
    );
    expect([...c]).toEqual([["2026-11-25", "PayDay Campaign"], ["2026-12-12", "12.12"], ["2026-12-26", "Pay Day"]]);
  });

  test("อ่านช่องลาจากสรุปวันหยุดใต้ตาราง (ข้ามตัวเลข / คอลัมน์ Adminเสริม / วันของเดือนอื่น)", () => {
    const grid = [
      [],
      ["", "Date", "แพรวา", "เตย", "ปิ่น", "Adminเสริม"],
      ["", "11/30", "3", "off", "", ""],
      ["", "12/01", "off", "2", "Sick leave", "AL"],
      ["", "12/02", "2", "Holiday", "3", ""],
      ["", "Total", "5", "2", "3", ""],
      ["", "Date", "แพรวา", "Mc ปิ่น"],
      ["", "12/07", "AL", "off"],
    ];
    const leave = leaveFromGrid(grid, "2026-12");
    expect(Object.fromEntries([...leave].map(([k, m]) => [k, Object.fromEntries(m)]))).toEqual({
      "แพรวา": { "2026-12-01": "off", "2026-12-07": "AL" },
      "เตย": { "2026-12-02": "Holiday" },
      "ปิ่น": { "2026-12-01": "Sick leave", "2026-12-07": "off" },
    });
  });
});
