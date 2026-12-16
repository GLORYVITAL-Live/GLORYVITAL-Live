import { describe, expect, test } from "bun:test";
import { buildXlsx } from "@/lib/export";
import { readXlsxSheets } from "@/lib/live-stats";
import type { MyGmvSlot } from "@/lib/my-gmv";
import { liveBlocks, slotLivesBook, statsBySpan, wholeLiveStats, type ExportLive } from "@/lib/slot-lives";
import type { TrendLive } from "@/lib/trend-gmv";

const at = (hm: string) => Date.parse(`2026-12-03T${hm}:00+07:00`);
const span = (a: string, b: string) => ({ start: at(a), end: at(b) });
const live = (a: string, b: string, o: Partial<ExportLive> = {}): ExportLive =>
  ({ ...span(a, b), orders: 80, viewers: 2750, views: 4400, impressions: 20_000, clicks: 900, avgViewSec: 34, ...o });
let id = 0;
const slot = (date: string, start: string, end: string, o: Partial<MyGmvSlot> = {}): MyGmvSlot =>
  ({ id: ++id, date, start, end, platform: "GLORY VITAL", hours: 2, band: "เช้า", campaign: "", status: "none", gmv: null, gmvHours: 0, share: null, ...o });

describe("liveBlocks", () => {
  test("คิวต่อกัน = ไลฟ์เดียว · เว้นช่วง / คนละช่อง / คนละวัน = แยก", () => {
    const b = liveBlocks([
      slot("2026-11-29", "09:30", "11:30"), slot("2026-11-29", "11:30", "13:30"), slot("2026-11-29", "13:30", "15:30", { platform: "Cherry Glory" }),
      slot("2026-11-29", "17:30", "19:30"), slot("2026-11-30", "19:30", "21:30"),
    ]);
    expect(b.map((x) => `${x[0].start}–${x[x.length - 1].end}`)).toEqual(["09:30–13:30", "13:30–15:30", "17:30–19:30", "19:30–21:30"]);
  });
});

describe("wholeLiveStats", () => {
  test("ไลฟ์ของ Mc คนนี้คนเดียว = ตัวเลขทั้งไลฟ์ (เริ่มก่อน 1 นาทีได้)", () => {
    expect(wholeLiveStats([live("09:29", "13:31")], span("09:30", "13:30"))).toMatchObject({ orders: 80, viewers: 2750, avgViewSec: 34 });
  });
  test("ไลฟ์ยาวเลยคิว (มี Mc คนอื่น) / ไลฟ์แค่ส่วนน้อยของคิว / ไม่มีไลฟ์ = ไม่รู้", () => {
    expect(wholeLiveStats([live("07:29", "21:30")], span("09:30", "13:30"))).toBeNull();
    expect(wholeLiveStats([live("09:30", "10:30")], span("09:30", "13:30"))).toBeNull();
    expect(wholeLiveStats([], span("09:30", "13:30"))).toBeNull();
  });
  test("ไลฟ์หลุดแล้วเปิดใหม่ = บวกกัน ยกเว้นผู้ชมไม่ซ้ำคน / เวลาดูเฉลี่ย", () => {
    expect(wholeLiveStats([live("09:30", "11:00"), live("11:05", "13:30")], span("09:30", "13:30")))
      .toEqual({ orders: 160, viewers: null, views: 8800, impressions: 40_000, clicks: 1800, avgViewSec: null });
  });
  test("สองบัญชีไลฟ์พร้อมกัน = ไม่รู้ว่าอันไหน", () => {
    expect(wholeLiveStats([live("09:30", "13:30"), live("09:30", "13:30")], span("09:30", "13:30"))).toBeNull();
  });
});

describe("statsBySpan", () => {
  const trend: TrendLive = {
    startedAt: new Date(at("09:29")).toISOString(), endMs: at("11:29"),
    columns: ["Attributed GMV", "Attributed orders", "Attributed SKU orders", "Views", "Product Impressions", "Product Clicks"],
    rows: ["09:29", "09:59", "10:29", "10:59"].map((t, i) => ({ t, v: [1000, 1, 10 + i, 100, 1000, 50] })),
  };
  const spans = [span("09:30", "10:30"), span("10:30", "11:30")];
  test("ไลฟ์ยาวหลาย Mc: รวมราย 30 นาทีของแต่ละคิว (นับ SKU order เหมือนไฟล์ Export)", () => {
    const m = statsBySpan(spans, [live("09:29", "11:29")], [trend], []);
    expect(m.get(0)).toEqual({ orders: 21, viewers: null, views: 200, impressions: 2000, clicks: 100, avgViewSec: null });
    expect(m.get(1)?.orders).toBe(25);
  });
  test("ทั้งไลฟ์ของคนเดียว: ออเดอร์จากไฟล์เจาะไลฟ์ + ผู้ชมจากไฟล์ Export", () => {
    expect(statsBySpan([span("09:30", "11:30")], [live("09:29", "11:29")], [trend], []).get(0)).toMatchObject({ orders: 46, viewers: 2750, avgViewSec: 34 });
  });
  test("ไม่มีไฟล์เจาะไลฟ์ = ใช้ทั้งไลฟ์ ไม่ได้ก็ว่าง", () => {
    expect(statsBySpan([span("09:30", "11:30")], [live("09:29", "11:29")], [], []).get(0)?.orders).toBe(80);
    expect(statsBySpan(spans, [live("09:29", "11:29")], [], []).size).toBe(0);
  });
});

describe("slotLivesBook", () => {
  id = 100;
  const slots = [
    slot("2026-11-02", "09:30", "11:30", { status: "covered", coveredBy: "11:30–13:30", share: 35_000 }),
    slot("2026-11-02", "11:30", "13:30", { status: "entered", gmv: 70_000, gmvHours: 4, from: "09:30", merged: 2, share: 35_000, campaign: "11.11" }),
    slot("2026-11-03", "09:30", "11:30"),
    slot("2026-11-04", "09:30", "11:30", { status: "standby" }),
    slot("2026-11-05", "09:30", "11:30", { status: "upcoming" }),
    slot("2026-10-05", "09:30", "11:30", { status: "entered", gmv: 9, gmvHours: 2, share: 9 }),
  ];
  const book = slotLivesBook({ name: "Mc ทดสอบ", slots }, "2026-11", {
    blocks: { [slots[0].id]: { orders: 80, viewers: 2750, views: 4400, impressions: 20_000, clicks: 900, avgViewSec: 34 } }, slots: {},
  });
  const [lives, each] = readXlsxSheets(buildXlsx(book));

  test("รายไลฟ์: รวมคิวที่ต่อกัน + แถวรวม · ไม่มีรอไลฟ์ / สแตนด์บาย / เดือนอื่น", () => {
    expect(lives.name).toBe("รายไลฟ์ พ.ย. 26");
    expect(lives.rows).toHaveLength(4);
    expect(lives.rows[1].slice(2, 14)).toEqual(["09:30–13:30", "GLORY VITAL", "4", "70000", "17500", "80", "2750", "4400", "0.045", "34", "11.11", "ยอดใน slot"]);
    expect(lives.rows[2].slice(2, 8)).toEqual(["09:30–11:30", "GLORY VITAL", "2", "", "", ""]);
    expect(lives.rows[3].slice(0, 7)).toEqual(["รวม", "", "", "", "6", "70000", "17500"]);
  });
  test("ราย slot: ยอดรวมหลายคิวอยู่ที่คิวที่มียอด คิวก่อนหน้าบอกว่ารวมอยู่ที่ไหน", () => {
    expect(each.rows.slice(1, 4).map((r) => [r[2], r[5], r[6], r[13]])).toEqual([
      ["09:30–11:30", "", "", "รวมในคิว 11:30–13:30"], ["11:30–13:30", "70000", "17500", "กรอกรวม 2 คิว"], ["09:30–11:30", "", "", "ยังไม่มียอด"],
    ]);
  });
});
