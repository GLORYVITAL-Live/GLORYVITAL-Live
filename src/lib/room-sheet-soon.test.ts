// เทสการรวบรอบอัปเดตตารางห้องไลฟ์หลังแก้ชีต (bun test)
import { describe, expect, test } from "bun:test";
import { createBatcher } from "@/lib/room-sheet-soon";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("อัปเดตตารางห้องไลฟ์หลังใส่ชื่อแอดมิน", () => {
  test("ใส่ชื่อติดๆ กัน = เขียนครั้งเดียวหลังหยุดแก้", async () => {
    let n = 0;
    const b = createBatcher(async () => { n++; return true; }, 60, 2_000);
    for (let i = 0; i < 4; i++) { b.queue(); await sleep(10); }
    expect(n).toBe(0);
    await sleep(150);
    expect(n).toBe(1);
  });

  test("แก้ต่อเนื่องไม่หยุด = เขียนเมื่อครบเวลาสูงสุด ไม่รอไปเรื่อยๆ", async () => {
    let n = 0;
    const b = createBatcher(async () => { n++; return true; }, 200, 300);
    const end = Date.now() + 450;
    while (Date.now() < end) { b.queue(); await sleep(20); }
    expect(n).toBeGreaterThanOrEqual(1);
  });

  test("เขียนเสร็จแล้วแก้อีก = เขียนรอบใหม่", async () => {
    let n = 0;
    const b = createBatcher(async () => { n++; return true; }, 20, 500);
    b.queue();
    await sleep(100);
    b.queue();
    await sleep(100);
    expect(n).toBe(2);
  });

  test("เขียนไม่ได้ = ลองใหม่ตามจำนวนที่กำหนด แล้วหยุด", async () => {
    let n = 0;
    const b = createBatcher(async () => { n++; return false; }, 20, 500, 2);
    b.queue();
    await sleep(250);
    expect(n).toBe(3);
  });

  test("เซิร์ฟเวอร์จะปิด = ทำงานที่รออยู่ทันที ครั้งเดียว · ไม่มีงานรอ = ไม่ทำ", async () => {
    let n = 0;
    const b = createBatcher(async () => { n++; return true; }, 50, 500);
    await b.flush();
    expect(n).toBe(0);
    b.queue();
    await b.flush();
    expect(n).toBe(1);
    await sleep(120);
    expect(n).toBe(1);
  });

  test("เขียนพลาดครั้งแรก สำเร็จครั้งที่สอง = ไม่เขียนต่อ", async () => {
    let n = 0;
    const b = createBatcher(async () => { if (++n === 1) throw new Error("ทดสอบ"); return true; }, 20, 500, 2);
    b.queue();
    await sleep(250);
    expect(n).toBe(2);
  });
});
