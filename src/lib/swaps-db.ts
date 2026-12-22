import "server-only";
import { assignCheck } from "@/lib/assign-check";
import { bkkToday, fetchAll, getSettings, writeLogs } from "@/lib/data";
import { onBoard } from "@/lib/live-team";
import { notifySwap } from "@/lib/notifications";
import { platformLabel } from "@/lib/platform";
import { groupOfTab, inGroup, type SlotGroup } from "@/lib/slot-scope";
import { isTestAccount } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";
import { NOTE_MAX, claimDenied, requestDenied, type MySwaps, type OwnerSwap, type SwapView } from "@/lib/swaps";
import { trainingBlock } from "@/lib/training";
import type { Me } from "@/lib/types";
import { addDays } from "@/lib/window";

/**
 * ขอให้คนอื่นไลฟ์แทน: ตาราง slot_swaps + ฟังก์ชัน approve_slot_swap (SQL 20261222000000_slot_swaps)
 *   ยังไม่ได้รัน SQL = อ่านได้ค่าว่าง (ready false) หน้าเว็บซ่อนทุกปุ่ม
 *   คำขอที่คิวเปลี่ยนคน / ยกเลิก / เริ่มไลฟ์ไปแล้ว = ไม่แสดง (ปิดเป็น expired ตอนมีคนขอคิวนั้นใหม่ / ตอนอนุมัติ)
 */

export const SWAP_SQL = "ยังใช้ไม่ได้ ต้องรัน SQL 20261222000000_slot_swaps ใน Supabase ก่อน";
const noSql = (msg: string) => /slot_swaps|approve_slot_swap|schema cache/.test(msg);
const ACTIVE = ["open", "claimed"];

type SlotRow = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
  mc_id: number | null; is_cancelled: boolean; sheet_tab: string | null;
};
type Row = {
  id: number; from_id: number; to_id: number | null; note: string; status: "open" | "claimed";
  slot: SlotRow | null; from: { name: string } | null; to: { name: string } | null;
};
const SLOT = "id, platform, live_date, start_time, end_time, starts_at, ends_at, mc_id, is_cancelled, sheet_tab";
const hm = (t: string) => t.slice(0, 5);
const mcName = (n: string | undefined) => (n ? `Mc ${n.replace(/^mc\s*/i, "")}` : "");
const stateOf = (s: SlotRow) => ({
  mcId: s.mc_id === null ? null : Number(s.mc_id), cancelled: s.is_cancelled, startMs: Date.parse(s.starts_at), endMs: Date.parse(s.ends_at),
  board: groupOfTab(s.sheet_tab),
});
const viewOf = (r: Row): SwapView => ({
  id: Number(r.id), slotId: Number(r.slot!.id), date: r.slot!.live_date, start: hm(r.slot!.start_time), end: hm(r.slot!.end_time),
  startMs: Date.parse(r.slot!.starts_at), endMs: Date.parse(r.slot!.ends_at), platform: platformLabel(r.slot!.platform),
  from: mcName(r.from?.name), to: mcName(r.to?.name) || null, note: r.note, status: r.status,
});

/** คำขอที่ยังไม่จบและยังใช้ได้ (คิวยังเป็นของคนขอ ยังไม่เริ่ม) เรียงตามเวลาไลฟ์ · null = ยังไม่ได้รัน SQL */
async function activeRows(now: number): Promise<Row[] | null> {
  const { data, error } = await createAdminClient().from("slot_swaps")
    .select(`id, from_id, to_id, note, status, slot:mc_slots!slot_id(${SLOT}), from:staff!from_id(name), to:staff!to_id(name)`)
    .in("status", ACTIVE).order("id").limit(1000).overrideTypes<Row[], { merge: false }>();
  if (error) {
    if (noSql(error.message)) return null;
    throw new Error(error.message);
  }
  return (data ?? [])
    .filter((r) => r.slot && Number(r.slot.mc_id) === Number(r.from_id) && !r.slot.is_cancelled && Date.parse(r.slot.starts_at) > now)
    .sort((a, b) => Date.parse(a.slot!.starts_at) - Date.parse(b.slot!.starts_at));
}

/** คิวของฉันที่ยังไม่จบ (ใช้เช็กเวลาทับ) */
async function myQueues(mcId: number) {
  const rows = await fetchAll<{ starts_at: string; ends_at: string; confirmed: boolean | null }>((a, b) => createAdminClient().from("mc_slots")
    .select("starts_at, ends_at, confirmed").eq("mc_id", mcId).eq("is_cancelled", false).gte("live_date", addDays(bkkToday(), -1))
    .order("id").range(a, b) as never);
  return rows.filter((r) => r.confirmed !== false).map((r) => ({ startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at) }));
}

/** มุมของ Mc: คำขอของฉัน / คิวที่ขอให้แทน / ที่รับไว้ */
export async function mySwaps(mc: NonNullable<Me["mc"]>): Promise<MySwaps> {
  const now = Date.now();
  const rows = await activeRows(now);
  if (!rows) return { ready: false, mine: [], offers: [], taken: [] };
  const mine = rows.filter((r) => Number(r.from_id) === mc.id), taken = rows.filter((r) => Number(r.to_id) === mc.id);
  // บัญชีทดสอบขอ = เห็นเฉพาะบัญชีทดสอบด้วยกัน
  const open = rows.filter((r) => r.status === "open" && Number(r.from_id) !== mc.id && (!isTestAccount(r.from?.name) || isTestAccount(mc.name)));
  const busy = open.length ? [...await myQueues(mc.id), ...taken.map((r) => stateOf(r.slot!))] : [];
  // คิวของทีมที่ไม่ได้ไลฟ์ = ไม่ต้องเห็น
  const offers = open.filter((r) => onBoard(mc.platform, groupOfTab(r.slot!.sheet_tab)))
    .map((r) => ({ ...viewOf(r), blocked: claimDenied(stateOf(r.slot!), mc, busy, now) }));
  return { ready: true, mine: mine.map(viewOf), taken: taken.map(viewOf), offers };
}

type Result = { ok: true; message: string; slotId?: number } | { ok: false; message: string };
const no = (message: string): Result => ({ ok: false, message });
const log = (me: Me, role: string, name: string, action: string, slotId: number) =>
  writeLogs([{ email: me.email, role, name, action, slot_table: "mc_slots", slot_id: slotId, result: "สำเร็จ" }]);

/** เจ้าของคิวกดขอ */
export async function requestSwap(me: Me, slotId: number, noteInput: unknown): Promise<Result> {
  const mc = me.mc!, db = createAdminClient(), now = Date.now();
  const { data: s, error } = await db.from("mc_slots").select(SLOT).eq("id", slotId).maybeSingle<SlotRow>();
  if (error) throw new Error(error.message);
  const denied = requestDenied(s ? stateOf(s) : null, mc.id, now);
  if (denied) return no(denied);
  // คำขอค้างของเจ้าของคนก่อน (คิวเปลี่ยนคนแล้ว) = ปิด ไม่งั้นขอใหม่ไม่ได้
  const old = await db.from("slot_swaps").update({ status: "expired", decided_at: new Date().toISOString() })
    .eq("slot_id", slotId).in("status", ACTIVE).neq("from_id", mc.id);
  if (old.error) return noSql(old.error.message) ? no(SWAP_SQL) : Promise.reject(new Error(old.error.message));
  const note = String(noteInput ?? "").trim().slice(0, NOTE_MAX);
  const ins = await db.from("slot_swaps").insert({ slot_id: slotId, from_id: mc.id, note });
  if (ins.error) {
    if (ins.error.code === "23505") return no("ขอคิวนี้ไว้แล้ว");
    throw new Error(ins.error.message);
  }
  await log(me, "Mc", mcName(mc.name), "ขอให้คนอื่นไลฟ์แทน", slotId);
  if (!isTestAccount(mc.name)) await notifySwap("request", { slotId, from: mc.id, to: null, note });
  return { ok: true, message: "ส่งคำขอแล้ว ระหว่างนี้คิวยังเป็นของคุณ" };
}

/** เจ้าของคิวเลิกขอ */
export async function cancelSwap(me: Me, id: number): Promise<Result> {
  const { data, error } = await createAdminClient().from("slot_swaps").update({ status: "cancelled", decided_at: new Date().toISOString(), decided_by: me.email })
    .eq("id", id).eq("from_id", me.mc!.id).in("status", ACTIVE).select("slot_id, to_id");
  if (error) throw new Error(error.message);
  if (!data?.length) return no("คำขอนี้จบไปแล้ว");
  await log(me, "Mc", mcName(me.mc!.name), "เลิกขอให้คนอื่นไลฟ์แทน", Number(data[0].slot_id));
  if (data[0].to_id) await notifySwap("cancel", { slotId: Number(data[0].slot_id), from: me.mc!.id, to: Number(data[0].to_id), note: "" });
  return { ok: true, message: "เลิกขอแล้ว คิวเป็นของคุณตามเดิม" };
}

/** Mc คนอื่นกดรับ (ยังไม่ย้ายคิว รอ Owner) */
export async function claimSwap(me: Me, id: number): Promise<Result> {
  const mc = me.mc!, now = Date.now();
  const rows = await activeRows(now);
  if (!rows) return no(SWAP_SQL);
  const r = rows.find((x) => Number(x.id) === id);
  if (!r || r.status !== "open") return no("มีคนรับไปแล้ว หรือเจ้าของคิวเลิกขอแล้ว");
  const taken = rows.filter((x) => Number(x.to_id) === mc.id).map((x) => stateOf(x.slot!));
  const denied = claimDenied(stateOf(r.slot!), mc, [...await myQueues(mc.id), ...taken], now);
  if (denied) return no(`รับไม่ได้: ${denied}`);
  // เทรนนิ่งที่บังคับ (กติกาเดียวกับตอนจองคิว) · ตรวจไม่ได้ = ไม่บล็อก
  if ((await getSettings()).training_required && await trainingBlock(me.email, mc.id, true).catch(() => null)) {
    return no("ต้องดูเทรนนิ่งที่บังคับให้ครบก่อนรับคิว (เมนู \"เทรนนิ่ง\")");
  }
  // กดพร้อมกันหลายคน = คนแรกได้
  const { data, error } = await createAdminClient().from("slot_swaps").update({ status: "claimed", to_id: mc.id, claimed_at: new Date().toISOString() })
    .eq("id", id).eq("status", "open").select("slot_id");
  if (error) throw new Error(error.message);
  if (!data?.length) return no("มีคนรับไปก่อนแล้ว");
  await log(me, "Mc", mcName(mc.name), "รับไลฟ์แทน (รออนุมัติ)", Number(r.slot!.id));
  if (!isTestAccount(mc.name)) await notifySwap("claim", { slotId: Number(r.slot!.id), from: Number(r.from_id), to: mc.id, note: r.note });
  return { ok: true, message: "รับแล้ว รอ Owner อนุมัติ คิวจะขึ้นในตารางของคุณหลังอนุมัติ" };
}

/** คนที่รับไว้เปลี่ยนใจ (ก่อนอนุมัติ) → กลับไปรอคนรับ */
export async function unclaimSwap(me: Me, id: number): Promise<Result> {
  const { data, error } = await createAdminClient().from("slot_swaps").update({ status: "open", to_id: null, claimed_at: null })
    .eq("id", id).eq("to_id", me.mc!.id).eq("status", "claimed").select("slot_id, from_id");
  if (error) throw new Error(error.message);
  if (!data?.length) return no("คำขอนี้จบไปแล้ว (อาจอนุมัติแล้ว) ดูที่ตารางของฉัน");
  await log(me, "Mc", mcName(me.mc!.name), "เลิกรับไลฟ์แทน", Number(data[0].slot_id));
  await notifySwap("unclaim", { slotId: Number(data[0].slot_id), from: Number(data[0].from_id), to: me.mc!.id, note: "" });
  return { ok: true, message: "เลิกรับแล้ว" };
}

/** มุมของ Owner: ทุกคำขอที่ยังไม่จบ (รออนุมัติก่อน) + คำเตือนของคนที่รับ (โควต้า / เกณฑ์ทำงาน) · null = ยังไม่ได้รัน SQL */
export async function ownerSwaps(platform: SlotGroup | null): Promise<OwnerSwap[] | null> {
  const rows = await activeRows(Date.now());
  if (!rows) return null;
  const list = rows.filter((r) => inGroup(platform, groupOfTab(r.slot!.sheet_tab)));
  const out = await Promise.all(list.map(async (r) => ({
    ...viewOf(r),
    warnings: r.status === "claimed" && r.to_id ? await assignCheck("mc_slots", Number(r.slot!.id), Number(r.to_id)).catch(() => []) : [],
  })));
  return out.sort((a, b) => Number(b.status === "claimed") - Number(a.status === "claimed") || a.startMs - b.startMs);
}

/** Owner อนุมัติ / ไม่อนุมัติ (scope ตรวจที่ route แล้ว ที่นี่ตรวจแพลตฟอร์มของคิว) */
export async function decideSwap(me: Me, platform: SlotGroup | null, id: number, approve: boolean): Promise<Result> {
  const db = createAdminClient();
  const { data: w, error } = await db.from("slot_swaps").select("slot_id, from_id, to_id, note, slot:mc_slots!slot_id(sheet_tab)").eq("id", id)
    .maybeSingle<{ slot_id: number; from_id: number; to_id: number | null; note: string; slot: { sheet_tab: string | null } | null }>();
  if (error) return noSql(error.message) ? no(SWAP_SQL) : Promise.reject(new Error(error.message));
  if (!w) return no("ไม่พบคำขอนี้");
  if (!inGroup(platform, groupOfTab(w.slot?.sheet_tab))) return no("คิวนี้อยู่นอกแพลตฟอร์มที่บัญชีนี้ดูแล");
  const slotId = Number(w.slot_id), info = { slotId, from: Number(w.from_id), to: w.to_id === null ? null : Number(w.to_id), note: w.note };
  if (approve) {
    const res = await db.rpc("approve_slot_swap", { p_id: id, p_by: me.email });
    if (res.error) throw new Error(res.error.message);
    const r = res.data as { ok: boolean; message: string; to_id?: number };
    if (!r.ok) return no(r.message);
    info.to = Number(r.to_id);
  } else {
    const { data, error: e } = await db.from("slot_swaps").update({ status: "rejected", decided_at: new Date().toISOString(), decided_by: me.email })
      .eq("id", id).in("status", ACTIVE).select("to_id");
    if (e) throw new Error(e.message);
    if (!data?.length) return no("คำขอนี้จบไปแล้ว");
    info.to = data[0].to_id === null ? null : Number(data[0].to_id);
  }
  await log(me, "Owner", me.owner?.name ?? "", approve ? "อนุมัติไลฟ์แทน" : "ไม่อนุมัติไลฟ์แทน", slotId);
  await notifySwap(approve ? "approve" : "reject", info);
  return { ok: true, message: approve ? "อนุมัติแล้ว ย้ายคิวให้แล้ว ปฏิทินและชีตจะตามภายใน 1–2 นาที" : "ไม่อนุมัติแล้ว คิวเป็นของคนเดิม", slotId };
}
