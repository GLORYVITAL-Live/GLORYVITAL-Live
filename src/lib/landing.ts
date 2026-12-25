// Mc เปิดเว็บมาเจอหน้าเฟรมไลฟ์/แต่งตัวก่อน (ผู้ใช้ขอ 2026-12-25)
//   นับ "เปิดเว็บ" = เปิดแท็บ / แอปใหม่ หรือแท็บเดิมที่เปิดค้างข้ามวัน · รีเฟรชระหว่างใช้ (รวมที่เว็บรีเฟรชเองตอนอัปเดต) = อยู่หน้าเดิม
//   กดจากแจ้งเตือน (/?go=...) = ไปหน้าของแจ้งเตือนนั้นตามเดิม

type Store = Pick<Storage, "getItem" | "setItem">;
export const landedKey = (email: string) => `glory_landed:${email.toLowerCase()}`;

function session(): Store | null {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage;
  } catch {
    return null;
  }
}

/** ต้องพาไปหน้าเฟรมไลฟ์ไหม (จำว่าเปิดแล้ววันนี้ในแท็บนี้) · จำไม่ได้ (ปิดที่เก็บข้อมูล) = ไม่พาไป ไม่งั้นรีเฟรชแล้วเด้งทุกครั้ง */
export function landOnFrames(email: string, today: string, search: string, store: Store | null = session()): boolean {
  if (!store) return false;
  try {
    if (store.getItem(landedKey(email)) === today) return false;
    store.setItem(landedKey(email), today);
  } catch {
    return false;
  }
  return !new URLSearchParams(search).has("go");
}
