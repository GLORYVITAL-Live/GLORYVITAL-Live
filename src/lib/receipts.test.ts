// เทสเอกสารยืนยันการรับเงิน (bun test) — ชื่อในเทสเป็นชื่อสมมติ
import { describe, expect, test } from "bun:test";
import {
  bkkMonth, cleanReason, cleanRequiredFrom, earlyReceiptMonths, pickReceiptRound, receiptFolders, receiptMonthOk, receiptRole,
  receiptRoundFolder, receiptState, shiftMonth, sniffType, RECEIPT_NO_ROUND, RECEIPT_REASON_MAX,
} from "@/lib/receipts";
import { tawiAccess } from "@/lib/tawi-verify";

// 20 ต.ค. 2026 10:00 เวลาไทย
const NOW = Date.UTC(2026, 9, 20, 3);
const KEY = "สมใจใจดี";

describe("ต้องส่งเอกสารรับเงินไหม", () => {
  test("เดือนก่อนเริ่มบังคับ / ไม่บังคับ = none", () => {
    expect(receiptState("2026-05", "2026-06")).toBe("none");
    expect(receiptState("2026-09", null)).toBe("none");
    expect(receiptState("2026-09", null, { status: "rejected" })).toBe("none");
  });
  test("ตั้งแต่เดือนเริ่ม: ไม่มี = missing · ส่งแล้ว = ok · ไม่ผ่าน = rejected", () => {
    expect(receiptState("2026-06", "2026-06")).toBe("missing");
    expect(receiptState("2026-09", "2026-06", null)).toBe("missing");
    expect(receiptState("2026-09", "2026-06", { status: "ok" })).toBe("ok");
    expect(receiptState("2026-09", "2026-06", { status: "rejected" })).toBe("rejected");
  });
  test("ค่าตั้งเดือนเริ่ม: ว่าง / ผิดรูปแบบ = ไม่บังคับ", () => {
    expect(cleanRequiredFrom("2026-06")).toBe("2026-06");
    expect(cleanRequiredFrom(" 2026-06 ")).toBe("2026-06");
    expect(cleanRequiredFrom("")).toBeNull();
    expect(cleanRequiredFrom(null)).toBeNull();
    expect(cleanRequiredFrom("2026-6")).toBeNull();
    expect(cleanRequiredFrom("2026-13")).toBeNull();
  });
});

describe("ดาวน์โหลดใบ 50 ทวิ + เอกสารรับเงิน", () => {
  const me = { viewer: false, mine: true, docKey: KEY, verifiedKeys: [KEY] };
  test("เดือนก่อนเริ่มบังคับ (none) / ส่งแล้ว = ok", () => {
    expect(tawiAccess({ ...me, receipt: "none" })).toBe("ok");
    expect(tawiAccess({ ...me })).toBe("ok");
    expect(tawiAccess({ ...me, receipt: "ok" })).toBe("ok");
  });
  test("ยังไม่ส่ง = receipt · ไม่ผ่าน = rejected", () => {
    expect(tawiAccess({ ...me, receipt: "missing" })).toBe("receipt");
    expect(tawiAccess({ ...me, receipt: "rejected" })).toBe("rejected");
  });
  test("ยังไม่ยืนยันตัวตน = verify ก่อน (แม้ยังไม่ส่งเอกสาร)", () => {
    expect(tawiAccess({ ...me, verifiedKeys: [], receipt: "missing" })).toBe("verify");
    expect(tawiAccess({ ...me, verifiedKeys: null, receipt: "missing" })).toBe("updating");
  });
  test("Owner ที่ดูเอกสารได้ = เปิดได้เสมอ · ไม่ใช่ของตัวเอง = forbidden", () => {
    expect(tawiAccess({ ...me, viewer: true, receipt: "missing" })).toBe("ok");
    expect(tawiAccess({ ...me, viewer: true, receipt: "rejected" })).toBe("ok");
    expect(tawiAccess({ ...me, mine: false, receipt: "ok" })).toBe("forbidden");
  });
});

describe("เดือนที่ส่งได้", () => {
  test("เดือนปัจจุบัน / ย้อนหลังไม่เกิน 18 เดือน (เวลาไทย)", () => {
    expect(bkkMonth(NOW)).toBe("2026-10");
    // 31 ต.ค. 23:30 UTC = 1 พ.ย. เวลาไทย
    expect(bkkMonth(Date.UTC(2026, 9, 31, 17, 30))).toBe("2026-11");
    expect(receiptMonthOk("2026-10", [], NOW)).toBe(true);
    expect(receiptMonthOk("2025-04", [], NOW)).toBe(true);
    expect(receiptMonthOk("2025-03", [], NOW)).toBe(false);
  });
  test("เดือนอนาคต / ผิดรูปแบบ = ไม่ได้ · เดือนที่มีใบ 50 ทวิ = ได้เสมอ", () => {
    expect(receiptMonthOk("2026-11", [], NOW)).toBe(false);
    expect(receiptMonthOk("2026-1", [], NOW)).toBe(false);
    expect(receiptMonthOk(undefined, [], NOW)).toBe(false);
    expect(receiptMonthOk("2024-01", ["2024-01"], NOW)).toBe(true);
  });
  test("เลื่อนเดือนข้ามปี", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-10", -18)).toBe("2025-04");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});

describe("ส่งเอกสารไว้ก่อนใบ 50 ทวิเข้าระบบ", () => {
  // 4 พ.ย. 2026 เวลาไทย
  const NOV = Date.UTC(2026, 10, 4, 3);
  const base = { requiredFrom: "2026-09", slipMonths: [], sentMonths: [], docMonths: [], now: NOV };
  test("เดือนที่มีสลิปแต่ยังไม่มีใบ = ส่งได้ ใหม่ก่อน", () => {
    expect(earlyReceiptMonths({ ...base, slipMonths: ["2026-10", "2026-11"] })).toEqual(["2026-11", "2026-10"]);
  });
  test("เดือนที่มีใบแล้ว = ไม่ซ้ำ (ส่งจากแถวของใบนั้น)", () => {
    expect(earlyReceiptMonths({ ...base, slipMonths: ["2026-09", "2026-10"], docMonths: ["2026-09"] })).toEqual(["2026-10"]);
  });
  test("ส่งไว้แล้วแต่ไม่มีสลิป = ยังเห็นสถานะ · สลิป + ส่งแล้วเดือนเดียวกัน = แถวเดียว", () => {
    expect(earlyReceiptMonths({ ...base, sentMonths: ["2026-10"] })).toEqual(["2026-10"]);
    expect(earlyReceiptMonths({ ...base, slipMonths: ["2026-10"], sentMonths: ["2026-10"] })).toEqual(["2026-10"]);
  });
  test("ก่อนเดือนเริ่มบังคับ / เดือนอนาคต / ไม่บังคับ = ไม่แสดง", () => {
    expect(earlyReceiptMonths({ ...base, slipMonths: ["2026-08", "2026-12"] })).toEqual([]);
    expect(earlyReceiptMonths({ ...base, requiredFrom: null, slipMonths: ["2026-10"] })).toEqual([]);
  });
  test("ไม่มีสลิป ไม่มีเอกสาร (เช่น พนักงานประจำ) = ไม่แสดง", () => {
    expect(earlyReceiptMonths(base)).toEqual([]);
  });
});

describe("โฟลเดอร์ / ชื่อไฟล์ใน Drive", () => {
  test("โฟลเดอร์ปี + เดือนแบบ '10 October' · ก่อน ธ.ค. 2026 ไม่มีชั้นรอบเบิก", () => {
    expect(receiptFolders("2026-10")).toEqual({ year: "2026", month: "10 October", round: null });
    expect(receiptFolders("2026-06", "2026-06-03")).toEqual({ year: "2026", month: "06 June", round: null });
    expect(receiptFolders("2026-11", "2026-11-04").round).toBeNull();
  });
  test("ตั้งแต่ ธ.ค. 2026: โฟลเดอร์รอบเบิก 'รอบเบิก วว.ดด.ปปปป' · ไม่รู้วันที่ = ยังไม่ระบุรอบเบิก", () => {
    expect(receiptFolders("2026-12", "2026-12-04")).toEqual({ year: "2026", month: "12 December", round: "รอบเบิก 04.12.2026" });
    expect(receiptFolders("2027-01", "2027-01-15").round).toBe("รอบเบิก 15.01.2027");
    expect(receiptFolders("2026-12").round).toBe(RECEIPT_NO_ROUND);
    expect(receiptRoundFolder("ผิดรูปแบบ")).toBe(RECEIPT_NO_ROUND);
  });
  test("รอบเบิก: รอบสลิปล่าสุดของคนนี้ในเดือนนั้น · ไม่มี = รอบหลักของเดือน · ไม่มีสลิปเลย = null", () => {
    const all = ["2026-12-04", "2026-12-04", "2026-12-04", "2026-12-11", "2026-11-04", null];
    expect(pickReceiptRound("2026-12", ["2026-12-04"], all)).toBe("2026-12-04");
    // โอน 2 รอบในเดือนเดียว = รอบหลัง
    expect(pickReceiptRound("2026-12", ["2026-12-11", "2026-12-04"], all)).toBe("2026-12-11");
    // สลิปของคนนี้อยู่เดือนอื่น / ยังไม่จับคู่ = รอบที่สลิปมากสุดของเดือน
    expect(pickReceiptRound("2026-12", ["2026-11-04"], all)).toBe("2026-12-04");
    expect(pickReceiptRound("2026-12", [], ["2026-12-04", "2026-12-11"])).toBe("2026-12-11");
    expect(pickReceiptRound("2026-12", [], ["2026-11-04", null])).toBeNull();
  });
  test("Mc หรือ Admin: ตามบทบาทที่ใบ 50 ทวิจับคู่ · ไม่ชัด = Mc", () => {
    expect(receiptRole(["mc", "admin"], ["admin"])).toBe("admin");
    expect(receiptRole(["mc", "admin"], ["mc", "admin"])).toBe("mc");
    expect(receiptRole(["mc", "admin"], [])).toBe("mc");
    expect(receiptRole(["admin"], [])).toBe("admin");
    expect(receiptRole(["mc"], [])).toBe("mc");
  });
});

describe("ตรวจไฟล์", () => {
  const bytes = (...xs: (number | string)[]) =>
    new Uint8Array(xs.flatMap((x) => (typeof x === "string" ? [...x].map((c) => c.charCodeAt(0)) : [x])));
  test("ชนิดจากไบต์แรก", () => {
    expect(sniffType(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(sniffType(bytes(0x89, "PNG", 0x0d, 0x0a))).toBe("image/png");
    expect(sniffType(bytes("RIFF", 0, 0, 0, 0, "WEBP"))).toBe("image/webp");
    expect(sniffType(bytes("%PDF-1.7"))).toBe("application/pdf");
    expect(sniffType(bytes("<html>"))).toBe("");
    expect(sniffType(new Uint8Array())).toBe("");
  });
  test("เหตุผลไม่ผ่าน: ตัดช่องว่าง / จำกัดความยาว", () => {
    expect(cleanReason("  รูป\nไม่ชัด  ")).toBe("รูป ไม่ชัด");
    expect(cleanReason(null)).toBe("");
    expect(cleanReason("ก".repeat(500)).length).toBe(RECEIPT_REASON_MAX);
  });
});
