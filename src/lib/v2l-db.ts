import "server-only";
import type { drive_v3 } from "googleapis";
import { driveClient, driveError, driveFolderUrl, driveNotFound, folder } from "@/lib/drive";
import { googleAuth } from "@/lib/google";
import { withSyncLock } from "@/lib/lock";
import { createAdminClient } from "@/lib/supabase/server";
import { todayKey } from "@/lib/format";
import {
  UNSORTED, V2L_KEEP_FREE, V2L_MAX_BYTES, V2L_SQL, cleanCampaignName, cleanCampaignNote, findMonthFolder, sameName, sizeText, v2lFileName, v2lMonthFolder, videoMime,
  type V2lCampaign, type V2lFile, type V2lMonth,
} from "@/lib/v2l";

/**
 * Video to Live ใน Google Drive: settings.v2l_drive_folder > ปี > เดือน > แคมเปญ > วิดีโอ
 *   Drive เป็นข้อมูลจริงที่เดียว: เพิ่ม / ลบ / เปลี่ยนชื่อใน Drive เว็บเห็นตามทันที · remark ของแคมเปญ = คำอธิบายโฟลเดอร์
 *   วิดีโอไม่ผ่านเซิร์ฟเวอร์นี้: เปิดช่องอัปโหลดให้ไฟล์เดียว แล้วเบราว์เซอร์ส่งตรงถึง Google (src/lib/v2l-upload.ts)
 *   บัญชีระบบเห็น Drive ทั้งหมด จึงต้องตรวจทุก id ว่าอยู่ใต้โฟลเดอร์หลักจริง (campaignAt / fileAt) ก่อนแตะ
 */
type Drive = drive_v3.Drive;
const FOLDER = "application/vnd.google-apps.folder";
const ID_RE = /^[\w-]{10,100}$/;
export type Uploader = { key: string; name: string; manage: boolean };

const bad = (message: string, status = 400) => Object.assign(new Error(message), { status });
const wrap = (err: unknown) => ((err as { status?: unknown; response?: unknown })?.status && !(err as { response?: unknown }).response ? err as Error
  : driveNotFound(err) ? bad("ไม่พบโฟลเดอร์ / ไฟล์นี้ใน Google Drive (อาจถูกลบหรือย้าย) กดโหลดใหม่", 404) : bad(`Google Drive: ${driveError(err)}`, 502));
async function guard<T>(fn: () => Promise<T>): Promise<T> {
  try { return await fn(); } catch (err) { throw wrap(err); }
}

async function rootId(): Promise<string> {
  const { data, error } = await createAdminClient().from("settings").select("v2l_drive_folder").eq("id", 1).maybeSingle();
  if (error) throw bad(/v2l_|schema cache|does not exist/i.test(error.message) ? V2L_SQL : error.message, 503);
  const id = (data?.v2l_drive_folder as string | null | undefined)?.trim();
  if (!id) throw bad("ยังไม่ได้ตั้งโฟลเดอร์ Google Drive ของ Video to Live", 503);
  return id;
}

async function listAll(drive: Drive, q: string, fields: string) {
  const out: drive_v3.Schema$File[] = [];
  let pageToken: string | undefined;
  do {
    const { data } = await drive.files.list({ q: `${q} and trashed=false`, fields: `nextPageToken, files(${fields})`, pageSize: 1000, pageToken, orderBy: "createdTime" });
    out.push(...(data.files ?? []));
    pageToken = data.nextPageToken ?? undefined;
  } while (pageToken);
  return out;
}
const subFolders = async (drive: Drive, parent: string) =>
  (await listAll(drive, `'${parent}' in parents and mimeType='${FOLDER}'`, "id, name, description")).map((f) => ({ id: f.id!, name: f.name ?? "", note: f.description ?? "" }));

/** โฟลเดอร์ของเดือน (create = ไม่มีก็สร้างทั้งปีและเดือน — ต้องอยู่ในล็อก) */
async function monthFolder(drive: Drive, root: string, month: string, create: boolean): Promise<string | null> {
  const year = month.slice(0, 4);
  const y = create ? await folder(drive, year, root, new Map()) : (await subFolders(drive, root)).find((f) => f.name.trim() === year)?.id;
  if (!y) return null;
  const hit = findMonthFolder(await subFolders(drive, y), month);
  return hit?.id ?? (create ? await folder(drive, v2lMonthFolder(month), y, new Map()) : null);
}

/** id นี้เป็นโฟลเดอร์แคมเปญใต้โฟลเดอร์หลักจริงไหม (แคมเปญ < เดือน < ปี < หลัก) ไม่ใช่ = error */
async function campaignAt(drive: Drive, root: string, id: string) {
  if (!ID_RE.test(id)) throw bad("แคมเปญไม่ถูกต้อง");
  const get = async (fileId: string) => (await drive.files.get({ fileId, fields: "id, name, description, mimeType, parents, trashed" })).data;
  const c = await get(id), monthId = c.parents?.[0], yearId = monthId ? (await get(monthId)).parents?.[0] : null;
  if (c.trashed || c.mimeType !== FOLDER || !monthId || !yearId || (await get(yearId)).parents?.[0] !== root) throw bad("ไม่พบแคมเปญนี้ กดโหลดใหม่", 404);
  return { id, name: c.name ?? "", note: c.description ?? "", monthId };
}
/** ไฟล์นี้อยู่ในแคมเปญใต้โฟลเดอร์หลัก (หรือวางไว้ในโฟลเดอร์เดือนตรงๆ) */
async function fileAt(drive: Drive, root: string, id: string) {
  if (!ID_RE.test(id)) throw bad("ไฟล์ไม่ถูกต้อง");
  const { data: f } = await drive.files.get({ fileId: id, fields: "id, name, mimeType, parents, trashed, appProperties" });
  const parent = f.parents?.[0];
  if (f.trashed || f.mimeType === FOLDER || !parent) throw bad("ไม่พบไฟล์นี้ กดโหลดใหม่", 404);
  // วางไว้ในโฟลเดอร์เดือน: เดือน < ปี < หลัก
  const { data: p } = await drive.files.get({ fileId: parent, fields: "parents" });
  const { data: y } = p.parents?.[0] ? await drive.files.get({ fileId: p.parents[0], fields: "parents" }) : { data: { parents: [] as string[] } };
  const monthId = y.parents?.[0] === root ? parent : (await campaignAt(drive, root, parent)).monthId;
  return { id, name: f.name ?? "", parent, monthId, by: f.appProperties?.v2lBy ?? "" };
}

const FILE_FIELDS = "id, name, size, mimeType, createdTime, webViewLink, thumbnailLink, parents, shared, appProperties, videoMediaMetadata(durationMillis)";
function toFile(f: drive_v3.Schema$File, who: Uploader): V2lFile {
  const ms = Number(f.videoMediaMetadata?.durationMillis);
  return {
    id: f.id!, name: f.name ?? "", size: Number(f.size) || 0, at: f.createdTime ?? "", by: f.appProperties?.v2lName ?? "",
    url: f.webViewLink ?? `https://drive.google.com/file/d/${f.id}/view`, thumb: f.thumbnailLink ?? null, seconds: ms > 0 ? ms / 1000 : null,
    canDelete: who.manage || f.appProperties?.v2lBy === who.key, canOpen: who.manage || f.shared === true,
  };
}

async function freeBytes(drive: Drive): Promise<number | null> {
  const q = (await drive.about.get({ fields: "storageQuota" })).data.storageQuota;
  return q?.limit ? Math.max(0, Number(q.limit) - Number(q.usage ?? 0)) : null;
}

/** ทั้งเดือน: แคมเปญ (โฟลเดอร์) + วิดีโอในแต่ละอัน · "ยังไม่ระบุแคมเปญ" อยู่ท้ายเสมอ รวมไฟล์ที่วางในโฟลเดอร์เดือนตรงๆ */
export async function v2lMonth(month: string, who: Uploader): Promise<V2lMonth> {
  const base = { ready: true, message: null, manage: who.manage, month, url: null, free: null };
  let root: string;
  try { root = await rootId(); } catch (err) { return { ...base, ready: false, message: (err as Error).message, campaigns: [] }; }
  return guard(async () => {
    const drive = driveClient();
    const [id, free] = await Promise.all([monthFolder(drive, root, month, false), who.manage ? freeBytes(drive).catch(() => null) : null]);
    const empty: V2lCampaign = { id: "", name: UNSORTED, note: "", url: null, unsorted: true, files: [] };
    if (!id) return { ...base, free, campaigns: [empty] };
    const folders = await subFolders(drive, id), files: drive_v3.Schema$File[] = [];
    const parents = [id, ...folders.map((f) => f.id)];
    for (let i = 0; i < parents.length; i += 20) {
      files.push(...await listAll(drive, `(${parents.slice(i, i + 20).map((p) => `'${p}' in parents`).join(" or ")}) and mimeType!='${FOLDER}'`, FILE_FIELDS));
    }
    const inside = (p: string) => files.filter((f) => f.parents?.includes(p)).map((f) => toFile(f, who)).reverse();
    const list = folders.map((f): V2lCampaign => ({
      id: f.id, name: f.name, note: f.note, url: driveFolderUrl(f.id), unsorted: sameName(f.name, UNSORTED), files: inside(f.id),
    }));
    const un = list.find((c) => c.unsorted) ?? empty;
    return { ...base, url: driveFolderUrl(id), free, campaigns: [...list.filter((c) => c !== un), { ...un, files: [...un.files, ...inside(id)] }] };
  });
}

async function locked<T>(fn: () => Promise<T>): Promise<T> {
  const res = await withSyncLock("v2l", async () => ({ v: await guard(fn) }), 15_000);
  if (!res) throw bad("ระบบกำลังทำรายการอื่นอยู่ ลองใหม่อีกครั้ง", 409);
  return res.v;
}

function campaignInput(name: unknown, note: unknown) {
  const n = cleanCampaignName(name);
  if (!n) throw bad("ใส่ชื่อแคมเปญก่อน");
  if (sameName(n, UNSORTED)) throw bad("ใช้ชื่อนี้ไม่ได้ (ระบบใช้อยู่)");
  return { name: n, note: cleanCampaignNote(note) };
}

/** เพิ่มแคมเปญ = สร้างโฟลเดอร์ ปี > เดือน > แคมเปญ */
export async function addCampaign(month: string, name: unknown, note: unknown) {
  const input = campaignInput(name, note), root = await rootId();
  return locked(async () => {
    const drive = driveClient(), parent = (await monthFolder(drive, root, month, true))!;
    if ((await subFolders(drive, parent)).some((f) => sameName(f.name, input.name))) throw bad("เดือนนี้มีแคมเปญชื่อนี้แล้ว");
    await drive.files.create({ requestBody: { name: input.name, description: input.note, mimeType: FOLDER, parents: [parent] }, fields: "id" });
    return input.name;
  });
}

/** เปลี่ยนชื่อ / remark (โฟลเดอร์ใน Drive เปลี่ยนตาม) */
export async function editCampaign(id: string, name: unknown, note: unknown) {
  const input = campaignInput(name, note), root = await rootId();
  return locked(async () => {
    const drive = driveClient(), c = await campaignAt(drive, root, id);
    if (sameName(c.name, UNSORTED)) throw bad("แก้กลุ่มนี้ไม่ได้");
    if ((await subFolders(drive, c.monthId)).some((f) => f.id !== id && sameName(f.name, input.name))) throw bad("เดือนนี้มีแคมเปญชื่อนี้แล้ว");
    await drive.files.update({ fileId: id, requestBody: { name: input.name, description: input.note } });
    return { before: c.name, name: input.name };
  });
}

/** ลบแคมเปญได้เฉพาะที่ว่าง (รวมไฟล์ที่ทีมวางเองใน Drive) โฟลเดอร์ลงถังขยะ กู้ได้ 30 วัน */
export async function removeCampaign(id: string) {
  const root = await rootId();
  return locked(async () => {
    const drive = driveClient(), c = await campaignAt(drive, root, id);
    if ((await listAll(drive, `'${id}' in parents`, "id")).length) throw bad("ยังมีไฟล์อยู่ในแคมเปญนี้ ย้ายหรือลบไฟล์ให้หมดก่อน");
    await drive.files.update({ fileId: id, requestBody: { trashed: true } });
    return c.name;
  });
}

async function unsortedIn(drive: Drive, monthId: string) {
  return (await subFolders(drive, monthId)).find((f) => sameName(f.name, UNSORTED))?.id ?? folder(drive, UNSORTED, monthId, new Map());
}

/** เปิดช่องอัปโหลดให้ไฟล์เดียว คืนลิงก์ที่เบราว์เซอร์ส่งไฟล์ตรงถึง Google (หมดอายุใน 7 วัน ใช้ทำอย่างอื่นไม่ได้) */
export async function startUpload(who: Uploader, input: { month: string; campaignId: string; name: string; type: string; size: number }, origin: string) {
  const mime = videoMime(input.name, input.type);
  if (!mime) throw bad("รองรับเฉพาะไฟล์วิดีโอ (MP4 / MOV / M4V / WebM / MKV / AVI)");
  if (!Number.isSafeInteger(input.size) || input.size <= 0) throw bad("ไฟล์ว่างเปล่า");
  if (input.size > V2L_MAX_BYTES) throw bad(`ไฟล์ใหญ่เกินไป (ไม่เกิน ${sizeText(V2L_MAX_BYTES)})`);
  const root = await rootId();
  const parent = await guard(async () => {
    const drive = driveClient(), free = await freeBytes(drive);
    if (free !== null && free - input.size < V2L_KEEP_FREE) throw bad("พื้นที่ Google Drive ของระบบใกล้เต็ม แจ้งเจ้าของให้ลบวิดีโอเก่าก่อน", 507);
    if (input.campaignId) return (await campaignAt(drive, root, input.campaignId)).id;
    return locked(async () => unsortedIn(drive, (await monthFolder(drive, root, input.month, true))!));
  });
  const auth = googleAuth() as { getAccessToken(): Promise<{ token?: string | null } | string | null> } | null;
  const got = await auth?.getAccessToken(), token = typeof got === "string" ? got : got?.token;
  if (!token) throw bad("ยังไม่ได้เชื่อมบัญชี Google", 503);
  const res = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8",
      // Origin = Google ยอมให้เบราว์เซอร์จากเว็บนี้ส่งต่อเอง
      "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(input.size), Origin: origin,
    },
    // appProperties เห็นเฉพาะเว็บนี้ · จำกัด 124 ไบต์ต่อช่อง (ไทย 3 ไบต์ต่อตัว)
    body: JSON.stringify({ name: v2lFileName(todayKey(), who.name, input.name), parents: [parent], appProperties: { v2lBy: who.key, v2lName: who.name.slice(0, 35) } }),
  });
  const uploadUrl = res.headers.get("location");
  if (!res.ok || !uploadUrl) throw bad(`Google Drive ไม่เปิดรับไฟล์ (${res.status}) ลองใหม่อีกครั้ง`, 502);
  return uploadUrl;
}

/** ย้ายวิดีโอเข้าแคมเปญ (เดือนเดียวกันหรือต่างเดือนก็ได้) */
export async function moveFile(id: string, campaignId: string) {
  const root = await rootId();
  return guard(async () => {
    const drive = driveClient(), [f, c] = await Promise.all([fileAt(drive, root, id), campaignAt(drive, root, campaignId)]);
    if (f.parent !== c.id) await drive.files.update({ fileId: id, addParents: c.id, removeParents: f.parent, fields: "id" });
    return { file: f.name, campaign: c.name };
  });
}

/** ลบวิดีโอ (ลงถังขยะ Drive กู้ได้ 30 วัน) · คนอัปลบได้เฉพาะของตัวเอง */
export async function removeFile(id: string, who: Uploader) {
  const root = await rootId();
  return guard(async () => {
    const drive = driveClient(), f = await fileAt(drive, root, id);
    if (!who.manage && f.by !== who.key) throw bad("ลบได้เฉพาะวิดีโอที่ตัวเองอัปโหลด", 403);
    await drive.files.update({ fileId: id, requestBody: { trashed: true } });
    return f.name;
  });
}