-- ดูเกณฑ์ทำงานพนักงานประจำ (เมนู "เกณฑ์ทำงาน" แบบดูอย่างเดียว · src/components/WorkRules.tsx · ผู้ใช้ขอ 2026-12-21 ให้ HR ดูได้)
--   ติ๊กให้บัญชีทีมอื่น (เช่น HR) ในหน้าพนักงาน · เห็น Mc / Admin ประจำทุกคน แก้เกณฑ์ไม่ได้ · ไม่ติ๊ก = ค่าเริ่มต้นปิด
alter table public.staff add column if not exists can_view_work_rules boolean not null default false;

notify pgrst, 'reload schema';
