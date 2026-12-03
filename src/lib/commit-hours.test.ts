// เทส Commit ชั่วโมง (bun test): อ่านแถว Total / Target ในตาราง HR ของแท็บ Sum 2 + คิดรายเดือน / ทั้งปี
//   ตารางจำลองตามภาพชีตจริง (ผู้ใช้ส่งมา 2026-12-02) · TikTok ไม่ใส่ Target ตั้งแต่ ก.ย. = เปลี่ยนวิธี commit
import { describe, expect, test } from "bun:test";
import { commitMonth, commitTotal, commitYear, diffText, monthRanges } from "@/lib/commit-hours";
import { parseCommitHours } from "@/lib/cost-sheet";

const HEAD = ["Forecast", "Actual", "Forecast", "Actual", "Forecast", "Actual", "Forecast", "Actual", "Forecast"];
const MONTHS = ["Nov 2026", "Oct 2026", "Oct 2026", "Sep 2026", "Sep 2026", "Aug 2026", "Aug 2026", "Jul 2026", "Jul 2026"];
const row = (label: string, ...v: (number | string)[]) => [label, ...v.map(String)];
const rows: unknown[][] = [
  ["", ...HEAD], ["THB", ...MONTHS],
  row("Shopee"), row("In-house", 231600, 216300), row("Total", 401400, 407067.2), row("Target"),
  ["", ...HEAD], ["HR", ...MONTHS],
  row("Shopee"),
  row("In-house", 386, 360.5, 358, 355.5, 361, 354.5, 360, 370.5, 378),
  row("Total", 604, 612.5, 626, 582.5, 585, 573.5, 580, 551.5, 559),
  row("Target", 625, 613, 613, 580, 580, 569, 569, 540, 540),
  row("Plan vs Target", "", "99.92%", "102.12%", "100.43%", "100.86%", "100.79%", "101.93%", "102.13%", "103.52%"),
  row("Tiktok"),
  row("In-house partime", 534, 570, 552, 534, 512, 539, 518, 556, 504),
  row("Total", 742, 785.5, 765, 712.5, 719, 741, 722, 716, 718),
  row("Target", "", "", "", "", "", 700, 700, 690, 690),
  row("Plan vs Target", "", "", "", "#DIV/0!", "#DIV/0!", "105.86%", "103.14%", "103.77%", "104.06%"),
  row("Admin Tiktok"),
  row("In-house Fulltime", 410, 422, 410, 410, 410, 410, 410, 410, 410),
  row("Total", 654, 682, 672, 597, 632, 647, 628, 620, 624),
  row("Target"),
  row("Total all", 1346, 1398, 1391, 1295, 1304, 1314.5, 1302, 1267.5, 1277),
];

describe("อ่านตาราง HR (Sum 2)", () => {
  const cells = parseCommitHours(rows);
  const at = (month: string, group: string) => cells.find((c) => c.month === month && c.group === group);
  test("Total / Target ของแต่ละกลุ่ม · Target อ่านได้จากช่อง Actual หรือ Forecast", () => {
    expect(at("2026-10", "Shopee")).toEqual({ month: "2026-10", group: "Shopee", actual: 612.5, forecast: 626, target: 613 });
    expect(at("2026-11", "Shopee")).toEqual({ month: "2026-11", group: "Shopee", actual: null, forecast: 604, target: 625 });
    expect(at("2026-08", "TikTok")).toMatchObject({ actual: 741, forecast: 722, target: 700 });
    expect(at("2026-09", "TikTok")).toMatchObject({ actual: 712.5, target: null });
    expect(at("2026-10", "Admin TikTok")).toMatchObject({ actual: 682, target: null });
  });
  test("ไม่ใช้ตาราง THB / แถว Total all · ไม่มีตาราง HR = []", () => {
    expect(cells.every((c) => c.actual === null || c.actual < 1000)).toBe(true);
    expect(parseCommitHours(rows.slice(0, 6))).toEqual([]);
  });
});

describe("คิด commit", () => {
  const THIS = "2026-12";
  test("เดือนที่จบแล้ว: ตาม commit / ขาด · ส่วนต่าง = Actual - Target", () => {
    expect(commitMonth({ month: "2026-10", group: "Shopee", actual: 612.5, forecast: 626, target: 613 }, THIS)).toMatchObject({ status: "short", diff: -0.5 });
    expect(commitMonth({ month: "2026-08", group: "TikTok", actual: 741, forecast: 722, target: 700 }, THIS)).toMatchObject({ status: "met", diff: 41 });
  });
  test("ไม่ได้ใส่ Target = เปลี่ยนวิธี commit · ยังไม่จบ / ยังไม่กรอก Actual = แผน (Forecast)", () => {
    expect(commitMonth({ month: "2026-09", group: "TikTok", actual: 712.5, forecast: 719, target: null }, THIS)).toMatchObject({ status: "changed", diff: null });
    expect(commitMonth({ month: "2026-11", group: "Shopee", actual: null, forecast: 604, target: 625 }, THIS)).toMatchObject({ status: "plan", hours: 604, diff: -21 });
    expect(commitMonth({ month: "2026-12", group: "Shopee", actual: 300, forecast: 620, target: 625 }, THIS)).toMatchObject({ status: "plan", hours: 300 });
  });
  test("ทั้งปี: นับเฉพาะเดือนที่จบแล้ว มี Target และ Actual", () => {
    const [shopee, tiktok, admin] = commitYear(parseCommitHours(rows), THIS);
    // ก.ค.-ต.ค.: Actual 551.5 + 573.5 + 582.5 + 612.5 = 2320 · Target 540 + 569 + 580 + 613 = 2302
    expect(shopee).toMatchObject({ group: "Shopee", counted: 4, metCount: 3, target: 2302, actual: 2320, diff: 18, planned: ["2026-11"] });
    expect(tiktok).toMatchObject({ group: "TikTok", counted: 2, metCount: 2, target: 1390, actual: 1457, diff: 67, changed: ["2026-09", "2026-10", "2026-11"] });
    expect(admin).toMatchObject({ group: "Admin TikTok", counted: 0, target: 0, pct: null });
    expect(admin.changed.length).toBe(5);
  });
  test("ข้อความส่วนต่าง", () => {
    expect(diffText(18)).toBe("+18 ชม.");
    expect(diffText(-0.5)).toBe("−0.5 ชม.");
    expect(diffText(null)).toBe("-");
  });
  test("เดือนนี้ยังไม่ใส่ Target แต่เดือนก่อนมี = ยังไม่ได้ใส่ Target (ไม่ใช่เปลี่ยนวิธี commit) · ต่อเนื่องจากเดือนที่ไม่มี Target = เปลี่ยนวิธี", () => {
    const [shopee, tiktok] = commitYear([
      { month: "2026-11", group: "Shopee", actual: 640, forecast: 604, target: 625 },
      { month: "2026-12", group: "Shopee", actual: null, forecast: 620, target: null },
      { month: "2026-11", group: "TikTok", actual: 800, forecast: 742, target: null },
      { month: "2026-12", group: "TikTok", actual: null, forecast: 750, target: null },
    ], "2026-12");
    expect(shopee.months[1].status).toBe("awaiting");
    expect(shopee.awaiting).toEqual(["2026-12"]);
    expect(shopee.changed).toEqual([]);
    expect(tiktok.changed).toEqual(["2026-11", "2026-12"]);
    expect(tiktok.awaiting).toEqual([]);
  });
});

describe("รวมทุกแพลตฟอร์ม", () => {
  test("รวมชั่วโมงจริง ÷ รวม Target ของเดือนที่นับของแต่ละกลุ่ม (ถ่วงตามชั่วโมง) · ไม่นับกลุ่มที่ไม่มี Target · ช่วงเดียวกัน", () => {
    const t = commitTotal(commitYear(parseCommitHours(rows), "2026-12"))!;
    // Shopee ก.ค.-ต.ค. 2320 / 2302 + TikTok ก.ค.-ส.ค. 1457 / 1390
    expect(t).toMatchObject({ target: 3692, actual: 3777, diff: 85, excluded: ["Admin TikTok"] });
    expect(t.pct).toBeCloseTo(3777 / 3692, 6);
    expect(t.parts.map((p) => [p.group, p.months.length, p.target])).toEqual([["Shopee", 4, 2302], ["TikTok", 2, 1390]]);
    // ก.ค.-ส.ค. ทั้งสองกลุ่ม: Shopee 551.5 + 573.5 / 540 + 569 · TikTok 716 + 741 / 690 + 700
    expect(t.same).toMatchObject({ months: ["2026-07", "2026-08"], target: 2499, actual: 2582, diff: 83 });
  });
  test("กลุ่มที่เทียบได้ไม่ถึง 2 กลุ่ม = null · นับเดือนเดียวกันหมด = ไม่มีช่วงเดียวกัน", () => {
    const cell = (group: "Shopee" | "TikTok", month: string, actual: number, target: number | null) => ({ month, group, actual, forecast: null, target });
    expect(commitTotal(commitYear([cell("Shopee", "2026-01", 10, 8), cell("TikTok", "2026-01", 5, null)], "2026-12"))).toBeNull();
    const t = commitTotal(commitYear([cell("Shopee", "2026-01", 10, 8), cell("TikTok", "2026-01", 5, 6)], "2026-12"))!;
    expect(t).toMatchObject({ target: 14, actual: 15, diff: 1, same: null, excluded: [] });
  });
  test("ช่วงเดือน", () => {
    const short = (k: string) => k.slice(5);
    expect(monthRanges(["2026-03", "2026-01", "2026-02", "2026-05"], short)).toBe("01–03, 05");
    expect(monthRanges(["2025-12", "2026-01"], (k) => k)).toBe("2025-12–2026-01");
    expect(monthRanges(["2026-04"], short)).toBe("04");
  });
});

describe("สไลด์ / ไฟล์ตัวเลขของหน้า Commit ชั่วโมง", () => {
  test("สไลด์: ปก + เดือนล่าสุดที่จบ + ภาพรวมทั้งปี + กลุ่มละหน้า · Excel: สรุป + แผ่นละกลุ่ม", async () => {
    const { strFromU8, unzipSync } = await import("fflate");
    const { buildCommitDeck, commitBook } = await import("@/lib/commit-slides");
    const groups = commitYear(parseCommitHours(rows), "2026-12");
    const blob = await buildCommitDeck({ year: "2026", groups, month: "2026-11", shortMonth: (k) => k, monthLabel: (k) => k, exportedAt: "2026-12-02 13:00" });
    const files = unzipSync(new Uint8Array(await blob.arrayBuffer()));
    const slides = Object.keys(files).filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).map((n) => strFromU8(files[n]));
    const has = (t: string) => slides.some((x) => x.includes(t));
    expect(has("Commit ชั่วโมงไลฟ์")).toBe(true);
    expect(has("Commit ชั่วโมง 2026-11<")).toBe(true);
    expect(has("Commit ชั่วโมง ปี 2026<")).toBe(true);
    expect(has("Commit ชั่วโมง Shopee ปี 2026")).toBe(true);
    expect(has("+18 ชม.")).toBe(true);
    // รวมทุกแพลตฟอร์ม: ปก + ตารางสรุปทั้งปี (+ ช่วงเดียวกัน)
    expect(slides.filter((x) => x.includes("รวมทุกแพลตฟอร์ม")).length).toBe(2);
    expect(has("+85 ชม.")).toBe(true);
    expect(has("ช่วงเดียวกัน 2026-07–2026-08")).toBe(true);
    const book = commitBook({ year: "2026", groups, shortMonth: (k) => k, monthLabel: (k) => k });
    expect(book.sheets.map((x) => x.name)).toEqual(["สรุปทั้งปี", "Shopee", "TikTok", "Admin TikTok"]);
    const sum = book.sheets[0].rows;
    expect(sum[4].slice(0, 4)).toMatchObject(["รวมทุกแพลตฟอร์ม", { v: 3692 }, { v: 3777 }, { v: 85 }]);
    expect(sum[4][6]).toBe("Shopee 2026-07–2026-10 (4 เดือน) + TikTok 2026-07–2026-08 (2 เดือน)");
    expect(sum[5].slice(0, 4)).toMatchObject(["ช่วงเดียวกัน 2026-07–2026-08", { v: 2499 }, { v: 2582 }, { v: 83 }]);
  });
});
