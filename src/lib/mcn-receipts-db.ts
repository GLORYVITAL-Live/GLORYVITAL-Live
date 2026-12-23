import "server-only";
import { Readable } from "stream";
import { driveClient, driveError, driveNotFound, folder } from "@/lib/drive";
import { withSyncLock } from "@/lib/lock";
import { MCN_MAX_FILES, findMcnFolder, mcnFileName, mcnFolderName, mcnMonths } from "@/lib/mcn-receipts";
import { notify } from "@/lib/notifications";
import { receiptExt } from "@/lib/receipts";
import { slipRoundLabel } from "@/lib/slips";
import { createAdminClient } from "@/lib/supabase/server";
import { tawiMonthLabel } from "@/lib/tawi-name";
import type { McnReceipts } from "@/lib/types";

/**
 * ใบเสร็จรับเงินของ MCN (ตาราง mcn_receipts · SQL 20261223200000_mcn_receipts) — ส่งเองในเว็บ ไม่บังคับ ไม่เตือน
 *   ขึ้น Drive: settings.mcn_docs_folder > ปี > โฟลเดอร์เดือนของรอบเบิกที่ทีมมีอยู่ (ไม่มี = สร้าง "12 Dec")
 *   ในโฟลเดอร์นั้นมีไฟล์อื่นของทีมด้วย: แตะเฉพาะไฟล์ที่ส่งผ่านเว็บ (มีแถวในตารางนี้) เท่านั้น
 */
export const MCN_SQL = "ต้องรัน SQL 20261223200000_mcn_receipts ใน Supabase ก่อน";
const FOLDER = "application/vnd.google-apps.folder";
const dbError = (msg: string) => new Error(/mcn_|schema cache|does not exist/i.test(msg) ? MCN_SQL : msg);
const driveFail = (err: unknown) => Object.assign(new Error(driveNotFound(err)
  ? "ระบบเข้าโฟลเดอร์เอกสาร MCN ใน Google Drive ไม่ได้ แจ้งทีมงาน" : `Google Drive: ${driveError(err)}`), { status: 502 });

type Row = { id: number; email: string; month: string; drive_file_id: string; file_name: string; mime: string; size: number; uploaded_at: string };
export type McnPerson = { email: string; staffId: number; ids: number[]; name: string };

/** ใบเสร็จของคนนี้ แยกตามเดือนของรอบเบิก · ยังไม่ได้รัน SQL / ยังไม่ได้ตั้งโฟลเดอร์ = ready false (ไม่แสดง) */
export async function myMcnReceipts(p: McnPerson): Promise<McnReceipts> {
  const db = createAdminClient();
  const [cfg, sent, slips] = await Promise.all([
    db.from("settings").select("mcn_docs_folder").eq("id", 1).maybeSingle(),
    db.from("mcn_receipts").select("id, month, file_name, uploaded_at").eq("email", p.email).order("id"),
    db.from("pay_slips").select("round, round_date").in("staff_id", p.ids).order("round"),
  ]);
  if (cfg.error || sent.error || !cfg.data?.mcn_docs_folder?.trim()) return { ready: false, months: [] };
  const rounds = new Map<string, Set<string>>();
  for (const s of slips.data ?? []) {
    const date = s.round_date as string | null;
    if (date) rounds.set(date.slice(0, 7), (rounds.get(date.slice(0, 7)) ?? new Set()).add(slipRoundLabel(date, String(s.round))));
  }
  const rows = sent.data ?? [];
  return {
    ready: true,
    months: mcnMonths([...rounds.keys()], rows.map((r) => String(r.month))).map((month) => ({
      month, rounds: [...(rounds.get(month) ?? [])],
      files: rows.filter((r) => r.month === month).map((r) => ({ id: Number(r.id), name: String(r.file_name), uploadedAt: String(r.uploaded_at) })),
    })),
  };
}

/** ส่งใบเสร็จ 1 ไฟล์เข้าเดือนของรอบเบิก (ตรวจชนิด / ขนาดมาแล้ว) คืนชื่อไฟล์ + โฟลเดอร์ใน Drive */
export async function addMcnReceipt(p: McnPerson, month: string, bytes: Uint8Array, mime: string, original: string) {
  const db = createAdminClient();
  const { data: cfg, error: cfgErr } = await db.from("settings").select("mcn_docs_folder").eq("id", 1).maybeSingle();
  if (cfgErr) throw dbError(cfgErr.message);
  const root = (cfg?.mcn_docs_folder as string | null | undefined)?.trim();
  if (!root) throw new Error("ยังไม่เปิดรับใบเสร็จ (ทีมงานยังไม่ได้ตั้งโฟลเดอร์ Google Drive)");
  if (!(await myMcnReceipts(p)).months.some((m) => m.month === month)) throw new Error("ส่งใบเสร็จของรอบเดือนนี้ไม่ได้ กดโหลดหน้าใหม่");
  const name = mcnFileName(p.name, month, original, receiptExt(mime));

  // ล็อกร่วมทุกคน: กันสร้างโฟลเดอร์เดือนซ้ำเมื่อส่งพร้อมกัน
  const done = await withSyncLock("mcn-receipts", async () => {
    const { data: cur, error } = await db.from("mcn_receipts").select("file_name, size").eq("email", p.email).eq("month", month);
    if (error) throw dbError(error.message);
    if (cur.length >= MCN_MAX_FILES) throw new Error(`รอบเดือนนี้ส่งครบ ${MCN_MAX_FILES} ไฟล์แล้ว ลบไฟล์ที่ไม่ใช้ก่อน`);
    if (cur.some((r) => r.file_name === name && r.size === bytes.byteLength)) throw new Error("ส่งไฟล์นี้ไปแล้ว");
    const drive = driveClient();
    let fileId: string, folderName: string;
    try {
      const year = await folder(drive, month.slice(0, 4), root, new Map());
      const { data } = await drive.files.list({
        q: `'${year}' in parents and trashed=false and mimeType='${FOLDER}'`,
        fields: "files(id, name)", orderBy: "name", pageSize: 200, supportsAllDrives: true, includeItemsFromAllDrives: true,
      });
      const hit = findMcnFolder((data.files ?? []).map((f) => ({ id: f.id!, name: f.name ?? "" })), month);
      folderName = hit?.name ?? mcnFolderName(month);
      const parent = hit?.id ?? (await drive.files.create({ requestBody: { name: mcnFolderName(month), mimeType: FOLDER, parents: [year] }, fields: "id" })).data.id!;
      fileId = (await drive.files.create({
        requestBody: { name, parents: [parent] }, media: { mimeType: mime, body: Readable.from(Buffer.from(bytes)) }, fields: "id",
      })).data.id!;
    } catch (err) {
      throw driveFail(err);
    }
    const { data: row, error: insErr } = await db.from("mcn_receipts").insert({
      email: p.email, staff_id: p.staffId, month, drive_file_id: fileId, file_name: name, mime, size: bytes.byteLength,
    }).select("id").single();
    if (insErr) {
      await drive.files.update({ fileId, requestBody: { trashed: true } }).catch(() => undefined);
      throw dbError(insErr.message);
    }
    return { id: Number(row.id), name, path: `${month.slice(0, 4)} > ${folderName}` };
  }, 15_000);
  if (!done) throw new Error("ระบบกำลังส่งไฟล์อื่นอยู่ ลองใหม่อีกครั้ง");
  return done;
}

/** แจ้ง Owner ที่ดูทั้ง MCN และเอกสารทำเบิกได้ (ผู้ใช้ขอ 2026-12-23) ว่ามีใบเสร็จใหม่ · ไฟล์ละครั้ง */
export async function notifyMcnReceipt(p: McnPerson, month: string, f: { id: number; name: string; path: string }) {
  const { data } = await createAdminClient().from("staff").select("email")
    .eq("role", "owner").eq("can_view_mcn", true).eq("can_view_pay_docs", true).not("email", "is", null);
  await notify((data ?? []).map((s) => s.email as string), {
    kind: "receipt", page: "owner", dedupe: `mcn-receipt:${f.id}`,
    title: `${p.name} ส่งใบเสร็จรับเงิน เดือน ${tawiMonthLabel(month)}`,
    body: `${f.name}\nดูไฟล์ใน Google Drive: เอกสารทำเบิก McN > ${f.path}`,
  });
}

/** ใบเสร็จของคนนี้ตาม id (ไม่ใช่ของตัวเอง / ไม่มี = null) */
export async function mcnReceiptOf(email: string, id: number) {
  const { data, error } = await createAdminClient().from("mcn_receipts").select("*").eq("id", id).eq("email", email).maybeSingle();
  if (error) throw dbError(error.message);
  return data as Row | null;
}

/** ลบใบเสร็จที่ส่งผิด: ไฟล์ใน Drive ลงถังขยะ (กู้คืนได้ 30 วัน) แล้วค่อยลบแถว · ไฟล์หายไปแล้ว = ลบแค่แถว */
export async function removeMcnReceipt(row: Row) {
  try {
    await driveClient().files.update({ fileId: row.drive_file_id, requestBody: { trashed: true } });
  } catch (err) {
    if (!driveNotFound(err)) throw driveFail(err);
  }
  const { error } = await createAdminClient().from("mcn_receipts").delete().eq("id", row.id);
  if (error) throw dbError(error.message);
}
