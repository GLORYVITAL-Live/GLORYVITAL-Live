// เทสรายการตารางที่สำรอง (bun test)
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "fs";
import { join } from "path";
import { BACKUP_TABLES, GENERATED_COLS, NOT_BACKED_UP, backupsToTrash } from "@/lib/backup-tables";
import { restoreSql } from "@/lib/restore-sql";

const dir = join(import.meta.dir, "../../supabase/migrations");
const sql = readdirSync(dir).filter((f) => f.endsWith(".sql")).map((f) => readFileSync(join(dir, f), "utf8")).join("\n").replace(/--.*$/gm, "");

describe("สำรองครบทุกตาราง", () => {
  test("ทุกตารางใน migrations ต้องอยู่ในรายการสำรอง หรือบอกเหตุผลที่ไม่สำรอง", () => {
    const tables = [...new Set([...sql.matchAll(/create table\s+(?:if not exists\s+)?(?:public\.)?(\w+)/gi)].map((m) => m[1]))];
    expect(tables.length).toBeGreaterThan(35);
    expect(tables.filter((t) => !(t in BACKUP_TABLES) && !(t in NOT_BACKED_UP))).toEqual([]);
  });
  test("ตารางเงินอยู่ครบ", () => {
    for (const t of ["pay_payments", "pay_month_rates", "pay_periods", "pay_slips", "claim_rides", "claim_receipts"]) expect(BACKUP_TABLES[t]).toBeDefined();
  });
  test("ตารางแม่มาก่อนตารางลูก (กู้คืนตามลำดับได้)", () => {
    const order = Object.keys(BACKUP_TABLES);
    for (const [parent, child] of [["staff", "mc_slots"], ["mc_slots", "live_proof_slots"], ["live_proofs", "live_proof_slots"], ["equipment", "equipment_loan_items"], ["equipment_loans", "equipment_loan_items"], ["staff", "pay_payments"]]) {
      expect(order.indexOf(parent)).toBeLessThan(order.indexOf(child));
    }
  });
});

describe("ไฟล์เก่าที่ทิ้งได้", () => {
  const now = Date.parse("2027-03-01T21:00:00Z");
  const files = Array.from({ length: 100 }, (_, i) => ({ id: i, createdTime: new Date(now - i * 86400_000).toISOString() }));
  test("เก็บ 14 วันล่าสุด + สัปดาห์ละไฟล์ 12 สัปดาห์", () => {
    const trash = backupsToTrash(files, now), kept = files.filter((f) => !trash.includes(f));
    expect(kept.slice(0, 14).map((f) => f.id)).toEqual(Array.from({ length: 14 }, (_, i) => i));
    expect(kept.length).toBeGreaterThanOrEqual(22);
    expect(kept.length).toBeLessThanOrEqual(26);
    expect(Math.max(...kept.map((f) => f.id))).toBeLessThan(12 * 7);
  });
  test("ไฟล์น้อย = ไม่ทิ้ง", () => expect(backupsToTrash(files.slice(0, 14), now)).toEqual([]));
});

describe("SQL กู้คืน", () => {
  const tables = { staff: [{ id: 7, name: "it's $restore$ ทดสอบ" }], mc_slots: [{ id: 1, mc_id: 7, is_cancelled: false, status: "x" }], live_day_tags: [{ platform: "TikTok", day: "2026-12-12" }] };
  test("ไม่ใส่คอลัมน์ที่คำนวณเอง · ปิด trigger · เดินเลข id ต่อ", () => {
    const out = restoreSql(tables, ["mc_slots"]);
    for (const c of GENERATED_COLS.mc_slots) expect(out).not.toContain(`"${c}"`);
    expect(out).toContain("overriding system value");
    expect(out).toContain("on conflict (\"id\") do nothing");
    expect(out).toContain("disable trigger user");
    expect(out).toContain("enable trigger user");
    expect(out).toContain("setval");
    expect(out.trim().startsWith("--")).toBe(true);
    expect(out).toContain("begin;");
    expect(out).toContain("commit;");
  });
  test("overwrite = ทับแถวเดิม · ข้อความพิเศษไม่ทำให้ SQL พัง · ตารางไม่มี id ไม่เรียก setval", () => {
    const out = restoreSql(tables, ["staff"], { overwrite: true });
    expect(out).toContain("do update set \"name\" = excluded.\"name\"");
    // ตัวครอบข้อความต้องไม่ใช่คำที่อยู่ในข้อมูล
    const tag = out.match(/null::public\.staff, (\$\w+\$)/)![1];
    expect(out.split(tag).length).toBe(3);
    expect(restoreSql(tables, ["live_day_tags"])).not.toContain("setval");
  });
  test("ชื่อตารางที่ไม่รู้จัก = ไม่ยอมทำ", () => expect(() => restoreSql(tables, ["staff; drop table x"])).toThrow());
});
