-- ปิดรอบเบิกแรกของเดือนที่เบิก 2 รอบ (ผู้ใช้ขอ 2026-12-11: ธ.ค. 2026 ตัดรอบวันที่ 25 · คิว 26–31 เบิกอีกรอบ — src/lib/pay-rounds.ts)
--   until_date = วันสุดท้ายของรอบที่ปิด · ว่าง = ปิดงวดทั้งเดือนแบบเดิม (แถวเก่าไม่เปลี่ยน)
--   รอบแรกกับทั้งเดือนปิดแยกกันได้: กันปิดซ้ำต่อ เดือน + ฝั่ง + รอบ
alter table public.pay_periods add column if not exists until_date date;

drop index if exists public.pay_periods_open_key;
create unique index pay_periods_open_key on public.pay_periods (month, side, coalesce(until_date, date '9999-12-31')) where reopened_at is null;

notify pgrst, 'reload schema';
