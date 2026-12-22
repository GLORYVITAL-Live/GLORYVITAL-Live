// เช็กลิสต์ก่อนปิดรอบเบิก (ผู้ใช้ขอ 2026-12-22): หลักฐานไลฟ์ / GMV / บิลค่ารถ ที่ยังค้าง แยกตามคนที่ต้องทำ + ข้อความทวง
//   ใช้ได้ทั้ง server และ browser · ไม่แตะ DB (เทสได้) · โหลดข้อมูลอยู่ใน src/lib/pay-check-db.ts
import { fmtDayMonth, fmtDayShort, parseKey } from "@/lib/format";
import { isTrendPlatform } from "@/lib/platform";
import type { Note } from "@/lib/notifications";

export type CheckSlot = { id: number; date: string; platform: string; start: string; end: string; mc: string };
export type CheckPerson = {
  /** null = slot ที่ไม่มี Admin (ทวงใครไม่ได้ Owner ต้องจัดการเอง) */
  id: number | null;
  name: string;
  hasEmail: boolean;
  /** slot ที่ยังไม่แนบหลักฐาน */
  proofs: CheckSlot[];
  /** slot TikTok / Facebook ที่ยังไม่มี GMV */
  gmv: CheckSlot[];
  /** วันเลิก 23:30 ที่ยังไม่มีบิลค่ารถ (Admin ประจำ) */
  lates: string[];
  /** วันนี้ทวงไปแล้ว */
  nudged: boolean;
};
export type PayCheckData = {
  month: string; round: number; from: string; to: string;
  /** นับถึงวันนี้ (รอบที่ยังไม่จบ) */
  upTo: string;
  canNudge: boolean;
  /** false = ไม่ได้ตรวจบิลค่ารถ (ไม่มีสิทธิ์ / ยังไม่ได้รัน SQL) */
  claims: boolean;
  people: CheckPerson[];
  /** คิว Shopee ที่ยังไม่มี GMV (ไม่มี Admin ของ slot — Owner กรอกเอง) */
  shopeeGmv: CheckSlot[];
};

export const leftOf = (p: Pick<CheckPerson, "proofs" | "gmv" | "lates">) => p.proofs.length + p.gmv.length + p.lates.length;

/** 1 slot ที่จบแล้ว + ยังขาดอะไร */
export type CheckInput = CheckSlot & { adminId: number | null; needProof: boolean; needGmv: boolean; shopee: boolean };

/** จัดกลุ่มตามคนที่ต้องทำ (ค้างมากอยู่บน · slot ที่ไม่มี Admin อยู่ท้าย) */
export function groupByPerson(
  slots: CheckInput[], lates: { staffId: number; dates: string[] }[], staff: Map<number, { name: string; hasEmail: boolean }>, nudged: Set<number>,
): { people: CheckPerson[]; shopeeGmv: CheckSlot[] } {
  const people = new Map<number | null, CheckPerson>();
  const of = (id: number | null) => {
    // Admin ที่ไม่อยู่ในรายชื่อแล้ว = ทวงไม่ได้ รวมกับ slot ที่ไม่มี Admin
    const key = id !== null && staff.has(id) ? id : null;
    let p = people.get(key);
    if (!p) {
      const s = key === null ? null : staff.get(key)!;
      p = { id: key, name: s?.name ?? "slot ที่ไม่มี Admin", hasEmail: !!s?.hasEmail, proofs: [], gmv: [], lates: [], nudged: key !== null && nudged.has(key) };
      people.set(key, p);
    }
    return p;
  };
  const shopeeGmv: CheckSlot[] = [];
  const order = (a: CheckSlot, b: CheckSlot) => `${a.date} ${a.start}`.localeCompare(`${b.date} ${b.start}`);
  for (const { adminId, needProof, needGmv, shopee, ...s } of [...slots].sort(order)) {
    if (needProof) of(adminId).proofs.push(s);
    if (needGmv) (shopee ? shopeeGmv : of(adminId).gmv).push(s);
  }
  for (const l of lates) if (l.dates.length) of(l.staffId).lates.push(...l.dates);
  return {
    people: [...people.values()].sort((a, b) => Number(a.id === null) - Number(b.id === null) || leftOf(b) - leftOf(a) || a.name.localeCompare(b.name, "th")),
    shopeeGmv,
  };
}

const day = (d: string) => fmtDayShort.format(parseKey(d));
export const checkSlotText = (s: CheckSlot) => `${day(s.date)} ${s.start}–${s.end} ${s.platform}`;
const some = (list: string[], max: number, sep: string) => list.slice(0, max).join(sep) + (list.length > max ? `${sep}และอีก ${list.length - max}` : "");

/** ทวงคนเดียวกันได้วันละครั้งต่อรอบ (กดซ้ำ / หลายคนกด = ไม่เด้งซ้ำ) */
export const nudgeKey = (month: string, round: number, staffId: number, today: string) => `paycheck:${month}:${round}:${staffId}:${today}`;

/** ข้อความทวง: บอกครบทุกเรื่องที่ค้าง + กดแล้วไปหน้าที่ทำเรื่องแรก */
export function nudgeNote(p: CheckPerson, period: string): Pick<Note, "kind" | "title" | "body" | "page"> {
  const upload = p.gmv.filter((s) => isTrendPlatform(s.platform)), typed = p.gmv.filter((s) => !isTrendPlatform(s.platform));
  const parts = [
    p.proofs.length ? `แนบหลักฐานไลฟ์ ${p.proofs.length} slot:\n${some(p.proofs.map(checkSlotText), 5, "\n")}` : "",
    upload.length ? `อัปโหลดไฟล์เจาะไลฟ์ (GMV ยังไม่มี ${upload.length} slot):\n${some(upload.map(checkSlotText), 5, "\n")}` : "",
    typed.length ? `กรอก GMV ${typed.length} slot:\n${some(typed.map(checkSlotText), 5, "\n")}` : "",
    p.lates.length ? `ส่งบิลค่ารถ ${p.lates.length} วัน (หรือแจ้งทีมงานถ้าวันนั้นไม่เบิก): ${some(p.lates.map((d) => fmtDayMonth.format(parseKey(d))), 8, ", ")}` : "",
  ].filter(Boolean);
  return {
    kind: "pay", title: `ก่อนปิดรอบเบิก ${period}: คุณค้าง ${leftOf(p)} เรื่อง`, body: parts.join("\n\n"),
    page: p.proofs.length || typed.length ? "proof" : upload.length ? "trend" : "claim",
  };
}
