import "server-only";
import { fetchAll, gmvBySlot, proofsBySlot } from "@/lib/data";
import { addDays } from "@/lib/window";
import { computeGmv, downstreamGmv, gmvBeforeMap, gmvCoverage, type GmvSlot } from "@/lib/gmv";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me, ProofSlot } from "@/lib/types";

/**
 * หลักฐานไลฟ์ (รูปแดชบอร์ด TikTok + เวลาเริ่ม/จบจริง) ผูกกับ slot ของ Mc
 *   เห็น/แนบได้: Owner ที่มีสิทธิ์ฝั่ง Mc = ทุก slot / Admin = เฉพาะ slot ที่ตัวเองเป็น Admin
 *   slot ของ Mc ประจำ (staff.is_salaried = ได้เงินเดือน) ไม่ต้องแนบหลักฐาน แต่แสดง (salaried) ให้เห็น / แก้ GMV ได้
 *   GMV ของช่อง TikTok ดึงจากไฟล์เจาะไลฟ์ (src/lib/trend-gmv.ts) ไม่ต้องกรอก · Shopee / Facebook Live กรอกเอง
 *   ลบได้: Owner ฝั่ง Mc หรือคนที่อัปโหลด
 */
export const PROOF_BUCKET = "live-proofs";

type Db = ReturnType<typeof createAdminClient>;

const hm = (t: string) => t.slice(0, 5);
const keyOf = (r: { platform: string; starts_at: string; ends_at: string }) =>
  `${r.platform}|${Date.parse(r.starts_at)}|${Date.parse(r.ends_at)}`;

/** เห็นหลักฐานทุก slot: Owner ฝั่ง Mc / หลักฐานไลฟ์ (จัดการได้ หรือ ดูได้อย่างเดียว) */
export const canSeeAll = (me: Me) => !!(me.owner?.see.mc || me.owner?.see.proofs);
/** แนบ / ลบ / กรอก GMV ได้ทุก slot: Owner ที่จัดการฝั่ง Mc หรือจัดการหลักฐานไลฟ์ได้ */
export const canEditAll = (me: Me) => !!(me.owner?.mc || me.owner?.proofs);
export const canUseProofs = (me: Me) => canSeeAll(me) || !!me.admin;
/** แก้ไขหลักฐาน / GMV ได้: จัดการได้ทุก slot หรือเป็น Admin (เฉพาะ slot ของตัวเอง) */
export const canEditProofs = (me: Me) => canEditAll(me) || !!me.admin;
/**
 * ตัวตนที่ใช้ตอนแก้ไข: Owner ที่ดูได้อย่างเดียว (และเป็น Admin ด้วย) แก้ได้เฉพาะ slot ของตัวเองแบบ Admin
 *   ใช้กับ proofSlots / canSeeAll ในขั้นแก้ไข ไม่ให้สิทธิ์ดูทุก slot กลายเป็นแก้ได้ทุก slot
 */
export const asEditor = (me: Me): Me =>
  canEditAll(me) || !me.owner ? me : { ...me, owner: { ...me.owner, see: { ...me.owner.see, mc: false, proofs: false } } };

/** slot ที่คนนี้เห็นในหน้าหลักฐาน (slot ของ Mc ที่มีคนไลฟ์ ไม่ถูกยกเลิก) ในช่วงวันที่ */
export async function proofSlots(me: Me, first: string, last: string): Promise<ProofSlot[]> {
  if (!canUseProofs(me)) return [];
  const db = createAdminClient();
  type McRow = {
    id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
    mc_id: number; person: { name: string; is_salaried: boolean | null } | null;
  };
  type AdminRow = { platform: string; starts_at: string; ends_at: string; admin_id: number | null; person: { name: string } | null };
  // โหลดเผื่อหน้า-หลัง 1 วัน: ไลฟ์ที่ต่อกันข้ามเที่ยงคืน (ยอด GMV สะสม / slot ที่รวมยอดไว้) แสดงเฉพาะ first–last
  const since = addDays(first, -1), until = addDays(last, 1);
  const [mcRows, adminRows, proofs] = await Promise.all([
    fetchAll<McRow>((from, to) =>
      db.from("mc_slots")
        .select("id, platform, live_date, start_time, end_time, starts_at, ends_at, mc_id, person:staff!mc_id(name, is_salaried)")
        .not("mc_id", "is", null).eq("is_cancelled", false).or("confirmed.is.null,confirmed.eq.true")
        .gte("live_date", since).lte("live_date", until)
        .order("starts_at").range(from, to) as unknown as PromiseLike<{ data: McRow[] | null; error: unknown }>),
    fetchAll<AdminRow>((from, to) =>
      db.from("admin_slots")
        .select("platform, starts_at, ends_at, admin_id, person:staff!admin_id(name)")
        .not("admin_id", "is", null).eq("is_cancelled", false).or("confirmed.is.null,confirmed.eq.true")
        .gte("live_date", first).lte("live_date", last)
        .range(from, to) as unknown as PromiseLike<{ data: AdminRow[] | null; error: unknown }>),
    proofsBySlot(db, since, last),
  ]);
  const gmvs = await gmvBySlot(db, since, until);

  const admins = new Map<string, { id: number; name: string }>();
  for (const a of adminRows) admins.set(keyOf(a), { id: Number(a.admin_id), name: a.person?.name ?? "" });

  // ยอดสะสมก่อนหน้า / slot ที่รวมยอดไว้ คิดจากทุก slot (รวม slot ที่ Admin คนนี้มองไม่เห็น เช่น Admin คนละคน / Mc ประจำ)
  const chain = mcRows.map((r) => ({
    id: Number(r.id), platform: r.platform, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at),
    gmv: gmvs.get(Number(r.id))?.value ?? null, who: Number(r.mc_id),
  }));
  const before = gmvBeforeMap(chain);
  const covered = gmvCoverage(chain);
  const hmOf = new Map(mcRows.map((r) => [Number(r.id), `${hm(r.start_time)}–${hm(r.end_time)}`]));

  const all = canSeeAll(me);
  // ลบได้: จัดการได้ทุก slot / คนที่แนบเอง (ถ้ายังมีสิทธิ์แก้ไข) — ดูได้อย่างเดียว = ลบไม่ได้
  const delAll = canEditAll(me), delOwn = canEditProofs(me);
  const out: ProofSlot[] = [];
  for (const r of mcRows) {
    if (r.live_date < first || r.live_date > last) continue; // วันก่อน/หลัง โหลดมาใช้คิด GMV เท่านั้น
    // Mc ประจำ (เงินเดือน) ไม่ต้องแนบหลักฐาน แต่ยังแสดงให้กรอก GMV ได้ (salaried = true)
    const admin = admins.get(keyOf(r));
    if (!all && (!me.admin || admin?.id !== me.admin.id)) continue;
    const p = proofs.get(Number(r.id));
    out.push({
      mcSlotId: Number(r.id), platform: r.platform, date: r.live_date, start: hm(r.start_time), end: hm(r.end_time),
      startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at),
      mcName: r.person?.name ? `Mc ${r.person.name}` : "", adminName: admin?.name ?? "",
      proof: p
        ? { id: p.id, startedAt: p.startedAt, endedAt: p.endedAt, by: p.by, driveUrl: p.driveUrl, driveFolderUrl: p.driveFolderUrl, canDelete: delAll || (delOwn && p.email === me.email) }
        : null,
      salaried: !!r.person?.is_salaried,
      gmv: gmvs.get(Number(r.id)) ?? null,
      gmvBefore: before.get(Number(r.id)) ?? null,
      gmvCoveredBy: covered.has(Number(r.id)) ? hmOf.get(covered.get(Number(r.id))!.id) ?? null : null,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform) || a.startMs - b.startMs);
}

export type GmvEntry = { id: number; input: string; auto: boolean };

/** อ่านรายการ GMV ที่ส่งมา [{ id, input, auto }] (ข้อมูลผิดรูปแบบ = ตัดทิ้ง) */
export function parseGmvEntries(raw: unknown): GmvEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((x) => ({ id: Number(x?.id), input: String(x?.input ?? "").slice(0, 200), auto: x?.auto !== false }))
    .filter((x) => Number.isInteger(x.id) && x.id > 0);
}

/**
 * คิดยอด GMV ของ slot ที่กรอก (ฝั่ง server คิดเองเสมอ ไม่เชื่อตัวเลขจาก browser)
 *   ยอดสะสมก่อนหน้ามาจาก slot อื่นในฐานข้อมูล (แพลตฟอร์มเดียวกัน ย้อนไป 1 วัน) + slot ก่อนหน้าในชุดเดียวกัน
 */
export async function resolveGmv(db: Db, entries: GmvEntry[]) {
  if (!entries.length) return [];
  type Row = { id: number; platform: string; live_date: string; starts_at: string; ends_at: string; mc_id: number | null };
  const toSlot = (r: Row): GmvSlot => ({
    id: Number(r.id), platform: r.platform, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at), gmv: null,
    who: r.mc_id === null ? null : Number(r.mc_id), // คนเดียวกันไลฟ์ต่อกัน = ข้าม slot ว่างของคนนั้นตอนหายอดสะสม
  });
  const { data: targets, error } = await db.from("mc_slots")
    .select("id, platform, live_date, starts_at, ends_at, mc_id").in("id", entries.map((e) => e.id));
  if (error) throw error;
  const rows = (targets ?? []) as Row[];
  if (!rows.length) return [];
  const dates = rows.map((r) => r.live_date).sort();
  const [ctx, gmvs] = await Promise.all([
    fetchAll<Row>((from, to) =>
      db.from("mc_slots").select("id, platform, live_date, starts_at, ends_at, mc_id")
        .in("platform", [...new Set(rows.map((r) => r.platform))])
        .not("mc_id", "is", null).eq("is_cancelled", false)
        .gte("live_date", addDays(dates[0], -1)).lte("live_date", dates[dates.length - 1])
        .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>),
    gmvBySlot(db, addDays(dates[0], -1), dates[dates.length - 1]),
  ]);
  const byId = new Map(rows.map((r) => [Number(r.id), toSlot(r)]));
  return computeGmv(
    entries.filter((e) => byId.has(e.id)).map((e) => ({ slot: byId.get(e.id)!, input: e.input, auto: e.auto })),
    ctx.map((r) => ({ ...toSlot(r), gmv: gmvs.get(Number(r.id))?.value ?? null })),
  );
}

/**
 * บันทึกยอด GMV ลง slot (ยังไม่ได้รัน SQL = แจ้งให้รันก่อน) คืนข้อความผิดพลาด หรือ ""
 *   fromTrend = slot ที่ยอดมาจากไฟล์เจาะไลฟ์ / เคยแก้ทับไว้: กรอกค่าใหม่ = "manual" (ไฟล์ไม่เขียนทับ) · ล้างช่อง = ปลดล็อก กลับไปใช้ยอดจากไฟล์
 */
export async function saveGmv(db: Db, results: Awaited<ReturnType<typeof resolveGmv>>, fromTrend: ReadonlySet<number> = new Set()) {
  for (const g of results) {
    const { error } = await db.from("mc_slots").update({
      gmv: g.gmv, gmv_input: g.input || null, gmv_minus: g.minus,
      ...(fromTrend.has(g.id) ? { gmv_source: g.gmv === null ? null : "manual" } : {}),
    }).eq("id", g.id);
    if (error) return /gmv/.test(error.message) ? "ยังไม่ได้รัน SQL ยอด GMV (supabase/migrations/20261016000000_proof_gmv.sql)" : error.message;
  }
  return "";
}

/**
 * หลังบันทึก GMV: slot ถัดไปในสายไลฟ์เดียวกันที่หักยอดอัตโนมัติไว้ คิดใหม่ตามยอดก่อนหน้าที่เปลี่ยน (downstreamGmv)
 *   คืนรายการที่ปรับ (ไว้ลงประวัติ) + slot ที่ติดลบหลังหัก (ไม่ปรับ แจ้งให้แก้) · พลาด = คืนว่าง (ยอดที่เพิ่งบันทึกไม่กระทบ)
 */
export async function recomputeAfterSave(db: Db, ids: number[]) {
  type Row = { id: number; platform: string; live_date: string; starts_at: string; ends_at: string; mc_id: number | null };
  type Change = { id: number; gmv: number; minus: number; slot: Row };
  const none: { changes: Change[]; negative: Change[] } = { changes: [], negative: [] };
  if (!ids.length) return none;
  const { data: targets, error } = await db.from("mc_slots").select("id, platform, live_date, starts_at, ends_at, mc_id").in("id", ids);
  if (error || !targets?.length) return none;
  const dates = (targets as Row[]).map((r) => r.live_date).sort();
  const [ctx, gmvs] = await Promise.all([
    fetchAll<Row>((from, to) =>
      db.from("mc_slots").select("id, platform, live_date, starts_at, ends_at, mc_id")
        .in("platform", [...new Set((targets as Row[]).map((r) => r.platform))])
        .not("mc_id", "is", null).eq("is_cancelled", false)
        .gte("live_date", addDays(dates[0], -1)).lte("live_date", addDays(dates[dates.length - 1], 1))
        .range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: unknown }>),
    gmvBySlot(db, addDays(dates[0], -1), addDays(dates[dates.length - 1], 1)),
  ]);
  const all = ctx.map((r) => {
    const g = gmvs.get(Number(r.id));
    return {
      id: Number(r.id), platform: r.platform, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at),
      // ยอดจากไฟล์เจาะไลฟ์ = ยอดของคิวนั้นเลย ไม่คิดใหม่ตาม slot ก่อนหน้า (input ที่เก็บไว้คือที่เคยกรอก)
      gmv: g?.value ?? null, input: g?.source === "trend" ? null : g?.input ?? null, minus: g?.source === "trend" ? null : g?.minus ?? null,
      who: r.mc_id === null ? null : Number(r.mc_id),
    };
  });
  const { changes, negative } = downstreamGmv(ids, all);
  const info = new Map(ctx.map((r) => [Number(r.id), r]));
  const withSlot = (list: typeof changes) => list.map((c) => ({ ...c, slot: info.get(c.id)! }));
  for (const c of changes) {
    const { error: e } = await db.from("mc_slots").update({ gmv: c.gmv, gmv_minus: c.minus }).eq("id", c.id);
    if (e) return { changes: [], negative: withSlot(negative) };
  }
  return { changes: withSlot(changes), negative: withSlot(negative) };
}

/** ลบหลักฐานที่ไม่ได้ผูกกับ slot ไหนแล้ว (ทั้งแถวและไฟล์รูป) */
export async function removeOrphanProofs(db: Db, ids: number[]) {
  if (!ids.length) return;
  const { data: still } = await db.from("live_proof_slots").select("proof_id").in("proof_id", ids);
  const used = new Set((still ?? []).map((x) => Number(x.proof_id)));
  const orphan = ids.filter((id) => !used.has(id));
  if (!orphan.length) return;
  const { data: rows } = await db.from("live_proofs").select("id, image_path").in("id", orphan);
  const paths = (rows ?? []).map((x) => String(x.image_path)).filter(Boolean);
  if (paths.length) await db.storage.from(PROOF_BUCKET).remove(paths);
  await db.from("live_proofs").delete().in("id", orphan);
}
