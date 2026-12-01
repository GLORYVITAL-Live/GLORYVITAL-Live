-- สิทธิ์ดู Cost ฝั่ง MCN (src/lib/mcn.ts · ผู้ใช้ขอ 2026-12-01)
--   ติ๊ก = เห็นแถว MCN ในหน้า Cost / ROI (รายเดือน / Shopee รายปี / เรท Agency) + ปุ่ม "ไฟล์เบิก MCN" ในสรุปรายเดือน
--   ไม่ติ๊ก = เซิร์ฟเวอร์ไม่ส่งข้อมูล MCN เลย · ตั้งในหน้าพนักงาน > Owner (แก้ของตัวเองไม่ได้)
alter table public.staff add column if not exists can_view_mcn boolean not null default false;

notify pgrst, 'reload schema';
