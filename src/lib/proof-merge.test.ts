import { describe, expect, test } from "bun:test";
import { mergeGaps, mergeNeighbor, mergePick, mergeTimes } from "./proof-merge";

const H = 3600_000;
const base = Date.parse("2026-12-13T12:30:00Z"); // 19:30 เวลาไทย
const proof = (id: number, startedAt = "2026-12-13T14:30:00Z", endedAt = "2026-12-13T16:30:00Z") =>
  ({ id, startedAt, endedAt, by: "Admin", driveUrl: null, driveFolderUrl: null, canDelete: true });
const slot = (id: number, fromH: number, toH: number, extra: Partial<{ proof: ReturnType<typeof proof> | null; platform: string; salaried: boolean }> = {}) => ({
  mcSlotId: id, platform: extra.platform ?? "Cherry Glory", startMs: base + fromH * H, endMs: base + toH * H,
  proof: extra.proof ?? null, salaried: extra.salaried ?? false,
});

describe("รวบเข้าหลักฐานเดิม (ผู้ใช้ขอ 2026-12-14)", () => {
  test("ติ๊ก slot ที่มีหลักฐาน 1 รูป + slot ที่ยังไม่มี = รวบได้", () => {
    const res = mergePick([slot(1, 0, 2), slot(2, 2, 4, { proof: proof(9) })]);
    expect(res?.proofId).toBe(9);
    expect(res?.adding.map((s) => s.mcSlotId)).toEqual([1]);
  });

  test("ไม่มีหลักฐานเลย / หลักฐาน 2 รูป / ทุก slot มีหลักฐานแล้ว = รวบไม่ได้", () => {
    expect(mergePick([slot(1, 0, 2), slot(2, 2, 4)])).toBeNull();
    expect(mergePick([slot(1, 0, 2), slot(2, 2, 4, { proof: proof(9) }), slot(3, 4, 6, { proof: proof(8) })])).toBeNull();
    expect(mergePick([slot(2, 2, 4, { proof: proof(9) }), slot(3, 4, 6, { proof: proof(9) })])).toBeNull();
  });

  test("slot ข้างเคียงที่มีหลักฐาน: ก่อนหน้าก่อน · คนละช่อง / ไม่ต่อกัน = ไม่นับ", () => {
    const day = [slot(1, 0, 2), slot(2, 2, 4, { proof: proof(9) }), slot(3, -2, 0, { proof: proof(7) }), slot(4, 4, 6, { platform: "GLORY VITAL", proof: proof(6) })];
    expect(mergeNeighbor(day[0], day)?.mcSlotId).toBe(3);
    expect(mergeNeighbor(day[0], day.filter((s) => s.mcSlotId !== 3))?.mcSlotId).toBe(2);
    expect(mergeNeighbor(slot(5, 6, 8), day)).toBeNull();
    expect(mergeNeighbor(slot(5, 6, 8, { platform: "GLORY VITAL" }), [slot(6, 9, 10, { platform: "GLORY VITAL", proof: proof(1) })])).toBeNull();
    expect(mergeNeighbor(slot(5, 0, 2, { salaried: true }), day)).toBeNull();
  });

  test("เวลา: slot ใหม่อยู่ก่อน = เริ่มตาม slot (ไฮไลต์) จบตามหลักฐานเดิม", () => {
    const t = mergeTimes(proof(9), [slot(1, 0, 2)]);
    expect(t.start).toBe(base);
    expect(t.startFromSlot).toBe(true);
    expect(t.end).toBe(Date.parse("2026-12-13T16:30:00Z"));
    expect(t.endFromSlot).toBe(false);
  });

  test("เวลา: slot ใหม่อยู่หลัง = จบตาม slot · หลักฐานครอบอยู่แล้ว = เวลาเดิมทั้งคู่", () => {
    const after = mergeTimes(proof(9), [slot(1, 4, 6)]);
    expect(after.endFromSlot).toBe(true);
    expect(after.end).toBe(base + 6 * H);
    expect(after.startFromSlot).toBe(false);
    const covered = mergeTimes(proof(9, "2026-12-13T12:25:00Z", "2026-12-13T16:40:00Z"), [slot(1, 0, 2)]);
    expect(covered).toEqual({ start: Date.parse("2026-12-13T12:25:00Z"), end: Date.parse("2026-12-13T16:40:00Z"), startFromSlot: false, endFromSlot: false });
  });

  test("ช่วงว่างระหว่าง slot = เตือนว่าน่าจะเป็นไลฟ์คนละครั้ง", () => {
    expect(mergeGaps([slot(2, 2, 4), slot(1, 0, 2)])).toEqual([]);
    expect(mergeGaps([slot(1, 0, 2), slot(2, 3, 4)])).toEqual([{ from: base + 2 * H, to: base + 3 * H }]);
  });
});
