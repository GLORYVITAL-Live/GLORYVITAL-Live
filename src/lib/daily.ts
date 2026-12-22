// งานวันละครั้ง: เวลาที่รันได้ (เวลาไทย) — เว็บเรียกเองจาก src/lib/cron-timer.ts · GitHub Actions เป็นตัวสำรอง
//   เดิมพึ่ง GitHub อย่างเดียว ซึ่งเริ่มช้าไม่แน่นอน (ธ.ค. 2026: เมล / แจ้งเตือน "สรุปเช้า" ออกตี 2 ถึง 1 ทุ่ม)

export type DailyJob = "backup" | "calendar";
/** ชั่วโมงที่เริ่มรันได้ (เวลาไทย) */
export const DAILY_HOUR: Record<DailyJob, number> = { backup: 4, calendar: 7 };
/** เลยเวลานี้แล้วไม่รัน (เมลสรุปเช้าไม่ควรออกกลางคืน) */
const LAST_HOUR = 22;
const HOUR = 3600_000, DAY = 86400_000, BKK = 7 * HOUR;

const hourOf = (now: number) => Math.floor(((now + BKK) % DAY) / HOUR);

/** ตอนนี้อยู่ในช่วงที่งานนี้รันได้ไหม */
export const inDailyWindow = (job: DailyJob, now = Date.now()) => hourOf(now) >= DAILY_HOUR[job] && hourOf(now) < LAST_HOUR;

/** เวลาเริ่มของรอบถัดไป (วันถัดไปตามเวลาไทย ชั่วโมงของงานนี้) */
export function nextDailyStart(job: DailyJob, now = Date.now()) {
  const today = Math.floor((now + BKK) / DAY) * DAY - BKK + DAILY_HOUR[job] * HOUR;
  return now < today ? today : today + DAY;
}
