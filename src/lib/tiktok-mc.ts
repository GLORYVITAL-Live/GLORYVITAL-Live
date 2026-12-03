import "server-only";
import { tiktokMcTrend } from "@/lib/cost";
import { mcCostReport } from "@/lib/mc-cost";
import { createAdminClient } from "@/lib/supabase/server";
import { mergePeople, type TiktokMcPeople, type TiktokMcPerson } from "@/lib/tiktok-mc-calc";
import type { Me } from "@/lib/types";

/**
 * สรุป Mc TikTok ทีมเรา (ผลงาน Mc > สรุป Mc TikTok · ผู้ใช้ขอ 2026-11-26 ให้คนดูแล Mc TikTok (มีบัญชี Owner ฝั่ง Mc) กับเจ้าของดึงสไลด์ได้)
 *   เห็นได้: Owner ที่จัดการฝั่ง Mc ได้ (เห็นค่าจ้าง) และ ดู Analytics ได้ หรือ ติ๊ก "ดูสรุป Mc TikTok" (staff.can_view_tiktok_mc · SQL 20261204000000)
 */
export async function tiktokMcAccess(me: Me) {
  const o = me.owner;
  if (!o?.mc) return false;
  // Data analytics เฉพาะ Shopee ไม่นับเป็นสิทธิ์ดูสรุป TikTok (ยังติ๊ก "ดูสรุป Mc TikTok" แยกได้)
  if (o.see.analytics && o.analyticsPlatform !== "Shopee") return true;
  const { data, error } = await createAdminClient().from("staff").select("can_view_tiktok_mc").eq("id", o.id).maybeSingle();
  return !error && data?.can_view_tiktok_mc === true;
}

/** รายเดือนของทั้งปี */
export const tiktokMcMonths = (year: string) => tiktokMcTrend(year);

/** ราย Mc ของเดือนที่เลือก (ค่าจ้างจากระบบ · GMV ต่อคิว เหมือนความคุ้มค่า Mc ในหน้า Cost) */
export async function tiktokMcPeople(month: string): Promise<TiktokMcPeople> {
  const cost = await mcCostReport(month);
  const people = new Map<string, TiktokMcPerson>();
  for (const c of cost.cells.filter((x) => x.app === "TikTok")) {
    const p = people.get(c.mc) ?? { mc: c.mc, slots: 0, hours: 0, cost: 0, gmv: 0, estHours: 0 };
    p.slots += c.slots; p.hours += c.hours; p.cost += c.cost; p.gmv += c.gmv; p.estHours += c.estHours;
    people.set(c.mc, p);
  }
  const part = cost.byApp?.TikTok;
  return {
    month: cost.month, open: cost.upTo !== null,
    people: [...people.values()].map((p) => ({ ...p, hours: Math.round(p.hours * 100) / 100, gmv: Math.round(p.gmv) })),
    salaried: part?.salaried ?? 0, unknown: part?.unknown ?? { slots: 0, cost: 0 },
  };
}

/**
 * ราย Mc รวมทั้งปี (ม.ค. ถึงเดือนนี้ · ข้ามเดือนที่ไม่มีคิว) — ตัวเลขชุดเดียวกับรายเดือน (ค่าจ้างจากระบบต่อคิว)
 *   โหลดทีละ 3 เดือน ไม่ยิงฐานข้อมูลพร้อมกัน 12 เดือน
 */
export async function tiktokMcPeopleYear(year: string): Promise<TiktokMcPeople> {
  const thisMonth = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`).filter((m) => m <= thisMonth);
  const out: TiktokMcPeople[] = [];
  for (let i = 0; i < months.length; i += 3) out.push(...(await Promise.all(months.slice(i, i + 3).map(tiktokMcPeople))));
  return mergePeople(out.filter((p) => p.people.length || p.salaried || p.unknown.slots));
}
