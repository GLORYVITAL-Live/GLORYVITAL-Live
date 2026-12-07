import { describe, expect, test } from "bun:test";
import { diffLines, personDiffs, removeDiffs, sortDiffs, type DiffSlot } from "@/lib/sheet-diff";
import { COLS, dateSerial, timeSerial, type Row } from "@/lib/sheet";

const c = COLS.mc;
/** แถวในแท็บ Deal Mc (ค่าแบบ UNFORMATTED เหมือนที่อ่านจากชีต) */
const row = (id: number, person: string, x: { date?: string; start?: string; status?: string } = {}): Row => {
  const r: Row = [];
  r[c.platform] = "GLORY VITAL";
  r[c.date] = dateSerial(x.date ?? "2026-12-15");
  r[c.start] = timeSerial(x.start ?? "19:30");
  r[c.end] = timeSerial("21:30");
  r[c.person] = person;
  r[c.status] = x.status ?? "";
  r[c.id] = id;
  return r;
};
const slot = (id: number, person: [number, string] | null, x: Partial<DiffSlot> = {}): DiffSlot => ({
  id, platform: "GLORY VITAL", live_date: "2026-12-15", start_time: "19:30", end_time: "21:30",
  personId: person?.[0] ?? null, personName: person?.[1] ?? "", cancelled: false, ...x,
});
const staff = new Map([["ทีโน่", 1], ["พลอย", 2]]);
const none = { pending: new Set<number>(), owner: new Map<number, number>() };

describe("ชีตกับเว็บไม่ตรงกัน (ก่อนซิงค์ทั้งหมด)", () => {
  test("ชื่อในชีตถูกลบ / เปลี่ยนคน / ชื่อใหม่ = เปลี่ยนคน · ตรงกัน = ไม่นับ", () => {
    const slots = new Map([
      [1, slot(1, [1, "ทีโน่"])], [2, slot(2, [1, "ทีโน่"])], [3, slot(3, null)], [4, slot(4, [2, "พลอย"])],
    ]);
    const out = personDiffs("mc", [row(1, ""), row(2, "พลอย"), row(3, "คนใหม่"), row(4, "พลอย")], slots, staff, none);
    expect(out.map((d) => [d.id, d.kind, d.web, d.sheet])).toEqual([
      [1, "person", "ทีโน่", ""], [2, "person", "ทีโน่", "พลอย"], [3, "person", "", "คนใหม่"],
    ]);
  });

  test("คนเดิมแต่แคนในชีต = cancel · ยกเลิกแคน = uncancel · slot ที่เว็บเพิ่งแก้ (pending) = ข้าม", () => {
    const slots = new Map([
      [1, slot(1, [1, "ทีโน่"])], [2, slot(2, [2, "พลอย"], { cancelled: true })], [3, slot(3, [1, "ทีโน่"])],
    ]);
    const out = personDiffs("mc", [row(1, "ทีโน่", { status: "แคน" }), row(2, "พลอย"), row(3, "")], slots, staff,
      { pending: new Set([3]), owner: new Map() });
    expect(out.map((d) => [d.id, d.kind])).toEqual([[1, "cancel"], [2, "uncancel"]]);
  });

  test("แถวคัดลอกที่ติดรหัสแถวอื่นมา = ไม่เทียบกับ slot เดิม", () => {
    const slots = new Map([[1, slot(1, [1, "ทีโน่"])]]);
    const out = personDiffs("mc", [row(1, "ทีโน่"), row(1, "พลอย")], slots, staff, { pending: new Set(), owner: new Map([[1, 1]]) });
    expect(out).toEqual([]);
  });

  test("slot ที่ไม่มีแถวในชีตแล้ว: นับเฉพาะที่มีคนถือ · ข้อความเรียงตามวันเวลา + ตัดบรรทัดเกิน", () => {
    const slots = new Map([
      [5, slot(5, [1, "ทีโน่"], { live_date: "2026-12-17" })], [6, slot(6, null)], [7, slot(7, [2, "พลอย"], { start_time: "07:30", end_time: "09:30" })],
    ]);
    const diffs = sortDiffs([...removeDiffs("mc", slots, [5, 6]), ...personDiffs("mc", [row(7, "")], slots, staff, none)]);
    expect(diffs.map((d) => d.id)).toEqual([7, 5]);
    const lines = diffLines(diffs, 1);
    expect(lines[0]).toEndWith("07:30–09:30 GLORY VITAL: Mc พลอย → ว่าง");
    expect(lines[1]).toBe("…และอีก 1 คิว");
    expect(diffLines(diffs, 5)[1]).toEndWith("ลบ slot (Mc ทีโน่ หลุดคิว)");
  });
});
