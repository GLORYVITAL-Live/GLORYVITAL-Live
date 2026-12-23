// ตารางที่สำรองลง Google Drive (src/lib/backup.ts) + ลำดับ / คีย์ที่ใช้ตอนกู้คืน (scripts/restore-backup.ts)
//   เพิ่มตารางใหม่ใน supabase/migrations แล้วลืมใส่ที่นี่ = เทส backup-tables.test.ts ไม่ผ่าน (CI ขึ้นกากบาทแดง)

/** ตาราง -> คีย์หลัก (ใช้เรียงตอนอ่านทีละ 1000 แถว: ต้องไม่ซ้ำกัน ไม่งั้นแถวตกหล่นระหว่างหน้า) · เรียงตารางแม่ก่อนตารางลูก */
export const BACKUP_TABLES: Record<string, readonly string[]> = {
  staff: ["id"], settings: ["id"],
  mc_slots: ["id"], admin_slots: ["id"], agency_slots: ["id"], agency_adjusted: ["agency", "live_date"], agency_rates: ["agency", "month"],
  booking_logs: ["id"], live_proofs: ["id"], live_proof_slots: ["mc_slot_id"],
  live_sessions: ["id"], live_trends: ["platform", "account_id", "started_at"], live_campaigns: ["id"],
  live_targets: ["platform", "account_id", "month"], live_day_tags: ["platform", "day"], ceo_sessions: ["id"],
  // เงิน: ค่าจ้างรายเดือน / ปิดรอบ / บันทึกการโอน / สลิป / Forecast
  pay_docs: ["email"], pay_periods: ["id"], pay_month_rates: ["staff_id", "month"], pay_payments: ["id"], pay_slips: ["id"], cost_forecasts: ["month"],
  // ใบ 50 ทวิ + เอกสารยืนยันการรับเงิน (ไฟล์อยู่ใน Drive แล้ว เก็บแค่ข้อมูล)
  tawi_docs: ["id"], pay_receipts: ["id"], receipt_files: ["id"], mcn_receipts: ["id"],
  // ใบเบิกประจำเดือน (รูปบิลสำรองแยก: BACKUP_BUCKETS)
  claim_months: ["month"], claim_rides: ["id"], claim_receipts: ["id"],
  equipment: ["id"], equipment_loans: ["id"], equipment_loan_items: ["loan_id", "equipment_id"],
  slot_swaps: ["id"], mc_quota: ["month", "staff_id"], live_briefs: ["platform", "date_from", "date_to"], look_refs: ["gender"],
  training_items: ["id"], training_views: ["id"], push_subscriptions: ["id"],
};

/** ตารางที่ตั้งใจไม่สำรอง */
export const NOT_BACKED_UP: Record<string, string> = {
  sheet_jobs: "คิวงานชั่วคราว", calendar_jobs: "คิวงานชั่วคราว", sync_locks: "ล็อกชั่วคราว",
  notifications: "แจ้งเตือนในเว็บ เก็บแค่ 60 วัน", agency_budgets: "ตารางเก่า เลิกใช้แล้ว (แทนด้วย agency_rates)",
};

/** คอลัมน์ที่ฐานข้อมูลคำนวณเอง (generated always) ใส่ค่าตอนกู้คืนไม่ได้ */
export const GENERATED_COLS: Record<string, readonly string[]> = {
  mc_slots: ["is_cancelled"], admin_slots: ["is_cancelled", "needs_extra_admin"],
};

/** ที่เก็บรูปที่ยังไม่มีสำเนาใน Drive -> ชื่อโฟลเดอร์ (รูปหลักฐาน / เอกสารทำเบิก / อุปกรณ์ ขึ้น Drive ทางอื่นอยู่แล้ว) */
export const BACKUP_BUCKETS: Record<string, string> = { claims: "รูปบิลใบเบิก", "live-briefs": "รูปเฟรมไลฟ์และการแต่งตัว" };

export const KEEP_DAYS = 14;
export const KEEP_WEEKS = 12;

const DAY = 86400_000;
/** สัปดาห์ (เริ่มวันจันทร์ เวลาไทย) ของเวลานี้ */
const weekOf = (t: number) => Math.floor((Math.floor((t + 7 * 3600_000) / DAY) + 3) / 7);

/** ไฟล์สำรองที่ทิ้งได้: เก็บ 14 ไฟล์ล่าสุด + ไฟล์ล่าสุดของแต่ละสัปดาห์ย้อนหลัง 12 สัปดาห์ */
export function backupsToTrash<T extends { createdTime?: string | null }>(files: T[], now = Date.now()): T[] {
  const sorted = [...files].filter((f) => f.createdTime).sort((a, b) => Date.parse(b.createdTime!) - Date.parse(a.createdTime!));
  const weeks = new Set<number>();
  return sorted.filter((f, i) => {
    const week = weekOf(Date.parse(f.createdTime!));
    const newestOfWeek = !weeks.has(week);
    weeks.add(week);
    return i >= KEEP_DAYS && !(newestOfWeek && weekOf(now) - week < KEEP_WEEKS);
  });
}
