-- ช่องทางของ Data analytics (ผู้ใช้ขอ 2026-11-30: ให้ Owner บางคนดึงสถิติไลฟ์ได้เฉพาะ Shopee)
--   null = ทุกช่องทาง (แบบเดิม) · 'Shopee' / 'TikTok' = เห็นและดึงสไลด์ / Excel ได้เฉพาะช่องทางนั้น
--   ใช้คู่กับ can_view_analytics (ติ๊กเข้าถึง) + analytics_readonly (ดูอย่างเดียว) · ตั้งที่หน้าพนักงาน
alter table public.staff add column if not exists analytics_platform text;
alter table public.staff drop constraint if exists staff_analytics_platform_check;
alter table public.staff add constraint staff_analytics_platform_check check (analytics_platform is null or analytics_platform in ('TikTok', 'Shopee'));

notify pgrst, 'reload schema';
