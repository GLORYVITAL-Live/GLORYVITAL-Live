// เทสการอ่านไฟล์ Export ไลฟ์ (bun test): จำนวนชิ้นที่ขายต้องไม่กลายเป็น 0 เงียบ ๆ เมื่อชื่อคอลัมน์เปลี่ยน / ไม่มีคอลัมน์
import { describe, expect, test } from "bun:test";
import { metricOf, parseRows, totalsOf } from "@/lib/live-stats";

const SHOPEE_HEAD = ["User Id", "ชื่อ Live", "เวลาเริ่มต้น", "ระยะเวลา", "ยอดขาย(คำสั่งซื้อที่ยืนยันแล้ว)", "คำสั่งซื้อ(คำสั่งซื้อที่ยืนยันแล้ว)", "ผู้ชมทั้งหมด"];
const shopeeRow = (start: string, gmv: number, orders: number) => ["123", "ไลฟ์", start, "02:00:00", String(gmv), String(orders), "500"];
const items = (rows: string[][]) => metricOf("items").value(totalsOf(parseRows(rows).sessions));

describe("ชิ้นที่ขาย (Shopee)", () => {
  test("ชื่อคอลัมน์ตรงตามเดิม อ่านได้ ไม่มีคำเตือน", () => {
    const rows = [[...SHOPEE_HEAD, "สินค้าที่ขายได้(คำสั่งซื้อที่ยืนยันแล้ว)"], [...shopeeRow("24-11-2026 10:00", 1000, 10), "12"]];
    expect(items(rows)).toBe(12);
    expect(parseRows(rows).warnings).toEqual([]);
  });

  test("ชื่อคอลัมน์มีเว้นวรรค / วงเล็บเต็มความกว้าง ยังอ่านได้", () => {
    expect(items([[...SHOPEE_HEAD, "สินค้าที่ขายได้ (คำสั่งซื้อที่ยืนยันแล้ว)"], [...shopeeRow("24-11-2026 10:00", 1000, 10), "12"]])).toBe(12);
    expect(items([[...SHOPEE_HEAD, "สินค้าที่ขายได้（คำสั่งซื้อที่ยืนยันแล้ว）"], [...shopeeRow("24-11-2026 10:00", 1000, 10), "9"]])).toBe(9);
  });

  test("ชื่อคอลัมน์เปลี่ยนไปแต่ยังมีคำว่า สินค้าที่ขาย ยังอ่านได้", () => {
    expect(items([[...SHOPEE_HEAD, "จำนวนสินค้าที่ขาย (คำสั่งซื้อที่ยืนยันแล้ว)"], [...shopeeRow("24-11-2026 10:00", 1000, 10), "15"]])).toBe(15);
  });

  test("ไม่มีคอลัมน์ชิ้นที่ขาย: เตือน และตัวชี้วัดเป็น ไม่มีข้อมูล (ไม่ใช่ 0)", () => {
    const rows = [SHOPEE_HEAD, shopeeRow("24-11-2026 10:00", 1000, 10)];
    expect(parseRows(rows).warnings.length).toBe(1);
    expect(items(rows)).toBeNull();
  });

  test("คอลัมน์มีแต่ว่าง ทุกไลฟ์ที่มีออเดอร์: เตือน และไม่มีข้อมูล", () => {
    const rows = [[...SHOPEE_HEAD, "สินค้าที่ขายได้(คำสั่งซื้อที่ยืนยันแล้ว)"], [...shopeeRow("24-11-2026 10:00", 1000, 10), "-"]];
    expect(parseRows(rows).warnings.length).toBe(1);
    expect(items(rows)).toBeNull();
  });

  test("ไลฟ์ไม่มีออเดอร์ ชิ้นเป็น 0 ได้ตามจริง", () => {
    const rows = [[...SHOPEE_HEAD, "สินค้าที่ขายได้(คำสั่งซื้อที่ยืนยันแล้ว)"], [...shopeeRow("24-11-2026 10:00", 0, 0), "0"]];
    expect(parseRows(rows).warnings).toEqual([]);
    expect(items(rows)).toBe(0);
  });
});

describe("ชิ้นที่ขาย (TikTok)", () => {
  const HEAD = ["Creator ID", "Creator", "Launched Time", "Duration", "LIVE-attributed GMV (฿)", "Orders Paid", "Viewers"];
  const row = ["111", "GLORY VITAL", "2026/11/24/ 19:30", "4h 0min", "5000", "20", "900"];
  test("ชื่อเดิมอ่านได้ / ไม่มีคอลัมน์ = ไม่มีข้อมูล", () => {
    expect(items([[...HEAD, "LIVE-attributed items sold"], [...row, "25"]])).toBe(25);
    expect(items([HEAD, row])).toBeNull();
  });
});
