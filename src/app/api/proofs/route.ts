import { after } from "next/server";
import { fail, monthRange, ok, requireMe } from "@/lib/api";
import { bkkToday } from "@/lib/data";
import { syncProofsToDrive, trashUnusedDriveFiles } from "@/lib/drive";
import { isShopeePlatform, isTrendPlatform, withPlatformLabels } from "@/lib/platform";
import {
  PROOF_BUCKET, asEditor, canEditAll, canEditProofs, canSeeAll, canUseProofs, parseGmvEntries, proofSlots, recomputeAfterSave, removeOrphanProofs,
  resolveGmv, saveGmv,
} from "@/lib/proofs";
import { createAdminClient } from "@/lib/supabase/server";
import { syncTrendGmv } from "@/lib/trend-gmv-db";
import type { Me } from "@/lib/types";

// หลักฐานไลฟ์ (หน้า "หลักฐานไลฟ์") — Admin ของ slot นั้น + Owner ที่มีสิทธิ์ฝั่ง Mc
//   GET    ?date=YYYY-MM-DD  slot ของวันนั้น + หลักฐานที่แนบแล้ว
//          ?month=YYYY-MM    จำนวน slot / ที่มีหลักฐานแล้ว รายวัน (ถึงวันนี้)
//   POST   form-data: file (รูป), slotIds (JSON), startedAt / endedAt ("YYYY-MM-DDTHH:mm:ss" เวลาไทย)
//          รูปเดียวผูกได้หลาย slot (ไลฟ์ครั้งเดียวคลุมหลาย slot) slot ที่มีหลักฐานอยู่แล้วจะถูกแทนที่
//          gmv (JSON ไม่บังคับ): [{ id, input: "205564", auto: true }] auto = หักยอดสะสมของ slot ก่อนหน้าให้
//          (slot ที่ยอดมาจากไฟล์เจาะไลฟ์แล้ว = ไม่แตะยอด)
//   PUT    { proofId, slotIds, startedAt, endedAt }  รวบ slot ที่ยังไม่มีหลักฐานเข้าหลักฐานเดิม (ลืมติ๊กรวมตอนแนบ) ไม่ต้องอัปรูปซ้ำ
//          เวลาเริ่ม–จบของหลักฐานปรับให้ครอบ slot ที่รวบเข้ามา (ใช้คิดมาสาย / ชดเชย)
//   PATCH  { items: [{ id, input, auto }] }  กรอก / แก้ยอด GMV ของ slot (ทุก slot รวม Mc ประจำ ไม่ต้องมีหลักฐาน)
//          ยอดที่มาจากไฟล์เจาะไลฟ์ แก้ได้เฉพาะ Owner (แก้แล้วไฟล์ไม่เขียนทับ · ล้างช่อง = กลับไปใช้ยอดจากไฟล์)
//   DELETE { id }  ลบหลักฐาน (คนที่อัปโหลด หรือ Owner ฝั่ง Mc)

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const bkkHm = (iso: string) => new Date(Date.parse(iso) + 7 * 3600_000).toISOString().slice(11, 16);
const bkkHms = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 19);

/**
 * หลังบันทึก GMV: slot ถัดไปที่หักยอดอัตโนมัติไว้ คิดใหม่ตามยอดก่อนหน้าที่เปลี่ยน + ลงประวัติ คืนจำนวนที่ปรับ
 *   (เดิมแก้ยอด slot ก่อนหน้าแล้ว slot ถัดไปยังหักยอดเก่าอยู่ = ยอดเพี้ยนต่อกันเป็นทอด)
 */
async function shiftNext(db: ReturnType<typeof createAdminClient>, me: Me, ids: number[]) {
  const { changes: shifted, negative } = await recomputeAfterSave(db, ids).catch(() => ({ changes: [], negative: [] }));
  // slot ถัดไปติดลบหลังหักยอดใหม่ = คงยอดเดิมไว้ (ไม่บล็อก) แต่แจ้งให้ไปแก้ ไม่งั้นยอดค้างของเก่าเงียบๆ
  const warning = negative.length
    ? `คำเตือน: slot ถัดไป ${negative.map((c) => `${c.slot.live_date.slice(8, 10)}/${c.slot.live_date.slice(5, 7)} ${bkkHm(c.slot.starts_at)}–${bkkHm(c.slot.ends_at)}`).join(", ")} ยอดติดลบหลังหักยอดสะสมใหม่ ระบบคงยอดเดิมไว้ — ต้องเข้าไปแก้ GMV ของ slot นั้น`
    : "";
  if (shifted.length) {
    await db.from("booking_logs").insert(shifted.map((c) => ({
      email: me.email, role: me.owner ? "Owner" : "Admin", name: me.owner?.name || me.admin?.name || me.email,
      action: `ปรับ GMV ตาม slot ก่อนหน้า: ${c.gmv} (หักยอดสะสม ${c.minus})`, slot_table: "mc_slots", slot_id: c.id,
      platform: c.slot.platform, live_date: c.slot.live_date, time_range: `${bkkHm(c.slot.starts_at)}-${bkkHm(c.slot.ends_at)}`, result: "สำเร็จ",
    })));
  }
  return { count: shifted.length, warning };
}
const DT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_SLOTS = 12;

async function requireProofUser() {
  const r = await requireMe();
  if ("res" in r) return r;
  if (!canUseProofs(r.me)) return { res: fail("หน้านี้สำหรับ Admin และเจ้าของ (ฝั่ง Mc) เท่านั้น", 403) };
  return r;
}

/**
 * แนบ / ลบ / กรอก GMV: ต้องจัดการได้ (Owner ฝั่ง Mc / หลักฐานไลฟ์) หรือเป็น Admin (เฉพาะ slot ของตัวเอง)
 *   คืน me ที่ใช้ตรวจ slot แบบผู้แก้ไข (ดูได้อย่างเดียว = เห็นทุก slot แต่แก้ได้แค่ของตัวเองถ้าเป็น Admin)
 */
async function requireProofEditor() {
  const r = await requireProofUser();
  if ("res" in r) return r;
  if (!canEditProofs(r.me)) return { res: fail("บัญชีนี้ดูหลักฐานได้อย่างเดียว แนบ / ลบ / กรอก GMV ไม่ได้", 403) };
  return { me: asEditor(r.me) };
}

export async function GET(request: Request) {
  const r = await requireProofUser();
  if ("res" in r) return r.res;
  const sp = new URL(request.url).searchParams;
  const date = sp.get("date");
  if (date) {
    if (!DATE_RE.test(date)) return fail("วันที่ไม่ถูกต้อง");
    const slots = await proofSlots(r.me, date, date);
    // slot ที่แก้ได้: จัดการได้ = ทุก slot / Admin = slot ของตัวเอง / ดูได้อย่างเดียว = ไม่มี
    const editAll = canEditAll(r.me);
    const editable = editAll ? null : canEditProofs(r.me) ? (await proofSlots(asEditor(r.me), date, date)).map((s) => s.mcSlotId) : [];
    // ชื่อช่องที่แสดง (ชีตยังใช้ชื่อเดิม)
    return ok({ date, all: canSeeAll(r.me), canEdit: canEditProofs(r.me), editable, slots: withPlatformLabels(slots) });
  }

  const { key, first, last } = monthRange(sp.get("month"));
  // ?month=YYYY-MM&app=shopee = slot Shopee ทั้งเดือน (มุมมอง "ราย Mc" ไม่ต้องไล่ทีละวัน)
  if (sp.get("app") === "shopee") {
    const slots = (await proofSlots(r.me, first, last)).filter((s) => isShopeePlatform(s.platform));
    const editAll = canEditAll(r.me);
    const editable = editAll ? null
      : canEditProofs(r.me) ? (await proofSlots(asEditor(r.me), first, last)).filter((s) => isShopeePlatform(s.platform)).map((s) => s.mcSlotId) : [];
    return ok({ month: key, all: canSeeAll(r.me), canEdit: canEditProofs(r.me), editable, slots: withPlatformLabels(slots) });
  }
  const today = bkkToday();
  const until = last < today ? last : today;
  const now = Date.now();
  // total / done = slot ที่ต้องแนบหลักฐาน · gmvMissing = slot ที่ยังไม่กรอก GMV (Facebook Live / Shopee · รวม Mc ประจำ)
  //   trendMissing = slot TikTok ที่ยังไม่มี GMV (ไม่ต้องกรอก รอไฟล์เจาะไลฟ์ · ผู้ใช้ขอ 2026-12-14)
  const days = new Map<string, { date: string; total: number; done: number; gmvMissing: number; trendMissing: number }>();
  if (first <= until) {
    for (const s of await proofSlots(r.me, first, until)) {
      if (s.endMs > now) continue; // ยังไลฟ์ไม่จบ = ยังไม่นับว่าขาด
      const d = days.get(s.date) ?? { date: s.date, total: 0, done: 0, gmvMissing: 0, trendMissing: 0 };
      if (!s.gmv && !s.gmvCoveredBy) d[isTrendPlatform(s.platform) ? "trendMissing" : "gmvMissing"]++;
      if (!s.salaried) { // Mc ประจำ ไม่ต้องแนบหลักฐาน ไม่นับว่าขาด
        d.total++;
        if (s.proof) d.done++;
      }
      days.set(s.date, d);
    }
  }
  return ok({ month: key, days: [...days.values()] });
}

/** "2026-09-16T19:30:58" (เวลาไทย) -> Date */
const bkkTime = (s: string) => new Date(`${s.length === 16 ? `${s}:00` : s}+07:00`);

/** เวลาเริ่ม / จบไลฟ์จริงที่ส่งมา (เวลาไทย) -> Date หรือข้อความผิดพลาด */
function liveTimes(startText: string, endText: string): { error: string } | { startedAt: Date; endedAt: Date } {
  if (!DT_RE.test(startText) || !DT_RE.test(endText)) return { error: "กรุณาใส่เวลาเริ่มและจบไลฟ์ให้ครบ" };
  const startedAt = bkkTime(startText), endedAt = bkkTime(endText);
  if (Number.isNaN(startedAt.getTime()) || Number.isNaN(endedAt.getTime())) return { error: "เวลาเริ่ม/จบไม่ถูกต้อง" };
  if (endedAt <= startedAt) return { error: "เวลาจบต้องหลังเวลาเริ่ม" };
  if (endedAt.getTime() - startedAt.getTime() > 24 * 3600_000) return { error: "ช่วงเวลาไลฟ์ยาวเกิน 24 ชั่วโมง ตรวจวันที่อีกครั้ง" };
  return { startedAt, endedAt };
}

/** เตือน (ไม่บล็อก): เวลาในหลักฐานไม่ทับ slot ที่เลือกเลย / เป็นเวลาในอนาคต = น่าจะกรอกเวลาหรือเลือก slot ผิด */
function liveTimeWarning(startedAt: Date, endedAt: Date, slots: { startMs: number; endMs: number }[], now: number) {
  return endedAt.getTime() > now + 5 * 60_000 ? "เวลาจบไลฟ์ที่กรอกเป็นเวลาในอนาคต ตรวจเวลาอีกครั้ง"
    : !slots.some((s) => startedAt.getTime() < s.endMs && endedAt.getTime() > s.startMs) ? "เวลาเริ่ม–จบที่กรอกไม่ทับเวลา slot ที่เลือกเลย ตรวจเวลา / slot อีกครั้ง"
      : "";
}

export async function POST(request: Request) {
  const r = await requireProofEditor();
  if ("res" in r) return r.res;
  const form = await request.formData().catch(() => null);
  if (!form) return fail("ข้อมูลไม่ครบ ลองใหม่อีกครั้ง");

  const file = form.get("file");
  if (!(file instanceof File) || !file.size) return fail("กรุณาแนบรูปแดชบอร์ด");
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return fail("รองรับเฉพาะรูป JPG / PNG / WebP");
  if (file.size > MAX_BYTES) return fail("รูปใหญ่เกินไป (ไม่เกิน 4 MB)");

  let raw: unknown = [];
  try { raw = JSON.parse(String(form.get("slotIds") ?? "[]")); } catch {}
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return fail("ยังไม่ได้เลือก slot");
  if (ids.length > MAX_SLOTS) return fail(`เลือกได้ไม่เกิน ${MAX_SLOTS} slot ต่อรูป`);

  const times = liveTimes(String(form.get("startedAt") ?? ""), String(form.get("endedAt") ?? ""));
  if ("error" in times) return fail(times.error);
  const { startedAt, endedAt } = times;

  // ตรวจสิทธิ์: ทุก slot ที่เลือกต้องอยู่ในรายการที่คนนี้เห็น (Admin = slot ของตัวเอง)
  const db = createAdminClient();
  const { data: rows, error } = await db.from("mc_slots").select("id, live_date").in("id", ids);
  if (error) return fail(error.message, 500);
  if (!rows || rows.length !== ids.length) return fail("ไม่พบ slot บางรายการ ลองรีเฟรชหน้า");
  const dates = rows.map((x) => String(x.live_date)).sort();
  const picked = (await proofSlots(r.me, dates[0], dates[dates.length - 1])).filter((s) => ids.includes(s.mcSlotId));
  if (picked.length !== ids.length) return fail("มี slot ที่คุณแนบหลักฐานไม่ได้ (ไม่ใช่ slot ของคุณ หรือถูกยกเลิกแล้ว)", 403);
  if (new Set(picked.map((s) => s.platform)).size > 1) return fail("เลือกได้ทีละแพลตฟอร์ม (ไลฟ์ 1 ครั้ง = 1 แพลตฟอร์ม)");
  if (picked.some((s) => s.salaried)) return fail("slot ของ Mc ประจำไม่ต้องแนบหลักฐาน");
  const now = Date.now();
  const notYet = picked.filter((s) => s.startMs > now);
  if (notYet.length) return fail(`slot ${notYet.map((s) => `${s.start}–${s.end}`).join(", ")} ยังไม่ถึงเวลาไลฟ์ แนบหลักฐานได้หลังเริ่มไลฟ์`);
  const timeWarn = liveTimeWarning(startedAt, endedAt, picked, now);

  // ยอด GMV ต่อ slot (ไม่บังคับ) คิดใหม่ฝั่ง server
  let gmvRaw: unknown = [];
  try { gmvRaw = JSON.parse(String(form.get("gmv") ?? "[]")); } catch {}
  // TikTok: GMV มาจากไฟล์เจาะไลฟ์เท่านั้น ไม่รับยอดที่ส่งมากับหลักฐาน
  const fromTrend = new Set(picked.filter((s) => s.gmv?.source || isTrendPlatform(s.platform)).map((s) => s.mcSlotId));
  const gmv = await resolveGmv(db, parseGmvEntries(gmvRaw).filter((e) => ids.includes(e.id) && !fromTrend.has(e.id)));
  const gmvError = gmv.find((g) => g.error);
  if (gmvError) return fail(`GMV ${picked.find((s) => s.mcSlotId === gmvError.id)?.start ?? ""}: ${gmvError.error}`);

  const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
  const path = `${dates[0].slice(0, 7)}/${dates[0]}-${crypto.randomUUID()}.${ext}`;
  const up = await db.storage.from(PROOF_BUCKET).upload(path, file, { contentType: file.type });
  if (up.error) return fail("อัปโหลดรูปไม่สำเร็จ: " + up.error.message, 500);

  const name = r.me.owner?.name || r.me.admin?.name || r.me.email;
  const { data: proof, error: insErr } = await db.from("live_proofs").insert({
    platform: picked[0].platform, live_date: dates[0], started_at: startedAt.toISOString(), ended_at: endedAt.toISOString(),
    image_path: path, uploaded_by_email: r.me.email, uploaded_by_name: name,
  }).select("id").single();
  if (insErr || !proof) {
    await db.storage.from(PROOF_BUCKET).remove([path]);
    return fail("บันทึกหลักฐานไม่สำเร็จ: " + (insErr?.message ?? ""), 500);
  }
  const proofId = Number(proof.id);
  // ไฟล์ใน Drive ของหลักฐานเดิม (ถ้าแทนที่) เอาไว้ทิ้งถังขยะหลังผูกใหม่
  const { data: oldLinks } = await db.from("live_proof_slots").select("drive_file_id").in("mc_slot_id", ids);
  const { error: linkErr } = await db.from("live_proof_slots")
    .upsert(
      ids.map((id) => ({ mc_slot_id: id, proof_id: proofId, drive_file_id: null, drive_url: null, drive_folder_id: null, drive_error: null })),
      { onConflict: "mc_slot_id" },
    );
  if (linkErr) {
    await db.from("live_proofs").delete().eq("id", proofId);
    await db.storage.from(PROOF_BUCKET).remove([path]);
    return fail("ผูกหลักฐานกับ slot ไม่สำเร็จ: " + linkErr.message, 500);
  }
  // GMV เก็บที่ slot (หลักฐานบันทึกแล้ว ถ้า GMV พลาดแจ้งให้กรอกใหม่ทีหลังได้)
  const gmvFail = gmv.some((g) => g.gmv !== null || g.input) ? await saveGmv(db, gmv) : "";
  const { count: shifted, warning: shiftWarn } = !gmvFail && gmv.length ? await shiftNext(db, r.me, gmv.map((g) => g.id)) : { count: 0, warning: "" };

  // หลักฐานเก่าที่ถูกแทนที่จนไม่เหลือ slot ไหนแล้ว -> ลบทิ้ง (รวมไฟล์รูป)
  const replaced = [...new Set(picked.map((s) => s.proof?.id).filter((x): x is number => !!x))];
  await removeOrphanProofs(db, replaced);

  // หลังตอบผู้ใช้: สำเนารูปขึ้น Google Drive (ปี > เดือน > Mc) + ทิ้งไฟล์ Drive ของหลักฐานเดิม
  // พลาด (เช่น ยังไม่ได้ให้สิทธิ์ Drive) ไม่กระทบการแนบหลักฐาน กด "ส่งรูปขึ้น Google Drive" ทีหลังได้
  after(async () => {
    await trashUnusedDriveFiles((oldLinks ?? []).map((x) => x.drive_file_id as string | null)).catch(() => undefined);
    await syncProofsToDrive({ proofIds: [proofId] }).catch((err) => console.warn("อัปหลักฐานขึ้น Drive ไม่สำเร็จ:", err));
  });

  await db.from("booking_logs").insert(picked.map((s) => ({
    email: r.me.email, role: r.me.owner?.mc ? "Owner" : "Admin", name, action: replaced.length ? "แนบหลักฐานไลฟ์ (แทนที่)" : "แนบหลักฐานไลฟ์",
    slot_table: "mc_slots", slot_id: s.mcSlotId, platform: s.platform, live_date: s.date, time_range: `${s.start}-${s.end}`, result: "สำเร็จ",
  })));
  return ok({
    message: gmvFail
      ? `แนบหลักฐานให้ ${ids.length} slot แล้ว แต่บันทึก GMV ไม่สำเร็จ: ${gmvFail}`
      : `แนบหลักฐานให้ ${ids.length} slot แล้ว${shifted ? ` · ปรับยอด GMV ของ slot ถัดไปตามให้ ${shifted} slot` : ""}`,
    // คำเตือนที่ไม่บล็อกการบันทึก (หน้าเว็บแสดงแยกเป็นสีแดง)
    warning: [timeWarn, shiftWarn].filter(Boolean).join(" · "),
  });
}

/**
 * รวบ slot ที่ยังไม่มีหลักฐานเข้าหลักฐานเดิม (ผู้ใช้ขอ 2026-12-14: แนบ 21:30–23:30 แล้วลืมติ๊ก 19:30–21:30 รวมไปด้วย)
 *   body: { proofId, slotIds: slot ที่จะรวบเข้ามา, startedAt / endedAt: เวลาไลฟ์จริงทั้งช่วง (เวลาไทย) }
 *   ต้องแก้ได้ทุก slot ในหลักฐานนี้ (Admin = slot ของตัวเองทั้งหมด) · GMV ไม่แตะ
 */
export async function PUT(request: Request) {
  const r = await requireProofEditor();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const proofId = Number(body?.proofId);
  if (!Number.isInteger(proofId) || proofId <= 0) return fail("ไม่รู้จักหลักฐานนี้");
  const raw: unknown[] = Array.isArray(body?.slotIds) ? body.slotIds : [];
  const ids = [...new Set(raw.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!ids.length) return fail("ยังไม่ได้เลือก slot ที่จะรวบ");
  const times = liveTimes(String(body?.startedAt ?? ""), String(body?.endedAt ?? ""));
  if ("error" in times) return fail(times.error);
  const { startedAt, endedAt } = times;

  const db = createAdminClient();
  const { data: p } = await db.from("live_proofs").select("id, platform").eq("id", proofId).maybeSingle();
  if (!p) return fail("ไม่พบหลักฐานนี้ (อาจถูกลบไปแล้ว) ลองรีเฟรชหน้า", 404);
  const { data: links, error: linkErr } = await db.from("live_proof_slots").select("mc_slot_id, drive_file_id").eq("proof_id", proofId);
  if (linkErr) return fail(linkErr.message, 500);
  const linked = (links ?? []).map((x) => Number(x.mc_slot_id));
  const adding = ids.filter((id) => !linked.includes(id));
  if (!adding.length) return fail("slot ที่เลือกอยู่ในหลักฐานนี้แล้ว");
  const all = [...linked, ...adding];
  if (all.length > MAX_SLOTS) return fail(`รูปเดียวผูกได้ไม่เกิน ${MAX_SLOTS} slot`);

  // ตรวจสิทธิ์: ทุก slot ในหลักฐาน (เดิม + ที่รวบเข้ามา) ต้องเป็น slot ที่คนนี้แก้ได้
  const { data: rows, error } = await db.from("mc_slots").select("id, live_date").in("id", all);
  if (error) return fail(error.message, 500);
  if (!rows || rows.length !== all.length) return fail("ไม่พบ slot บางรายการ ลองรีเฟรชหน้า");
  const dates = rows.map((x) => String(x.live_date)).sort();
  const visible = (await proofSlots(r.me, dates[0], dates[dates.length - 1])).filter((s) => all.includes(s.mcSlotId));
  if (visible.length !== all.length) return fail("มี slot ในหลักฐานนี้ที่คุณแก้ไม่ได้ (ไม่ใช่ slot ของคุณ หรือถูกยกเลิกแล้ว)", 403);
  const added = visible.filter((s) => adding.includes(s.mcSlotId));
  if (added.some((s) => s.platform !== p.platform)) return fail("รวบได้เฉพาะ slot ช่องเดียวกับหลักฐาน (ไลฟ์ 1 ครั้ง = 1 ช่อง)");
  if (added.some((s) => s.salaried)) return fail("slot ของ Mc ประจำไม่ต้องแนบหลักฐาน");
  const other = added.find((s) => s.proof && s.proof.id !== proofId);
  if (other) return fail(`slot ${other.start}–${other.end} มีหลักฐานอีกรูปอยู่แล้ว · ลบหลักฐานนั้นก่อน หรือติ๊กแล้วแนบรูปใหม่ทับ`);
  const now = Date.now();
  const notYet = added.filter((s) => s.startMs > now);
  if (notYet.length) return fail(`slot ${notYet.map((s) => `${s.start}–${s.end}`).join(", ")} ยังไม่ถึงเวลาไลฟ์ แนบหลักฐานได้หลังเริ่มไลฟ์`);
  const timeWarn = liveTimeWarning(startedAt, endedAt, visible, now);

  // ผูก slot ใหม่ · ไฟล์ใน Drive ของ Mc คนเดียวกัน อัปใหม่ให้ชื่อไฟล์มีเวลาของทุก slot (ไฟล์เดิมทิ้งถังขยะ)
  const mcs = new Set(added.map((s) => s.mcName));
  const redo = visible.filter((s) => linked.includes(s.mcSlotId) && mcs.has(s.mcName)).map((s) => s.mcSlotId);
  const oldFiles = (links ?? []).filter((x) => redo.includes(Number(x.mc_slot_id))).map((x) => x.drive_file_id as string | null);
  const { error: upErr } = await db.from("live_proof_slots").upsert(
    [...adding, ...redo].map((id) => ({ mc_slot_id: id, proof_id: proofId, drive_file_id: null, drive_url: null, drive_folder_id: null, drive_error: null })),
    { onConflict: "mc_slot_id" },
  );
  if (upErr) return fail("รวบเข้าหลักฐานไม่สำเร็จ: " + upErr.message, 500);
  // หลักฐานลงวันที่ของ slot แรก (รวบ slot ของวันก่อนหน้าเข้ามา = เลื่อนวันตาม)
  const { error: timeErr } = await db.from("live_proofs")
    .update({ started_at: startedAt.toISOString(), ended_at: endedAt.toISOString(), live_date: dates[0] }).eq("id", proofId);

  after(async () => {
    await trashUnusedDriveFiles(oldFiles).catch(() => undefined);
    await syncProofsToDrive({ proofIds: [proofId] }).catch((err) => console.warn("อัปหลักฐานขึ้น Drive ไม่สำเร็จ:", err));
  });

  const name = r.me.owner?.name || r.me.admin?.name || r.me.email;
  const span = `${bkkHms(startedAt)}-${bkkHms(endedAt)}`;
  await db.from("booking_logs").insert(added.map((s) => ({
    email: r.me.email, role: r.me.owner?.mc ? "Owner" : "Admin", name, action: `รวบเข้าหลักฐานไลฟ์เดิม (ไลฟ์จริง ${span})`,
    slot_table: "mc_slots", slot_id: s.mcSlotId, platform: s.platform, live_date: s.date, time_range: `${s.start}-${s.end}`, result: "สำเร็จ",
  })));
  if (timeErr) return fail(`รวบ ${added.length} slot แล้ว แต่บันทึกเวลาเริ่ม–จบไม่สำเร็จ: ${timeErr.message} · ลองรวบใหม่อีกครั้ง`, 500);
  return ok({ message: `รวบ ${added.length} slot เข้าหลักฐานเดิมแล้ว (ไลฟ์จริง ${span})`, warning: timeWarn });
}

/** กรอก / แก้ยอด GMV ของ slot (ไม่ต้องอัปรูป) body: { items: [{ id, input, auto }] } */
export async function PATCH(request: Request) {
  const r = await requireProofEditor();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const entries = parseGmvEntries(body?.items).slice(0, MAX_SLOTS);
  if (!entries.length) return fail("ยังไม่ได้เลือก slot");

  const db = createAdminClient();
  const { data: rows, error } = await db.from("mc_slots").select("id, live_date").in("id", entries.map((e) => e.id));
  if (error) return fail(error.message, 500);
  if (!rows || rows.length !== entries.length) return fail("ไม่พบ slot บางรายการ ลองรีเฟรชหน้า");
  const dates = rows.map((x) => String(x.live_date)).sort();
  const visible = (await proofSlots(r.me, dates[0], dates[dates.length - 1])).filter((s) => entries.some((e) => e.id === s.mcSlotId));
  if (visible.length !== entries.length) return fail("มี slot ที่คุณแก้ GMV ไม่ได้ (ไม่ใช่ slot ของคุณ หรือถูกยกเลิกแล้ว)", 403);

  // ยอดจากไฟล์เจาะไลฟ์: Admin แก้ทับไม่ได้ (กันกรอกแบบเดิมจนยอดเพี้ยน) · Owner แก้ได้เมื่อไฟล์ไม่ตรงจริง
  const fromTrend = new Set(visible.filter((s) => s.gmv?.source).map((s) => s.mcSlotId));
  if (fromTrend.size && !canEditAll(r.me)) return fail("ยอดนี้มาจากไฟล์เจาะไลฟ์แล้ว ไม่ต้องกรอก · ถ้าตัวเลขไม่ถูก แจ้ง Owner ให้แก้", 403);
  // ช่อง TikTok ไม่ต้องกรอก GMV แล้ว (ผู้ใช้ขอ 2026-12-14): ยอดขึ้นเองเมื่ออัปโหลดไฟล์เจาะไลฟ์ · Owner แก้ได้เฉพาะคิวที่มียอดอยู่แล้ว
  const trendSlots = visible.filter((s) => isTrendPlatform(s.platform));
  if (trendSlots.length && !canEditAll(r.me)) return fail("GMV ของ TikTok ไม่ต้องกรอก ระบบดึงจากไฟล์เจาะไลฟ์ · อัปโหลดไฟล์เจาะไลฟ์ของไลฟ์นั้นแทน", 403);
  const noFile = trendSlots.find((s) => !s.gmv && entries.some((e) => e.id === s.mcSlotId && e.input.trim()));
  if (noFile) return fail(`GMV ${noFile.start}–${noFile.end} ยังไม่มีไฟล์เจาะไลฟ์ ไม่ต้องกรอก · อัปโหลดไฟล์แล้วยอดขึ้นเอง`, 400);

  const gmv = await resolveGmv(db, entries);
  const bad = gmv.find((g) => g.error);
  if (bad) return fail(`GMV ${visible.find((s) => s.mcSlotId === bad.id)?.start ?? ""}: ${bad.error}`);
  const saveErr = await saveGmv(db, gmv, fromTrend);
  if (saveErr) return fail(saveErr, 500);
  const name = r.me.owner?.name || r.me.admin?.name || r.me.email;
  await db.from("booking_logs").insert(visible.map((s) => ({
    email: r.me.email, role: r.me.owner ? "Owner" : "Admin", name, action: `แก้ GMV: ${gmv.find((g) => g.id === s.mcSlotId)?.gmv ?? "ล้าง"}`,
    slot_table: "mc_slots", slot_id: s.mcSlotId, platform: s.platform, live_date: s.date, time_range: `${s.start}-${s.end}`, result: "สำเร็จ",
  })));
  // ล้างช่องที่มีไฟล์เจาะไลฟ์ = กลับไปใช้ยอดจากไฟล์ทันที
  const cleared = visible.filter((s) => gmv.some((g) => g.id === s.mcSlotId && g.gmv === null));
  const refilled = cleared.length
    ? await syncTrendGmv(db, Math.min(...cleared.map((s) => s.startMs)), Math.max(...cleared.map((s) => s.endMs)), { email: r.me.email, role: r.me.owner ? "Owner" : "Admin", name })
      .catch(() => null) : null;
  const shifted = await shiftNext(db, r.me, gmv.map((g) => g.id));
  return ok({
    message: refilled?.length ? `กลับไปใช้ยอดจากไฟล์เจาะไลฟ์แล้ว ${refilled.length} slot` : `บันทึก GMV ${gmv.length} slot แล้ว${shifted.count ? ` · ปรับยอดของ slot ถัดไปตามให้ ${shifted.count} slot` : ""}`,
    warning: shifted.warning,
  });
}

export async function DELETE(request: Request) {
  const r = await requireProofEditor();
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่รู้จักหลักฐานนี้");

  const db = createAdminClient();
  const { data: p } = await db.from("live_proofs")
    .select("id, platform, live_date, image_path, uploaded_by_email").eq("id", id).maybeSingle();
  if (!p) return fail("ไม่พบหลักฐานนี้ (อาจถูกลบไปแล้ว)", 404);
  if (!canSeeAll(r.me) && p.uploaded_by_email !== r.me.email) return fail("ลบได้เฉพาะคนที่อัปโหลด หรือเจ้าของ", 403);

  const { data: links } = await db.from("live_proof_slots").select("drive_file_id").eq("proof_id", id);
  const { error } = await db.from("live_proofs").delete().eq("id", id);
  if (error) return fail(error.message, 500);
  after(() => trashUnusedDriveFiles((links ?? []).map((x) => x.drive_file_id as string | null)).catch(() => undefined));
  await db.storage.from(PROOF_BUCKET).remove([String(p.image_path)]);
  await db.from("booking_logs").insert({
    email: r.me.email, role: r.me.owner?.mc ? "Owner" : "Admin", name: r.me.owner?.name || r.me.admin?.name || "",
    action: "ลบหลักฐานไลฟ์", platform: p.platform, live_date: p.live_date, result: "สำเร็จ",
  });
  return ok({ message: "ลบหลักฐานแล้ว" });
}
