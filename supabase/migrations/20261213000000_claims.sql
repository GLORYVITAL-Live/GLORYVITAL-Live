-- ใบเบิกประจำเดือน (ใบรับเงิน AC-001) + บิลค่ารถของ Admin ประจำ — ผู้ใช้ขอ 2026-12-11
--   Admin ประจำส่งบิลค่ารถของตัวเองในเว็บ · Owner ตรวจ เพิ่มใบรับเงินของที่ซื้อ แล้วดาวน์โหลดเป็นไฟล์ Word ไฟล์เดียว
--   รูปบิลเก็บใน Supabase Storage bucket "claims" (ส่วนตัว เปิดดูผ่านเว็บเท่านั้น) · ช่อง images = รายชื่อ path ใน bucket ตามลำดับที่แสดง
--   month = เดือนที่ทำเบิก "YYYY-MM" (บิลของเดือนก่อนที่เพิ่งมาเบิก = อยู่ในเดือนที่เบิกได้)

-- บิลค่ารถ 1 แถว = 1 เที่ยว (staff_name เก็บไว้ด้วย: ลบคนออกจากรายชื่อแล้วใบเบิกเดือนเก่ายังครบ)
create table if not exists public.claim_rides (
  id          bigint generated always as identity primary key,
  month       text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  staff_id    bigint references public.staff(id) on delete set null,
  staff_name  text not null,
  ride_date   date not null,
  amount      numeric(10,2) not null check (amount > 0),
  note        text not null default '',
  images      jsonb not null default '[]'::jsonb check (jsonb_typeof(images) = 'array'),
  created_by  text not null default '',
  updated_by  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists claim_rides_month_idx on public.claim_rides (month);

-- ใบรับเงินของที่ซื้อ / ค่าบริการ · items = [{ "name": "...", "amount": 100, "tax": 0 }]
--   tax_kind: wht = หัก ณ ที่จ่าย (สุทธิ = จำนวนเงิน - ภาษี) · vat = VAT 7% (สุทธิ = จำนวนเงิน + ภาษี)
create table if not exists public.claim_receipts (
  id          bigint generated always as identity primary key,
  month       text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  sort        integer not null default 0,
  doc_date    date not null,
  payee       text not null,
  tax_id      text not null default '',
  address     text not null default '',
  phone       text not null default '',
  company     text not null default 'GLORY VITAL',
  tax_kind    text not null default 'wht' check (tax_kind in ('wht', 'vat')),
  items       jsonb not null check (jsonb_typeof(items) = 'array'),
  images      jsonb not null default '[]'::jsonb check (jsonb_typeof(images) = 'array'),
  updated_by  text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists claim_receipts_month_idx on public.claim_receipts (month, sort);

-- หัวใบรับเงินค่ารถของเดือน (ไม่มีแถว = ใช้ค่าเริ่มต้น) · skip = วันค่ารถช่วงเช้าที่เอาออก ["<staff id>|YYYY-MM-DD"]
create table if not exists public.claim_months (
  month         text primary key check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  doc_date      date,
  payee         text not null default '',
  tax_id        text not null default '',
  address       text not null default '',
  phone         text not null default '',
  company       text not null default 'GLORY VITAL',
  morning_rate  numeric(10,2) not null default 50 check (morning_rate >= 0),
  skip          jsonb not null default '[]'::jsonb check (jsonb_typeof(skip) = 'array'),
  updated_by    text not null default '',
  updated_at    timestamptz not null default now()
);

-- เปิด RLS ไม่มี policy = เข้าถึงได้เฉพาะเซิร์ฟเวอร์ของเว็บ (service role)
alter table public.claim_rides enable row level security;
alter table public.claim_receipts enable row level security;
alter table public.claim_months enable row level security;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('claims', 'claims', false, 5242880, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

notify pgrst, 'reload schema';
