// Video to Live — ฟังก์ชันล้วน (เทสได้ · ใช้ทั้งฝั่งเซิร์ฟเวอร์และเบราว์เซอร์)
//   Drive: โฟลเดอร์หลัก (settings.v2l_drive_folder) > 2026 > 12 December > Mid Month > 2026-12-25_ชื่อ_IMG_1234.MOV
import { receiptFolderMonth } from "@/lib/receipt-name";
import type { Me } from "@/lib/types";

export const V2L_SQL = "ต้องรัน SQL 20261225000000_v2l ใน Supabase ก่อน";
/** วิดีโอที่ยังไม่ได้เลือกแคมเปญ (เจ้าของย้ายเข้าแคมเปญทีหลังได้) */
export const UNSORTED = "ยังไม่ระบุแคมเปญ";
export const V2L_MAX_BYTES = 5 * 1024 ** 3;
/** พื้นที่ใน Drive ที่ต้องเหลือไว้เสมอ (หลักฐานไลฟ์ / สำรองข้อมูล ใช้บัญชีเดียวกัน) */
export const V2L_KEEP_FREE = 10 * 1024 ** 3;
/** ส่งทีละท่อน (Google บังคับหารด้วย 256 KB ลงตัว) เน็ตหลุด = ส่งซ้ำแค่ท่อนที่ค้าง */
export const V2L_CHUNK = 16 * 1024 * 1024;

export type V2lFile = {
  id: string; name: string; size: number; at: string; by: string; url: string; thumb: string | null; seconds: number | null;
  /** ลบได้ (ของตัวเอง หรือเป็นคนจัดการ) */
  canDelete: boolean;
  /** เปิดใน Drive ได้ (คนจัดการ หรือโฟลเดอร์ถูกแชร์แล้ว · ยังไม่แชร์ = Admin เปิดไม่ได้ จึงไม่โชว์ปุ่ม) */
  canOpen: boolean;
};
/** id = "" คือกลุ่ม "ยังไม่ระบุแคมเปญ" ที่ยังไม่มีโฟลเดอร์ */
export type V2lCampaign = { id: string; name: string; note: string; url: string | null; unsorted: boolean; files: V2lFile[] };
export type V2lMonth = {
  ready: boolean; message: string | null; manage: boolean; month: string; url: string | null; campaigns: V2lCampaign[];
  /** พื้นที่ Drive ที่เหลือ (ไบต์ · เฉพาะคนจัดการ) null = ไม่ทราบ / ไม่จำกัด */
  free: number | null;
};

/** view = เห็นเมนู + อัปโหลด + ลบของตัวเอง · manage = เพิ่ม / แก้แคมเปญ ย้าย และลบได้ทุกไฟล์ (Owner ที่จัดการ Mc หรือ Admin ได้) */
export function v2lAccess(me: Pick<Me, "owner" | "v2l"> | null) {
  const manage = !!me?.owner && (me.owner.mc || me.owner.admin);
  return { view: manage || me?.v2l === true, manage };
}

const EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const v2lMonthFolder = (month: string) => `${month.slice(5)} ${EN[Number(month.slice(5)) - 1]}`;
/** โฟลเดอร์ของเดือนนี้ (ชื่อแบบของเว็บก่อน แล้วค่อยอ่านจากชื่อที่ทีมตั้งเอง เช่น "12 Dec") */
export const findMonthFolder = <T extends { name: string }>(folders: T[], month: string): T | null =>
  folders.find((f) => f.name.trim() === v2lMonthFolder(month)) ?? folders.find((f) => receiptFolderMonth(month.slice(0, 4), f.name.trim()) === month) ?? null;

/** เดือนที่ใช้ได้: "YYYY-MM" ปี 2026 ถึงปีหน้า */
export function isV2lMonth(v: unknown, thisYear = new Date().getUTCFullYear()): v is string {
  const m = typeof v === "string" ? v.match(/^(\d{4})-(0[1-9]|1[0-2])$/) : null;
  return !!m && Number(m[1]) >= 2026 && Number(m[1]) <= thisYear + 1;
}

const tidy = (s: unknown, max: number) => String(s ?? "").normalize("NFC").replace(/[\\/:*?"<>|\p{C}]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, max).trim();
export const cleanCampaignName = (v: unknown) => tidy(v, 60);
export const cleanCampaignNote = (v: unknown) => String(v ?? "").normalize("NFC").replace(/\r\n?/g, "\n").trim().slice(0, 500);
export const sameName = (a: string, b: string) => a.normalize("NFC").trim().toLowerCase() === b.normalize("NFC").trim().toLowerCase();

const EXT: Record<string, string> = {
  mp4: "video/mp4", mov: "video/quicktime", m4v: "video/x-m4v", webm: "video/webm", mkv: "video/x-matroska", avi: "video/x-msvideo", "3gp": "video/3gpp",
};
export const V2L_ACCEPT = `video/*,${Object.keys(EXT).map((e) => `.${e}`).join(",")}`;
/** ชนิดวิดีโอจากนามสกุล (มือถือบางเครื่องไม่บอกชนิดไฟล์) ไม่ใช่วิดีโอ = null */
export function videoMime(name: string, type = ""): string | null {
  const ext = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? "";
  return EXT[ext] ?? (/^video\/[\w.+-]+$/.test(type) && !ext ? type : null);
}

/** "2026-12-25_ชื่อคนอัป_ชื่อไฟล์เดิม.mov" (เห็นใน Drive ว่าใครอัปวันไหน) */
export function v2lFileName(date: string, who: string, original: string) {
  const ext = original.match(/\.([a-z0-9]{2,5})$/i)?.[0] ?? "";
  return `${date}_${tidy(who, 30)}_${tidy(ext ? original.slice(0, -ext.length) : original, 100) || "video"}${ext}`;
}

/** ชื่อแคมเปญที่ใช้บ่อย ตัดที่มีแล้ว */
export function campaignIdeas(month: string, have: string[]) {
  const m = Number(month.slice(5));
  return [`${m}.${m}`, "Mid Month", "Pay Day"].filter((n) => !have.some((h) => sameName(h, n)));
}

/** Google รับถึงไบต์ไหนแล้ว จากหัว Range "bytes=0-262143" (ไม่มี = ยังไม่ได้รับเลย) */
export const receivedBytes = (range: string | null) => { const m = range?.match(/^bytes=0-(\d+)$/); return m ? Number(m[1]) + 1 : 0; };

export const sizeText = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(1)} GB` : b >= 1024 ** 2 ? `${Math.round(b / 1024 ** 2)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
export const clipText = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;