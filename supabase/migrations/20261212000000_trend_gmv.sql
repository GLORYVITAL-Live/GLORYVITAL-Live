-- GMV ราย Mc ดึงจากไฟล์เจาะไลฟ์ แทนการกรอกเองในหน้าหลักฐานไลฟ์ (ผู้ใช้ขอ 2026-12-10)
--   gmv_source = ที่มาของ gmv:  trend = ไฟล์เจาะไลฟ์ · manual = Owner แก้เองหลังดึง (ระบบไม่เขียนทับ) · ว่าง = กรอกเอง
--   ที่เคยกรอกไว้ยังอยู่ใน gmv_input / gmv_minus (ลบไฟล์เจาะไลฟ์ = กลับไปใช้ยอดที่กรอก)

alter table public.mc_slots
  add column if not exists gmv_source text check (gmv_source in ('trend', 'manual'));

-- GMV ไม่ได้อยู่ในชีต: เติม GMV ไม่ต้องจดงานเขียนชีต (เพิ่ม gmv_source ในรายการคอลัมน์ที่ระบบใช้เอง)
create or replace function public.enqueue_sheet_job()
returns trigger
language plpgsql security definer set search_path = public as $$
declare
  internal text[] := array['calendar_email', 'calendar_event_id', 'updated_at', 'starts_at', 'ends_at',
                           'sheet_row', 'is_cancelled', 'needs_extra_admin', 'created_at', 'late_minutes', 'bonus_minutes',
                           'gmv', 'gmv_input', 'gmv_minus', 'gmv_source'];
begin
  if tg_op = 'UPDATE' and (to_jsonb(old) - internal) = (to_jsonb(new) - internal) then
    return new;
  end if;
  insert into public.sheet_jobs (slot_table, slot_id) values (tg_table_name, new.id);
  return new;
end $$;

notify pgrst, 'reload schema';
