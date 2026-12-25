-- Video to Live (ผู้ใช้ขอ 2026-12-25): Admin ที่ติ๊กไว้ อัปวิดีโอในเว็บ → Google Drive ปี > เดือน > แคมเปญ
--   แคมเปญ = โฟลเดอร์ใน Drive · remark = คำอธิบายของโฟลเดอร์ · Drive เป็นข้อมูลจริงที่เดียว จึงไม่มีตารางใหม่
alter table public.settings add column if not exists v2l_drive_folder text; -- id โฟลเดอร์หลักใน Drive (ตั้งด้วย SQL แยก) ว่าง = ยังไม่เปิดใช้
alter table public.staff add column if not exists can_upload_v2l boolean not null default false; -- Admin: เห็นเมนู Video to Live + อัปโหลดได้

notify pgrst, 'reload schema';