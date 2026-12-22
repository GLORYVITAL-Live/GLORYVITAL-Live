import { describe, expect, test } from "bun:test";
import { rankSuggestions, scoreOf, type SaleStat, type SuggestInput } from "@/lib/mc-suggest";

const stat = (hours: number, ratio: number): SaleStat => ({ hours, actual: hours * 1000 * ratio, expected: hours * 1000 });
const mc = (id: number, over: Partial<SuggestInput> = {}): SuggestInput => ({
  id, name: `Mc ${id}`, salaried: false, hasEmail: true, sales: { same: null, all: null }, busy: "", warnings: [], monthSlots: 0, ...over,
});

describe("scoreOf", () => {
  test("ไม่มียอด = null · ข้อมูลน้อยใกล้ค่าเฉลี่ยกว่าข้อมูลมาก", () => {
    expect(scoreOf({ same: null, all: null })).toBeNull();
    const few = scoreOf({ same: null, all: stat(2, 2) })!, many = scoreOf({ same: null, all: stat(80, 2) })!;
    expect(few).toBeGreaterThan(1);
    expect(few).toBeLessThan(many);
    expect(many).toBeLessThan(2);
  });
  test("ผลงานช่วงเวลานี้ดีกว่าผลงานรวม = คะแนนขยับขึ้น ตามชั่วโมงที่ไลฟ์ช่วงนี้", () => {
    const base = scoreOf({ same: null, all: stat(40, 1) })!;
    const short = scoreOf({ same: stat(2, 1.5), all: stat(40, 1) })!, long = scoreOf({ same: stat(40, 1.5), all: stat(40, 1) })!;
    expect(short).toBeGreaterThan(base);
    expect(long).toBeGreaterThan(short);
  });
});

describe("rankSuggestions", () => {
  test("ไม่ว่าง = แยกออก · มีคำเตือนอยู่ท้าย แม้ยอดดีกว่า", () => {
    const { list, busy } = rankSuggestions([
      mc(1, { sales: { same: null, all: stat(40, 2) }, warnings: ["เกินโควต้า"] }), mc(2, { sales: { same: null, all: stat(40, 0.8) } }),
      mc(3, { sales: { same: null, all: stat(40, 1.3) } }), mc(4, { busy: "หยุด (off)" }),
    ]);
    expect(list.map((x) => x.id)).toEqual([3, 2, 1]);
    expect(busy).toEqual([{ name: "Mc 4", why: "หยุด (off)" }]);
    expect(list[0].tier).toBe("A");
  });
  test("ยังไม่มียอด = ต่อท้ายคนที่มียอด · คะแนนเท่ากัน = คนที่คิวเดือนนี้น้อยกว่ามาก่อน", () => {
    const same = { same: null, all: stat(20, 1) };
    const { list } = rankSuggestions([mc(1), mc(2, { sales: same, monthSlots: 9 }), mc(3, { sales: same, monthSlots: 3 })]);
    expect(list.map((x) => x.id)).toEqual([3, 2, 1]);
    expect(list[2].score).toBeNull();
  });
});
