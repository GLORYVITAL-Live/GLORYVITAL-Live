import "server-only";
import { fail, monthRange, requireMe } from "@/lib/api";
import {
  COMPANY, LATE_END, MORNING_RATE, MORNING_START, claimAccess, skipKey,
  type ClaimImage, type ClaimItem, type ClaimPerson, type ClaimReceipt, type ClaimRide, type ClaimTravel, type ClaimsResponse, type MorningSlot,
  type ReceiptInput, type RideInput, type TaxKind, type TravelInput,
} from "@/lib/claims";
import { bkkToday, fetchAll } from "@/lib/data";
import { createAdminClient } from "@/lib/supabase/server";
import type { Me } from "@/lib/types";

/**
 * ใบเบิกประจำเดือน ฝั่งฐานข้อมูล (SQL 20261213000000_claims · สูตร / ตรวจข้อมูลอยู่ใน src/lib/claims.ts)
 *   Owner (manage) เห็นและแก้ได้ทั้งเดือน · Admin ประจำเห็นและแก้ได้เฉพาะบิลค่ารถของตัวเอง
 *   คนดูแลพร็อพ / ชุด (buy) ส่งบิลของที่ซื้อได้ด้วย เห็นและแก้ได้เฉพาะของตัวเอง (claim_receipts.staff_id)
 */

export const CLAIMS_SQL = "ต้องรัน SQL 20261213000000_claims ใน Supabase ก่อน";
const SENDER_SQL = "ต้องรัน SQL 20261214000000_claim_receipt_sender ใน Supabase ก่อน";
const BUCKET = "claims";
export const noSql = (msg: string) => /claim_(rides|receipts|months)|schema cache|does not exist|bucket not found/i.test(msg);
/** ฐานข้อมูลตอบผิดพลาด (ไม่ใช่ข้อความที่ตั้งใจบอกผู้ใช้) → ตอบ 500 ให้ระบบแจ้งเตือนทางอีเมล */
class DbError extends Error {}
const sqlName = (msg: string) => (/claim_receipts/.test(msg) && /staff_(id|name)/.test(msg) ? SENDER_SQL : CLAIMS_SQL);
const toError = (msg: string) => (noSql(msg) ? new Error(sqlName(msg)) : new DbError(msg));

type Access = { me: Me; who: string; manage: boolean; mine: number | null; buy: boolean };

/** need = "manage" เฉพาะ Owner · "buy" + คนดูแลพร็อพ / ชุด · "any" Owner หรือ Admin ประจำ */
export async function requireClaims(need: "any" | "buy" | "manage" = "any") {
  const r = await requireMe();
  if ("res" in r) return r;
  const a = claimAccess(r.me);
  if (!a.manage && (need === "manage" || a.mine === null || (need === "buy" && !a.buy))) {
    return { res: fail(
      need === "manage" ? "แก้ใบเบิกได้เฉพาะ Owner ที่จัดการ Mc หรือ Admin"
        : need === "buy" ? "ส่งบิลของที่ซื้อได้เฉพาะ Admin ที่ติ๊ก \"จัดการอุปกรณ์โปรดักชั่น\" ในหน้าพนักงาน" : "บัญชีนี้ไม่มีสิทธิ์ใช้หน้าใบเบิก", 403,
    ) };
  }
  return { ...a, me: r.me, who: r.me.owner?.name || r.me.admin?.name || r.me.email };
}

async function log(a: Access, action: string, table: string, id: number | null) {
  await createAdminClient().from("booking_logs").insert({
    email: a.me.email, role: "ใบเบิก", name: a.who, action, slot_table: table, slot_id: id, result: "สำเร็จ",
  });
}

const pathsOf = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is string => typeof p === "string") : []);
type RideRow = {
  id: number; month: string; staff_id: number | null; staff_name: string; ride_date: string; amount: number | string; note: string; images: unknown; updated_by: string; created_at: string;
};
type ReceiptRow = {
  id: number; month: string; sort: number; doc_date: string; payee: string; tax_id: string; address: string; phone: string; company: string;
  tax_kind: string; items: unknown; images: unknown; updated_by: string; created_at: string; staff_id?: number | null; staff_name?: string;
};
type MonthRow = {
  doc_date: string | null; payee: string; tax_id: string; address: string; phone: string; company: string; morning_rate: number | string; skip: unknown;
};
type SlotRow = { admin_id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string };
const hm = (t: string) => String(t ?? "").slice(0, 5);
/** เวลาในฐานข้อมูล -> วันที่ไทย */
const bkkDay = (at: string) => new Date(Date.parse(at) + 7 * 3600_000).toISOString().slice(0, 10);
const slotKey = (s: { platform: string; starts_at: string; ends_at: string }) => `${s.platform}|${Date.parse(s.starts_at)}|${Date.parse(s.ends_at)}`;

/** Admin ประจำ (มีเงินเดือน ไม่ใช่ Admin เสริม) */
export async function salariedAdmins(): Promise<ClaimPerson[]> {
  const { data, error } = await createAdminClient().from("staff").select("id, name")
    .eq("role", "admin").eq("is_extra_admin", false).eq("is_salaried", true).order("id");
  if (error) throw error;
  return (data ?? []).map((p) => ({ id: Number(p.id), name: String(p.name) }));
}

/** คิวเช้า 07:30 + วันเลิก 23:30 ของ Admin ประจำในเดือน นับถึงวันนี้ (คิวที่ยังไม่ถึงไม่นับ) */
export async function slotsOf(ids: number[], first: string, last: string) {
  const none = { mornings: [] as MorningSlot[], lates: [] as { staffId: number; date: string }[] };
  if (!ids.length || first > last) return none;
  const db = createAdminClient();
  const rows = await fetchAll<SlotRow>((a, b) => db.from("admin_slots")
    .select("admin_id, platform, live_date, start_time, end_time, starts_at, ends_at")
    .eq("is_cancelled", false).in("admin_id", ids).gte("live_date", first).lte("live_date", last)
    .or(`start_time.eq.${MORNING_START},end_time.eq.${LATE_END}`).order("id").range(a, b) as never);
  const early = rows.filter((r) => hm(r.start_time) === MORNING_START);
  const mc = new Map<string, string[]>();
  if (early.length) {
    const mcRows = await fetchAll<{ platform: string; starts_at: string; ends_at: string; person: { name: string } | null }>((a, b) => db.from("mc_slots")
      .select("platform, starts_at, ends_at, person:staff!mc_id(name)")
      .eq("is_cancelled", false).eq("start_time", MORNING_START).gte("live_date", first).lte("live_date", last).order("id").range(a, b) as never);
    for (const r of mcRows) if (r.person?.name) mc.set(slotKey(r), [...(mc.get(slotKey(r)) ?? []), r.person.name]);
  }
  return {
    mornings: early.map((r) => ({
      staffId: Number(r.admin_id), date: r.live_date, start: hm(r.start_time), end: hm(r.end_time), platform: r.platform, mc: (mc.get(slotKey(r)) ?? []).join(", "),
    })),
    lates: rows.filter((r) => hm(r.end_time) === LATE_END).map((r) => ({ staffId: Number(r.admin_id), date: r.live_date })),
  };
}

/** ข้อมูลใบเบิกของเดือน (รูป = ลิงก์ชั่วคราว 1 ชม.) · Admin ได้เฉพาะของตัวเอง (ใบรับเงิน / รายชื่อผู้ขาย = เฉพาะคนดูแลพร็อพ / ชุด จากบิลที่ตัวเองส่ง) */
export async function claimsOf(a: Access, monthInput: string | null): Promise<ClaimsResponse & { message?: string }> {
  const { key: month, first, last } = monthRange(monthInput);
  const today = bkkToday();
  const db = createAdminClient();
  const all = await salariedAdmins();
  const people = a.manage ? all : [{ id: a.mine!, name: a.me.admin!.name }];
  const defaults: ClaimTravel = { docDate: last < today ? last : today, payee: "", taxId: "", address: "", phone: "", company: COMPANY, rate: MORNING_RATE, skip: [] };
  // ค่ารถช่วงเช้าเป็นของ Admin ประจำที่มีเงินเดือนเท่านั้น (บัญชีอื่นที่ไม่ใช่ Admin เสริม = ส่งบิลได้อย่างเดียว)
  const slots = await slotsOf(people.filter((p) => all.some((x) => x.id === p.id)).map((p) => p.id), first, last < today ? last : today);
  const base = { month, manage: a.manage, mine: a.mine, buy: a.buy, people, ...slots, travel: defaults, rides: [], receipts: [], payees: [] };

  let rideQuery = db.from("claim_rides").select("*").eq("month", month).order("ride_date").order("id");
  if (!a.manage) rideQuery = rideQuery.eq("staff_id", a.mine!);
  let receiptQuery = db.from("claim_receipts").select("*").eq("month", month).order("sort").order("id");
  let payeeQuery = db.from("claim_receipts").select("payee, tax_id, address, phone").order("id", { ascending: false }).limit(300);
  if (!a.manage) {
    receiptQuery = receiptQuery.eq("staff_id", a.mine!);
    payeeQuery = payeeQuery.eq("staff_id", a.mine!);
  }
  const [rides, monthRow, receipts, old] = await Promise.all([
    rideQuery,
    db.from("claim_months").select("*").eq("month", month).maybeSingle<MonthRow>(),
    a.buy ? receiptQuery : null,
    a.buy ? payeeQuery : null,
  ]);
  const error = rides.error ?? monthRow.error ?? receipts?.error ?? old?.error;
  if (error) {
    if (noSql(error.message)) return { ready: false, message: sqlName(error.message), ...base };
    throw new Error(error.message);
  }
  const rideRows = (rides.data ?? []) as RideRow[], receiptRows = (receipts?.data ?? []) as ReceiptRow[];
  const paths = [...rideRows, ...receiptRows].flatMap((r) => pathsOf(r.images));
  const urls = new Map<string, string>();
  if (paths.length) {
    const { data: signed, error: signError } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600);
    if (signError) throw new Error("เปิดรูปบิลไม่สำเร็จ: " + signError.message);
    for (const s of signed ?? []) if (s.path && s.signedUrl) urls.set(s.path, s.signedUrl);
  }
  const images = (v: unknown): ClaimImage[] => pathsOf(v).flatMap((path) => (urls.has(path) ? [{ path, url: urls.get(path)! }] : []));
  const m = monthRow.data;
  const mineOnly = (k: string) => a.manage || k.startsWith(skipKey(a.mine!, ""));
  const travel: ClaimTravel = !m ? defaults : {
    docDate: m.doc_date ?? defaults.docDate, payee: m.payee, taxId: m.tax_id, address: m.address, phone: m.phone, company: m.company || COMPANY,
    rate: Number(m.morning_rate), skip: pathsOf(m.skip).filter(mineOnly),
  };
  const payees = new Map<string, ClaimsResponse["payees"][number]>();
  for (const p of (old?.data ?? []) as { payee: string; tax_id: string; address: string; phone: string }[]) {
    if (!payees.has(p.payee)) payees.set(p.payee, { payee: p.payee, taxId: p.tax_id, address: p.address, phone: p.phone });
  }
  return {
    ...base, ready: true,
    travel: a.manage ? travel : { ...defaults, rate: travel.rate, skip: travel.skip },
    rides: rideRows.map((r): ClaimRide => ({
      id: Number(r.id), month: r.month, staffId: r.staff_id === null ? null : Number(r.staff_id), staffName: r.staff_name, date: r.ride_date,
      amount: Number(r.amount), note: r.note, images: images(r.images), updatedBy: r.updated_by, sentOn: bkkDay(r.created_at),
    })),
    receipts: receiptRows.map((r): ClaimReceipt => ({
      id: Number(r.id), month: r.month, docDate: r.doc_date, payee: r.payee, taxId: r.tax_id, address: r.address, phone: r.phone, company: r.company,
      taxKind: (r.tax_kind === "vat" ? "vat" : "wht") satisfies TaxKind,
      items: (Array.isArray(r.items) ? r.items as ClaimItem[] : []).map((i) => ({ name: String(i.name ?? ""), amount: Number(i.amount) || 0, tax: Number(i.tax) || 0 })),
      images: images(r.images), updatedBy: r.updated_by, sender: r.staff_name ?? "", sentOn: bkkDay(r.created_at),
    })),
    payees: [...payees.values()],
  };
}

// ---------- รูปบิล ----------

/** เก็บรูปบิล 1 รูป (JPG / PNG ที่ย่อในเครื่องผู้ใช้แล้ว) คืน path ไว้ใส่ตอนบันทึกบิล / ใบรับเงิน */
export async function uploadClaimImage(file: File): Promise<string> {
  if (file.size > 4 * 1024 * 1024) throw new Error("รูปใหญ่เกินไป (ไม่เกิน 4 MB)");
  const b = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const ext = b[0] === 0xff && b[1] === 0xd8 ? "jpg" : b[0] === 0x89 && b[1] === 0x50 ? "png" : "";
  if (!ext) throw new Error("รองรับเฉพาะรูป JPG / PNG");
  const path = `${crypto.randomUUID()}.${ext}`;
  const { error } = await createAdminClient().storage.from(BUCKET).upload(path, file, { contentType: ext === "jpg" ? "image/jpeg" : "image/png" });
  if (error) throw noSql(error.message) ? new Error(CLAIMS_SQL) : new Error("อัปโหลดรูปไม่สำเร็จ: " + error.message);
  return path;
}

/** ลบรูปที่ไม่ใช้แล้ว (ลบไม่ได้ = ปล่อยไว้ ไม่กระทบข้อมูล) */
async function dropImages(paths: string[]) {
  if (paths.length) await createAdminClient().storage.from(BUCKET).remove(paths).then(() => undefined, () => undefined);
}

// ---------- บิลค่ารถ ----------

async function rideRow(a: Access, id: number) {
  const { data, error } = await createAdminClient().from("claim_rides").select("*").eq("id", id).maybeSingle<RideRow>();
  if (error) throw toError(error.message);
  if (!data) throw new Error("ไม่พบบิลนี้ (อาจถูกลบไปแล้ว)");
  if (!a.manage && Number(data.staff_id) !== a.mine) throw new Error("แก้ได้เฉพาะบิลของตัวเอง");
  return data;
}

/** staffId ใช้ได้เฉพาะ Owner (Admin = ของตัวเองเสมอ) */
export async function saveRide(a: Access, id: number | null, staffId: number | null, d: RideInput) {
  const db = createAdminClient();
  const cur = id === null ? null : await rideRow(a, id);
  let person: ClaimPerson | null = null;
  const want = a.manage ? staffId : a.mine;
  if (want !== null) {
    const { data } = await db.from("staff").select("id, name").eq("id", want).eq("role", "admin").maybeSingle();
    if (data) person = { id: Number(data.id), name: String(data.name) };
  }
  if (!person && !cur) throw new Error("กรุณาเลือกว่าเป็นค่ารถของใคร");
  const row = {
    month: d.month, ride_date: d.date, amount: d.amount, note: d.note, images: d.images,
    ...(person ? { staff_id: person.id, staff_name: person.name } : {}), updated_by: a.who, updated_at: new Date().toISOString(),
  };
  const { data, error } = cur
    ? await db.from("claim_rides").update(row).eq("id", cur.id).select("id").single()
    : await db.from("claim_rides").insert({ ...row, created_by: a.who }).select("id").single();
  if (error || !data) throw toError(error?.message ?? "บันทึกไม่สำเร็จ");
  if (cur) await dropImages(pathsOf(cur.images).filter((p) => !d.images.includes(p)));
  await log(a, `${cur ? "แก้" : "ส่ง"}บิลค่ารถ ${person?.name ?? cur!.staff_name} ${d.date} ${d.amount} บาท`, "claim_rides", Number(data.id));
}

export async function removeRide(a: Access, id: number) {
  const cur = await rideRow(a, id);
  const { error } = await createAdminClient().from("claim_rides").delete().eq("id", id);
  if (error) throw toError(error.message);
  await dropImages(pathsOf(cur.images));
  await log(a, `ลบบิลค่ารถ ${cur.staff_name} ${cur.ride_date} ${cur.amount} บาท`, "claim_rides", id);
}

// ---------- ใบรับเงินของที่ซื้อ ----------

async function receiptRow(a: Access, id: number) {
  const { data, error } = await createAdminClient().from("claim_receipts").select("*").eq("id", id).maybeSingle<ReceiptRow>();
  if (error) throw toError(error.message);
  if (!data) throw new Error("ไม่พบใบรับเงินนี้ (อาจถูกลบไปแล้ว)");
  if (!a.manage && (a.mine === null || Number(data.staff_id) !== a.mine)) throw new Error("แก้ได้เฉพาะบิลที่ตัวเองส่ง");
  return data;
}

/** ใบใหม่ที่ Admin ส่ง = จำไว้ว่าเป็นของใคร (Owner แก้ทีหลังก็ยังเป็นของคนเดิม) */
export async function saveReceipt(a: Access, id: number | null, d: ReceiptInput) {
  const db = createAdminClient();
  const cur = id === null ? null : await receiptRow(a, id);
  let sort = cur && cur.month === d.month ? cur.sort : 0;
  if (!cur || cur.month !== d.month) {
    // ใบใหม่ / ย้ายเดือน = ต่อท้ายเดือนนั้น
    const { data: end, error } = await db.from("claim_receipts").select("sort").eq("month", d.month).order("sort", { ascending: false }).limit(1);
    if (error) throw toError(error.message);
    sort = (end?.[0]?.sort ?? 0) + 1;
  }
  const row = {
    month: d.month, sort, doc_date: d.docDate, payee: d.payee, tax_id: d.taxId, address: d.address, phone: d.phone, company: d.company,
    tax_kind: d.taxKind, items: d.items, images: d.images, updated_by: a.who, updated_at: new Date().toISOString(),
  };
  const { data, error } = cur
    ? await db.from("claim_receipts").update(row).eq("id", cur.id).select("id").single()
    : await db.from("claim_receipts").insert({ ...row, ...(a.manage ? {} : { staff_id: a.mine, staff_name: a.me.admin!.name }) }).select("id").single();
  if (error || !data) throw toError(error?.message ?? "บันทึกไม่สำเร็จ");
  if (cur) await dropImages(pathsOf(cur.images).filter((p) => !d.images.includes(p)));
  await log(a, `${cur ? "แก้" : "เพิ่ม"}ใบรับเงิน "${d.payee}" (เบิกเดือน ${d.month})`, "claim_receipts", Number(data.id));
}

export async function removeReceipt(a: Access, id: number) {
  const cur = await receiptRow(a, id);
  const { error } = await createAdminClient().from("claim_receipts").delete().eq("id", id);
  if (error) throw toError(error.message);
  await dropImages(pathsOf(cur.images));
  await log(a, `ลบใบรับเงิน "${cur.payee}" (เบิกเดือน ${cur.month})`, "claim_receipts", id);
}

/** เรียงใบรับเงินของเดือนตาม ids (ลำดับในไฟล์ Word) */
export async function orderReceipts(month: string, ids: number[]) {
  const db = createAdminClient();
  for (const [i, id] of ids.entries()) {
    const { error } = await db.from("claim_receipts").update({ sort: i + 1 }).eq("id", id).eq("month", month);
    if (error) throw toError(error.message);
  }
}

// ---------- หัวใบรับเงินค่ารถ + วันเช้าที่เอาออก ----------

export async function saveTravel(a: Access, d: TravelInput) {
  const h = d.head;
  const { error } = await createAdminClient().from("claim_months").upsert({
    month: d.month, skip: d.skip, updated_by: a.who, updated_at: new Date().toISOString(),
    ...(h ? { doc_date: h.docDate, payee: h.payee, tax_id: h.taxId, address: h.address, phone: h.phone, company: h.company, morning_rate: h.rate } : {}),
  }, { onConflict: "month" });
  if (error) throw toError(error.message);
  await log(a, `${h ? "แก้หัวใบรับเงินค่ารถ" : `แก้วันค่ารถช่วงเช้า (ไม่เบิก ${d.skip.length} วัน)`} เดือน ${d.month}`, "claim_months", null);
}

/** เรียกใช้ใน route: ข้อความที่ตั้งใจบอกผู้ใช้ = 400 · ฐานข้อมูลผิดพลาด = 500 */
export const claimFail = (err: unknown) => fail(
  err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err), err instanceof Error && !(err instanceof DbError) ? 400 : 500,
);