import { BACKUP_TABLES, GENERATED_COLS } from "@/lib/backup-tables";

// สร้าง SQL กู้คืนจากไฟล์สำรอง (scripts/restore-backup.ts) — แค่สร้างข้อความ ไม่ต่อฐานข้อมูล ผู้ใช้เปิดอ่านแล้วรันเองใน Supabase

type Rows = Record<string, unknown>[];
const q = (c: string) => `"${c.replace(/"/g, '""')}"`;
/** แถวต่อหนึ่งคำสั่ง (SQL Editor รับข้อความยาวมากไม่ได้) */
const CHUNK = 500;

/**
 * ปกติ = เติมเฉพาะแถวที่หายไป (on conflict do nothing) ไม่ทับข้อมูลปัจจุบัน
 * overwrite = ทับแถวเดิมด้วยค่าในไฟล์สำรอง
 */
export function restoreSql(tables: Record<string, Rows>, names: string[], opts: { overwrite?: boolean } = {}) {
  for (const n of names) {
    if (!(n in BACKUP_TABLES)) throw new Error(`ไม่รู้จักตาราง ${n}`);
    if (!tables[n]) throw new Error(`ไฟล์สำรองนี้ไม่มีตาราง ${n}`);
  }
  // เรียงตามตารางแม่ -> ลูก เสมอ
  const ordered = Object.keys(BACKUP_TABLES).filter((n) => names.includes(n));
  const out = [
    `-- กู้คืนข้อมูล GLORY VITAL: ${ordered.join(", ")}`,
    `-- ${opts.overwrite ? "ทับแถวเดิมด้วยค่าในไฟล์สำรอง" : "เติมเฉพาะแถวที่หายไป ไม่ทับข้อมูลปัจจุบัน"} · ผิดพลาดตรงไหน = ยกเลิกทั้งหมด (begin / commit)`,
    "begin;",
  ];
  for (const name of ordered) {
    const pk = BACKUP_TABLES[name], skip = GENERATED_COLS[name] ?? [];
    const rows = tables[name];
    if (!rows.length) { out.push(`-- ${name}: ไม่มีแถวในไฟล์สำรอง`); continue; }
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => !skip.includes(c));
    const list = cols.map(q).join(", ");
    const rest = cols.filter((c) => !pk.includes(c));
    const conflict = opts.overwrite && rest.length ? `do update set ${rest.map((c) => `${q(c)} = excluded.${q(c)}`).join(", ")}` : "do nothing";
    // trigger ของ mc_slots / admin_slots จะจดงานเขียนชีต — ปิดระหว่างกู้คืน
    out.push(`alter table public.${name} disable trigger user;`);
    for (let i = 0; i < rows.length; i += CHUNK) {
      const json = JSON.stringify(rows.slice(i, i + CHUNK).map((r) => Object.fromEntries(cols.map((c) => [c, r[c] ?? null]))));
      let tag = "$restore$";
      for (let k = 1; json.includes(tag); k++) tag = `$restore${k}$`;
      out.push(`insert into public.${name} (${list}) overriding system value\nselect ${list} from jsonb_populate_recordset(null::public.${name}, ${tag}${json}${tag}::jsonb)\non conflict (${pk.map(q).join(", ")}) ${conflict};`);
    }
    out.push(`alter table public.${name} enable trigger user;`);
    if (pk.length === 1 && pk[0] === "id") {
      out.push(`select setval(s, (select max(id) from public.${name})) from pg_get_serial_sequence('public.${name}', 'id') s where s is not null;`);
    }
  }
  out.push("commit;");
  return out.join("\n") + "\n";
}
