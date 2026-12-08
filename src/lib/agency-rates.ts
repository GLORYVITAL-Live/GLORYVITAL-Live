import "server-only";
import { carryRates, type MonthRate } from "@/lib/agency-budget";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * เรท Agency ที่ใช้ในเดือนนี้ (ตาราง agency_rates) — เดือนนี้ไม่ได้ตั้ง = ยึดเรทล่าสุดของเดือนก่อนหน้า (src/lib/agency-budget.ts)
 *   ใช้ทั้งหน้า Cost / Forecast ใน Sum 2 / ไฟล์เบิก MCN ให้ตัวเลขตรงกัน
 */
export async function ratesOf(month: string): Promise<Map<string, MonthRate>> {
  const { data, error } = await createAdminClient().from("agency_rates").select("agency, month, rate").lte("month", month);
  if (error) throw new Error(error.message);
  return carryRates((data ?? []).map((x) => ({ agency: String(x.agency), month: String(x.month), rate: Number(x.rate) })), month);
}

/** เรทอย่างเดียว (agency -> บาท/ชม.) */
export const rateMapOf = (rates: Map<string, MonthRate>) => new Map([...rates].map(([agency, r]) => [agency, r.rate]));
