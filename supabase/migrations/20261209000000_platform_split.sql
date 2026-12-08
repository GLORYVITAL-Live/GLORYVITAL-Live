-- แยกงาน TikTok / Shopee ทั้งหมด (ผู้ใช้ขอ 2026-12-08)
--   1) เดือนสุดท้ายที่เปิดจอง แยกของคิว Shopee (หน้าจอง Mc Shopee) ออกจาก TikTok (Mc + Admin เสริม)
--      เริ่มต้น = เดือนเดียวกับ TikTok ตอนนี้ (ไม่เปลี่ยนสิ่งที่ Mc เห็น) · ตั้งแยกได้ที่ ตาราง slot > ช่วงเปิดจอง
--      ฟังก์ชันจองในฐานข้อมูลยังอ่านแค่ schedule_cutoff_month (TikTok) — เว็บส่ง p_until ของคิว Shopee มาเองเสมอ
--   2) แพลตฟอร์มที่ Owner ดูแล: null = ทั้งหมด (แบบเดิม) · 'tiktok' / 'shopee' = เห็น / จัดการ / ได้แจ้งเตือนเฉพาะคิวกลุ่มนั้น
--      ตั้งที่หน้าพนักงาน (เฉพาะ Owner ที่จัดการได้ทั้ง Mc และ Admin)
alter table public.settings add column if not exists schedule_cutoff_month_shopee text;
alter table public.settings drop constraint if exists settings_schedule_cutoff_month_shopee_check;
alter table public.settings add constraint settings_schedule_cutoff_month_shopee_check
  check (schedule_cutoff_month_shopee is null or schedule_cutoff_month_shopee ~ '^\d{4}-\d{2}$');
update public.settings set schedule_cutoff_month_shopee = schedule_cutoff_month
  where id = 1 and schedule_cutoff_month_shopee is null;

alter table public.staff add column if not exists owner_platform text;
alter table public.staff drop constraint if exists staff_owner_platform_check;
alter table public.staff add constraint staff_owner_platform_check check (owner_platform is null or owner_platform in ('tiktok', 'shopee'));

notify pgrst, 'reload schema';
