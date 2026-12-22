import { describe, expect, test } from "bun:test";
import { groupByPerson, leftOf, nudgeKey, nudgeNote, type CheckInput } from "@/lib/pay-check";

const slot = (id: number, over: Partial<CheckInput> = {}): CheckInput => ({
  id, date: "2026-12-10", platform: "GLORY VITAL", start: "09:30", end: "11:30", mc: "Mc ก", adminId: 1, shopee: false, needProof: false, needGmv: false, ...over,
});
const staff = new Map([[1, { name: "แอดมินหนึ่ง", hasEmail: true }], [2, { name: "แอดมินสอง", hasEmail: false }]]);

describe("groupByPerson", () => {
  test("แยกตาม Admin ของ slot · ค้างมากอยู่บน · slot ที่ครบแล้วไม่ขึ้น", () => {
    const { people } = groupByPerson(
      [slot(1, { needProof: true }), slot(2), slot(3, { adminId: 2, needProof: true, needGmv: true })], [], staff, new Set([1]),
    );
    expect(people.map((p) => [p.name, leftOf(p), p.hasEmail, p.nudged])).toEqual([["แอดมินสอง", 2, false, false], ["แอดมินหนึ่ง", 1, true, true]]);
  });

  test("slot ที่ไม่มี Admin / Admin ไม่อยู่ในรายชื่อแล้ว = กลุ่มเดียวกันอยู่ท้ายสุด ทวงไม่ได้", () => {
    const { people } = groupByPerson(
      [slot(1, { adminId: null, needProof: true }), slot(2, { adminId: 99, needProof: true }), slot(3, { needProof: true })], [], staff, new Set(),
    );
    expect(people.map((p) => [p.id, p.proofs.length])).toEqual([[1, 1], [null, 2]]);
    expect(people[1].hasEmail).toBe(false);
  });

  test("GMV ของคิว Shopee แยกออกมา ไม่ไปลงชื่อ Admin คนไหน", () => {
    const { people, shopeeGmv } = groupByPerson([slot(1, { shopee: true, needGmv: true, adminId: null })], [], staff, new Set());
    expect(people).toEqual([]);
    expect(shopeeGmv.map((s) => s.id)).toEqual([1]);
  });

  test("บิลค่ารถรวมกับเรื่องอื่นของคนเดียวกัน · ไม่มีวันค้าง = ไม่ขึ้นชื่อ", () => {
    const { people } = groupByPerson([slot(1, { needProof: true })], [{ staffId: 1, dates: ["2026-12-03", "2026-12-05"] }, { staffId: 2, dates: [] }], staff, new Set());
    expect(people).toHaveLength(1);
    expect(leftOf(people[0])).toBe(3);
  });

  test("เรียง slot ตามวันและเวลา", () => {
    const { people } = groupByPerson([
      slot(1, { needProof: true, date: "2026-12-11" }), slot(2, { needProof: true, start: "13:30" }), slot(3, { needProof: true }),
    ], [], staff, new Set());
    expect(people[0].proofs.map((s) => s.id)).toEqual([3, 2, 1]);
  });
});

describe("nudgeNote", () => {
  const person = (over: object) => ({ id: 1, name: "แอดมินหนึ่ง", hasEmail: true, proofs: [], gmv: [], lates: [], nudged: false, ...over });
  test("บอกครบทุกเรื่อง + เปิดหน้าของเรื่องแรก", () => {
    const n = nudgeNote(person({ proofs: [slot(1)], gmv: [slot(2)], lates: ["2026-12-03"] }), "1–25 ธ.ค.");
    expect(n.title).toBe("ก่อนปิดรอบเบิก 1–25 ธ.ค.: คุณค้าง 3 เรื่อง");
    expect(n.body).toContain("แนบหลักฐานไลฟ์ 1 slot");
    expect(n.body).toContain("อัปโหลดไฟล์เจาะไลฟ์");
    expect(n.body).toContain("ส่งบิลค่ารถ 1 วัน");
    expect(n.page).toBe("proof");
  });
  test("ค้างแค่ไฟล์เจาะไลฟ์ = หน้าเจาะไลฟ์ · ค้างแค่บิล = หน้าใบเบิก · Facebook กรอกเอง = หน้าหลักฐาน", () => {
    expect(nudgeNote(person({ gmv: [slot(1)] }), "x").page).toBe("trend");
    expect(nudgeNote(person({ lates: ["2026-12-03"] }), "x").page).toBe("claim");
    const fb = nudgeNote(person({ gmv: [slot(1, { platform: "Facebook Live" })] }), "x");
    expect(fb.page).toBe("proof");
    expect(fb.body).toContain("กรอก GMV 1 slot");
  });
  test("ค้างเยอะ = ข้อความไม่เกินที่ฐานข้อมูลเก็บ (1,000 ตัวอักษร)", () => {
    const many = Array.from({ length: 40 }, (_, i) => slot(i));
    const days = Array.from({ length: 25 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);
    const n = nudgeNote(person({ proofs: many, gmv: many, lates: days }), "1–25 ธ.ค.");
    expect(n.body.length).toBeLessThan(1000);
    expect(n.body).toContain("และอีก 35");
  });
});

test("nudgeKey ต่างกันตามรอบ / คน / วัน", () => {
  expect(new Set([nudgeKey("2026-12", 1, 1, "2026-12-22"), nudgeKey("2026-12", 2, 1, "2026-12-22"), nudgeKey("2026-12", 1, 2, "2026-12-22"), nudgeKey("2026-12", 1, 1, "2026-12-23")]).size).toBe(4);
});
