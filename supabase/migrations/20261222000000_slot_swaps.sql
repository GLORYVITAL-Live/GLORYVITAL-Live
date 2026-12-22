-- ขอให้คนอื่นไลฟ์แทน (ผู้ใช้ขอ 2026-12-22 · src/lib/swaps.ts / src/lib/swaps-db.ts) — เฉพาะคิว Mc
--   Mc เจ้าของคิวกดขอ (open) → Mc คนอื่นกดรับ (claimed) → Owner อนุมัติ (approved = ย้ายชื่อใน slot) / ไม่อนุมัติ (rejected)
--   ก่อน Owner อนุมัติ คิวยังเป็นของคนเดิมเสมอ · cancelled = เจ้าของคิวเลิกขอ · expired = คิวเปลี่ยนคน / แคนไปก่อน

create table if not exists public.slot_swaps (
  id          bigint generated always as identity primary key,
  slot_id     bigint not null references public.mc_slots(id) on delete cascade,
  from_id     bigint not null references public.staff(id) on delete cascade,   -- เจ้าของคิวตอนกดขอ
  to_id       bigint references public.staff(id) on delete set null,           -- คนที่รับแทน
  note        text not null default '',                                        -- เหตุผล (ไม่บังคับ)
  status      text not null default 'open'
              check (status in ('open', 'claimed', 'approved', 'rejected', 'cancelled', 'expired')),
  created_at  timestamptz not null default now(),
  claimed_at  timestamptz,
  decided_by  text,
  decided_at  timestamptz,
  check (to_id is null or to_id <> from_id)
);
-- slot หนึ่งมีคำขอที่ยังไม่จบได้คำขอเดียว
create unique index if not exists slot_swaps_active_idx on public.slot_swaps (slot_id) where status in ('open', 'claimed');
create index if not exists slot_swaps_from_idx on public.slot_swaps (from_id);
create index if not exists slot_swaps_to_idx on public.slot_swaps (to_id);

-- เปิด RLS ไม่มี policy = เข้าถึงได้เฉพาะเซิร์ฟเวอร์ของเว็บ (service role)
alter table public.slot_swaps enable row level security;

-- อนุมัติ: ย้ายคิวจากคนขอไปคนรับในครั้งเดียว (ล็อกตัวเดียวกับการจองคิว กันจองซ้อนระหว่างอนุมัติ)
--   ตรวจซ้ำตอนกด: คิวยังเป็นของคนขอ ยังไม่แคน ยังไม่เริ่ม และคนรับไม่มีคิวเวลาทับ
create or replace function public.approve_slot_swap(p_id bigint, p_by text)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  w      public.slot_swaps;
  s      public.mc_slots;
  clash  public.mc_slots;
begin
  perform pg_advisory_xact_lock(hashtext('glory_booking'));
  select * into w from public.slot_swaps where id = p_id for update;
  if not found or w.status <> 'claimed' or w.to_id is null then
    return jsonb_build_object('ok', false, 'message', 'คำขอนี้ไม่ได้รออนุมัติแล้ว (อาจมีคนกดไปก่อน)');
  end if;
  select * into s from public.mc_slots where id = w.slot_id for update;
  if not found or s.mc_id is distinct from w.from_id or s.is_cancelled then
    update public.slot_swaps set status = 'expired', decided_at = now(), decided_by = p_by where id = p_id;
    return jsonb_build_object('ok', false, 'message', 'คิวนี้เปลี่ยนคนหรือถูกยกเลิกไปแล้ว ปิดคำขอให้แล้ว');
  end if;
  if s.starts_at <= now() then
    return jsonb_build_object('ok', false, 'message', 'คิวนี้เริ่มไลฟ์ไปแล้ว แก้ชื่อคนที่ไลฟ์จริงได้ที่ตาราง slot');
  end if;
  select * into clash from public.mc_slots x
  where x.mc_id = w.to_id and x.id <> s.id and not x.is_cancelled and x.confirmed is distinct from false
    and x.starts_at < s.ends_at and x.ends_at > s.starts_at
  limit 1;
  if found then
    return jsonb_build_object('ok', false, 'message',
      format('คนที่รับแทนมีคิวเวลาทับ (%s %s-%s) อนุมัติไม่ได้', clash.platform, fmt_hm(clash.start_time), fmt_hm(clash.end_time)));
  end if;
  update public.mc_slots set mc_id = w.to_id, confirmed = true where id = s.id;
  update public.slot_swaps set status = 'approved', decided_at = now(), decided_by = p_by where id = p_id;
  insert into public.calendar_jobs (slot_table, slot_id) values ('mc_slots', s.id);
  return jsonb_build_object('ok', true, 'message', 'อนุมัติแล้ว', 'slot_id', s.id, 'from_id', w.from_id, 'to_id', w.to_id);
end $$;

-- เรียกได้จากเซิร์ฟเวอร์ (service role) เท่านั้น
revoke all on function public.approve_slot_swap(bigint, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
