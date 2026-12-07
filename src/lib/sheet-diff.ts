import { fmtDayShort, parseKey } from "@/lib/format";
import { platformLabel } from "@/lib/platform";
import { isMcTab, parseRow, type Row, type TabKey } from "@/lib/sheet";

/**
 * เทียบ "คนในคิว" ระหว่างชีตกับเว็บ ก่อนกดซิงค์จากชีต TikTok / Shopee (ผู้ใช้ขอ 2026-12-07)
 *   เหตุ: 28–30 พ.ย. 2026 การแก้ชีตไม่เข้าเว็บราว 42 ชม. แล้วการกด "ซิงค์จากชีตทั้งหมด" เอา Mc ทีโน่ออก 8 คิว
 *   โดยไม่แจ้งเตือนและไม่มีประวัติ เจ้าตัวมารู้ตอนคิวไม่ขึ้นในแอป
 *   ใช้ที่: หน้ายืนยันก่อนซิงค์ทั้งหมด (ปุ่มในตาราง slot) + เตือนเจ้าของทุกชั่วโมงเมื่อแท็บ Deal Mc ไม่ตรงกับเว็บ
 *   ส่วนนี้เป็นฟังก์ชันล้วน (ทดสอบได้) · อ่านชีต / ฐานข้อมูลอยู่ที่ previewSheetSync (sheet-sync.ts)
 */

/** slot ในเว็บเท่าที่ต้องใช้เทียบ (DbSlot ใน sheet-sync.ts ใส่ได้เลย) */
export type DiffSlot = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string;
  personId: number | null; personName: string; cancelled: boolean;
};

export type SheetDiff = {
  tab: TabKey; id: number; date: string; start: string; end: string; platform: string;
  /** ชื่อในเว็บ / ในชีต ("" = ว่าง) */
  web: string; sheet: string;
  /**
   * person = เปลี่ยนคน · cancel / uncancel = คนเดิม แต่สถานะแคนในชีตต่างจากเว็บ
   * remove = ไม่มีแถวในชีตแล้ว ซิงค์แล้ว slot จะถูกลบ (คนที่ถืออยู่หลุดคิว)
   */
  kind: "person" | "cancel" | "uncancel" | "remove";
};

/** สถานะที่นับว่าแคน (ตรงกับคอลัมน์ is_cancelled ในฐานข้อมูล) */
export const CANCEL_RE = /(แคน|ยกเลิก|cancel)/i;

/** ชื่อ action ใน booking_logs ของการเปลี่ยนคนจากการซิงค์ทั้งหมด (drops.ts นับคิวหลุดจากชื่อนี้ด้วย) */
export const SYNC_TAKE = "ซิงค์จากชีต: กำหนดคน";
export const SYNC_RELEASE = "ซิงค์จากชีต: เอาคนออก";

const hm = (t: string) => t.slice(0, 5);
const base = (tab: TabKey, s: DiffSlot) => ({
  tab, id: s.id, date: s.live_date, start: hm(s.start_time), end: hm(s.end_time), platform: s.platform, web: s.personName,
});

/**
 * แถวในชีตที่ซิงค์แล้วจะเปลี่ยนคน / สถานะแคนของ slot ที่มีอยู่แล้ว (ตรรกะเดียวกับ applySheetEdits ตอนซิงค์ทั้งหมด)
 *   staffId = ชื่อ -> id ของฝั่งนั้น (ชื่อที่ยังไม่มี = ระบบจะเพิ่มคนให้ตอนซิงค์ ถือว่าเปลี่ยนคน)
 *   pending = slot ที่เว็บเพิ่งแก้แต่ยังไม่ได้เขียนลงชีต (ซิงค์ข้าม) · owner = แถวเจ้าของรหัสที่ซ้ำหลายแถว (duplicateOwners)
 */
export function personDiffs(
  tab: TabKey, rows: Row[], slots: Map<number, DiffSlot>, staffId: Map<string, number>,
  skip: { pending: Set<number>; owner: Map<number, number> },
): SheetDiff[] {
  const out: SheetDiff[] = [];
  rows.forEach((vals, i) => {
    const p = parseRow(tab, vals);
    if (!p?.id) return;
    const own = skip.owner.get(p.id);
    if (own && own !== i + 1) return; // แถวคัดลอกที่ติดรหัสมา = ซิงค์สร้างเป็น slot ใหม่ ไม่แตะ slot เดิม
    const s = slots.get(p.id);
    if (!s || skip.pending.has(s.id)) return;
    const sheetPerson = p.person ? staffId.get(p.person) ?? -1 : null; // -1 = ชื่อใหม่
    if (sheetPerson !== s.personId) out.push({ ...base(tab, s), sheet: p.person, kind: "person" });
    else if (s.personId && CANCEL_RE.test(p.status) !== s.cancelled) {
      out.push({ ...base(tab, s), sheet: p.person, kind: s.cancelled ? "uncancel" : "cancel" });
    }
  });
  return out;
}

/** slot ที่ไม่มีแถวในชีตแล้ว (ซิงค์จะลบ) — เฉพาะที่มีคนถืออยู่ */
export function removeDiffs(tab: TabKey, slots: Map<number, DiffSlot>, ids: number[]): SheetDiff[] {
  return ids.map((id) => slots.get(id)).filter((s): s is DiffSlot => !!s?.personId)
    .map((s) => ({ ...base(tab, s), sheet: "", kind: "remove" as const }));
}

export const sortDiffs = (diffs: SheetDiff[]) =>
  diffs.slice().sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start) || a.platform.localeCompare(b.platform));

/** ข้อความหนึ่งบรรทัด เช่น "อ. 15 ธ.ค. 07:30–09:30 GLORY VITAL: Mc ทีโน่ → ว่าง" */
export function diffLine(d: SheetDiff): string {
  const who = (n: string) => (!n ? "ว่าง" : isMcTab(d.tab) ? `Mc ${n}` : `Admin ${n}`);
  const when = `${fmtDayShort.format(parseKey(d.date))} ${d.start}–${d.end} ${platformLabel(d.platform)}`;
  const what = d.kind === "person" ? `${who(d.web)} → ${who(d.sheet)}`
    : d.kind === "remove" ? `ลบ slot (${who(d.web)} หลุดคิว)`
      : d.kind === "cancel" ? `${who(d.web)} → แคน` : `${who(d.web)} → ยกเลิกแคน`;
  return `${when}: ${what}`;
}

/** หลายบรรทัด ไม่เกิน max บรรทัด (เกิน = "…และอีก N คิว") */
export function diffLines(diffs: SheetDiff[], max: number): string[] {
  const lines = diffs.slice(0, max).map(diffLine);
  if (diffs.length > max) lines.push(`…และอีก ${diffs.length - max} คิว`);
  return lines;
}
