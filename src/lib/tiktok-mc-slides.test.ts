// เทสสไลด์ / ไฟล์ตัวเลข "สรุป Mc TikTok" (bun test): มีสรุปทั้งปีราย Mc เมื่อส่ง peopleYear มา
import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { mergePeople, type TiktokMcMonth, type TiktokMcPeople } from "@/lib/tiktok-mc-calc";
import { buildTiktokMcDeck, peopleSpanText, tiktokMcBook } from "@/lib/tiktok-mc-slides";

async function slidesOf(blob: Blob) {
  const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
  return Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => strFromU8(files[n]));
}
const has = (slides: string[], text: string) => slides.some((s) => s.includes(text));

const month = (m: string, o: Partial<TiktokMcMonth> = {}): TiktokMcMonth => ({
  month: m, open: false, cost: 50_000, source: "sheet", gmv: 1_000_000, hours: 100, salariedHours: 0, slots: 40, target: null, targetGmv: null, ...o,
});
const people = (m: string, list: [string, number, number][], open = false): TiktokMcPeople => ({
  month: m, open, salaried: 1, unknown: { slots: 0, cost: 0 },
  people: list.map(([mc, cost, gmv]) => ({ mc, slots: 4, hours: 8, cost, gmv, estHours: 0 })),
});
const nov = people("2026-11", [["แป้ง", 4_000, 80_000], ["ครีม", 3_000, 20_000]], true);
const year = mergePeople([people("2026-10", [["แป้ง", 3_000, 60_000], ["มุก", 2_000, 50_000]]), nov]);
const input = { year: "2026", months: [month("2026-10"), month("2026-11", { open: true })], people: nov, peopleYear: year, exportedAt: "2026-12-02 10:00" };

describe("สรุป Mc TikTok: สรุปทั้งปีราย Mc", () => {
  test("ชื่อช่วง: รายเดือน / ทั้งปี", () => {
    expect(peopleSpanText(year)).toBe("ทั้งปี ต.ค. 26–พ.ย. 26 (เดือนล่าสุดยังไม่จบ)");
    expect(peopleSpanText({ month: "2026-11", open: false })).not.toContain("ทั้งปี");
  });
  test("สไลด์มี ค่าจ้าง vs GMV ราย Mc ทั้งปี + ตาราง ROI ทั้งปี + ตารางของเดือนที่เลือก", async () => {
    const slides = await slidesOf(await buildTiktokMcDeck(input));
    expect(has(slides, "ค่าจ้าง vs GMV ราย Mc")).toBe(true);
    expect(slides.filter((s) => s.includes("ROI ราย Mc")).length).toBe(2);
    expect(has(slides, "มุก")).toBe(true); // Mc ที่มีเฉพาะเดือนก่อน อยู่ในสรุปทั้งปี
    expect(has(slides, "฿7,000")).toBe(true); // แป้ง ค่าจ้างรวม 2 เดือน
  });
  test("ไม่ส่ง peopleYear = ไม่มีสไลด์ทั้งปี (สไลด์เดิมไม่เปลี่ยน)", async () => {
    const slides = await slidesOf(await buildTiktokMcDeck({ ...input, peopleYear: null }));
    expect(has(slides, "ค่าจ้าง vs GMV ราย Mc")).toBe(false);
    expect(slides.filter((s) => s.includes("ROI ราย Mc")).length).toBe(1);
  });
  test("ไฟล์ตัวเลขมีแผ่น ราย Mc ทั้งปี", () => {
    const names = tiktokMcBook(input).sheets.map((s) => s.name);
    expect(names).toContain("ราย Mc ทั้งปี");
    expect(names).toContain("ราย Mc พ.ย. 26");
  });
});
