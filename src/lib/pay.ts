/**
 * กฎหักเงินมาสาย (ใช้ร่วมกันทั้งหน้ากฎการทำงาน / ตารางของฉัน / สรุปของเจ้าของ)
 * เวลาสายบันทึกในชีต: Mc = แท็บ Deal Mc คอลัมน์ L (Remark) / Admin = แท็บ Admin เสริม คอลัมน์ M
 */
export const LATE_TIERS = [
  { max: 5, cut: 0, label: "สายไม่เกิน 5 นาที" },
  // นาทีเป็นจำนวนเต็ม: 5 นาที = ไม่หัก, 6 นาทีขึ้นไป = หัก 30% (ตรงกับ lateCut)
  { max: 30, cut: 0.3, label: "สายเกิน 5 นาที ถึง 30 นาที" },
  { max: 60, cut: 0.5, label: "สายเกิน 30 นาที ถึง 1 ชั่วโมง" },
  { max: Infinity, cut: 1, label: "สายเกิน 1 ชั่วโมง" },
] as const;

/** สัดส่วนที่หัก (0–1) จากจำนวนนาทีที่สาย */
export function lateCut(minutes: number | null | undefined) {
  if (!minutes || minutes <= 0) return 0;
  return LATE_TIERS.find((t) => minutes <= t.max)!.cut;
}

/** เทียร์ Commit: จองครบ hours ชม./เดือนขึ้นไป -> ทุกชั่วโมงของเดือนคิด rate บาท/ชม. */
export type CommitTier = { hours: number; rate: number };

/** เทียร์ที่ใช้ได้ เรียงตามชั่วโมงน้อยไปมาก (ข้อมูลผิดรูปแบบถูกตัดทิ้ง) */
export function cleanTiers(v: unknown): CommitTier[] {
  if (!Array.isArray(v)) return [];
  return v
    .map((t) => ({ hours: Number(t?.hours), rate: Number(t?.rate) }))
    .filter((t) => Number.isFinite(t.hours) && t.hours > 0 && Number.isFinite(t.rate) && t.rate > 0)
    .sort((a, b) => a.hours - b.hours);
}

/**
 * เปลี่ยนเรท / Commit / พนักงานประจำ "มีผลตั้งแต่ from" (YYYY-MM): เดือนที่ต้องล็อกเรทเดิมไว้ (src/lib/pay-months.ts)
 *   = เดือนที่มีคิวก่อน from + ทุกเดือนตั้งแต่เดือนนี้ถึงก่อน from แม้ยังไม่มีคิว (จองทีหลังต้องได้เรทเดิม)
 */
export function monthsToLock(slotMonths: Iterable<string>, from: string, thisMonth: string) {
  const out = new Set([...slotMonths].filter((m) => m < from));
  for (let m = thisMonth; m < from; m = nextMonth(m)) out.add(m);
  return [...out].sort();
}
const nextMonth = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, "0")}`;
};

/**
 * ค่าจ้างต่อชั่วโมงของเดือน (Commit แบบเทียร์รายคน)
 *   ชั่วโมงที่จองในเดือน (ไม่นับคิวที่ยกเลิก) ถึงเทียร์สูงสุดเท่าไร -> ทุกชั่วโมงของเดือนคิดราคาเทียร์นั้น
 *   ยังไม่ถึงเทียร์แรก / ไม่มี Commit -> baseRate
 *   next = เทียร์ถัดไปที่ยังไม่ถึง (ใช้บอกว่าอีกกี่ชั่วโมง)
 */
/**
 * เรทของเดือนแยกแพลตฟอร์ม (Mc ที่ไลฟ์ทั้ง TikTok + Shopee ค่าตัวไม่เท่ากัน)
 *   shopeeRate = ค่าจ้าง Shopee/ชม. ที่ตั้งรายคน · ไม่ตั้ง (null / 0) = ไลฟ์ Shopee ใช้เรทเดียวกับ TikTok และ Commit นับทุกชั่วโมงเหมือนเดิม
 *   ตั้งไว้ = ไลฟ์ Shopee คิดเรทนี้คงที่ · Commit นับเฉพาะชั่วโมง TikTok
 */
export function platformRates(baseRate: number, tiers: CommitTier[] | null | undefined, shopeeRate: number | null | undefined, tiktokHours: number, shopeeHours: number) {
  const split = !!shopeeRate && shopeeRate > 0;
  const m = monthRate(baseRate, tiers, split ? tiktokHours : tiktokHours + shopeeHours);
  return { ...m, split, commitHours: split ? tiktokHours : tiktokHours + shopeeHours, shopeeRate: split ? shopeeRate! : m.rate };
}

export function monthRate(baseRate: number, tiers: CommitTier[] | null | undefined, monthHours: number) {
  const list = cleanTiers(tiers);
  const reached = list.filter((t) => monthHours >= t.hours);
  const tier = reached[reached.length - 1] ?? null;
  return {
    rate: tier ? tier.rate : baseRate,
    hasCommit: list.length > 0,
    tier,
    next: list.find((t) => monthHours < t.hours) ?? null,
    tiers: list,
  };
}

/**
 * อ่านชั่วโมงเริ่มของขั้น Commit จากช่องที่พิมพ์: ใช้เลขตัวแรก
 *   "10" / "10-20" / "10–20" / "10ถึง20" / "10 ถึง 20 ชม." -> 10, "41+" / "41 ขึ้นไป" -> 41
 * (จุดจบของช่วงไม่ต้องเก็บ เพราะขั้นถัดไปเป็นตัวกำหนด)
 */
export function parseTierHours(v: unknown): number | null {
  const m = String(v ?? "").replace(/,/g, "").match(/\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : null;
}

/** ช่วงชั่วโมงของขั้นที่ i เช่น "10–20 ชม." (ขั้นสุดท้าย "41 ชม. ขึ้นไป") */
export function tierRangeLabel(list: CommitTier[], i: number) {
  const t = list[i], next = list[i + 1];
  if (!next) return `${t.hours} ชม. ขึ้นไป`;
  return Number.isInteger(next.hours) && next.hours - 1 > t.hours ? `${t.hours}–${next.hours - 1} ชม.` : `${t.hours} ชม.+`;
}

/** ข้อความอธิบายเทียร์ เช่น "ต่ำกว่า 10 ชม. 1,000 / 10–20 ชม. 950 / 21–40 ชม. 900 / 41 ชม. ขึ้นไป 850" */
export function tiersLabel(baseRate: number, tiers: CommitTier[]) {
  const fmt = (n: number) => Math.round(n).toLocaleString("th-TH");
  const list = cleanTiers(tiers);
  if (!list.length) return "";
  return [
    baseRate ? `ต่ำกว่า ${list[0].hours} ชม. ${fmt(baseRate)}` : "",
    ...list.map((t, i) => `${tierRangeLabel(list, i)} ${fmt(t.rate)}`),
  ].filter(Boolean).join(" / ");
}

/** ชั่วโมงที่ได้เงิน = ชั่วโมง x (1 - ส่วนที่หัก) */
export const paidHours = (hours: number, lateMinutes: number | null | undefined) => hours * (1 - lateCut(lateMinutes));

/**
 * ไลฟ์ชดเชย (ไลฟ์ต่อแทนคนถัดไปที่มาสาย) ใส่ "+นาที" เช่น "+10"
 *   Mc = แท็บ Deal Mc คอลัมน์ L / Admin = แท็บ Admin เสริม คอลัมน์ M (ช่องเดียวกับเวลาสาย มี + นำหน้า = ชดเชย)
 * จ่ายตามค่าจ้าง/ชม. ของเดือนนั้นแบบเทียร์ (ไม่โดนหักมาสาย / ไม่นับเป็นชั่วโมง Commit)
 * เกิน 60 นาที = ชั่วโมงเต็ม + เศษคิดตามเทียร์เดียวกัน (เช่น 75 นาที = 1 ชม. + ¼ ชม.)
 */
export const BONUS_TIERS = [
  { min: 5, max: 15, hours: 0.25, label: "ชดเชย 5 – 15 นาที", share: "¼ ชั่วโมง" },
  { min: 16, max: 30, hours: 0.5, label: "ชดเชย 16 – 30 นาที", share: "½ ชั่วโมง" },
  { min: 31, max: 60, hours: 1, label: "ชดเชย 31 นาที – 1 ชั่วโมง", share: "1 ชั่วโมงเต็ม" },
] as const;

/** นาทีที่ได้เงินจากไลฟ์ชดเชย (หลังคิดเทียร์) เช่น 10 -> 15, 20 -> 30, 45 -> 60, 75 -> 75, 3 -> 0 */
export function bonusPaidMinutes(minutes: number | null | undefined) {
  if (!minutes || minutes <= 0) return 0;
  const full = Math.floor(minutes / 60), rest = minutes % 60;
  const tier = BONUS_TIERS.find((t) => rest >= t.min && rest <= t.max);
  return full * 60 + (tier ? tier.hours * 60 : 0);
}

/** ชั่วโมงที่ได้เงินของ slot = ชั่วโมงหลังหักมาสาย + ไลฟ์ชดเชย (คิดเทียร์แล้ว) */
export const slotPaidHours = (hours: number, lateMinutes: number | null | undefined, bonusMinutes?: number | null) =>
  paidHours(hours, lateMinutes) + bonusPaidMinutes(bonusMinutes) / 60;

/**
 * เวลาเข้างานจริงที่ Owner พิมพ์ในหมายเหตุของ slot (คนที่รับคิวกลางไลฟ์ ทำงานไม่เต็ม slot)
 *   รูปแบบ "เข้า 10:00" / "เข้า10.00" / "เข้างาน 9:45" มีข้อความอื่นปนได้ (เช่น "Admin เสริม เข้า 10:00")
 *   ชั่วโมงที่จ่าย = เวลาเข้า ถึงเวลาจบ slot (slot ข้ามเที่ยงคืน: เวลาเข้าหลังเที่ยงคืนนับเป็นวันถัดไป)
 *   คืน null = ไม่มี "เข้า + ตัวเลข" (จ่ายตามปกติ)
 *   bad = มี "เข้า + ตัวเลข" แต่อ่านเวลาไม่ได้ / อยู่นอกช่วง slot -> ไม่ใช้ (จ่ายเต็ม slot) และเตือน Owner
 */
export type CheckIn = { time: string; hours: number; bad: false } | { time: string; bad: true; reason: string };
export function checkInOf(remark: string | null | undefined, startMs: number, endMs: number): CheckIn | null {
  const s = String(remark ?? "");
  if (!/เข้า(?:งาน)?\s*\d/.test(s)) return null;
  const m = s.match(/เข้า(?:งาน)?\s*(\d{1,2})\s*[:.]\s*(\d{2})(?!\d)/);
  const raw = s.match(/เข้า(?:งาน)?\s*[\d:.]+/)?.[0] ?? "เข้า";
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { time: raw, bad: true, reason: "อ่านเวลาไม่ได้ (ใช้รูปแบบ เข้า 10:00)" };
  const hh = Number(m[1]), mm = Number(m[2]);
  const time = `${String(hh).padStart(2, "0")}:${m[2]}`;
  // เวลานั้นในวันที่ slot เริ่ม (เวลาไทย) ถ้าก่อนเวลาเริ่ม = วันถัดไป (slot ข้ามเที่ยงคืน)
  const d = new Date(startMs + 7 * 3600_000);
  let at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hh, mm) - 7 * 3600_000;
  if (at < startMs) at += 86400_000;
  if (at >= endMs) return { time, bad: true, reason: "เวลาเข้าอยู่นอกช่วง slot" };
  return { time, hours: (endMs - at) / 3600_000, bad: false };
}

/**
 * เงินของคิว (บาท ปัดทีละคิว) = ชั่วโมงตามนาทีจริง หลังหักมาสาย + ไลฟ์ชดเชย x ค่าจ้าง/ชม.
 *   คิดตามนาทีจริง (ผู้ใช้ขอ 2026-11-30): 20 นาที ที่ 600 บาท/ชม. = 200 บาท (เดิมปัดชั่วโมงเป็น 0.33 ก่อนคูณ = 198)
 *   ปัดเป็นนาทีเต็มก่อน กันเศษทศนิยมของเวลา
 *   ทุกที่ที่แสดงเงิน (หน้าจอ / สรุป / ใบสรุปรายคน / ไฟล์เบิก / Advance Payment / ตารางของฉัน) ใช้ตัวนี้
 *   ยอดรวม = ผลรวมของคิว (ไม่คูณชั่วโมงรวมทีเดียว) ตัวเลขจึงตรงกันทุกที่ ไม่ต่างกัน ±1 บาท
 */
export const slotPay = (hours: number, lateMinutes: number | null | undefined, bonusMinutes: number | null | undefined, rate: number) =>
  rate ? Math.round(slotPaidHours(Math.round(hours * 60) / 60, lateMinutes, bonusMinutes) * rate) : 0;

/** ค่ารถ Admin (staff.travel_allowance ติ๊กรายคน): ได้เฉพาะวันที่มีคิวเลิกเวลานี้ */
export const TRAVEL_END = "23:30";

/**
 * คิวที่ได้ค่ารถของคนหนึ่งคน: คิวที่ไม่ยกเลิกและเลิก 23:30 วันละครั้ง (วันเดียวมีหลายคิว = คิวแรกที่เจอ)
 *   ใช้ที่เดียวกันทั้งสรุปรายเดือนของเจ้าของ (src/lib/data.ts) และตารางของฉัน (/api/my)
 */
export function travelPicks<T extends { date: string; end: string; cancelled: boolean }>(items: T[]): T[] {
  const days = new Set<string>();
  return items.filter((i) => {
    if (i.cancelled || i.end.slice(0, 5) !== TRAVEL_END || days.has(i.date)) return false;
    days.add(i.date);
    return true;
  });
}

/** ยอดเงินรวมของหลายคิว (ปัดทีละคิวแล้วรวม) */
export const sumPay = (items: { hours: number; lateMinutes: number | null; bonusMinutes: number | null }[], rate: number) =>
  items.reduce((a, d) => a + slotPay(d.hours, d.lateMinutes, d.bonusMinutes, rate), 0);

/**
 * อ่านนาทีที่ไลฟ์ชดเชย: "ชดเชย 10" / "ชดเชย10นาที" / "+10" / "+10 นาที" / "+1 ชม." (= 60)
 * หมายเหตุ: ถ้าช่องในชีตเป็นรูปแบบตัวเลข Google Sheets จะแปลง "+10" เป็นเลข 10 (กลายเป็น "สาย 10")
 *   จึงรองรับคำว่า "ชดเชย" ด้วย หรือให้ตั้งคอลัมน์เป็น "ข้อความธรรมดา" ก่อนพิมพ์ "+10"
 */
export function parseBonusMinutes(v: unknown): number | null {
  const m = String(v ?? "").match(/(?:\+|ชดเชย|บวก)\s*\+?\s*(\d+(?:[.,]\d+)?)\s*(ชม|ชั่วโมง|hr|h)?/i);
  if (!m) return null;
  // "ชดเชย 0" = 0 (ไม่นับ ใช้แทนค่าที่ระบบคิดจากหลักฐานไลฟ์)
  return Math.round(Number(m[1].replace(",", ".")) * (m[2] ? 60 : 1));
}

/**
 * อ่านจำนวนนาทีที่สายจากช่องในชีต
 *   ตัวเลขล้วน "12" / "12 นาที" / "สาย 12" / "สาย 12 นาที" / "มาช้า 12 นาที" / "สาย 1 ชม." (= 60 นาที)
 *   "0" / "สาย 0" = 0 (ไม่หัก ใช้แทนค่าที่ระบบคิดจากหลักฐานไลฟ์)
 *   ข้อความอื่น (หมายเหตุทั่วไป) = null ไม่หักเงิน
 */
export function parseLateMinutes(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
  const s = String(v ?? "").trim();
  if (!s) return null;
  const num = (x: string) => Number(x.replace(",", "."));
  let m = s.match(/^(\d+(?:[.,]\d+)?)\s*(?:นาที|น\.?|min|m)?$/i);
  if (m) return Math.round(num(m[1]));
  // ต้องมีคำว่า "สาย" หรือ "ช้า" นำหน้า กันหมายเหตุอื่นที่มีตัวเลข (เช่น "เลื่อนเวลา 30 นาที") ถูกนับเป็นสาย
  m = s.match(/(?:สาย|ช้า)\s*(\d+(?:[.,]\d+)?)\s*(ชม|ชั่วโมง|hr|h)?/i);
  if (m) return Math.round(num(m[1]) * (m[2] ? 60 : 1));
  return null;
}

/**
 * นาทีสาย / ชดเชย จากหลักฐานไลฟ์ (ปัดวินาทีทิ้ง ไม่ถึง 1 นาที = 0)
 *   slot แรกของไลฟ์ (เวลาเริ่มตรงกับ slot แรกที่ผูกรูปนี้) เริ่มจริงช้ากว่า slot = สาย
 *   slot สุดท้ายของไลฟ์ จบจริงเกินเวลา slot = ชดเชย (ไลฟ์ต่อแทนคนถัดไป)
 *   slot ตรงกลางของไลฟ์ต่อเนื่องหลาย slot ดูจากแดชบอร์ดไม่ได้ = ไม่คิด
 */
export function proofMinutes(
  p: { startedAt: string; endedAt: string; firstStart: number; lastEnd: number },
  startMs: number,
  endMs: number,
) {
  const late = startMs === p.firstStart ? Math.floor((Date.parse(p.startedAt) - startMs) / 60_000) : 0;
  const bonus = endMs === p.lastEnd ? Math.floor((Date.parse(p.endedAt) - endMs) / 60_000) : 0;
  return { late: late > 0 ? late : null, bonus: bonus > 0 ? bonus : null };
}

/**
 * นาทีสาย / ชดเชยที่ใช้คิดเงิน: ค่าในชีตก่อน (ใส่ "0" = ไม่นับ) ช่องว่าง = ใช้ค่าจากหลักฐานไลฟ์
 *   fromProof = ค่านั้นมาจากหลักฐาน (แสดงหมายเหตุ "จากหลักฐาน")
 */
export function resolveLateBonus(
  sheet: { late: number | null; bonus: number | null },
  proof: { late: number | null; bonus: number | null } | null,
) {
  const lateFromProof = sheet.late == null && proof?.late != null;
  const bonusFromProof = sheet.bonus == null && proof?.bonus != null;
  return {
    lateMinutes: lateFromProof ? proof!.late : sheet.late,
    bonusMinutes: bonusFromProof ? proof!.bonus : sheet.bonus,
    lateFromProof,
    bonusFromProof,
  };
}
