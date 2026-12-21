// เว็บขึ้นเวอร์ชันใหม่ระหว่างที่มีคนเปิดหน้าค้างไว้ (ผู้ใช้ขอ 2026-12-21 · ข้อ C "โหลดหน้าใหม่เองเมื่อเว็บอัปเดต")
//   ไฟล์ JS / CSS ของเวอร์ชันเดิมถูกลบ (404) → กดเมนู / ส่งออกแล้วโหลดไฟล์ไม่ได้ (Turbopack โยน ChunkLoadError "Failed to load chunk ...")
//   → รีเฟรชหน้าเองครั้งเดียวให้ได้ไฟล์ของเวอร์ชันใหม่ · หน้าที่เปิดอยู่จำไว้ในเครื่อง (ROLE_KEY) รีเฟรชแล้วกลับหน้าเดิม
//   ไม่เกิน 1 ครั้งต่อนาที: ไฟล์หายจริง / เข้าถึง sessionStorage ไม่ได้ = ไม่โหลดวน แสดงปุ่มให้กดเอง
//   ใช้ที่: error.tsx / global-error.tsx · toast error ของปุ่มส่งออก (shared.tsx) · error ที่ไม่มีใครจับ (AppProviders)

export const UPDATE_TITLE = "เว็บเพิ่งอัปเดตเป็นเวอร์ชันใหม่";
export const UPDATE_RELOADING = `${UPDATE_TITLE} กำลังโหลดหน้าใหม่…`;
export const UPDATE_PRESS = `${UPDATE_TITLE} กดรีเฟรชหน้าแล้วลองใหม่อีกครั้ง`;

const CHUNK_RE =
  /ChunkLoadError|Failed to load chunk|Loading (CSS )?chunk \S+ failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/** error จากการโหลดไฟล์ของเว็บไม่สำเร็จ (ส่วนใหญ่ = เว็บขึ้นเวอร์ชันใหม่ ไฟล์เดิมหายไป) · รับ Error หรือข้อความ */
export function isChunkError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === "string") return CHUNK_RE.test(err);
  const e = err as { name?: unknown; message?: unknown };
  return CHUNK_RE.test(`${String(e.name ?? "")} ${String(e.message ?? "")}`);
}

type Store = Pick<Storage, "getItem" | "setItem">;
const KEY = "glory_update_reload";
const GAP = 60_000;

function session(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** รีเฟรชหน้าเพื่อโหลดเวอร์ชันใหม่ (ไม่เกิน 1 ครั้งต่อนาทีต่อแท็บ) · true = กำลังรีเฟรช · false = เพิ่งรีเฟรชไป / จำไม่ได้ ให้ผู้ใช้กดเอง */
export function reloadForUpdate(store: Store | null = session(), reload: () => void = () => location.reload(), now = Date.now()): boolean {
  if (!store) return false;
  try {
    if (now - (Number(store.getItem(KEY)) || 0) < GAP) return false;
    store.setItem(KEY, String(now));
  } catch {
    return false;
  }
  reload();
  return true;
}
