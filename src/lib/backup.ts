import "server-only";
import { Readable } from "stream";
import { gzipSync } from "zlib";
import { BACKUP_BUCKETS, BACKUP_TABLES, backupsToTrash } from "@/lib/backup-tables";
import { driveClient, driveFolderUrl, folder } from "@/lib/drive";
import { createAdminClient } from "@/lib/supabase/server";

/**
 * สำรองข้อมูลลง Google Drive ของบัญชีระบบ (อัตโนมัติทุกวัน ~04:00 เวลาไทย + ปุ่ม "สำรองตอนนี้" ในหน้าแรก)
 *   ไฟล์เดียว: GLORY VITAL สำรองข้อมูล / glory-vital-backup-YYYY-MM-DD-HHmm.json.gz = ทุกตารางที่เป็นข้อมูลจริง (รายชื่อใน backup-tables.ts)
 *   + รูปที่ยังไม่มีสำเนาใน Drive (รูปบิลใบเบิก / เฟรมไลฟ์) เก็บในโฟลเดอร์ย่อย — เพิ่มอย่างเดียว ไม่ลบ
 *   เก็บ 14 ไฟล์ล่าสุด + สัปดาห์ละไฟล์ย้อนหลัง 12 สัปดาห์ ที่เก่ากว่าทิ้งถังขยะ · วิธีกู้คืน: scripts/restore-backup.ts
 */

const FOLDER_NAME = "GLORY VITAL สำรองข้อมูล";
const PREFIX = "glory-vital-backup-";
/** อัปรูปได้ครั้งละกี่ไฟล์ (ที่เหลือรอบถัดไป) */
const MAX_IMAGES = 40;

async function readTable(name: string, keys: readonly string[]) {
  const db = createAdminClient();
  const rows: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(name).select("*");
    for (const k of keys) q = q.order(k);
    const { data, error } = await q.range(from, from + 999);
    if (error) throw new Error(`${name}: ${error.message}`);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) return rows;
  }
}

/** ไฟล์ทั้งหมดในที่เก็บรูป (รวมโฟลเดอร์ย่อย) */
async function bucketFiles(bucket: string, prefix = ""): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 100) {
    const { data, error } = await createAdminClient().storage.from(bucket).list(prefix, { limit: 100, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error(`${bucket}: ${error.message}`);
    for (const f of data ?? []) {
      const path = prefix ? `${prefix}/${f.name}` : f.name;
      // โฟลเดอร์ = ไม่มี id
      if (f.id) out.push(path); else out.push(...(await bucketFiles(bucket, path)));
    }
    if (!data || data.length < 100) return out;
  }
}

/** รูปที่ยังไม่มีสำเนาใน Drive -> อัปขึ้นโฟลเดอร์ย่อย คืนจำนวนที่อัป / ที่ยังค้าง */
async function backupImages(parent: string) {
  const drive = driveClient(), cache = new Map<string, string>();
  let uploaded = 0, waiting = 0;
  for (const [bucket, title] of Object.entries(BACKUP_BUCKETS)) {
    const dir = await folder(drive, title, parent, cache);
    const have = new Set<string>();
    for (let pageToken: string | undefined; ;) {
      const { data } = await drive.files.list({ q: `'${dir}' in parents and trashed=false`, fields: "nextPageToken, files(name)", pageSize: 1000, pageToken });
      for (const f of data.files ?? []) have.add(f.name!);
      if (!data.nextPageToken) break;
      pageToken = data.nextPageToken;
    }
    for (const path of await bucketFiles(bucket)) {
      const name = path.replaceAll("/", "__");
      if (have.has(name)) continue;
      if (uploaded >= MAX_IMAGES) { waiting++; continue; }
      const { data: blob, error } = await createAdminClient().storage.from(bucket).download(path);
      if (error || !blob) throw new Error(`${bucket}/${path}: ${error?.message ?? "โหลดไม่ได้"}`);
      await drive.files.create({
        requestBody: { name, parents: [dir] },
        media: { mimeType: blob.type || "image/jpeg", body: Readable.from(Buffer.from(await blob.arrayBuffer())) }, fields: "id",
      });
      uploaded++;
    }
  }
  return { uploaded, waiting };
}
async function backupFolder() {
  return folder(driveClient(), FOLDER_NAME, "root", new Map());
}

/** ไฟล์สำรองในโฟลเดอร์ (ใหม่ก่อน) */
async function listBackups(parent: string) {
  const { data } = await driveClient().files.list({
    q: `'${parent}' in parents and name contains '${PREFIX}' and trashed=false`,
    fields: "files(id, name, createdTime, size, webViewLink)", orderBy: "createdTime desc", pageSize: 100,
  });
  return data.files ?? [];
}

/** สำรองข้อมูลตอนนี้ คืนชื่อไฟล์ / ขนาด / จำนวนแถวต่อตาราง / ตารางที่อ่านไม่ได้ */
export async function backupToDrive() {
  const tables: Record<string, unknown[]> = {};
  const skipped: string[] = [];
  for (const [name, keys] of Object.entries(BACKUP_TABLES)) {
    try {
      tables[name] = await readTable(name, keys);
    } catch (err) {
      // ยังไม่ได้รัน SQL ของตารางนั้น = ข้าม (ไฟล์ยังใช้ได้)
      skipped.push(String((err as Error).message).slice(0, 120));
    }
  }
  const createdAt = new Date().toISOString();
  const counts = Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length]));
  const body = gzipSync(Buffer.from(JSON.stringify({ app: "GLORY VITAL Live", createdAt, counts, tables }), "utf8"));
  const stamp = new Date(Date.parse(createdAt) + 7 * 3600_000).toISOString().slice(0, 16).replace("T", "-").replace(":", "");
  const name = `${PREFIX}${stamp}.json.gz`;

  const drive = driveClient();
  const parent = await backupFolder();
  const res = await drive.files.create({
    requestBody: { name, parents: [parent], description: `สำรองข้อมูล GLORY VITAL Live ${Object.values(counts).reduce((a, b) => a + b, 0)} แถว` },
    media: { mimeType: "application/gzip", body: Readable.from(body) },
    fields: "id, webViewLink",
  });
  const old = backupsToTrash(await listBackups(parent));
  for (const f of old) await drive.files.update({ fileId: f.id!, requestBody: { trashed: true } }).catch(() => undefined);
  // รูปพลาด = ไฟล์ข้อมูลยังใช้ได้ (ลองใหม่รอบถัดไป)
  const images = await backupImages(parent).catch((err) => ({ error: String((err as Error)?.message ?? err).slice(0, 200) }));
  return { name, url: res.data.webViewLink ?? null, sizeKB: Math.round(body.length / 1024), counts, skipped, trashed: old.length, images };
}

/** ไฟล์สำรองล่าสุด (หน้าแรก) */
export async function backupStatus() {
  const parent = await backupFolder();
  const files = (await listBackups(parent)).slice(0, 3).map((f) => ({
    name: f.name!, at: f.createdTime!, sizeKB: Math.round(Number(f.size ?? 0) / 1024), url: f.webViewLink ?? null,
  }));
  return { folderUrl: driveFolderUrl(parent), files };
}
