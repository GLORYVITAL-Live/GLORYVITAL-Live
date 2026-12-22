// กู้คืนจากไฟล์สำรองใน Google Drive (โฟลเดอร์ "GLORY VITAL สำรองข้อมูล")
//   1. ดาวน์โหลดไฟล์ glory-vital-backup-….json.gz จาก Drive
//   2. ดูว่ามีอะไรในไฟล์:        bun run backup:restore <ไฟล์>
//   3. สร้าง SQL ของตารางที่ต้องการ: bun run backup:restore <ไฟล์> pay_payments,pay_slips
//        เพิ่ม --overwrite = ทับแถวเดิม (ปกติเติมเฉพาะแถวที่หายไป)
//   4. เปิดไฟล์ .sql ที่ได้ อ่านก่อน แล้วรันเองใน Supabase > SQL Editor
// สคริปต์นี้ไม่ต่อฐานข้อมูลเลย · ไฟล์ .sql มีข้อมูลส่วนตัว / ค่าจ้าง: ใช้เสร็จแล้วลบ ห้ามเอาขึ้น GitHub
import { readFileSync, writeFileSync } from "fs";
import { gunzipSync } from "zlib";
import { BACKUP_TABLES } from "@/lib/backup-tables";
import { restoreSql } from "@/lib/restore-sql";

const args = process.argv.slice(2);
const overwrite = args.includes("--overwrite");
const [file, only] = args.filter((a) => !a.startsWith("--"));
if (!file) {
  console.log("วิธีใช้: bun run backup:restore <ไฟล์.json.gz> [ตาราง,ตาราง | all] [--overwrite]");
  process.exit(1);
}
const data = JSON.parse(gunzipSync(readFileSync(file)).toString("utf8")) as { createdAt: string; tables: Record<string, Record<string, unknown>[]> };
if (!only) {
  console.log(`ไฟล์สำรองเมื่อ ${data.createdAt}`);
  for (const name of Object.keys(BACKUP_TABLES)) console.log(`${name.padEnd(24)} ${data.tables[name] ? `${data.tables[name].length} แถว` : "ไม่มีในไฟล์นี้"}`);
} else {
  const names = only === "all" ? Object.keys(BACKUP_TABLES).filter((n) => data.tables[n]) : only.split(",").map((s) => s.trim());
  const out = file.replace(/\.json\.gz$/, "") + `.restore.sql`;
  writeFileSync(out, restoreSql(data.tables, names, { overwrite }), "utf8");
  console.log(`สร้าง ${out} แล้ว (${names.length} ตาราง) — อ่านก่อนรันใน Supabase > SQL Editor`);
}
