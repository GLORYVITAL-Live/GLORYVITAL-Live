import { NextResponse } from "next/server";
import { processCalendarJobs } from "@/lib/calendar";
import { forecastCron } from "@/lib/cost-forecast-sync";
import { notifyNewSlots, pruneNotifications, sendOwnerAlerts, sendPreLiveReminders, sendWeeklySummary, sendWorkReminders } from "@/lib/notifications";
import { sendLoanLiveAlerts, sendLoanReminders } from "@/lib/loans-db";
import { withSyncLock } from "@/lib/lock";
import { sendReceiptReminders } from "@/lib/receipts-db";
import { roomMonths } from "@/lib/room-sheet";
import { syncRoomSheet } from "@/lib/room-sheet-sync";
import { TABS } from "@/lib/sheet";
import { createAdminClient } from "@/lib/supabase/server";
import { syncTrendGmv } from "@/lib/trend-gmv-db";
import { applySheetEdits, processSheetJobs, reportSyncChanges, sendSheetMismatchAlert } from "@/lib/sheet-sync";
import { scanSlips } from "@/lib/slips-db";
import { scanTawi } from "@/lib/tawi";
import { sendWorkAlerts } from "@/lib/work-rules-db";

export const maxDuration = 60;

// เตือนก่อนไลฟ์ + งานรอบ 15 นาที — เว็บบน Render เรียกเองทุก 15 นาที (src/lib/cron-timer.ts)
//   GitHub Actions เรียกเป็นรอบสำรอง (.github/workflows/notify.yml — ถูกหน่วงจนเหลือวันละไม่กี่รอบ)
//   ต้องส่ง header  Authorization: Bearer <CRON_SECRET>  (ค่าเดียวกับในโฮสต์ ใส่ไว้ใน GitHub > Settings > Secrets)
//   มาพร้อมกันสองที่ = รอบหลังข้าม (ล็อก cron-notify) ไม่ทำงานซ้ำ
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const res = await withSyncLock("cron-notify", run, 1_000);
    return res ?? NextResponse.json({ ok: true, skipped: "รอบก่อนยังทำงานอยู่" });
  } catch (err) {
    return NextResponse.json({ ok: false, message: String((err as Error)?.message ?? err) }, { status: 500 });
  }
}

async function run() {
  const reminders = await sendPreLiveReminders();
  // งานค้าง (หลักฐาน / GMV / ยังไม่แชร์ปฏิทิน) — พลาดไม่กระทบเตือนก่อนไลฟ์
  const fail = (err: unknown) => ({ error: String((err as Error)?.message ?? err) });
  const work = await sendWorkReminders().then((x) => ({ sent: x.sent })).catch(fail);
  // แจ้ง Owner ทันที (slot ว่างใกล้ไลฟ์ / ข้อมูลผิด) + สรุปรายสัปดาห์ (อาทิตย์เย็น)
  const owner = await sendOwnerAlerts().then((x) => ({ sent: x.sent })).catch(fail);
  const weekly = await sendWeeklySummary().then((x) => ({ sent: x.sent })).catch(fail);
  // ยังไม่ส่งเอกสารรับเงิน (เดือนที่บังคับ) → เตือนทุก 3 วัน
  const receipt = await sendReceiptReminders().then((x) => ({ sent: x.sent })).catch(fail);
  // สลิปโอนเงินใหม่ในโฟลเดอร์ Slip (Drive) → จับคู่ + แจ้งเจ้าตัว · ชั่วโมงละครั้ง (รอบที่ตรงต้นชั่วโมง)
  const onTheHour = new Date().getUTCMinutes() < 15;
  const slips = onTheHour
    ? await scanSlips().then((x) => ({ matched: x.matched, notified: x.notified })).catch(fail)
    : null;
  // ใบ 50 ทวิใหม่ใน Drive → จับคู่ + แจ้งเจ้าตัว · ชั่วโมงละครั้ง: คนที่ส่งเอกสารรับเงินไว้ก่อน ไม่ต้องรอ cron เช้า
  const tawi = onTheHour
    ? await scanTawi().then((x) => ({ added: x.added, matched: x.matched, notified: x.notified })).catch(fail)
    : null;
  // ยืมอุปกรณ์: ใกล้ถึง / เลยกำหนดคืน → ผู้ยืม (+ คนที่อนุมัติได้ ถ้าเลยกำหนด)
  const loans = await sendLoanReminders().then((sent) => ({ sent })).catch(fail);
  // เพิ่ม / ย้ายไลฟ์ทีหลังจนชนของที่อนุมัติให้ยืมไปแล้ว → คนจัดการอุปกรณ์
  const loanLive = await sendLoanLiveAlerts().then((sent) => ({ sent })).catch(fail);
  // งานเขียนชีตที่ค้าง (เช่น แท็บเปิดตัวกรองอยู่ตอนเพิ่ม slot) → ลองใหม่ทุก 15 นาที
  const sheet = await processSheetJobs().catch(fail);
  // แท็บ MC Shopee: อ่านทั้งแท็บชั่วโมงละครั้ง (ผู้ใช้ขอ 2026-11-12) — ตัวกันพลาดของการซิงค์ตอนแก้ชีต (Apps Script onEdit)
  //   เช่น แก้ตอนเว็บกำลัง deploy / ค่าที่เปลี่ยนจากสูตร · ทำหลังเขียนงานค้างลงชีตแล้ว (slot ที่เว็บเพิ่งแก้แต่ยังเขียนไม่สำเร็จจะถูกข้าม)
  //   คิวที่เปลี่ยนคน = บันทึกประวัติ + แจ้งคนที่ได้ / เสียคิว (เดิมเปลี่ยนเงียบๆ ผู้ใช้เจอ 2026-12-07) · ล็อกชนกับการซิงค์อื่น = ข้ามรอบนี้
  const bySheet = (tab: "shopee" | "admin") => ({ email: null, role: "Sheet", name: TABS[tab] });
  const shopee = onTheHour
    ? await applySheetEdits("shopee").then(async (x) => {
      const rep = await reportSyncChanges("shopee", x.changes, bySheet("shopee"));
      return { updated: x.updated, created: x.created, removed: x.removed, moved: rep.moved, notifiedChanges: rep.notified };
    }).catch(fail)
    : null;
  // แท็บ Admin เสริม: อ่านทั้งแท็บชั่วโมงละครั้งด้วย (ผู้ใช้ขอ 2026-11-23: ใส่ remark "Admin เสริม" ในชีตแล้วไม่เข้าเว็บ น้องๆ ไม่เห็นคิว)
  //   คิวที่เพิ่งเปิดรับ Admin เสริม (remark ใหม่ / แถวใหม่ที่ยังว่าง) → แจ้งคนที่รับคิวได้
  const admin = onTheHour
    ? await applySheetEdits("admin", undefined, undefined, { openAlerts: true }).then(async (x) => {
      const opened = x.newOpen.length ? await notifyNewSlots("admin", x.newOpen) : 0;
      const rep = await reportSyncChanges("admin", x.changes, bySheet("admin"));
      return { updated: x.updated, created: x.created, removed: x.removed, opened: x.newOpen.length, notified: opened, moved: rep.moved, notifiedChanges: rep.notified };
    }).catch(fail)
    : null;
  // แท็บ Deal Mc ไม่ซิงค์ทั้งแท็บอัตโนมัติ (ให้เจ้าของตัดสินว่าชีตหรือเว็บถูก) แต่ตรวจทุกชั่วโมง: คนในชีตกับเว็บไม่ตรงกัน
  //   = การแก้ชีตอาจไม่เข้าเว็บ → แจ้ง Owner ฝั่ง Mc ไม่เปลี่ยนอะไรเอง · 08:00–21:59 (ผู้ใช้ขอ 2026-12-07 หลังการแก้ชีตไม่เข้าเว็บ ~42 ชม.)
  const sheetCheck = onTheHour ? await sendSheetMismatchAlert().catch(fail) : null;
  // GMV ของคิว Mc จากไฟล์เจาะไลฟ์ 7 วันล่าสุด (อัปโหลดไฟล์ = เติมทันทีอยู่แล้ว) · รอบนี้เก็บคิวที่เปลี่ยนเวลา / เพิ่งใส่ชื่อ Mc / ไฟล์ Export มาทีหลัง
  const trendGmv = onTheHour ? await syncTrendGmv(createAdminClient(), Date.now() - 7 * 86400_000, Date.now()).then((x) => ({ changed: x?.length ?? 0 })).catch(fail) : null;
  // ตารางห้องไลฟ์ของแอดมินประจำ (แท็บ "Live <เดือน> <ปี> (เว็บ)") เดือนนี้ + เดือนหน้า · ชั่วโมงละครั้ง เขียนเฉพาะที่เปลี่ยน
  const rooms = onTheHour
    ? await syncRoomSheet(roomMonths(Date.now()))
      .then((x) => ("skipped" in x ? x : x.map((m) => ({ month: m.month, placed: m.placed, written: m.written, summary: m.summary, skipped: m.skipped.length }))))
      .catch(fail)
    : null;
  // Forecast ค่าใช้จ่ายเดือนหน้า (แท็บ "Sum 2"): 23:00 น. อัปเดตตามแพลนจนถึงวันที่ 20 · เลยวันที่ 20 = ล็อค (src/lib/cost-forecast.ts)
  const forecast = onTheHour ? await forecastCron().catch(fail) : null;
  // Mc / Admin ประจำผิดเกณฑ์ทำงาน (เกินชั่วโมง / วันหยุดไม่ติดกัน / ไม่ครบเป้า) → Owner · ชั่วโมงละครั้ง 09:00–21:00 (src/lib/work-rules-db.ts)
  const workRules = onTheHour ? await sendWorkAlerts().then((x) => ({ sent: x.sent })).catch(fail) : null;
  // งานลงปฏิทินที่ค้าง (เช่น ซิงค์ทั้งแท็บแล้วได้คิวทีละเยอะ — ลงได้ครั้งละ 30) → ทยอยลงทุก 15 นาที ไม่ต้องรอ cron เช้า
  const calendar = await processCalendarJobs(30, 15_000).catch(fail);
  await pruneNotifications().catch(() => undefined);
  return NextResponse.json({ ok: true, reminders, work, owner, weekly, receipt, slips, tawi, loans, loanLive, sheet, shopee, admin, sheetCheck, trendGmv, rooms, forecast, workRules, calendar });
}
