import { after, NextResponse } from "next/server";
import { notifyNewSlots, notifySlotChanges } from "@/lib/notifications";
import { queueRoomSheet } from "@/lib/room-sheet-soon";
import { TABLE_OF, TABS, type TabKey } from "@/lib/sheet";
import { applySheetEdits, removeSlotsDeletedInSheet } from "@/lib/sheet-sync";
import { processSyncJobs } from "@/lib/sync";

export const maxDuration = 60;

// Apps Script ในชีตเรียกที่นี่ทุกครั้งที่มีการแก้แถวในแท็บ Deal Mc / Admin เสริม / MC Shopee
// body: { tab: ชื่อแท็บ, rows: [เลขแถว], firstCol, lastCol }   header: Authorization: Bearer <SHEET_SYNC_SECRET>
// ลบแถว: { tab: ชื่อแท็บ, removedRows: true } (onChange ไม่บอกว่าแถวไหน จึงตรวจทั้งแท็บ)
export async function POST(request: Request) {
  const secret = process.env.SHEET_SYNC_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, message: "unauthorized" }, { status: 401 });
  }
  const body = await request.json().catch(() => null);
  const tab = (Object.keys(TABS) as TabKey[]).find((k) => TABS[k] === body?.tab || k === body?.tab);
  if (tab && body?.removedRows === true) {
    try {
      const res = await removeSlotsDeletedInSheet(tab);
      if (tab === "admin" && res.removed) queueRoomSheet();
      after(() => processSyncJobs().then(() => undefined));
      return NextResponse.json({ ok: true, ...res });
    } catch (err) {
      return NextResponse.json({ ok: false, message: String((err as Error)?.message ?? err) }, { status: 500 });
    }
  }

  const rows: number[] = Array.isArray(body?.rows)
    ? [...new Set<number>(body.rows.map(Number).filter((n: number) => Number.isInteger(n) && n > 0))].slice(0, 1000)
    : [];
  if (!tab || !rows.length) return NextResponse.json({ ok: false, message: "ข้อมูลไม่ครบ" }, { status: 400 });
  const first = Number(body?.firstCol), last = Number(body?.lastCol);
  const cols: [number, number] | undefined = Number.isInteger(first) && Number.isInteger(last) ? [first, last] : undefined;

  try {
    const { changes, mirrored, newOpen, ...res } = await applySheetEdits(tab, rows, cols);
    // ใส่ / แก้ชื่อแอดมิน → ตารางห้องไลฟ์ + จำนวนสล็อตในสรุปขึ้นเองภายในไม่กี่นาที (รวบหลายแถวเขียนทีเดียว)
    if (tab === "admin" && (res.updated || res.created || res.removed)) queueRoomSheet();
    after(async () => {
      await processSyncJobs();
      // แก้คน / แคนคิว / ย้ายวัน-เวลาในชีต → แจ้งเตือนคนที่คิวเปลี่ยน (+ คนของ slot คู่ที่ย้ายตาม) · แถวใหม่ที่ยังว่าง → คนที่จองได้
      await notifySlotChanges(TABLE_OF[tab], changes);
      await notifySlotChanges(tab === "admin" ? "mc_slots" : "admin_slots", mirrored);
      // แถวใหม่: มักพิมพ์วัน/เวลาก่อนแล้วค่อยใส่ชื่อ → รอ 30 วิ แล้วแจ้งเฉพาะที่ยังว่างอยู่ (notifyNewSlots ตรวจซ้ำตอนส่ง)
      if (newOpen.length) {
        await new Promise((ok) => setTimeout(ok, 30_000));
        await notifyNewSlots(tab === "admin" ? "admin" : "mc", newOpen);
      }
    });
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    return NextResponse.json({ ok: false, message: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}
