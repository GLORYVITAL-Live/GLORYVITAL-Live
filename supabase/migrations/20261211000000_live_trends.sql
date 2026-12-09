-- ข้อมูลราย 30 นาทีของไลฟ์ (ไฟล์ <handle>_<room id>_trend_stats.xlsx จาก TikTok · ผู้ใช้ขอ 2026-12-09: เก็บ data ละเอียดของไลฟ์ช่องหลัก GLORY VITAL)
--   1 แถว = 1 ไลฟ์ (คีย์เดียวกับ live_sessions: platform + account_id + started_at) ไม่ผูก foreign key: ลบ / อัปไฟล์ Export ใหม่แล้วข้อมูลนี้ยังอยู่
--   columns = ชื่อคอลัมน์ตามไฟล์ (ไม่รวม Time) · rows = [{ "t": "07:29", "v": [ตัวเลขตามลำดับ columns | null] }] ตามลำดับเวลาในไฟล์
create table if not exists public.live_trends (
  platform    text not null default 'TikTok',
  account_id  text not null,
  started_at  timestamptz not null,
  room_id     text not null default '',
  columns     jsonb not null check (jsonb_typeof(columns) = 'array'),
  rows        jsonb not null check (jsonb_typeof(rows) = 'array'),
  source_file text not null default '',
  uploaded_by text not null default '',
  updated_at  timestamptz not null default now(),
  primary key (platform, account_id, started_at)
);
alter table public.live_trends enable row level security;

notify pgrst, 'reload schema';
