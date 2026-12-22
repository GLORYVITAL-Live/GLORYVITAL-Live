import "server-only";
import { inDailyWindow, nextDailyStart, type DailyJob } from "@/lib/daily";
import { createAdminClient } from "@/lib/supabase/server";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * งานวันละครั้ง (src/lib/daily.ts): หลายที่เรียกพร้อมกันได้ (เว็บเอง / GitHub) ทำจริงแค่ครั้งแรกของวัน
 *   จองไว้ 10 นาทีระหว่างทำ · สำเร็จ = จองต่อถึงรอบพรุ่งนี้ · พลาด (throw) = ปล่อย ให้รอบ 15 นาทีถัดไปลองใหม่
 *   คืน null = ยังไม่ถึงเวลา / วันนี้ทำไปแล้ว / กำลังทำอยู่
 */
export async function onceDaily<T>(job: DailyJob, fn: () => Promise<T>, now = Date.now()): Promise<T | null> {
  if (!inDailyWindow(job, now)) return null;
  const db = createAdminClient(), name = `daily-${job}`, holder = crypto.randomUUID();
  const { data, error } = await db.rpc("try_sync_lock", { p_name: name, p_seconds: 600, p_holder: holder });
  if (error) throw error;
  if (!data) return null;
  let res: T;
  try {
    res = await fn();
  } catch (err) {
    await db.rpc("release_sync_lock", { p_name: name, p_holder: holder });
    throw err;
  }
  const { error: keepErr } = await db.from("sync_locks").update({ locked_until: new Date(nextDailyStart(job, now)).toISOString() }).eq("name", name).eq("holder", holder);
  if (keepErr) console.error(`[daily] จดว่าทำ ${job} แล้วไม่สำเร็จ`, keepErr.message);
  return res;
}

/**
 * ทำงานภายใต้ล็อกชื่อ name (ตาราง sync_locks) ให้มีงานแบบเดียวกันทำได้ทีละหนึ่ง
 * รอได้ไม่เกิน waitMs ถ้ายังไม่ได้ล็อก คืน null (ไม่ทำงาน)
 * ล็อกหมดอายุเองใน 90 วินาที กันค้างถ้าคำขอที่ถือล็อกตายกลางทาง
 */
export async function withSyncLock<T>(name: string, fn: () => Promise<T>, waitMs = 25_000): Promise<T | null> {
  const db = createAdminClient();
  const holder = crypto.randomUUID();
  const deadline = Date.now() + waitMs;
  for (;;) {
    const { data, error } = await db.rpc("try_sync_lock", { p_name: name, p_seconds: 90, p_holder: holder });
    if (error) throw error;
    if (data) break;
    if (Date.now() > deadline) return null;
    await sleep(700);
  }
  try {
    return await fn();
  } finally {
    await db.rpc("release_sync_lock", { p_name: name, p_holder: holder });
  }
}
