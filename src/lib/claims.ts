import { payRounds, type PayRound } from "@/lib/pay-rounds";
import type { Me } from "@/lib/types";

/**
 * ใบเบิกประจำเดือน (ผู้ใช้ขอ 2026-12-11 ตามไฟล์ "เอกสารเบิก November2026") — ส่วนคำนวณ ใช้ได้ทั้ง server และ browser
 *   1 เดือน = ใบรับเงินค่ารถ Admin 1 ใบ (เว็บรวมให้) + ใบรับเงินของที่ซื้อกี่ใบก็ได้ แต่ละใบตามด้วยรูปบิล → ไฟล์ Word ไฟล์เดียว (claim-docx.ts)
 *   ค่ารถ Admin ประจำ = บิลเรียกรถ (กลับบ้านหลังไลฟ์ดึก) ตามจริง + ค่ารถช่วงเช้าเหมาต่อวันที่มีคิว 07:30
 *   คนละเรื่องกับ "ค่ารถ Admin เสริม" (staff.travel_allowance ใน pay.ts) ซึ่งรวมอยู่ในค่าจ้าง
 */

/** คิวที่ได้ค่ารถช่วงเช้า (เวลาเริ่ม) · คิวที่มักมีบิลเรียกรถกลับบ้าน (เวลาจบ) */
export const MORNING_START = "07:30";
export const LATE_END = "23:30";
export const MORNING_RATE = 50;
export const COMPANY = "GLORY VITAL";
export const MAX_IMAGES = 12;

export type TaxKind = "wht" | "vat";
export const TAX_LABEL: Record<TaxKind, string> = { wht: "หัก ณ ที่จ่าย", vat: "vat 7%" };

export type ClaimItem = { name: string; amount: number; tax: number };
export type ClaimImage = { path: string; url: string };
/** หัวใบรับเงิน (ช่องที่เติมในแบบฟอร์ม) */
export type ClaimHead = { docDate: string; payee: string; taxId: string; address: string; phone: string; company: string };
export type ClaimReceipt = ClaimHead & { id: number; month: string; taxKind: TaxKind; items: ClaimItem[]; images: ClaimImage[]; updatedBy: string; /** Admin ที่ส่งบิลนี้ · ว่าง = Owner เพิ่มเอง */ sender: string; /** วันที่ส่งเข้าเว็บ */ sentOn: string };
export type ClaimRide = {
  id: number; month: string; staffId: number | null; staffName: string; date: string; amount: number; note: string; images: ClaimImage[]; updatedBy: string; /** วันที่ส่งเข้าเว็บ */ sentOn: string;
};
/** คิวเช้า 07:30 ของ Admin ประจำ (ใช้เป็นหลักฐานค่ารถช่วงเช้า) */
export type MorningSlot = { staffId: number; date: string; start: string; end: string; platform: string; mc: string };
export type ClaimPerson = { id: number; name: string };
/** ตั้งค่าใบรับเงินค่ารถของเดือน · skip = วันเช้าที่เอาออก (skipKey) */
export type ClaimTravel = ClaimHead & { rate: number; skip: string[] };

export type ClaimsResponse = {
  /** เฉพาะรอบเบิกนี้ (claimRound) · ไม่มี = ทั้งเดือน */
  round?: PayRound;
  /** false = ยังไม่ได้รัน SQL 20261213000000_claims */
  ready: boolean;
  month: string;
  /** จัดการใบเบิกทั้งเดือนได้ (Owner) · false = เห็นเฉพาะบิลของตัวเอง */
  manage: boolean;
  /** id ใน staff ของคนที่เปิดดู ถ้าเป็น Admin ประจำ */
  mine: number | null;
  /** ส่งบิลของที่ซื้อได้ (receipts = เฉพาะของตัวเองถ้าไม่ใช่ Owner) */
  buy: boolean;
  people: ClaimPerson[];
  rides: ClaimRide[];
  mornings: MorningSlot[];
  /** วันที่มีคิวเลิก 23:30 (ช่วยนึกว่าวันไหนน่าจะมีบิล) */
  lates: { staffId: number; date: string }[];
  travel: ClaimTravel;
  receipts: ClaimReceipt[];
  /** ผู้ขายที่เคยใส่ (พิมพ์ชื่อเดิมแล้วเติมเลขผู้เสียภาษี / ที่อยู่ / โทรให้) */
  payees: Omit<ClaimHead, "docDate" | "company">[];
};

/**
 * สิทธิ์: manage = Owner ที่จัดการ Mc หรือ Admin ได้ (ดูแลเฉพาะ Shopee = ไม่ได้ ใบเบิกเป็นของทีมไลฟ์ TikTok)
 *   mine = Admin ประจำ ส่งบิลค่ารถของตัวเองได้ (Admin เสริมได้ค่ารถในค่าจ้างอยู่แล้ว)
 *   buy = ส่งบิลของที่ซื้อได้: Owner ข้างบน + Admin ประจำที่ติ๊ก "จัดการอุปกรณ์โปรดักชั่น" (คนดูแลพร็อพ / ชุดต้องซื้อของเอง · ผู้ใช้ขอ 2026-12-11)
 */
export function claimAccess(me: Pick<Me, "admin" | "owner" | "equipment"> | null): { manage: boolean; mine: number | null; buy: boolean } {
  const o = me?.owner;
  const manage = !!o && (o.mc || o.admin) && o.platform !== "shopee";
  const mine = me?.admin && !me.admin.isExtra ? me.admin.id : null;
  return { manage, mine, buy: manage || (mine !== null && !!me?.equipment) };
}

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
/** "2,147" / "523.36" (มีสตางค์ถึงแสดงทศนิยม) */
export const baht = (n: number) => {
  const v = round2(n);
  return v.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
};

export const netOf = (i: Pick<ClaimItem, "amount" | "tax">, kind: TaxKind) => round2(kind === "vat" ? i.amount + i.tax : i.amount - i.tax);
export const receiptTotal = (r: { items: ClaimItem[]; taxKind: TaxKind }) => round2(r.items.reduce((a, i) => a + netOf(i, r.taxKind), 0));
/** ยอดที่จ่ายจริงรวม VAT 7% แล้ว -> ราคาก่อน VAT + VAT (รวมกลับได้ยอดเดิมพอดี) */
export function splitVat(gross: number): { amount: number; tax: number } {
  const amount = round2(gross / 1.07);
  return { amount, tax: round2(gross - amount) };
}

export const skipKey = (staffId: number, date: string) => `${staffId}|${date}`;

export type TravelPerson = {
  id: number | null; name: string; rides: ClaimRide[];
  /** วันเช้าที่เบิก (ไม่รวมวันที่เอาออก) 1 วัน = 1 ครั้ง */
  mornings: MorningSlot[]; morningTotal: number; total: number;
  /** "349+50+50=449" */
  sum: string;
};

/**
 * ใบรับเงินค่ารถ แยกรายคน เรียงตามรายชื่อ (people) แล้วต่อด้วยคนที่มีบิลแต่ไม่อยู่ในรายชื่อแล้ว
 *   คนที่ไม่มีทั้งบิลและค่ารถเช้า = ไม่อยู่ในผลลัพธ์
 */
export function travelPeople(d: { people: ClaimPerson[]; rides: ClaimRide[]; mornings: MorningSlot[]; travel: Pick<ClaimTravel, "rate" | "skip"> }): TravelPerson[] {
  const skip = new Set(d.travel.skip);
  const list: { id: number | null; name: string }[] = [...d.people];
  const known = new Set(d.people.map((p) => p.id));
  for (const r of d.rides) {
    if (r.staffId !== null && known.has(r.staffId)) continue;
    if (!list.some((p) => p.name === r.staffName && (p.id === null || p.id === r.staffId))) list.push({ id: r.staffId, name: r.staffName });
  }
  return list.map((p) => {
    const rides = d.rides.filter((r) => (p.id === null ? r.staffId === null && r.staffName === p.name : r.staffId === p.id))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const mornings = d.travel.rate > 0 && p.id !== null
      ? d.mornings.filter((m) => m.staffId === p.id && !skip.has(skipKey(m.staffId, m.date)))
        .sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform))
        .filter((m, i, all) => i === 0 || all[i - 1].date !== m.date)
      : [];
    const morningTotal = round2(mornings.length * d.travel.rate);
    const total = round2(rides.reduce((a, r) => a + r.amount, 0) + morningTotal);
    const parts = [...rides.map((r) => r.amount), ...mornings.map(() => d.travel.rate)];
    return { ...p, rides, mornings, morningTotal, total, sum: `${parts.map(baht).join("+")}${parts.length > 1 ? `=${baht(total)}` : ""}` };
  }).filter((p) => p.rides.length || p.mornings.length);
}

/**
 * ใบเบิกเฉพาะรอบ (เดือนที่เบิก 2 รอบ — src/lib/pay-rounds.ts)
 *   รอบแรก = บิลลงวันที่ไม่เกินวันตัดรอบ และส่งเข้าเว็บไม่เกินวันนั้น · รอบสอง = ที่เหลือทั้งหมด (บิลเก่าที่ส่งช้าจึงไม่หาย) · ค่ารถเช้าตามวันไลฟ์
 *   วันที่ในใบรับเงินค่ารถอยู่ในช่วงของรอบเสมอ
 */
export function claimRound(d: ClaimsResponse, no: 1 | 2): ClaimsResponse {
  const round = payRounds(d.month).find((r) => r.no === no);
  if (!round) return d;
  const cut = payRounds(d.month)[0].to;
  const inRound = (date: string, sentOn = "") => (date > cut || sentOn > cut ? 2 : 1) === no;
  const docDate = d.travel.docDate < round.from ? round.from : d.travel.docDate > round.to ? round.to : d.travel.docDate;
  return {
    ...d, round, travel: { ...d.travel, docDate },
    rides: d.rides.filter((r) => inRound(r.date, r.sentOn)), receipts: d.receipts.filter((r) => inRound(r.docDate, r.sentOn)),
    mornings: d.mornings.filter((m) => inRound(m.date)), lates: d.lates.filter((l) => inRound(l.date)),
  };
}

/** แถวในใบรับเงินค่ารถ แบบในไฟล์ตัวอย่าง: บิลละแถว "ค่ารถ<ชื่อ>" แล้วปิดด้วย "ค่ารถ<ชื่อ>ช่วงเช้า" ของคนนั้น */
export const travelItems = (people: TravelPerson[]): ClaimItem[] => people.flatMap((p) => [
  ...p.rides.map((r) => ({ name: `ค่ารถ${p.name}`, amount: r.amount, tax: 0 })),
  ...(p.morningTotal ? [{ name: `ค่ารถ${p.name}ช่วงเช้า`, amount: p.morningTotal, tax: 0 }] : []),
]);

/** วันเลิกไลฟ์ 23:30 ที่คนนี้ยังไม่มีบิลค่ารถ (บิลหลังเที่ยงคืนนับเป็นวันถัดไปได้) */
export function missingLates(staffId: number, lates: { staffId: number; date: string }[], rides: Pick<ClaimRide, "staffId" | "date">[]) {
  const have = new Set(rides.filter((r) => r.staffId === staffId).map((r) => r.date));
  const days = new Set(lates.filter((l) => l.staffId === staffId).map((l) => l.date));
  const next = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86400_000).toISOString().slice(0, 10);
  // บิลของวันถัดไป: นับให้วันนี้เฉพาะเมื่อวันถัดไปไม่ใช่วันเลิกดึกอีกวัน (ไม่งั้นเป็นบิลของวันนั้น)
  return [...days].sort().filter((d) => !have.has(d) && !(have.has(next(d)) && !days.has(next(d))));
}

// ---------- ข้อความวันที่ / ชื่อไฟล์ ----------

const TH_MONTH = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
const EN_MONTH = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "2026-11-08" -> { d: "8", m: "11", y: "69" } (ปี พ.ศ. 2 หลัก แบบในแบบฟอร์ม) */
export const formDate = (date: string) => ({ d: String(+date.slice(8, 10)), m: String(+date.slice(5, 7)), y: String((+date.slice(0, 4) + 543) % 100).padStart(2, "0") });
/** "8 พ.ย. 69" */
export const thaiDate = (date: string) => `${+date.slice(8, 10)} ${TH_MONTH[+date.slice(5, 7) - 1]} ${formDate(date).y}`;
/** "เอกสารเบิก November2026" (ชื่อแบบไฟล์ที่ทีมใช้อยู่) · เดือนที่เบิก 2 รอบ = "เอกสารเบิก December2026 (26-31)" */
export const claimFileName = (month: string, round?: PayRound) =>
  `เอกสารเบิก ${EN_MONTH[+month.slice(5, 7) - 1]}${month.slice(0, 4)}${round ? ` (${+round.from.slice(8)}-${+round.to.slice(8)})` : ""}`;

// ---------- ตรวจข้อมูลที่ส่งมา (server) ----------

export const isMonth = (v: unknown): v is string => typeof v === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(v);
const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const text = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
/** "1,234.50" / 1234.5 -> 1234.5 · ว่าง / ไม่ใช่ตัวเลข = null */
export function parseBaht(v: unknown): number | null {
  const s = String(v ?? "").replace(/[,\s฿]/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return round2(Number(s));
}
const MAX_BAHT = 10_000_000;
/** path รูปที่เว็บตั้งให้เท่านั้น (สุ่ม เดาไม่ได้) */
export const IMAGE_PATH = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|png)$/;
function imagesOf(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length > MAX_IMAGES) return null;
  return v.every((p) => typeof p === "string" && IMAGE_PATH.test(p)) ? [...new Set(v as string[])] : null;
}
const headOf = (o: Record<string, unknown>): Omit<ClaimHead, "docDate"> => ({
  payee: text(o.payee, 200), taxId: text(o.taxId, 30), address: text(o.address, 300), phone: text(o.phone, 50), company: text(o.company, 100) || COMPANY,
});

type Checked<T> = { data: T } | { error: string };

export type RideInput = { month: string; date: string; amount: number; note: string; images: string[] };
/** today = วันที่ไทยวันนี้ · needImage = ต้องแนบรูปบิล (Admin ส่งเอง) */
export function cleanRide(o: Record<string, unknown>, today: string, needImage: boolean): Checked<RideInput> {
  if (!isMonth(o.month)) return { error: "เดือนที่เบิกไม่ถูกต้อง" };
  if (!isDay(o.date)) return { error: "กรุณาเลือกวันที่เดินทาง" };
  if (o.date > today) return { error: "วันที่เดินทางต้องไม่เกินวันนี้" };
  const amount = parseBaht(o.amount);
  if (!amount || amount > MAX_BAHT) return { error: "กรุณาใส่ยอดเงินตามบิล" };
  const images = imagesOf(o.images);
  if (!images) return { error: `รูปบิลไม่ถูกต้อง (ใส่ได้ไม่เกิน ${MAX_IMAGES} รูป)` };
  if (needImage && !images.length) return { error: "กรุณาแนบรูปบิลอย่างน้อย 1 รูป" };
  return { data: { month: o.month, date: o.date, amount, note: text(o.note, 200), images } };
}

export type ReceiptInput = ClaimHead & { month: string; taxKind: TaxKind; items: ClaimItem[]; images: string[] };
/** needImage = ต้องแนบรูปบิล (Admin ส่งเอง) */
export function cleanReceipt(o: Record<string, unknown>, needImage = false): Checked<ReceiptInput> {
  if (!isMonth(o.month)) return { error: "เดือนที่เบิกไม่ถูกต้อง" };
  if (!isDay(o.docDate)) return { error: "กรุณาเลือกวันที่ในใบรับเงิน" };
  const head = headOf(o);
  if (!head.payee) return { error: "กรุณาใส่ชื่อผู้รับเงิน (จ่ายเงินให้)" };
  const taxKind: TaxKind = o.taxKind === "vat" ? "vat" : "wht";
  const items: ClaimItem[] = [];
  for (const raw of Array.isArray(o.items) ? o.items.slice(0, 50) as Record<string, unknown>[] : []) {
    const name = text(raw?.name, 300);
    const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === "";
    if (!name && blank(raw?.amount)) continue; // แถวว่าง
    const amount = parseBaht(raw?.amount), tax = blank(raw?.tax) ? 0 : parseBaht(raw?.tax);
    if (!name) return { error: "มีรายการที่ยังไม่ได้ใส่ชื่อ" };
    if (!amount || amount > MAX_BAHT) return { error: `กรุณาใส่จำนวนเงินของ "${name}"` };
    if (tax === null || tax > amount) return { error: `ภาษีของ "${name}" ไม่ถูกต้อง` };
    items.push({ name, amount, tax });
  }
  if (!items.length) return { error: "กรุณาใส่รายการอย่างน้อย 1 รายการ" };
  const images = imagesOf(o.images);
  if (!images) return { error: `รูปบิลไม่ถูกต้อง (ใส่ได้ไม่เกิน ${MAX_IMAGES} รูป)` };
  if (needImage && !images.length) return { error: "กรุณาแนบรูปบิลอย่างน้อย 1 รูป" };
  return { data: { ...head, month: o.month, docDate: o.docDate, taxKind, items, images } };
}

/** ไม่มี head = กดเอาวันเช้าออก / ใส่กลับอย่างเดียว (ไม่ตรึงวันที่ในใบ ยังเลื่อนตามวันที่ดาวน์โหลดจนกว่าจะแก้หัวใบ) */
export type TravelInput = { month: string; skip: string[]; head: (ClaimHead & { rate: number }) | null };
export function cleanTravel(o: Record<string, unknown>): Checked<TravelInput> {
  if (!isMonth(o.month)) return { error: "เดือนที่เบิกไม่ถูกต้อง" };
  const skip = Array.isArray(o.skip) ? [...new Set(o.skip.filter((k): k is string => typeof k === "string" && /^\d+\|\d{4}-\d{2}-\d{2}$/.test(k)))].slice(0, 400) : [];
  if (o.docDate === undefined) return { data: { month: o.month, skip, head: null } };
  if (!isDay(o.docDate)) return { error: "กรุณาเลือกวันที่ในใบรับเงิน" };
  const rate = parseBaht(o.rate);
  if (rate === null || rate > 10_000) return { error: "ค่ารถช่วงเช้าต่อวันไม่ถูกต้อง" };
  return { data: { month: o.month, skip, head: { ...headOf(o), docDate: o.docDate, rate } } };
}
