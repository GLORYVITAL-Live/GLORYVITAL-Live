import "server-only";
import { bookingLimits, getSettings } from "@/lib/data";
import { platformLabel } from "@/lib/platform";
import { assignWarnings } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays } from "@/lib/window";
import { workAssignWarnings } from "@/lib/work-rules-db";

type Table = "mc_slots" | "admin_slots";
const hm = (t: string) => t.slice(0, 5);

/**
 * คำเตือนก่อนใส่คนนี้ใน slot นี้ (ไม่บล็อก): เวลาทับกับคิวอื่นของคนนั้น (ดูวันก่อน / วันถัดไปด้วย เผื่อ slot ข้ามเที่ยงคืน)
 *   + เกินโควต้าต่อวัน (bookingLimits ตัวเดียวกับหน้าจอง) เฉพาะ Mc และ Admin เสริม — Admin ประจำทำงานทั้งวันได้ จึงเช็กแค่เวลาทับ
 */
export async function assignCheck(table: Table, id: number, pid: number) {
  const db = createAdminClient();
  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  const role = table === "mc_slots" ? "mc" : "admin";
  type Row = {
    id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    is_cancelled: boolean; confirmed: boolean | null; sheet_tab?: string;
  };
  const cols = `id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed${role === "mc" ? ", sheet_tab" : ""}`;
  const { data: s } = await db.from(table).select(cols).eq("id", id).maybeSingle<Row>();
  if (!s) return [];
  const [{ data: others }, { data: person }, settings] = await Promise.all([
    db.from(table).select(cols).eq(personCol, pid).neq("id", id)
      .gte("live_date", addDays(s.live_date, -1)).lte("live_date", addDays(s.live_date, 1)).overrideTypes<Row[], { merge: false }>(),
    db.from("staff").select("is_extra_admin, is_salaried").eq("id", pid).maybeSingle(),
    getSettings(db),
  ]);
  const span = (r: Row) => ({
    date: r.live_date, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at),
    label: `${platformLabel(r.platform)} ${hm(r.start_time)}–${hm(r.end_time)}`,
  });
  const active = (others ?? []).filter((r) => !r.is_cancelled && r.confirmed !== false);
  // เวลาทับ = ทุกคิว · โควต้าต่อวัน = เฉพาะคิวของหน้าเดียวกัน (TikTok / Shopee นับแยกกัน เหมือนตอนจอง)
  const tab = s.sheet_tab ?? "mc";
  const side = role === "admin" ? "admin" : tab === "shopee" ? "shopee" : "mc";
  const quota = role === "mc" || person?.is_extra_admin ? bookingLimits(settings, side) : null;
  const clash = assignWarnings(span(s), active.map(span), null);
  const daily = quota ? assignWarnings(span(s), active.filter((r) => (r.sheet_tab ?? "mc") === tab).map(span), quota).filter((w) => !w.startsWith("เวลาทับ")) : [];
  // พนักงานประจำ: เกณฑ์ทำงาน (ชั่วโมง / slot ต่อวัน ต่อเดือน · วันทำงานต่อสัปดาห์ · วันหยุดติดกัน) — ตรวจไม่ได้ = ไม่เตือน (ไม่บล็อกการใส่คน)
  // คิว Shopee ไม่นับเกณฑ์ (Mc ประจำมีแค่ทีม TikTok — ผู้ใช้ยืนยัน 2026-12-08)
  const work = person?.is_salaried && tab !== "shopee"
    ? await workAssignWarnings(role, pid, { date: s.live_date, hours: (Date.parse(s.ends_at) - Date.parse(s.starts_at)) / 3600_000 }).catch((err) => {
      console.warn("ตรวจเกณฑ์ทำงานไม่สำเร็จ:", err);
      return [];
    })
    : [];
  return [...clash, ...daily, ...work];
}
