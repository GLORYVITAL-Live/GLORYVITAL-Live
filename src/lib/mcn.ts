import "server-only";
import { fetchAll } from "@/lib/data";
import type { McnClaim } from "@/lib/mcn-calc";
import { spanLen } from "@/lib/plan-clash";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me } from "@/lib/types";

/** กลุ่ม MCN ในแพลน / เรท Agency / หน้า Cost */
export const MCN = "MCN";

/**
 * Owner คนนี้ดู Cost ฝั่ง MCN ได้ไหม (staff.can_view_mcn · SQL 20261207000000_view_mcn)
 *   null = ยังไม่ได้รัน SQL (ใช้กติกาเดิม: บัญชีที่ดู Data analytics ได้จำกัดไม่เห็น MCN)
 */
export async function mcnAccess(me: Me): Promise<boolean | null> {
  if (!me.owner) return false;
  const { data, error } = await createAdminClient().from("staff").select("can_view_mcn").eq("id", me.owner.id).maybeSingle();
  if (error) return /can_view_mcn/.test(error.message) ? null : false;
  return data?.can_view_mcn === true;
}

/** ไฟล์เบิก MCN ของเดือน: คิวกลุ่ม MCN ในแพลน (ทั้งเดือน รวมที่ยังไม่ถึงเวลา) + เรทของเดือน */
export async function mcnClaim(month: string, first: string, last: string): Promise<McnClaim> {
  const db = createAdminClient();
  type Row = { platform: string; live_date: string; start_time: string; end_time: string };
  const [rows, rate] = await Promise.all([
    fetchAll<Row>((a, b) => db.from("agency_slots").select("platform, live_date, start_time, end_time")
      .eq("agency", MCN).gte("live_date", first).lte("live_date", last).order("id").range(a, b) as never),
    db.from("agency_rates").select("rate").eq("agency", MCN).eq("month", month).maybeSingle()
      .then(({ data, error }) => (error || data?.rate === null || data?.rate === undefined ? null : Number(data.rate))),
  ]);
  return {
    month, rate,
    slots: rows.map((x) => {
      const span = { start: x.start_time.slice(0, 5), end: x.end_time.slice(0, 5) };
      return { date: x.live_date, platform: x.platform, ...span, hours: Math.round((spanLen(span) / 60) * 100) / 100 };
    }),
  };
}
