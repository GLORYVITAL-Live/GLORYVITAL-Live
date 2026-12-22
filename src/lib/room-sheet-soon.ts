import { roomMonths } from "@/lib/room-sheet";

// อัปเดตตารางห้องไลฟ์ + สรุปจำนวนสล็อตใต้ตาราง ไม่กี่นาทีหลังใส่ / แก้ / ลบชื่อแอดมินในแท็บ Admin เสริม (ผู้ใช้ขอ 2026-12-15)
//   เดิมรอรอบต้นชั่วโมงอย่างเดียว (ช้าสุดเกือบ 1 ชม.) · รอบต้นชั่วโมงยังอยู่เป็นตัวสำรอง (เช่น deploy ระหว่างรอ = รอบนี้หาย)
//   ทีมใส่ชื่อทีละช่องติดๆ กัน → รอให้หยุดแก้ก่อนแล้วเขียนทีเดียว · แก้ต่อเนื่องไม่หยุด = เขียนอย่างช้าทุก MAX_MS

/** หยุดแก้นานเท่านี้ = เขียน */
export const QUIET_MS = 60_000;
/** แก้ต่อเนื่อง = เขียนไม่ช้ากว่านี้นับจากการแก้ครั้งแรกที่ยังไม่ได้เขียน */
export const MAX_MS = 3 * 60_000;
/** เขียนไม่ได้ (รอบอื่นเขียนอยู่ / Google ขัดข้อง) = ลองใหม่อีกกี่ครั้ง แล้วปล่อยให้รอบต้นชั่วโมงทำ */
const RETRIES = 2;

/** รอบเขียนแบบรวบ: เรียก queue() กี่ครั้งก็ได้ · run คืน false / โยน error = ลองใหม่ */
export function createBatcher(run: () => Promise<boolean>, quietMs = QUIET_MS, maxMs = MAX_MS, retries = RETRIES, what = "อัปเดตตารางห้องไลฟ์หลังแก้ชีต") {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstAt = 0;
  const fire = async (left: number) => {
    timer = null;
    const done = await run().catch((err) => {
      console.warn(`${what}ไม่สำเร็จ:`, String((err as Error)?.message ?? err));
      return false;
    });
    // มีการแก้ใหม่เข้ามาระหว่างเขียน = มีรอบใหม่รออยู่แล้ว ไม่ต้องตั้งซ้ำ
    if (!done && left > 0 && !timer) {
      firstAt = Date.now();
      start(quietMs, left - 1);
    }
  };
  const start = (ms: number, left: number) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => { void fire(left); }, ms);
    timer.unref?.(); // ไม่รั้งเซิร์ฟเวอร์ไว้ตอนปิด (deploy ใหม่)
  };
  return {
    queue(now = Date.now()) {
      if (!timer) firstAt = now;
      start(Math.max(0, Math.min(quietMs, firstAt + maxMs - now)), retries);
    },
    /** มีงานรออยู่ = ทำทันทีไม่รอครบเวลา (เซิร์ฟเวอร์กำลังจะปิด) */
    async flush() {
      if (!timer) return;
      clearTimeout(timer);
      await fire(0);
    },
  };
}

/** จดว่าต้องอัปเดตตารางห้องไลฟ์ (เดือนนี้ + เดือนหน้า) เร็วๆ นี้ — คืนทันที เขียนจริงทีหลังในเบื้องหลัง */
export function queueRoomSheet() {
  // globalThis: แต่ละ route อาจโหลดไฟล์นี้คนละชุด ต้องใช้ตัวจับเวลาเดียวกัน
  const g = globalThis as { __gloryRoomSheetSoon?: ReturnType<typeof createBatcher> };
  g.__gloryRoomSheetSoon ??= createBatcher(async () => {
    const { syncRoomSheet } = await import("@/lib/room-sheet-sync");
    const res = await syncRoomSheet(roomMonths(Date.now()), { waitMs: 20_000 });
    return !("skipped" in res);
  });
  g.__gloryRoomSheetSoon.queue();
}
