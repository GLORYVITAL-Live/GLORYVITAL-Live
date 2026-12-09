// ห้องสตูดิโอของเรามี 3 ห้อง (ผู้ใช้บอก 2026-12-09 ตอนเพิ่มช่อง Facebook Live) — ใช้ทั้งหน้าแพลนและเซิร์ฟเวอร์ (เทสได้)
//   ใช้ห้อง = slot ของเรา (ลงชีต Deal Mc) ทุกช่องที่ไม่ใช่ Shopee: GLORY VITAL / Skin Expert / Cherry Glory / Facebook Live
//   ไม่นับ: แพลน Agency (TDH) และแพลน Shopee (ผู้ใช้เลือก) · slot ที่ยกเลิก / กำลังลบ = ผู้เรียกไม่ส่งมา
//   นับตามเวลาที่ทับกันจริง (ไลฟ์หลังเที่ยงคืนนับเป็นวันไลฟ์เดิม — spanMs) ห้องเต็มแล้ว = แพลนเพิ่มไม่ได้ (เด้งเตือน ไม่ให้ติ๊ก)

import { isShopeePlatform } from "@/lib/platform";
import { spanMs, type PlanSpan } from "@/lib/plan-clash";

export const STUDIO_ROOMS = 3;

/** slot นี้ใช้ห้องสตูของเราไหม (ของเรา + ไม่ใช่ Shopee) */
export const usesRoom = (s: { platform: string; owner?: string | null }) => !s.owner && !isShopeePlatform(s.platform);

const same = (a: PlanSpan, b: PlanSpan) =>
  a.date === b.date && a.platform === b.platform && a.start === b.start && a.end === b.end && (a.owner ?? null) === (b.owner ?? null);

/** slot ที่ใช้ห้องพร้อมกันมากที่สุดในช่วงเวลาของ span (ไม่นับ span เอง) */
export function roomPeak<T extends PlanSpan>(span: PlanSpan, others: T[]): T[] {
  const me = spanMs(span);
  const busy = others
    .filter((o) => usesRoom(o) && !same(o, span))
    .map((o) => ({ o, ...spanMs(o) }))
    .filter((b) => b.startMs < me.endMs && me.startMs < b.endMs);
  // จำนวนที่ใช้พร้อมกันเพิ่มขึ้นได้แค่ตอนมีไลฟ์เริ่ม → ดูที่เวลาเริ่มของ span และของไลฟ์ที่เริ่มระหว่างนั้น
  let peak: T[] = [];
  for (const t of [me.startMs, ...busy.map((b) => b.startMs).filter((t) => t > me.startMs)]) {
    const at = busy.filter((b) => b.startMs <= t && t < b.endMs);
    if (at.length > peak.length) peak = at.map((b) => b.o);
  }
  return peak;
}

/** ห้องเต็ม: span ใช้ห้อง และช่วงเวลาของมันมีไลฟ์ใช้ห้องครบแล้ว → คืน slot ที่ใช้ห้องอยู่ตอนนั้น (ยังว่าง = null) */
export function roomFull<T extends PlanSpan>(span: PlanSpan, others: T[], rooms = STUDIO_ROOMS): T[] | null {
  if (!usesRoom(span)) return null;
  const peak = roomPeak(span, others);
  return peak.length >= rooms ? peak : null;
}

/** slot ที่อยู่ในช่วงที่ไลฟ์พร้อมกันเกินจำนวนห้อง (ข้อมูลเดิม เช่น ทีมพิมพ์ลงชีตเอง) */
export function roomOverflow<T extends PlanSpan>(spans: T[], rooms = STUDIO_ROOMS): Set<T> {
  const users = spans.filter(usesRoom).map((s) => ({ s, ...spanMs(s) })).sort((a, b) => a.startMs - b.startMs);
  const out = new Set<T>();
  let active: typeof users = [];
  for (const u of users) {
    active = active.filter((a) => a.endMs > u.startMs);
    active.push(u);
    if (active.length > rooms) for (const a of active) out.add(a.s);
  }
  return out;
}
