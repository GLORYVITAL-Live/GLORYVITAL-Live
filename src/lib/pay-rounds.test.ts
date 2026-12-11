// เทสเดือนที่เบิก 2 รอบ (bun test) — ชื่อและยอดเป็นตัวอย่างทั้งหมด
import { describe, expect, test } from "bun:test";
import { payOfItems } from "@/lib/owner-pay";
import { payOnText, payRounds, roundSummary, roundText } from "@/lib/pay-rounds";
import type { OwnerDetail, OwnerPerson } from "@/lib/types";

describe("รอบเบิก", () => {
  test("ธ.ค. 2026: 1–25 แล้ว 26–31 เงินออก 8 ม.ค. 2027 · เดือนอื่นเบิกรอบเดียว", () => {
    expect(payRounds("2026-12")).toEqual([
      { no: 1, from: "2026-12-01", to: "2026-12-25", payOn: null }, { no: 2, from: "2026-12-26", to: "2026-12-31", payOn: "2027-01-08" },
    ]);
    expect(payRounds("2026-12").map((r) => [roundText(r), payOnText(r)])).toEqual([["1–25 ธ.ค.", ""], ["26–31 ธ.ค.", "เงินออก 8 ม.ค."]]);
    expect([payRounds("2026-11"), payRounds("2027-01"), payRounds("2025-12")]).toEqual([[], [], []]);
  });
});

describe("สรุปเฉพาะรอบ", () => {
  const person = (name: string, x: Partial<OwnerPerson> = {}): OwnerPerson => ({ name, slots: 0, hours: 22, paidHours: 22, lateSlots: 0, bonusMinutes: 0, days: 0, cancelled: 0, commit: null, ...x });
  const slot = (name: string, date: string, hours = 2, x: Partial<OwnerDetail> = {}) => ({
    type: name.startsWith("Mc") ? "Mc" : "Admin", name, date, hours, lateMinutes: null, bonusMinutes: null, cancelled: false, startMs: Date.parse(date), ...x,
  }) as OwnerDetail;
  const data = {
    mc: [
      person("Mc เอ", { commit: { tiers: [{ hours: 21, rate: 900 }], baseRate: 950, tier: { hours: 21, rate: 900 }, next: null } }),
      person("Mc บี"), person("Mc รับแทน"), person("Mc ในเครือ", { payTo: "Mc รับแทน" }),
    ],
    admin: [person("ซี")],
    rates: { mc: { "Mc เอ": 900, "Mc บี": 500, "Mc รับแทน": 600, "Mc ในเครือ": 400 }, admin: { ซี: 150 }, defaultMc: 0, defaultAdmin: 0 },
    details: [
      slot("Mc เอ", "2026-12-25"), slot("Mc เอ", "2026-12-26"), slot("Mc เอ", "2026-12-31", 2, { cancelled: true }),
      slot("Mc บี", "2026-12-10"), slot("Mc รับแทน", "2026-12-01"), slot("Mc ในเครือ", "2026-12-28"),
      slot("ซี", "2026-12-25", 2, { travel: 150 }), slot("ซี", "2026-12-27"),
    ],
  };
  const [one, two] = payRounds("2026-12").map((r) => roundSummary(data, r));
  const total = (s: typeof data) => payOfItems(s, "Mc", s.details.filter((d) => d.type === "Mc" && !d.cancelled)) + payOfItems(s, "Admin", s.details.filter((d) => d.type === "Admin" && !d.cancelled));

  test("วันที่ 25 อยู่รอบแรก วันที่ 26 อยู่รอบสอง · สองรอบรวมกัน = ทั้งเดือนพอดี", () => {
    expect([one.details.length, two.details.length]).toEqual([4, 4]);
    expect(total(one) + total(two)).toBe(total(data));
    expect([total(one), total(two)]).toEqual([1800 + 1000 + 1200 + 450, 1800 + 800 + 300]);
  });
  test("ชั่วโมงเหลือเฉพาะรอบ แต่ Commit ยังรู้ชั่วโมงทั้งเดือน (เรทเดิม)", () => {
    const a = two.mc.find((p) => p.name === "Mc เอ")!;
    expect([a.slots, a.hours, a.cancelled, a.commit?.monthHours, two.rates.mc["Mc เอ"]]).toEqual([1, 2, 1, 22, 900]);
  });
  test("ไม่มีคิวในรอบ = ไม่อยู่ในรายชื่อ ยกเว้นคนรับเงินแทน Mc ในเครือ", () => {
    expect(two.mc.map((p) => p.name)).toEqual(["Mc เอ", "Mc รับแทน", "Mc ในเครือ"]);
    expect(one.mc.map((p) => p.name)).toEqual(["Mc เอ", "Mc บี", "Mc รับแทน"]);
  });
  test("ไม่แก้ข้อมูลทั้งเดือน", () => expect([data.mc[0].hours, data.details.length]).toEqual([22, 8]));
});