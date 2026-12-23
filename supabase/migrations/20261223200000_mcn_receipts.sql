-- ใบเสร็จรับเงินของ MCN (ผู้ใช้ขอ 2026-12-23): บัญชีดูเอกสารอย่างเดียวส่งใบเสร็จของบริษัทตัวเองในเว็บได้ (ไม่บังคับ)
--   ไฟล์ขึ้น Google Drive: settings.mcn_docs_folder > 2026 > "12 Dec" (เดือนของรอบเบิก) — โฟลเดอร์เดียวกับที่ทีมเก็บใบวางบิล / ใบเสนอราคาของ MCN
--   คนละส่วนกับ pay_receipts (เอกสารรับเงินที่ Mc / Admin ต้องส่งก่อนโหลดใบ 50 ทวิ)
alter table public.settings add column if not exists mcn_docs_folder text; -- id โฟลเดอร์หลักใน Drive (ตั้งด้วย SQL แยก) ว่าง = ยังไม่เปิดรับ

create table if not exists public.mcn_receipts (
  id            bigint generated always as identity primary key,
  email         text not null,                 -- เจ้าของไฟล์
  staff_id      bigint references public.staff(id) on delete set null,
  month         text not null,                 -- เดือนของรอบเบิก 'YYYY-MM' (ส่งได้หลายใบต่อเดือน)
  drive_file_id text not null,
  file_name     text not null,
  mime          text not null,
  size          integer not null default 0,
  uploaded_at   timestamptz not null default now()
);
create index if not exists mcn_receipts_email_idx on public.mcn_receipts (email, month);

-- เปิด RLS ไม่มี policy = เข้าถึงได้เฉพาะเซิร์ฟเวอร์ของเว็บ (service role)
alter table public.mcn_receipts enable row level security;

notify pgrst, 'reload schema';
