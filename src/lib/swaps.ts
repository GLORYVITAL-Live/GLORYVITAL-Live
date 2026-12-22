// ขอให้คนอื่นไลฟ์แทน (คิว Mc · ผู้ใช้ขอ 2026-12-22): เจ้าของคิวกดขอ → Mc คนอื่นกดรับ → Owner อนุมัติ แล้วระบบย้ายชื่อให้
//   ก่อน Owner อนุมัติ คิวยังเป็นของคนเดิม · ใช้ได้ทั้ง server และ browser · ไม่แตะ DB (เทสได้) · อ่าน / เขียนอยู่ใน src/lib/swaps-db.ts
import { onBoard, type Board } from "@/lib/live-team";
import { overlaps } from "@/lib/staff-check";

export type SwapSlot = { slotId: number; date: string; start: string; end: string; startMs: number; endMs: number; platform: string };
/** คำขอที่ยังไม่จบ: open = รอคนรับ · claimed = มีคนรับแล้ว รอ Owner */
export type SwapView = SwapSlot & { id: number; from: string; to: string | null; note: string; status: "open" | "claimed" };
export type MySwaps = {
  /** false = ยังไม่ได้รัน SQL 20261222000000_slot_swaps (ซ่อนทุกปุ่ม) */
  ready: boolean;
  /** คำขอของฉัน */
  mine: SwapView[];
  /** คิวของคนอื่นที่ขอให้ไลฟ์แทน · blocked = รับไม่ได้เพราะอะไร ("" = รับได้) */
  offers: (SwapView & { blocked: string })[];
  /** ที่ฉันรับไว้แล้ว รอ Owner อนุมัติ */
  taken: SwapView[];
};
export type OwnerSwap = SwapView & { warnings: string[] };

type SlotState = { mcId: number | null; cancelled: boolean; startMs: number; endMs: number; board: Board };
export const NOTE_MAX = 200;

/** ขอให้คนอื่นไลฟ์แทนได้ไหม ("" = ได้) */
export function requestDenied(s: SlotState | null, meId: number, now: number) {
  if (!s || s.mcId !== meId) return "ไม่พบคิวนี้ในตารางของคุณ (อาจถูกเปลี่ยนไปแล้ว)";
  if (s.cancelled) return "คิวนี้ถูกยกเลิกไปแล้ว";
  if (s.startMs <= now) return "คิวนี้เริ่มไลฟ์แล้ว ขอให้คนอื่นแทนไม่ได้ กรุณาติดต่อทีมงาน";
  return "";
}

/** รับไลฟ์แทนได้ไหม ("" = ได้) · mine = คิวของฉันที่ยังไม่ยกเลิก + คิวที่รับแทนไว้แล้วรออนุมัติ */
export function claimDenied(s: SlotState, me: { id: number; platform: unknown }, mine: { startMs: number; endMs: number }[], now: number) {
  if (s.mcId === me.id) return "คิวนี้เป็นของคุณเอง";
  if (s.cancelled) return "คิวนี้ถูกยกเลิกไปแล้ว";
  if (s.startMs <= now) return "คิวนี้เริ่มไลฟ์แล้ว";
  if (!onBoard(me.platform, s.board)) return s.board === "shopee" ? "เป็นคิวของทีม Shopee" : "เป็นคิวของทีม TikTok";
  if (mine.some((m) => overlaps(m, s))) return "เวลาทับกับคิวของคุณ";
  return "";
}
