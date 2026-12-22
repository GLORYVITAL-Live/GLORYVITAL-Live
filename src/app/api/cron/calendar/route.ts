import { NextResponse } from "next/server";
import { closeGivenUpCalendarJobs, enqueueSharedCalendars } from "@/lib/calendar";
import { openSlots, sendMorningDigest } from "@/lib/digest";
import { notifyOpenSoon } from "@/lib/notifications";
import { matchPayDocsFolders, syncEquipmentPhotosToDrive, syncPendingPayDocs } from "@/lib/drive";
import { onceDaily } from "@/lib/lock";
import { removeSlotsDeletedInSheet } from "@/lib/sheet-sync";
import { scanReceiptFiles } from "@/lib/receipts-db";
import { scanTawi } from "@/lib/tawi";
import { processSyncJobs } from "@/lib/sync";
import { weeklyDropAlert } from "@/lib/live-alerts";
import { syncDayTags } from "@/lib/live-days-sync";

export const maxDuration = 60;

// งานประจำวัน ทุกเช้า 07:00 เวลาไทย — เว็บเรียกเอง (src/lib/cron-timer.ts) · GitHub Actions เป็นตัวสำรอง
//   ต้องส่ง header  Authorization: Bearer <CRON_SECRET> · วันนี้ทำไปแล้ว = ข้าม (?force=1 = ทำเลย)
//   1. ลบ slot ที่ถูกลบแถวในชีตแล้วแต่เว็บยังไม่รู้ (เช่น Apps Script ส่งไม่สำเร็จ)
//   2. เมลสรุปเช้า + แจ้งเตือนในเว็บ "slot ยังว่างใน 48 ชม." (ทำก่อนงานยาว ไม่ให้หมดเวลาก่อนส่ง)
//   3. ปิดงานลงปฏิทินที่ระบบเลิกลองแล้ว + คนที่เพิ่งแชร์ปฏิทิน ลงคิวที่ค้างให้
//      + เอกสารทำเบิก (ขึ้น Drive ที่ค้าง / จับคู่โฟลเดอร์เอกสารเดิม) + ใบ 50 ทวิ (ไฟล์ใหม่ใน Drive / จับคู่ / แจ้งเจ้าของ)
//      + เอกสารรับเงินเดิมใน Drive (ไฟล์ใหม่ / จับคู่ — ไม่แจ้งเตือน)
//      + รูปอุปกรณ์ที่ยังไม่ขึ้น Drive (ทีละ 20)
//   4. เก็บตกงานที่ค้าง (ลงปฏิทิน + เขียนชีต) เช่น Google ขัดข้องชั่วคราว
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const res = await (new URL(request.url).searchParams.has("force") ? run() : onceDaily("calendar", run));
    return NextResponse.json(res ?? { ok: true, skipped: "ยังไม่ถึงเวลา หรือวันนี้ทำไปแล้ว" });
  } catch (err) {
    return NextResponse.json({ ok: false, message: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}

async function run() {
  const errorOf = (err: unknown) => ({ error: String((err as Error)?.message ?? err) });
  const removed: Record<string, unknown> = {};
  for (const tab of ["mc", "admin", "shopee"] as const) {
    removed[tab] = await removeSlotsDeletedInSheet(tab).catch(errorOf);
  }
  const digest = await sendMorningDigest().catch(errorOf);
  // แจ้งเตือนในเว็บ / มือถือ: slot ยังว่างใน 48 ชม. → Owner ฝั่งนั้น
  const now = Date.now();
  const openSoon = await Promise.all([openSlots("mc", now), openSlots("admin", now)])
    .then(([mc, admin]) => notifyOpenSoon({ mc, admin }, now)).catch(errorOf);
  const calendarClosed = await closeGivenUpCalendarJobs().catch(errorOf);
  // คนที่แชร์ปฏิทินแล้วแต่ยังไม่ได้เปิดเว็บ / กด "แชร์แล้ว เช็กเลย": จดงานลงคิวที่ค้าง (ลงจริงตอน processSyncJobs ท้ายสุด)
  const calendarShared = await enqueueSharedCalendars().catch(errorOf);
  const payDocs = {
    sync: await syncPendingPayDocs().catch(errorOf),
    match: await matchPayDocsFolders().then((m) => ({ linked: m.linked.length })).catch(errorOf),
  };
  // ยังไม่ได้ตั้งโฟลเดอร์ = ข้าม · ยังไม่ได้รัน SQL / Drive ขัดข้อง = บันทึก error ไม่กระทบงานอื่น
  const tawi = await scanTawi()
    .then((s) => (s.configured ? { added: s.added, removed: s.removed, matched: s.matched, unmatched: s.unmatched, notified: s.notified } : { skipped: "no folder" }))
    .catch(errorOf);
  // เอกสารรับเงินเดิมใน Drive: ไฟล์ใหม่ / จับคู่ / นับเป็นส่งแล้ว (ไม่แจ้งเตือน) — ยังไม่ได้รัน SQL = บันทึก error
  const receipts = await scanReceiptFiles()
    .then((s) => (s.configured ? { added: s.added, removed: s.removed, matched: s.matched, unmatched: s.unmatched, synced: s.synced } : { skipped: "no folder" }))
    .catch(errorOf);
  const equipment = await syncEquipmentPhotosToDrive(20).catch(errorOf);
  // วันจันทร์: สรุปยอดดรอป 7 วันล่าสุดเทียบ 7 วันก่อน -> Owner ที่ดู Data analytics ได้ (วันอื่นข้าม)
  const drops = await weeklyDropAlert().catch(errorOf);
  // ป้ายวันแคมเปญจากชีตของทีม (ตั้ง settings.cost_sheet_id แล้วเท่านั้น)
  const dayTags = await syncDayTags().catch(errorOf);
  const jobs = await processSyncJobs().catch(errorOf);
  return { ok: true, ...jobs, removed, digest, openSoon, calendarClosed, calendarShared, payDocs, tawi, receipts, equipment, drops, dayTags };
}
