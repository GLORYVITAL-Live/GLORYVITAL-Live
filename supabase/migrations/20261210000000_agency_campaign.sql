-- Campaign ของแพลน Shopee (ผู้ใช้ขอ 2026-12-08): แท็บ Shopee ในแพลนเก็บใน agency_slots
--   → ตั้ง Campaign ตามช่วงวันได้เหมือนแท็บ TikTok · ค่าว่าง = ไม่มี Campaign
--   แพลนของ Agency TDH (TikTok) ยังใช้ Campaign ของ slot เราวันเดียวกันเหมือนเดิม (ไม่ใช้ช่องนี้)
alter table public.agency_slots add column if not exists campaign text not null default '';

notify pgrst, 'reload schema';
