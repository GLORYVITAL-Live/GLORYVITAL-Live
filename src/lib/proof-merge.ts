import type { ProofSlot } from "@/lib/types";

/*
 * รวบ slot ที่ยังไม่มีหลักฐานเข้าหลักฐานเดิม ไม่ต้องอัปรูปซ้ำ
 *   ผู้ใช้ขอ 2026-12-14: แนบรูป 21:30–23:30 แล้วลืมติ๊ก 19:30–21:30 ไปด้วย ทั้งที่ไลฟ์ต่อกันในรูปเดียว
 *   เวลาเริ่ม–จบของหลักฐานใช้คิด Mc มาสาย / ไลฟ์ชดเชย (proofMinutes) จึงต้องขยายเวลาให้ครอบ slot ที่รวบเข้ามาด้วย
 */

type Proofed = Pick<ProofSlot, "mcSlotId" | "platform" | "startMs" | "endMs" | "proof" | "salaried">;

/** slot ที่ติ๊กไว้รวบได้ไหม: มีหลักฐานแค่รูปเดียว + slot ที่ยังไม่มีหลักฐานอย่างน้อย 1 · ไม่ได้ = null */
export function mergePick<T extends Proofed>(picked: T[]) {
  const ids = new Set(picked.flatMap((s) => (s.proof ? [s.proof.id] : [])));
  const adding = picked.filter((s) => !s.proof && !s.salaried);
  if (ids.size !== 1 || !adding.length) return null;
  return { proofId: [...ids][0], adding };
}

/** slot ข้างเคียงที่มีหลักฐานแล้ว (แพลตฟอร์มเดียวกัน เวลาต่อกันพอดี) ดู slot ก่อนหน้าก่อน แล้วค่อย slot ถัดไป */
export function mergeNeighbor<T extends Proofed>(s: T, day: T[]): T | null {
  if (s.proof || s.salaried) return null;
  const near = (o: T) => o.mcSlotId !== s.mcSlotId && o.platform === s.platform && !!o.proof;
  return day.find((o) => near(o) && o.endMs === s.startMs) ?? day.find((o) => near(o) && o.startMs === s.endMs) ?? null;
}

/**
 * เวลาเริ่ม / จบที่เติมให้ตอนรวบ: slot ใหม่อยู่ก่อนเวลาเริ่มในหลักฐาน = เริ่มตาม slot (fromSlot = ไฮไลต์ให้ตรวจกับรูป)
 *   ไม่อย่างนั้นใช้เวลาเดิมในหลักฐาน (ฝั่งจบเหมือนกัน)
 */
export function mergeTimes(proof: { startedAt: string; endedAt: string }, adding: Pick<ProofSlot, "startMs" | "endMs">[]) {
  const proofStart = Date.parse(proof.startedAt), proofEnd = Date.parse(proof.endedAt);
  const firstNew = Math.min(...adding.map((s) => s.startMs)), lastNew = Math.max(...adding.map((s) => s.endMs));
  const startFromSlot = firstNew < proofStart, endFromSlot = lastNew > proofEnd;
  return { start: startFromSlot ? firstNew : proofStart, end: endFromSlot ? lastNew : proofEnd, startFromSlot, endFromSlot };
}

/** ช่วงว่างระหว่าง slot ที่จะอยู่ในรูปเดียวกัน (ไม่ต่อกัน = น่าจะเป็นไลฟ์คนละครั้ง ควรแนบรูปแยก) */
export function mergeGaps(slots: Pick<ProofSlot, "startMs" | "endMs">[]) {
  const sorted = [...slots].sort((a, b) => a.startMs - b.startMs);
  const out: { from: number; to: number }[] = [];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].startMs > sorted[i - 1].endMs) out.push({ from: sorted[i - 1].endMs, to: sorted[i].startMs });
  }
  return out;
}
