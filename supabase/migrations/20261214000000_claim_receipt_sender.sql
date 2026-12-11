-- ใบรับเงินของที่ซื้อ: ใครเป็นคนส่ง — ผู้ใช้ขอ 2026-12-11 (คนดูแลพร็อพ / ชุดต้องซื้อของเอง ให้ทำเบิกเองได้)
--   Admin ประจำที่ติ๊ก "จัดการอุปกรณ์โปรดักชั่น" ส่งบิลของที่ซื้อได้ เห็น / แก้ / ลบได้เฉพาะของตัวเอง · Owner เห็นทั้งหมด
--   staff_id ว่าง = Owner เพิ่มเอง · staff_name เก็บไว้ด้วย (ลบคนออกจากรายชื่อแล้วใบเดิมยังบอกได้ว่าใครส่ง)
alter table public.claim_receipts
  add column if not exists staff_id bigint references public.staff(id) on delete set null,
  add column if not exists staff_name text not null default '';

notify pgrst, 'reload schema';
