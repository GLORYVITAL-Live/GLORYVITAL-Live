-- ทีมไลฟ์ 'none' = ไม่มีคิวไลฟ์ บัญชีดูเอกสารอย่างเดียว (ผู้ใช้ขอ 2026-12-23)
--   login แล้วเห็นแค่หน้า "เอกสารของฉัน": สลิปโอนเงิน + ใบ 50 ทวิ · จองคิวไม่ได้ ไม่ได้รับแจ้งเตือน slot ว่าง (src/lib/live-team.ts)
alter table public.staff drop constraint if exists staff_live_platform_check;
alter table public.staff add constraint staff_live_platform_check check (live_platform in ('tiktok', 'shopee', 'both', 'none'));
