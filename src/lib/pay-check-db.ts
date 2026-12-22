import "server-only";
import { monthRange } from "@/lib/api";
import { claimAccess, missingLates } from "@/lib/claims";
import { noSql, salariedAdmins, slotsOf } from "@/lib/claims-data";
import { bkkToday, fetchAll, proofsBySlot } from "@/lib/data";
import { monthLabel } from "@/lib/format";
import { gmvCoverage } from "@/lib/gmv";
import { notifyMany } from "@/lib/notifications";
import { groupByPerson, leftOf, nudgeKey, nudgeNote, type CheckInput, type PayCheckData } from "@/lib/pay-check";
import { payRounds, roundText } from "@/lib/pay-rounds";
import { platformLabel } from "@/lib/platform";
import { inGroup, type SlotGroup } from "@/lib/slot-scope";
import { isTestAccount } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me } from "@/lib/types";
import { addDays } from "@/lib/window";

/**
 * เช็กลิสต์ก่อนปิดรอบเบิก: อ่านคิวที่จบแล้วของรอบ + หลักฐาน + GMV + บิลค่ารถ (กติกาเดียวกับหน้าแรก src/lib/home.ts)
 *   ฝั่ง Mc = หลักฐาน + GMV · บิลค่ารถ = Owner ที่จัดการใบเบิกได้ · Owner ที่ดูแลแพลตฟอร์มเดียวเห็นเฉพาะของแพลตฟอร์มนั้น
 */

type Scope = { mc: boolean; admin: boolean; edit: { mc: boolean; admin: boolean }; platform: SlotGroup | null };
type Row = { id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string };
type McRow = Row & {
  gmv: number | string | null; mc_id: number; confirmed: boolean | null; sheet_tab: string | null; person: { name: string; is_salaried: boolean | null } | null;
};
type AdminRow = Row & { admin_id: number };

const ms = (s: string) => Date.parse(s);
const hm = (t: string) => t.slice(0, 5);
const keyOf = (r: Row) => `${r.platform}|${ms(r.starts_at)}|${ms(r.ends_at)}`;

/** ช่วงวันของรอบ (round 0 หรือเดือนที่เบิกรอบเดียว = ทั้งเดือน) */
function periodOf(monthInput: string | null, roundInput: number) {
  const { key: month, first, last } = monthRange(monthInput);
  const r = payRounds(month).find((x) => x.no === roundInput);
  return { month, round: r?.no ?? 0, from: r?.from ?? first, to: r?.to ?? last, first, last, text: r ? roundText(r) : monthLabel(month) };
}

export async function payCheck(me: Me, scope: Scope, monthInput: string | null, roundInput: number): Promise<PayCheckData> {
  const db = createAdminClient();
  const p = periodOf(monthInput, roundInput);
  const today = bkkToday(), now = Date.now();
  const upTo = p.to < today ? p.to : today;
  const claims = claimAccess(me).manage;
  const out: PayCheckData = {
    month: p.month, round: p.round, from: p.from, to: p.to, upTo, claims, people: [], shopeeGmv: [],
    canNudge: (scope.edit.mc || scope.edit.admin) && scope.platform !== "shopee",
  };
  if (p.from > today) return out;

  const base = "id, platform, live_date, start_time, end_time, starts_at, ends_at";
  // GMV ของ slot ท้ายรอบอาจรวมอยู่ใน slot ถัดไปของ Mc คนเดียวกัน (วันถัดไป) จึงอ่านเผื่อหัวท้ายวันหนึ่ง
  const a0 = addDays(p.from, -1), b0 = addDays(upTo, 1);
  const [mcRows, adminRows, proofs, staff, rides] = await Promise.all([
    scope.mc ? fetchAll<McRow>((a, b) => db.from("mc_slots").select(`${base}, gmv, mc_id, confirmed, sheet_tab, person:staff!mc_id(name, is_salaried)`)
      .eq("is_cancelled", false).not("mc_id", "is", null).gte("live_date", a0).lte("live_date", b0).order("id").range(a, b) as never) : [],
    scope.mc ? fetchAll<AdminRow>((a, b) => db.from("admin_slots").select(`${base}, admin_id`)
      .eq("is_cancelled", false).not("admin_id", "is", null).gte("live_date", p.from).lte("live_date", upTo).order("id").range(a, b) as never) : [],
    scope.mc ? proofsBySlot(db, a0, b0) : new Map<number, unknown>(),
    fetchAll<{ id: number; name: string; email: string | null }>((a, b) => db.from("staff").select("id, name, email").eq("role", "admin").order("id").range(a, b) as never),
    claims ? db.from("claim_rides").select("staff_id, ride_date").eq("month", p.month).limit(2000) : null,
  ]);

  const adminOf = new Map(adminRows.map((r) => [keyOf(r), Number(r.admin_id)]));
  const counted = mcRows.filter((r) => r.confirmed !== false && r.person && !isTestAccount(r.person.name));
  const covered = gmvCoverage(counted.map((r) => ({
    id: Number(r.id), platform: r.platform, startMs: ms(r.starts_at), endMs: ms(r.ends_at), gmv: r.gmv === null ? null : Number(r.gmv), who: r.mc_id,
  })));
  const slots = counted.flatMap((r): CheckInput[] => {
    const shopee = r.sheet_tab === "shopee";
    if (r.live_date < p.from || r.live_date > upTo || ms(r.ends_at) > now || !inGroup(scope.platform, shopee ? "shopee" : "tiktok")) return [];
    return [{
      id: Number(r.id), date: r.live_date, platform: platformLabel(r.platform), start: hm(r.start_time), end: hm(r.end_time), mc: `Mc ${r.person!.name}`,
      adminId: adminOf.get(keyOf(r)) ?? null, shopee,
      needProof: !shopee && !r.person!.is_salaried && !proofs.has(Number(r.id)),
      needGmv: r.gmv === null && !covered.has(Number(r.id)),
    }];
  });

  // บิลค่ารถ: คิดวันเลิกดึกทั้งเดือนก่อน แล้วตัดเฉพาะวันของรอบ (บิลหลังเที่ยงคืนลงวันถัดไปได้ ต้องเห็นวันข้างเคียง)
  let lates: { staffId: number; dates: string[] }[] = [];
  if (rides?.error) {
    if (!noSql(rides.error.message)) throw new Error(rides.error.message);
    out.claims = false;
  } else if (rides) {
    const people = await salariedAdmins();
    const { lates: all } = await slotsOf(people.map((x) => x.id), p.first, p.last < today ? p.last : today);
    const have = (rides.data ?? []).filter((x) => x.staff_id !== null).map((x) => ({ staffId: Number(x.staff_id), date: String(x.ride_date) }));
    // วันนี้ยังไม่เลิกไลฟ์ (23:30) = ยังไม่นับ
    lates = people.map((x) => ({ staffId: x.id, dates: missingLates(x.id, all, have).filter((d) => d >= p.from && d <= p.to && d < today) }));
  }

  const names = new Map(staff.map((s) => [Number(s.id), { name: s.name, hasEmail: !!s.email?.trim() }]));
  const nudged = new Set<number>();
  if (out.canNudge) {
    const prefix = `paycheck:${p.month}:${p.round}:`;
    const { data } = await db.from("notifications").select("dedupe_key").like("dedupe_key", `${prefix}%:${today}`).limit(500);
    for (const n of data ?? []) nudged.add(Number(String(n.dedupe_key).slice(prefix.length).split(":")[0]));
  }
  return { ...out, ...groupByPerson(slots, lates, names, nudged) };
}

/**
 * ทวงคนเดียว (staffId) หรือทุกคนที่ค้าง (null) · ข้อมูลตรวจใหม่จากฐานข้อมูลก่อนส่งเสมอ
 *   คืน: ส่งถึงกี่คน / ส่งไม่สำเร็จ / ทวงไปแล้ววันนี้ / ไม่มีอีเมล
 */
export async function sendNudges(me: Me, scope: Scope, monthInput: string | null, roundInput: number, staffId: number | null) {
  const data = await payCheck(me, scope, monthInput, roundInput);
  const { text } = periodOf(monthInput, roundInput);
  const today = bkkToday();
  const want = data.people.filter((p) => p.id !== null && leftOf(p) > 0 && (staffId === null || p.id === staffId));
  const { data: rows, error } = await createAdminClient().from("staff").select("id, email").in("id", want.map((p) => p.id!));
  if (error) throw new Error(error.message);
  const emailOf = new Map((rows ?? []).filter((r) => r.email?.trim()).map((r) => [Number(r.id), String(r.email).trim().toLowerCase()]));
  const ready = want.filter((p) => emailOf.has(p.id!));
  const fresh = ready.filter((p) => !p.nudged);
  const sent = await notifyMany(fresh.map((p) => ({
    ...nudgeNote(p, text), email: emailOf.get(p.id!)!, dedupe: nudgeKey(data.month, data.round, p.id!, today),
  })));
  return { want: want.length, sent, failed: fresh.length - sent, already: ready.length - fresh.length, noEmail: want.length - ready.length };
}
