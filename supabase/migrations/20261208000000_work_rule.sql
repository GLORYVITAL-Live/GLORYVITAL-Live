-- เกณฑ์การทำงานของ Mc / Admin ประจำ ต่อคน (ผู้ใช้ขอ 2026-12-04: เตือนเมื่อทำเกินชั่วโมง / วันหยุดไม่ติดกัน)
--   null = ค่าตั้งต้นตามบทบาท (src/lib/work-rules.ts DEFAULT_RULE)
--   ตัวอย่าง {"dayHours":4,"daySlots":2,"monthHours":80} · ตั้งได้ที่หน้าแรก > เกณฑ์ทำงานพนักงานประจำ > ตั้งเกณฑ์
alter table public.staff add column if not exists work_rule jsonb;
alter table public.staff drop constraint if exists staff_work_rule_check;
alter table public.staff add constraint staff_work_rule_check check (work_rule is null or jsonb_typeof(work_rule) = 'object');

notify pgrst, 'reload schema';
