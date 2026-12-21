import { describe, expect, test } from "bun:test";
import { bkkIso } from "@/lib/live-stats";
import {
  alignByClock, cleanTrend, compareDay, dayMinute, groupBySlot, locateTrend, missingTrends, parseTrend, pickSession, roomTime, sameTimeLive, slotOf, trendCol, trendEnd,
  trendFileName, trendOrder, trendSpans, trendStart,
  type TrendSlot,
} from "@/lib/live-trend";

const HEAD = ["Time", "Attributed GMV", "Attributed orders", "Viewers", "Views", "LIVE CTR"];
const FILE = "glory_vital_officialth_7716723365234379540_trend_stats.xlsx";

describe("parseTrend", () => {
  test("อ่านไฟล์ trend: ชื่อบัญชี + room id จากชื่อไฟล์ · ตัวเลข / % / ช่องว่าง", () => {
    const p = parseTrend(FILE, [HEAD, ["07:29", "18,323.41", "14", "37", "432", "74.18%"], ["7:59", "", "28", "61", "780", "0.368"], ["", "x"]]);
    if ("error" in p) throw new Error(p.error);
    expect(p.handle).toBe("glory_vital_officialth");
    expect(p.roomId).toBe("7716723365234379540");
    expect(p.columns).toEqual(HEAD.slice(1));
    expect(p.rows).toEqual([
      { t: "07:29", v: [18323.41, 14, 37, 432, 0.7418] },
      { t: "07:59", v: [null, 28, 61, 780, 0.368] },
    ]);
  });

  test("ไม่ใช่ไฟล์ trend = error", () => {
    expect("error" in parseTrend("x.xlsx", [["Creator", "GMV"], ["a", "1"]])).toBe(true);
    expect("error" in parseTrend("x.xlsx", [["Time", "Views"], ["07:29", "1"]])).toBe(true);
  });

  test("ชื่อไฟล์ไม่ตามแบบ = ไม่รู้บัญชี", () => {
    expect(trendFileName("C:\\Downloads\\stats.xlsx")).toEqual({ handle: "", roomId: "" });
  });

  test("cleanTrend: ตัดค่าที่ไม่ใช่ตัวเลข / เวลาผิดรูปแบบ = null", () => {
    expect(cleanTrend({ columns: ["A"], rows: [{ t: "07:29", v: ["1"] }] })?.rows[0].v).toEqual([null]);
    expect(cleanTrend({ columns: ["A"], rows: [{ t: "7:29", v: [1] }] })).toBeNull();
    expect(cleanTrend({ columns: [], rows: [] })).toBeNull();
  });
});

describe("คอลัมน์", () => {
  test("รู้จัก = ชื่อไทย + บวกได้ไหม · ไม่รู้จัก = เดาจากชื่อ (ไม่บวก)", () => {
    expect(trendCol("Attributed GMV")).toMatchObject({ label: "GMV", kind: "money", sum: true });
    expect(trendCol("Viewers").sum).toBe(false);
    expect(trendCol("New metric rate")).toMatchObject({ kind: "rate", sum: false });
    expect(trendCol("Something")).toMatchObject({ kind: "int", sum: false });
  });
  test("เรียงที่รู้จักก่อน แล้วตามด้วยที่ไม่รู้จัก", () => {
    expect(trendOrder(["Zzz", "Views", "Attributed GMV"])).toEqual([2, 1, 0]);
  });
});

describe("trendSpans", () => {
  test("ข้ามเที่ยงคืน + ช่วงสุดท้ายจบตามเวลาจบไลฟ์", () => {
    const start = bkkIso(2026, 12, 8, 23, 29);
    const end = Date.parse(bkkIso(2026, 12, 9, 0, 40));
    const s = trendSpans(start, ["23:29", "23:59", "00:29"], end);
    expect(s.map((x) => new Date(x.start).toISOString())).toEqual([start, bkkIso(2026, 12, 8, 23, 59), bkkIso(2026, 12, 9, 0, 29)]);
    expect(s[2].end).toBe(end);
    expect(s[0].end).toBe(s[1].start);
  });
  test("ช่วงท้ายที่เริ่มตอนไลฟ์จบ = 1 นาที", () => {
    const start = bkkIso(2026, 12, 8, 7, 29);
    const s = trendSpans(start, ["07:29", "07:59"], Date.parse(bkkIso(2026, 12, 8, 7, 59)));
    expect(s[1].end - s[1].start).toBe(60_000);
  });
  test("ไม่รู้เวลาจบ = +30 นาที", () => {
    const s = trendSpans(bkkIso(2026, 12, 8, 7, 29), ["07:29"], null);
    expect(s[0].end - s[0].start).toBe(30 * 60_000);
  });
});

describe("pickSession", () => {
  const trend = { columns: ["Views"], rows: [{ t: "07:29", v: [100] }, { t: "07:59", v: [50] }] };
  test("เวลาเริ่มตรง + Views ใกล้สุด", () => {
    const list = [
      { id: 1, startedAt: bkkIso(2026, 12, 8, 7, 29), views: 150 },
      { id: 2, startedAt: bkkIso(2026, 12, 9, 7, 29), views: 900 },
      { id: 3, startedAt: bkkIso(2026, 12, 9, 7, 30), views: 150 },
    ];
    expect(pickSession(list, trend)?.id).toBe(1);
  });
  test("ไม่มีไลฟ์เวลาเดียวกัน = null", () => {
    expect(pickSession([{ startedAt: bkkIso(2026, 12, 8, 9, 0), views: 150 }], trend)).toBeNull();
  });
});

describe("locateTrend (เลขไลฟ์ในชื่อไฟล์บอกวัน)", () => {
  const file = (roomId: string, t: string, views = 100) => ({ handle: "a", roomId, columns: ["Views"], rows: [{ t, v: [views] }] });
  test("roomTime / trendStart: วัน-เวลาเริ่มจากเลขไลฟ์ ตรงกับไฟล์ Export จริง", () => {
    for (const [room, t, at] of [
      ["7716723365234379540", "07:29", bkkIso(2026, 12, 8, 7, 29)],
      ["7714374218251438869", "23:32", bkkIso(2026, 12, 1, 23, 32)],
      ["7715270148608920340", "09:30", bkkIso(2026, 12, 4, 9, 30)],
    ]) expect(trendStart(room, t)).toBe(at);
    expect(roomTime("")).toBeNull();
    expect(roomTime("123456789")).toBeNull();
  });
  test("เปิดห้องก่อนเที่ยงคืน ไลฟ์เริ่มหลังเที่ยงคืน = วันถัดไป", () => {
    const room = (BigInt(Date.parse(bkkIso(2026, 12, 8, 23, 59, 30)) / 1000) << BigInt(32)).toString();
    expect(trendStart(room, "00:00")).toBe(bkkIso(2026, 12, 9, 0, 0));
  });
  test("ยังไม่มีไลฟ์วันนั้นในไฟล์ Export = บันทึกได้ ไม่ไปจับกับวันอื่นที่เริ่มเวลาเดียวกัน", () => {
    const other = { startedAt: bkkIso(2026, 12, 7, 7, 29), views: 100 };
    expect(locateTrend([other], file("7716723365234379540", "07:29"))).toEqual({ startedAt: bkkIso(2026, 12, 8, 7, 29), session: null });
    const same = { startedAt: bkkIso(2026, 12, 8, 7, 29), views: 9999 };
    expect(locateTrend([other, same], file("7716723365234379540", "07:29"))?.session).toBe(same);
  });
  test("เวลาในไฟล์ไม่ตรงกับเลขไลฟ์ = หาในไฟล์ Export เฉพาะวันใกล้ ๆ · ไม่มีเลขไลฟ์ = แบบเดิม", () => {
    const far = { startedAt: bkkIso(2026, 12, 1, 12, 0), views: 100 }, near = { startedAt: bkkIso(2026, 12, 8, 12, 0), views: 5 };
    expect(locateTrend([far, near], file("7716723365234379540", "12:00"))?.session).toBe(near);
    expect(locateTrend([far], file("7716723365234379540", "12:00"))).toBeNull();
    expect(locateTrend([far, near], file("", "12:00"))?.session).toBe(far);
  });
});

describe("trendEnd (ยังไม่มีไฟล์ Export)", () => {
  const start = bkkIso(2026, 12, 8, 9, 29);
  const rows = (last: number) => [{ t: "09:29", v: [500] }, { t: "09:59", v: [400] }, { t: "10:29", v: [last] }];
  test("แถวท้ายเป็นเศษ (Views น้อยมาก) = จบตอนเริ่มแถวนั้น · ไม่ใช่เศษ = +30 นาที", () => {
    expect(trendEnd(start, ["Views"], rows(20))).toBe(Date.parse(bkkIso(2026, 12, 8, 10, 29)));
    expect(trendEnd(start, ["Views"], rows(300))).toBe(Date.parse(bkkIso(2026, 12, 8, 10, 59)));
    expect(trendEnd(start, ["GMV"], rows(0))).toBe(Date.parse(bkkIso(2026, 12, 8, 10, 59)));
  });
});

describe("vs รายวัน", () => {
  test("dayMinute: นาทีของวันที่ไลฟ์เริ่ม · ข้ามเที่ยงคืนเกิน 1440", () => {
    const start = bkkIso(2026, 12, 8, 23, 29);
    expect(dayMinute(start, Date.parse(start))).toBe(23 * 60 + 29);
    expect(dayMinute(start, Date.parse(bkkIso(2026, 12, 9, 0, 29)))).toBe(24 * 60 + 29);
  });
  test("alignByClock: แถวที่เทียบเข้าช่วงหลักตามเวลาของวัน · นอกช่วง = -1", () => {
    // ช่วงหลัก 09:29, 09:59, 10:29 จบ 10:59
    const starts = [569, 599, 629];
    expect(alignByClock(starts, 659, [539, 569, 600, 629, 659])).toEqual([-1, 0, 1, 2, -1]);
    expect(alignByClock([], 0, [1])).toEqual([-1]);
  });
  test("compareDay: วันก่อน / สัปดาห์ก่อน / เดือนก่อน (เดือนสั้นกว่า = วันสุดท้าย)", () => {
    expect(compareDay("2026-12-01", "dod")).toBe("2026-11-30");
    expect(compareDay("2026-12-02", "wow")).toBe("2026-11-25");
    expect(compareDay("2026-12-31", "mom")).toBe("2026-11-30");
    expect(compareDay("2026-03-30", "mom")).toBe("2026-02-28");
  });
  test("sameTimeLive: บัญชีเดียวกัน วันนั้น เวลาเริ่มใกล้สุด", () => {
    const mk = (accountId: string, d: number, h: number) => ({ accountId, startedAt: bkkIso(2026, 12, d, h, 29) });
    const of = mk("A", 2, 9);
    const list = [of, mk("A", 1, 7), mk("A", 1, 10), mk("B", 1, 9), mk("A", 3, 9)];
    expect(sameTimeLive(list, of, "2026-12-01")).toBe(list[2]);
    expect(sameTimeLive(list, of, "2026-11-30")).toBeNull();
  });
});

describe("groupBySlot", () => {
  const start = bkkIso(2026, 12, 8, 7, 29);
  const ms = (h: number, m: number) => Date.parse(bkkIso(2026, 12, 8, h, m));
  const slot = (h0: number, h1: number, mc: string): TrendSlot => ({
    start: ms(h0, 30), end: ms(h1, 30), label: `${h0}:30–${h1}:30`, mc, admin: "A", campaign: "", gmv: null, ours: true,
  });
  test("ช่วงที่ตัด :29 / :59 เข้าคิวที่ตัด :30 ตามเวลากลางช่วง · บวกเฉพาะคอลัมน์ที่บวกได้", () => {
    const columns = ["Attributed GMV", "Viewers"];
    const rows = [
      { t: "07:29", v: [100, 10] }, { t: "07:59", v: [200, 30] }, { t: "08:29", v: [50, 20] }, { t: "08:59", v: [5, 1] },
    ];
    const spans = trendSpans(start, rows.map((r) => r.t), null);
    const slots = [slot(7, 8, "Mc A"), slot(8, 9, "Mc B")];
    expect(slotOf(slots, spans[0])).toBe(0);
    expect(slotOf(slots, spans[2])).toBe(1);
    const g = groupBySlot(columns, rows, spans, slots);
    expect(g.map((x) => x.slot?.mc)).toEqual(["Mc A", "Mc B"]);
    expect(g[0].sums).toEqual([300, null]);
    expect(g[0].peak).toEqual([null, 30]);
    expect(g[0].minutes).toBe(60);
  });
  test("ช่วงที่ไม่มีคิว = กลุ่ม slot null", () => {
    const rows = [{ t: "07:29", v: [1] }];
    const g = groupBySlot(["Attributed GMV"], rows, trendSpans(start, ["07:29"], null), []);
    expect(g).toHaveLength(1);
    expect(g[0].slot).toBeNull();
  });
});

describe("missingTrends (ปฏิทินเตือนขาดไฟล์)", () => {
  const live = (accountId: string, startedAt: string, durationSec = 4 * 3600) => ({ accountId, startedAt, durationSec });
  test("ไลฟ์ที่มีไฟล์แล้วไม่นับ · ยังไม่มี = ขาด เรียงเก่า → ใหม่", () => {
    const sessions = [live("B", "2026-12-18T02:29:00.000Z"), live("A", "2026-12-18T00:29:00.000Z"), live("A", "2026-12-17T00:29:00.000Z")];
    const got = missingTrends(sessions, [{ accountId: "A", startedAt: "2026-12-17T00:29:00.000Z" }]);
    expect(got.map((x) => `${x.accountId} ${x.startedAt}`)).toEqual(["A 2026-12-18T00:29:00.000Z", "B 2026-12-18T02:29:00.000Z"]);
  });
  test("เวลาเริ่มคลาดไม่เกิน 15 นาที = ไลฟ์เดียวกัน · คนละบัญชีไม่นับ", () => {
    const s = [live("A", "2026-12-18T02:29:00.000Z")];
    expect(missingTrends(s, [{ accountId: "A", startedAt: "2026-12-18T02:40:00.000Z" }])).toEqual([]);
    expect(missingTrends(s, [{ accountId: "A", startedAt: "2026-12-18T02:50:00.000Z" }])).toHaveLength(1);
    expect(missingTrends(s, [{ accountId: "B", startedAt: "2026-12-18T02:29:00.000Z" }])).toHaveLength(1);
  });
  test("ไลฟ์สั้นกว่า 5 นาที (แถว 0 นาทีในไฟล์ Export) ไม่นับ", () => {
    expect(missingTrends([live("A", "2026-12-07T12:30:00.000Z", 0), live("A", "2026-12-08T12:30:00.000Z", 299)], [])).toEqual([]);
  });
});