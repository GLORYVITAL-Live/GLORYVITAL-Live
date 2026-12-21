import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RULE, UNDER_KINDS, assignWorkIssues, campaignDays, campaignWeekLimit, campaignWeeks, checkWork, cleanRule, companyText, cutText, holidayDoneText,
  isCustomRule, isLateEnd, lateDoneText, lateTarget, lateTargetText, leaveFromGrid, NO_QUEUE, offSummary, ruleOf, ruleText, withLateMonth, workHealth, workRange,
  type WorkPerson, type WorkSlot,
} from "@/lib/work-rules";
import { companyHolidays } from "@/lib/holidays";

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
    expect(ruleText(ruleOf("admin", { dayHours: 4, daySlots: 2, monthHours: 80 })))
      .toBe("≤ 4 ชม. · 2 slot/วัน · ≤ 80 ชม./เดือน · ทำ ≤ 5 วัน/สัปดาห์ (ช่วงแคมเปญ D-Day / PayDay 6 วัน) · หยุดติดกัน · เลิกดึก 23:30 2 วัน/เดือน");
    // ปกติกับช่วงแคมเปญเท่ากัน = ไม่ต้องบอกแยก · เลิกดึกว่าง = ไม่มีเกณฑ์นี้
    expect(ruleText(ruleOf("admin", { weekDays: 6, campaignWeekDays: 6, restTogether: false, lateDays: "" }))).toBe("≤ 6 ชม./วัน · ทำ ≤ 6 วัน/สัปดาห์");
    // ตั้งจำนวนวันเลิกดึกต่อคนได้ (เคสบายเคส)
    expect(ruleOf("admin", { lateDays: 3 }).lateDays).toBe(3);
    expect(DEFAULT_RULE.mc.lateDays).toBeNull();
    expect(campaignWeekLimit(DEFAULT_RULE.admin)).toBe(6);
    expect(campaignWeekLimit(DEFAULT_RULE.mc)).toBeNull();
  });
  test("สัปดาห์ช่วงแคมเปญของเดือน (จันทร์–อาทิตย์ · สัปดาห์คาบเดือนนับด้วย)", () => {
    const camp = [
      { date: "2026-12-12", name: "12.12" }, { date: "2026-12-25", name: "PayDay" }, { date: "2026-12-26", name: "PayDay" },
      { date: "2026-11-30", name: "PayDay" }, { date: "2026-11-11", name: "11.11" },
    ];
    expect(campaignWeeks(camp, "2026-12")).toEqual([
      { from: "2026-11-30", to: "2026-12-06", text: "30 พ.ย.–6 ธ.ค.", names: ["PayDay"] },
      { from: "2026-12-07", to: "2026-12-13", text: "7–13 ธ.ค.", names: ["12.12"] },
      { from: "2026-12-21", to: "2026-12-27", text: "21–27 ธ.ค.", names: ["PayDay"] },
    ]);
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

  test("Admin: เลิกดึก (คิวจบ 23:30) 2 วัน/เดือน · ขาด / เกิน = เตือน · ครบพอดี = ไม่มีเรื่อง · ยังไม่มีคิว = ไม่เตือน", () => {
    const late = (d: number): WorkSlot => ({ pid: 1, date: `2026-12-${String(d).padStart(2, "0")}`, hours: 2, late: true });
    const base = days(1, { 1: 1, 2: 1, 3: 1, 8: 1, 9: 1 });
    // วันเดียวมีคิวจบ 23:30 สองคิว (สองห้อง) = 1 วัน
    const one = run([admin(1)], [...base, late(5), late(5)]);
    expect(one.issues.filter((x) => x.kind === "late_under").map((x) => x.text))
      .toEqual(["ธ.ค. จัดเลิกดึก (คิวจบ 23:30) ไว้ 1 จาก 2 วัน ขาดอีก 1 วัน (มีแล้ว 5 ธ.ค.)"]);
    expect(run([admin(1)], base).issues.find((x) => x.kind === "late_under")!.text).toBe("ธ.ค. จัดเลิกดึก (คิวจบ 23:30) ไว้ 0 จาก 2 วัน ขาดอีก 2 วัน");
    const two = run([admin(1)], [...base, late(12), late(5)]);
    expect(two.issues.filter((x) => x.kind.startsWith("late_"))).toEqual([]);
    expect(two.usage.get(1)![0]).toMatchObject({ lateDates: ["2026-12-05", "2026-12-12"], lateTarget: 2 });
    expect(lateDoneText(ruleOf("admin", null), "2026-12", ["2026-12-05", "2026-12-12"])).toBe("ธ.ค. เลิกดึก (คิวจบ 23:30) ครบ 2 วันแล้ว: 5, 12 ธ.ค.");
    // เกิน = เตือน (นับเป็นเกินเกณฑ์)
    const three = run([admin(1)], [...base, late(26), late(5), late(12)]);
    expect(three.issues.find((x) => x.kind === "late_over")!.text).toBe("ธ.ค. จัดเลิกดึก (คิวจบ 23:30) ไว้ 3 วัน เกินเกณฑ์ 2 วัน: 5, 12, 26 ธ.ค.");
    // ไม่ตั้ง = ไม่ตรวจ · Mc ไม่มีเกณฑ์นี้
    expect(kinds(run([admin(1, { lateDays: null })], base))).not.toContain("late_under:2026-12-01");
    expect(run([mc(1)], base).issues.some((x) => x.kind.startsWith("late_"))).toBe(false);
    // ใส่คิวเพิ่มไม่ทำให้ "ขาด" → ไม่บอกตอนจอง · จองคิวเลิกดึกเกิน = บอก
    const input = { people: [admin(1)], slots: [late(5), late(12)], months: DEC, campaign: new Map<string, string>(), range: workRange(DEC) };
    expect(assignWorkIssues({ ...input, slots: [] }, { pid: 1, date: "2026-12-02", hours: 2 })).toEqual([]);
    expect(assignWorkIssues(input, late(19)).map((x) => x.kind)).toEqual(["late_over"]);
  });

  test("เลิกดึกเคสบายเคส: ปรับเฉพาะเดือนนั้น (เพิ่ม / ลด) · เดือนอื่นใช้ปกติ", () => {
    const late = (d: number): WorkSlot => ({ pid: 1, date: `2026-12-${String(d).padStart(2, "0")}`, hours: 2, late: true });
    const slots = [...days(1, { 1: 1, 2: 1 }), late(5), late(12), late(26)];
    const rule = { lateExtra: { "2026-12": 1 } };
    const r = run([admin(1, rule)], slots);
    expect(r.issues.filter((x) => x.kind.startsWith("late_"))).toEqual([]);
    expect(r.usage.get(1)![0].lateTarget).toBe(3);
    expect(lateTargetText(ruleOf("admin", rule), "2026-12")).toBe("3 วัน (ปกติ 2 + เพิ่มเดือนนี้ 1)");
    expect(lateTargetText(ruleOf("admin", rule), "2027-01")).toBe("2 วัน");
    expect(lateTarget(ruleOf("admin", { lateExtra: { "2026-12": -2 } }), "2026-12")).toBe(0);
    // เก็บลงฐานข้อมูล: เพิ่ม / กลับเป็นปกติ / ล้างเดือนเก่า · ไม่ทับช่องอื่นที่ตั้งไว้
    const raw = { dayHours: 4, lateExtra: { "2026-08": 1 } };
    const cur = ruleOf("admin", raw);
    expect(withLateMonth(raw, cur, "2026-12", 3, "2026-10")).toEqual({ dayHours: 4, lateExtra: { "2026-12": 1 } });
    expect(withLateMonth(raw, cur, "2026-12", 2, "2026-10")).toEqual({ dayHours: 4, lateExtra: {} });
    expect(withLateMonth(null, ruleOf("admin", null), "2026-12", 1, "2026-10")).toEqual({ lateExtra: { "2026-12": -1 } });
    expect(withLateMonth(null, ruleOf("admin", null), "2026-12", null, "2026-10")).toBeNull();
    // ปรับแค่วันเลิกดึกรายเดือน = ยังนับว่าใช้ค่าตั้งต้น
    expect(isCustomRule({ lateExtra: { "2026-12": 1 } })).toBe(false);
    expect(isCustomRule(raw)).toBe(true);
    expect(cleanRule({ lateExtra: { "12/2026": 1 } })).toEqual({ error: "วันเลิกดึกรายเดือนไม่ถูกต้อง" });
  });

  test("Holiday: ได้เท่าวันหยุดบริษัทของเดือน · ขาด / เกิน = เตือน · ครบ = ไม่มีเรื่อง · ยังไม่มีคิว / ไม่มีปฏิทิน = ไม่ตรวจ", () => {
    const JAN = ["2027-01"];
    const company = companyHolidays("2027-01")!;
    const slots: WorkSlot[] = [{ pid: 1, date: "2027-01-05", hours: 2 }];
    const go = (leave: Record<string, string>, opt: { people?: WorkPerson[]; slots?: WorkSlot[]; months?: string[]; holidays?: boolean } = {}) => {
      const months = opt.months ?? JAN;
      return checkWork({
        people: opt.people ?? [admin(1)], slots: opt.slots ?? slots, months, campaign: new Map(), range: workRange(months),
        leave: new Map([[1, new Map(Object.entries(leave))]]),
        holidays: opt.holidays === false ? undefined : new Map(months.map((m) => [m, companyHolidays(m)!])),
      });
    };
    const hol = (r: ReturnType<typeof go>) => r.issues.filter((x) => x.kind.startsWith("holiday_")).map((x) => x.text);
    expect(hol(go({}))).toEqual(["ม.ค. จัด Holiday ไว้ 0 จาก 2 วัน ขาดอีก 2 วัน (วันหยุดบริษัท 1, 4 ม.ค.)"]);
    // off / AL ไม่ใช่ Holiday
    expect(hol(go({ "2027-01-12": "Holiday", "2027-01-13": "off", "2027-01-14": "AL" })))
      .toEqual(["ม.ค. จัด Holiday ไว้ 1 จาก 2 วัน ขาดอีก 1 วัน (วันหยุดบริษัท 1, 4 ม.ค. · จัดแล้ว 12 ม.ค.)"]);
    // ครบ (ไม่ต้องตรงวันหยุดบริษัท · ตัวพิมพ์ไม่สำคัญ)
    const two = go({ "2027-01-19": "holiday ", "2027-01-12": "Holiday" });
    expect(hol(two)).toEqual([]);
    expect(two.usage.get(1)![0]).toMatchObject({ holidayDates: ["2027-01-12", "2027-01-19"], holidayTarget: 2 });
    expect(holidayDoneText("2027-01", ["2027-01-12", "2027-01-19"], company)).toBe("ม.ค. จัด Holiday ครบ 2 วันแล้ว: 12, 19 ม.ค. (วันหยุดบริษัท 1, 4 ม.ค.)");
    // เกิน
    expect(hol(go({ "2027-01-12": "Holiday", "2027-01-19": "Holiday", "2027-01-26": "Holiday" })))
      .toEqual(["ม.ค. จัด Holiday ไว้ 3 วัน: 12, 19, 26 ม.ค. เกินวันหยุดบริษัท 2 วัน (1, 4 ม.ค.)"]);
    expect(hol(go({ "2027-03-09": "Holiday" }, { months: ["2027-03"], slots: [{ pid: 1, date: "2027-03-02", hours: 2 }] })))
      .toEqual(["มี.ค. จัด Holiday ไว้ 1 วัน: 9 มี.ค. แต่เดือนนี้ไม่มีวันหยุดบริษัท"]);
    // Mc ประจำได้ด้วย · Holiday ลดเป้าชั่วโมงวันละ 6 ชม. แบบลาป่วย (นับไม่เกินวันหยุดบริษัท: เกิน 1 วันไม่ลดเพิ่ม)
    expect(go({}, { people: [mc(1)] }).issues.map((x) => x.kind)).toContain("holiday_under");
    const mcJan = go({ "2027-01-12": "Holiday", "2027-01-19": "Holiday", "2027-01-26": "Holiday", "2027-01-13": "Sick leave" }, { people: [mc(1)] });
    expect(mcJan.usage.get(1)![0].target).toBe(102);
    expect(mcJan.issues.find((x) => x.kind === "month_under")!.text).toBe("ม.ค. จัดไว้ 2 ชม. ขาดอีก 100 ชม. (เป้า 102 ชม. หักลาป่วย 1 วัน + Holiday 2 วันแล้ว)");
    expect(cutText({ sick: 0, holidayDates: ["2027-01-12"], holidayTarget: 2 })).toBe("หัก Holiday 1 วันแล้ว");
    // ยังไม่มีคิวในเดือน = ยังไม่ได้จัด ไม่เตือนขาด · ไม่มีปฏิทิน (ไม่ส่ง holidays) = ไม่ตรวจ
    expect(hol(go({}, { slots: [] }))).toEqual([]);
    const none = go({ "2027-01-12": "Holiday" }, { holidays: false });
    expect(hol(none)).toEqual([]);
    expect(none.usage.get(1)![0]).toMatchObject({ holidayDates: [], holidayTarget: null });
    // ใส่คิวเพิ่มไม่ทำให้ Holiday "ขาด" → ไม่บอกตอนจอง
    expect(UNDER_KINDS).toContain("holiday_under");
  });

  test("ปฏิทินวันหยุดบริษัท 2027: 16 วัน · ต่อเดือน · ปีที่ไม่มีปฏิทิน = null", () => {
    const months = Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}`);
    expect(months.map((m) => companyHolidays(m)!.length)).toEqual([2, 1, 0, 3, 2, 1, 2, 1, 0, 2, 0, 2]);
    expect(companyHolidays("2027-12")!.map((h) => h.date)).toEqual(["2027-12-06", "2027-12-31"]);
    expect(companyHolidays("2026-12")).toBeNull();
    expect(companyText([])).toBe("เดือนนี้ไม่มีวันหยุดบริษัท");
  });

  test("คิวจบ 23:30 ตามเวลาไทย", () => {
    expect(isLateEnd("2026-12-05T16:30:00+00:00")).toBe(true);
    expect(isLateEnd("2026-12-05T23:30:00+07:00")).toBe(true);
    expect(isLateEnd("2026-12-05T21:30:00+07:00")).toBe(false);
    expect(isLateEnd("2026-12-06T02:30:00+07:00")).toBe(false); // ไลฟ์ข้ามคืน จบตีสอง = ไม่ใช่ (แบบเดียวกับค่ารถ)
  });

  test("จองหลายคิวพร้อมกัน: รวมทุกคิวที่เลือกก่อนตรวจ", () => {
    const base = { people: [mc(1)], months: DEC, campaign: new Map<string, string>(), range: workRange(DEC) };
    const slots = days(1, { 2: 1 }, 4);
    // คิวละ 2 ชม. ทีละคิวไม่เกิน 6 ชม. แต่ 2 คิวในวันเดียวกัน = 8 ชม.
    const two = [{ pid: 1, date: "2026-12-02", hours: 2 }, { pid: 1, date: "2026-12-02", hours: 2 }];
    expect(assignWorkIssues({ ...base, slots }, two[0])).toEqual([]);
    expect(assignWorkIssues({ ...base, slots }, two).map((x) => x.text)).toEqual(["พ. 2 ธ.ค. 8 ชม. 3 slot (เกิน 6 ชม./วัน)"]);
  });
});

describe("เทียบเกณฑ์ของตัวเอง (การ์ดเกณฑ์การทำงานของฉัน)", () => {
  const month = (hours: number, slots: number, target: number | null = null, lateDates: string[] = [], lateTarget: number | null = null,
    holidayDates: string[] = [], holidayTarget: number | null = null) =>
    ({ month: "2026-12", hours, slots, days: 10, sick: 0, target, lateDates, lateTarget, holidayDates, holidayTarget });
  test("Holiday: แถบ ครบ / ยังไม่ครบ / เกิน · เกินไม่ใช่ทำงานหนักเกิน (ไม่เปลี่ยนระดับ) · เดือนไม่มีวันหยุดบริษัท = ไม่แสดง", () => {
    const rule = ruleOf("admin", { lateDays: null });
    expect(workHealth(rule, month(40, 20, null, [], null, ["2026-12-15"], 2), []).meters).toEqual([
      { key: "holiday", value: 1, limit: 2, target: true, state: "under", dates: ["2026-12-15"] },
    ]);
    expect(workHealth(rule, month(40, 20, null, [], null, ["2026-12-15", "2026-12-22"], 2), []).meters[0].state).toBe("done");
    const over = workHealth(rule, month(40, 20, null, [], null, ["2026-12-15", "2026-12-22", "2026-12-29"], 2), [{ kind: "holiday_over" }]);
    expect(over.meters[0].state).toBe("over");
    expect(over.level).toBe("ok");
    expect(workHealth(rule, month(40, 20, null, [], null, [], 0), []).meters).toEqual([]);
    expect(workHealth(rule, month(40, 20), []).meters).toEqual([]);
  });
  test("เลิกดึก: แถบ ครบ / ขาด / เกิน · ขาด ไม่มีผลกับระดับ · เกิน = เกินเกณฑ์", () => {
    const rule = ruleOf("admin", { monthHours: 80, lateDays: 2 });
    const under = workHealth(rule, month(40, 20, null, ["2026-12-05"], 2), [{ kind: "late_under" }]);
    expect(under.level).toBe("ok");
    expect(under.meters.find((m) => m.key === "late")).toMatchObject({ value: 1, limit: 2, state: "under", dates: ["2026-12-05"] });
    expect(workHealth(rule, month(40, 20, null, ["2026-12-05", "2026-12-12"], 2), []).meters.find((m) => m.key === "late")!.state).toBe("done");
    const over = workHealth(rule, month(40, 20, null, ["2026-12-05", "2026-12-12", "2026-12-26"], 2), [{ kind: "late_over" }]);
    expect(over.level).toBe("over");
    expect(over.meters.find((m) => m.key === "late")!.state).toBe("over");
    expect(workHealth(ruleOf("mc", null), month(40, 20, 120), []).meters.map((m) => m.key)).toEqual(["hours"]);
  });
  test("เพดานต่อเดือน: อยู่ในเกณฑ์ / ใกล้ถึง (≥ 90%) / เกิน", () => {
    const rule = ruleOf("admin", { monthHours: 80, monthSlots: 60, lateDays: null });
    expect(workHealth(rule, month(40, 20), [])).toMatchObject({ level: "ok" });
    const near = workHealth(rule, month(72, 20), []);
    expect(near.level).toBe("near");
    expect(near.meters.map((m) => m.state)).toEqual(["near", "ok"]);
    expect(workHealth(rule, month(70, 61), []).level).toBe("over");
  });
  test("เป้าชั่วโมง (Mc ประจำ): ยังไม่ถึงเป้า ≠ ปัญหา · เกินเป้าเต็ม = เกิน · มีเรื่องเกินต่อวัน = เกิน", () => {
    const rule = ruleOf("mc", null);
    expect(workHealth(rule, month(96, 30, 120), [])).toMatchObject({ level: "ok", meters: [{ key: "hours", state: "under", limit: 120, target: true }] });
    // ลาป่วย 1 วัน เป้าเหลือ 114 → ทำ 116 = ครบเป้า (ยังไม่เกิน 120)
    expect(workHealth(rule, month(116, 30, 114), []).meters[0].state).toBe("done");
    expect(workHealth(rule, month(126, 30, 120), []).level).toBe("over");
    expect(workHealth(rule, month(60, 20, 120), [{ kind: "day" }]).level).toBe("over");
    // ขาดเป้าอย่างเดียว ไม่นับว่าเกินเกณฑ์
    expect(workHealth(rule, month(60, 20, 120), [{ kind: "month_under" }]).level).toBe("ok");
    expect(workHealth(rule, null, []).meters).toEqual([]);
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

describe("สรุปวันหยุดของเดือน (ปฏิทินในเมนูเกณฑ์ทำงานของ HR)", () => {
  const day = (date: string) => ({ date, hours: 6, slots: 1, late: false });
  test("วันที่มีคิว = ทำงาน · ที่เหลือ = หยุด แยกตามข้อความ · ไม่ได้พิมพ์ = ไม่มีคิว ไว้ท้าย", () => {
    const work = {
      // คิวของสัปดาห์ก่อนวันที่ 1 (ปฏิทินเริ่มวันจันทร์) ไม่นับเป็นวันทำงานของเดือน
      days: [day("2026-11-30"), ...Array.from({ length: 20 }, (_, i) => day(`2026-12-${String(i + 2).padStart(2, "0")}`))],
      leave: [
        { date: "2026-12-01", text: "Sick leave" }, { date: "2026-12-22", text: "off" }, { date: "2026-12-23", text: " off " },
        { date: "2026-12-24", text: "off" }, { date: "2026-12-25", text: "Holiday" }, { date: "2026-12-31", text: "holiday" },
        // พิมพ์ลาไว้แต่มีคิว = นับเป็นวันทำงาน
        { date: "2026-12-05", text: "off" },
      ],
    };
    const s = offSummary(work, "2026-12");
    expect(s.work).toBe(20);
    expect(s.off).toBe(11);
    expect(s.kinds).toEqual([["off", 3], ["Holiday", 2], ["ลาป่วย", 1], [NO_QUEUE, 5]]);
  });
  test("เดือนที่ยังไม่มีอะไรเลย = หยุดทั้งเดือน (ไม่มีคิว)", () => {
    expect(offSummary({ days: [], leave: [] }, "2027-02")).toEqual({ work: 0, off: 28, kinds: [[NO_QUEUE, 28]] });
  });
});
