-- แผ่นแปะ "ตารางคุม Advance Payment" ของทีม: หน้า Cost / ROI จำลิงก์ไฟล์ไว้ ใช้ทุกเดือน (src/lib/advance-sync.ts)
--   เก็บลิงก์หรือ id ของชีตไว้ในฐานข้อมูล ไม่อยู่ในโค้ด (repo เป็น public) · ว่าง = ยังไม่ได้ตั้ง
alter table public.settings add column if not exists advance_sheet_id text;

notify pgrst, 'reload schema';
