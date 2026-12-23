import "server-only";
import { after } from "next/server";
import { SITE } from "@/lib/site";
import webpush from "web-push";
import { missingCalendarCounts } from "@/lib/calendar";
import { bookingRange, getSettings, proofsBySlot, windowAlerts, type BookSide, type Settings } from "@/lib/data";
import { gmvCoverage } from "@/lib/gmv";
import { dataHealth } from "@/lib/health";
import { fmtDayShort, parseKey } from "@/lib/format";
import { DOCS_PLACE, MINE_PLACE, shopeeCrew, tiktokOnly, withLiveTeam } from "@/lib/live-team";
import { isShopeePlatform, isTrendPlatform, platformLabel } from "@/lib/platform";
import { createBatcher } from "@/lib/room-sheet-soon";
import { changeNote, dayChanges, type DaySlot, type Touched } from "@/lib/slot-diff";
import { groupOfPlatform, groupOfTab, inGroup, slotGroupOf, type SlotGroup } from "@/lib/slot-scope";
import { createAdminClient } from "@/lib/supabase/server";
import { addDays, fmtDay, rangeText, type BookRange } from "@/lib/window";

/**
 * แจ้งเตือนในเว็บ (กระดิ่ง) + เด้งเข้ามือถือ (Web Push) — SQL 20261028000000_notifications
 *   ทุกเรื่องบันทึกลงกระดิ่งของผู้รับ (ผูกกับอีเมลที่ login) แล้วเด้งไปทุกเครื่องที่คนนั้นกดเปิดแจ้งเตือนไว้
 *   เด้งต้องมี VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY (ไม่มี = มีแค่กระดิ่ง) · ยังไม่ได้รัน SQL = ข้ามเงียบๆ
 *   ทุกฟังก์ชันไม่ throw: ส่งไม่ได้ไม่กระทบงานหลัก (จอง / ยกเลิก / แก้ slot)
 *
 * เรื่องที่แจ้ง
 *   booked     มีคนจองคิว / รับคิว                → Owner ที่จัดการฝั่งนั้น
 *   cancelled  Mc / Admin เสริมกดยกเลิกคิว         → Owner ฝั่งนั้น + คู่ไลฟ์ของ slot นั้น
 *   slot_open  slot ว่างเพราะมีคนยกเลิก / เจ้าของสร้าง slot ใหม่ / เปิดช่วงจอง
 *                                                  → Mc (ที่จองวันนั้นได้) / Admin เสริม ตามทีมไลฟ์
 *                                                    (คิว TikTok = ไม่รวมทีม Shopee อย่างเดียว · คิว Shopee = ทีม Shopee + TikTok + Shopee)
 *   changed    Owner เปลี่ยนคน / แคนคิว / ย้ายวัน-เวลา (เว็บ / ชีต) → คนที่คิวเปลี่ยน บอกก่อน-หลังทั้งวัน
 *                                                  "เพิ่มจาก 1 slot เป็น 2 slot" (รวบการแก้ที่ติดๆ กัน ~1 นาที)
 *   reminder   คืนก่อนวันไลฟ์ (20:00) + ก่อนเริ่ม ~1 ชม. → เจ้าของคิว (cron ทุก 15 นาที)
 *   open_soon  slot ยังว่างใน 48 ชม. (เช้า)           → Owner ฝั่งนั้น
 *   proof      หลังไลฟ์ ~2 ชม. ยังไม่แนบหลักฐาน / GMV → Admin ของ slot · ค้างเกิน 24 ชม. (10:00) → Admin + Owner
 *   calendar   คิวยังไม่ขึ้นปฏิทิน (จันทร์ / พฤหัส 10:00) → คนนั้น พร้อมลิงก์วิธีแชร์
 *   open_soon  [ด่วน] slot ว่างเหลือไม่ถึง 6 ชม. ก่อนไลฟ์ → Owner ฝั่งนั้น (ทุก 15 นาที)
 *   data       ข้อมูลผิด (คนซ้อน slot / คนเดียวกัน 2 slot เวลาทับ / แถวซ้ำ / ขาดแถวคู่) → Owner (ทันที ไม่แจ้งซ้ำเรื่องเดิม)
 *   window     ช่วงเปิดจองหมดภายใน 2 วัน / หมดแล้ว (วันละครั้ง ตั้งแต่ 10:00) → Owner ฝั่งนั้น
 *   weekly     อาทิตย์ 18:00 สรุปคิวสัปดาห์หน้า → ทุกคนที่มีคิว
 *   tawi       ใบ 50 ทวิ พร้อมดาวน์โหลด (ไฟล์ได้เจ้าของครั้งแรก — src/lib/tawi.ts) → เจ้าของไฟล์
 *              เจ้าตัวกรอกชื่อยืนยันตัวตนไม่ตรง (วันละครั้งต่อคน) → Owner ที่ดูเอกสารทำเบิกได้
 *   receipt    Owner ตีกลับเอกสารยืนยันการรับเงิน (src/lib/receipts-db.ts) → เจ้าตัว ให้ส่งใหม่
 *   quota      Owner เปิดใช้สิทธิ์จองตามแร็งค์ (src/lib/mc-quota-db.ts) → Mc ที่ถูกจำกัด บอกสิทธิ์ + แร็งค์ของตัวเอง
 *   loan       ขอยืมอุปกรณ์ (src/lib/loans-db.ts): คำขอใหม่ / ผู้ยืมยกเลิก → คนที่อนุมัติได้ · อนุมัติ / ไม่อนุมัติ → ผู้ยืม
 *              ใกล้ถึง / เลยกำหนดคืน (cron) → ผู้ยืม (+ คนที่อนุมัติได้ ถ้าเลยกำหนด)
 *   work       Mc / Admin ประจำผิดเกณฑ์ทำงาน (เกินชั่วโมง / วันหยุดไม่ติดกัน / ชั่วโมงไม่ครบเป้า — src/lib/work-rules-db.ts)
 *              → Owner ฝั่งนั้น (ชั่วโมงละครั้ง 09:00–21:00 · เรื่องเดิมข้อความเดิมไม่แจ้งซ้ำ · หลายเรื่องเด้งข้อความเดียว)
 *   swap       ขอให้คนอื่นไลฟ์แทน (src/lib/swaps-db.ts) → Mc ทีมเดียวกัน / Owner ฝั่ง Mc / คนขอ + คนรับ (notifySwap)
 *   brief      แก้ข้อความ / เพิ่มรูปบรีฟการแต่งตัวของช่วงวัน (src/lib/live-frames.ts) → Mc / Admin ที่มีคิวยังไม่จบในช่วงนั้น
 */

export type NoteKind = "booked" | "cancelled" | "slot_open" | "changed" | "reminder" | "open_soon" | "proof" | "calendar" | "data" | "weekly" | "window" | "tawi" | "receipt" | "quota" | "loan" | "pay" | "training" | "work" | "brief" | "swap" | "test";
/** หน้าที่เปิดเมื่อกด (guide = หน้าวิธีแชร์ปฏิทิน /guide · borrow = หน้าขอยืมของทีมอื่น · me = หน้าแรกของ Mc / Admin) */
export type NotePage = "home" | "me" | "owner" | "mc" | "admin" | "proof" | "guide" | "equipment" | "borrow" | "stats" | "trend" | "frames" | "claim";
export type Note = { kind: NoteKind; title: string; body: string; page?: NotePage | null; dedupe?: string };
type Side = "mc" | "admin";
type Table = "mc_slots" | "admin_slots";

/** ยกเลิกก่อนไลฟ์ไม่ถึงกี่ชั่วโมง = [ด่วน] */
const URGENT_HOURS = 48;
/** เตือนก่อนเริ่มไลฟ์ภายในกี่นาที (cron ทุก 15 นาที + GitHub อาจช้า จึงเผื่อ) */
const SOON_MIN = 70;
/** เตือนคืนก่อนวันไลฟ์ ตั้งแต่กี่โมง (เวลาไทย) */
const EVENING_HOUR = 20;

const sideOf = (t: Table): Side => (t === "mc_slots" ? "mc" : "admin");
const tableOf = (s: Side): Table => (s === "mc" ? "mc_slots" : "admin_slots");
const personCol = (s: Side) => (s === "mc" ? "mc_id" : "admin_id");
const hm = (t: string) => String(t).slice(0, 5);
/** วันที่ (เวลาไทย) ของเวลานี้ */
const bkkDay = (t: number) => new Date(t + 7 * 3600_000).toISOString().slice(0, 10);
const cleanEmails = (emails: (string | null | undefined)[]) =>
  [...new Set(emails.filter((e): e is string => !!e?.trim()).map((e) => e.trim().toLowerCase()))];
/** ป้ายฝั่งในหัวข้อแจ้งเตือน (แยกให้เห็นบนหน้าจอล็อกว่าเป็น slot ของ Mc / Mc Shopee / Admin) */
const roleLabel = (side: BookSide) => (side === "mc" ? "Mc" : side === "shopee" ? "Mc Shopee" : "Admin");
/** ฝั่งของกฎการจองของ slot นี้ (slot Mc ของแท็บ MC Shopee = shopee) */
const bookSideOf = (side: Side, s: { sheet_tab?: string | null }): BookSide => (side === "admin" ? "admin" : s.sheet_tab === "shopee" ? "shopee" : "mc");
const who = (side: Side, name: string) => (side === "mc" ? `Mc ${name.replace(/^mc\s*/i, "")}` : name);

// ---------- ส่ง ----------

/** ส่งเรื่องเดียวกันให้หลายคน คืนจำนวนที่บันทึกใหม่ (ซ้ำ dedupe = ไม่นับ) */
export function notify(emails: (string | null | undefined)[], note: Note) {
  return notifyMany(cleanEmails(emails).map((email) => ({ ...note, email })));
}

/** อีเมลที่ดูเอกสารอย่างเดียว (ทุกบทบาท Mc / Admin เป็น 'none') — ข้อความที่บอกให้ไป "ตารางของฉัน" ต้องเปลี่ยนเป็นหน้า "เอกสารของฉัน" */
async function docsOnlyEmails() {
  const { data } = await createAdminClient().from("staff").select("email, live_platform").in("role", ["mc", "admin"]).not("email", "is", null)
    .eq("live_platform", "none");
  return new Set((data ?? []).map((s) => String(s.email).trim().toLowerCase()));
}

/**
 * ส่งหลายเรื่อง (คนละคน / คนละข้อความ)
 *   group = หัวข้อรวม: หลายเรื่องถึงคนเดียวกันในรอบนี้ เด้งเข้ามือถือข้อความเดียว (ในกระดิ่งยังแยกเรื่องละแถว)
 */
export async function notifyMany(items: (Note & { email: string })[], opts: { group?: string } = {}) {
  if (!items.length) return 0;
  try {
    if (items.some((n) => n.body.includes(MINE_PLACE))) {
      const only = await docsOnlyEmails();
      if (only.size) items = items.map((n) => (only.has(n.email.trim().toLowerCase()) ? { ...n, body: n.body.replace(MINE_PLACE, DOCS_PLACE) } : n));
    }
    const rows = items.map((n) => ({
      email: n.email.trim().toLowerCase(), kind: n.kind, title: n.title.slice(0, 200), body: n.body.slice(0, 1000),
      page: n.page ?? null, dedupe_key: n.dedupe ?? null,
    }));
    // dedupe ซ้ำ = ข้าม (คืนเฉพาะแถวที่เพิ่มจริง)
    const { data, error } = await createAdminClient().from("notifications")
      .upsert(rows, { onConflict: "email,dedupe_key", ignoreDuplicates: true })
      .select("id, email, title, body, page");
    if (error) {
      if (!/notifications/.test(error.message)) console.error("บันทึกแจ้งเตือนไม่สำเร็จ:", error.message);
      return 0;
    }
    const added = (data ?? []) as Pushed[];
    await pushTo(opts.group ? groupPush(added, opts.group) : added);
    return data?.length ?? 0;
  } catch (err) {
    console.error("แจ้งเตือนไม่สำเร็จ:", err);
    return 0;
  }
}

type Pushed = { id: number; email: string; title: string; body: string; page: string | null };

/** หลายเรื่องถึงคนเดียวกัน = เด้งข้อความเดียว (หัวข้อ "<title>: N เรื่อง" + หัวข้อของแต่ละเรื่อง 5 เรื่องแรก) */
function groupPush(rows: Pushed[], title: string): Pushed[] {
  const by = new Map<string, Pushed[]>();
  for (const r of rows) by.set(r.email, [...(by.get(r.email) ?? []), r]);
  return [...by.values()].map((list) => (list.length === 1 ? list[0] : {
    id: list[0].id, email: list[0].email, page: list[0].page, title: `${title}: ${list.length} เรื่อง`,
    body: list.slice(0, 5).map((r) => r.title).join("\n") + (list.length > 5 ? `\nและอีก ${list.length - 5} เรื่อง` : ""),
  }));
}
/**
 * ผลเด้งเข้าเครื่อง: total = จำนวนครั้งที่ส่ง (เรื่อง x เครื่อง) · removed = เครื่องเลิกใช้ / เปิดจากเว็บเก่า (ลบทิ้งแล้ว ไม่ใช่ปัญหา)
 *   failed = เด้งไม่ได้เพราะอะไร · skipped = เด้งไม่ได้ทั้งหมดเพราะอะไร
 */
export type PushResult = { total: number; sent: number; removed: number; failed: { device: string; reason: string }[]; skipped?: string };
let vapidReady: boolean | null = null;
let vapidError = "";
/** ตั้งกุญแจแจ้งเตือนครั้งแรกที่ใช้ · ไม่มีกุญแจ / กุญแจผิดรูปแบบ = เด้งไม่ได้ (vapidError บอกสาเหตุ) */
function vapid() {
  if (vapidReady === null) {
    const pub = process.env.VAPID_PUBLIC_KEY?.trim(), priv = process.env.VAPID_PRIVATE_KEY?.trim();
    if (!pub || !priv) {
      vapidReady = false;
      vapidError = `ยังไม่ได้ตั้ง ${!pub ? "VAPID_PUBLIC_KEY" : "VAPID_PRIVATE_KEY"} ในเซิร์ฟเวอร์`;
    } else {
      try {
        webpush.setVapidDetails(SITE, pub, priv);
        vapidReady = true;
      } catch (err) {
        vapidReady = false;
        vapidError = `กุญแจแจ้งเตือนไม่ถูกต้อง: ${(err as Error).message}`;
        console.error("ตั้งกุญแจแจ้งเตือนไม่สำเร็จ:", vapidError);
      }
    }
  }
  return vapidReady;
}
/** ชื่อเครื่องจากที่อยู่บริการแจ้งเตือน (บอกผู้ใช้ว่าเครื่องไหนเด้งไม่ได้) */
const deviceOf = (endpoint: string) => {
  const host = (() => { try { return new URL(endpoint).host; } catch { return ""; } })();
  return /apple.com$/.test(host) ? "iPhone / Mac (Safari)" : /googleapis.com$/.test(host) ? "Chrome / Android" : /mozilla/.test(host) ? "Firefox" : host || "เครื่องไม่ทราบชนิด";
};

/**
 * เครื่องที่สมัครไว้กับกุญแจแจ้งเตือนชุดเก่า (เปลี่ยนกุญแจตอนย้ายเว็บไป Render ต.ค. 2026) ส่งไม่ได้อีกแล้ว
 *   Apple: 400 {"reason":"VapidPkHashMismatch"} · Google (FCM): 403 "...do not correspond to the credentials used to create the subscriptions"
 */
const KEY_MISMATCH = /VapidPkHashMismatch|do not correspond to the credentials/i;
/** เครื่องที่สมัครก่อนเวลานี้ = สมัครกับกุญแจชุดเก่าแน่นอน (ลบได้) · สมัครหลังจากนี้แต่กุญแจไม่ตรง = กุญแจในเซิร์ฟเวอร์ตั้งผิด (ไม่ลบ แจ้งสาเหตุ) */
const KEYS_SINCE = "2026-10-30T08:00:00Z";

/** เด้งเข้าทุกเครื่องที่ผู้รับเปิดแจ้งเตือนไว้ · เครื่องที่เลิกใช้แล้ว (404 / 410) / สมัครไว้กับกุญแจชุดเก่า ลบทิ้ง */
async function pushTo(rows: Pushed[]): Promise<PushResult> {
  const result: PushResult = { total: 0, sent: 0, removed: 0, failed: [] };
  if (!rows.length) return result;
  if (!vapid()) return { ...result, skipped: vapidError };
  const db = createAdminClient();
  const { data: subs } = await db.from("push_subscriptions").select("id, email, endpoint, p256dh, auth, created_at")
    .in("email", [...new Set(rows.map((r) => r.email))]);
  if (!subs?.length) return result;
  const gone = new Set<number>(), sent = new Set<number>();
  await Promise.all(rows.flatMap((n) => subs.filter((s) => s.email === n.email).map(async (s) => {
    try {
      await webpush.sendNotification(
        { endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
        // urgent = [ด่วน] / ใกล้ไลฟ์ → สั่นยาว + ค้างบนจอจนกว่าจะกดปิด (public/sw.js)
        JSON.stringify({
          title: n.title, body: n.body, url: n.page === "guide" ? "/guide" : n.page ? `/?go=${n.page}` : "/", tag: `n${n.id}`,
          urgent: n.title.startsWith("[ด่วน]") || n.title.startsWith("อีก "),
        }),
        { TTL: 6 * 3600, urgency: "high" },
      );
      sent.add(s.id);
      result.sent++;
    } catch (err) {
      const { statusCode: code, body } = err as { statusCode?: number; body?: unknown };
      const mismatch = KEY_MISMATCH.test(String(body ?? ""));
      const old = mismatch && String(s.created_at ?? "") < KEYS_SINCE;
      // เครื่องเลิกใช้ / เปิดจากเว็บเก่า = ลบทิ้ง (นับแยก ไม่ใช่ข้อผิดพลาด)
      if (code === 404 || code === 410 || old) {
        gone.add(s.id);
        result.removed++;
        return;
      }
      console.warn("ส่งแจ้งเตือนเข้าเครื่องไม่สำเร็จ:", code ?? "", (err as Error)?.message, String(body ?? "").slice(0, 200));
      result.failed.push({
        device: deviceOf(s.endpoint),
        reason: mismatch ? "กุญแจแจ้งเตือนในเซิร์ฟเวอร์ไม่ตรงกับที่เครื่องสมัครไว้ (ตรวจ VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY)"
          : `${code ?? ""} ${String(body ?? "").trim() || (err as Error)?.message || ""}`.trim().slice(0, 160),
      });
    } finally {
      result.total++;
    }
  })));
  if (gone.size) await db.from("push_subscriptions").delete().in("id", [...gone]);
  if (sent.size) await db.from("push_subscriptions").update({ last_ok_at: new Date().toISOString() }).in("id", [...sent]);
  return result;
}

/** ทดสอบแจ้งเตือน: บันทึกเข้ากระดิ่ง + เด้งเข้าทุกเครื่องของคนนี้ แล้วบอกผลรายเครื่อง */
export async function sendTestNotification(email: string): Promise<PushResult> {
  const { data, error } = await createAdminClient().from("notifications")
    .insert({ email: email.trim().toLowerCase(), kind: "test", title: "ทดสอบแจ้งเตือน GLORY VITAL", body: "ถ้าเห็นข้อความนี้ แปลว่าเครื่องนี้รับแจ้งเตือนได้แล้ว" })
    .select("id, email, title, body, page");
  if (error) throw new Error(error.message);
  return pushTo((data ?? []) as Pushed[]);
}

// ---------- ผู้รับ / ข้อมูล slot ----------

type OwnerRow = { email: string; mc: boolean; admin: boolean; platform: SlotGroup | null };

/**
 * Owner ที่มีอีเมล + ฝั่งที่จัดการได้ (ค่าว่าง = จัดการได้ ตาม src/lib/auth.ts) + แพลตฟอร์มที่ดูแล (staff.owner_platform)
 *   ดูแลเฉพาะ Shopee = ไม่มีฝั่ง Admin (คิว Admin มีแต่ TikTok) · ยังไม่ได้รัน SQL 20261209000000_platform_split = ทุกคนดูแลทั้งหมด
 */
async function ownerRows(): Promise<OwnerRow[]> {
  type Row = { email: string | null; can_manage_mc: boolean | null; can_manage_admin: boolean | null; owner_platform?: string | null };
  const db = createAdminClient();
  const q = (cols: string) => db.from("staff").select(cols).eq("role", "owner").not("email", "is", null).overrideTypes<Row[], { merge: false }>();
  let res = await q("email, can_manage_mc, can_manage_admin, owner_platform");
  if (res.error && /owner_platform/.test(res.error.message)) res = await q("email, can_manage_mc, can_manage_admin");
  return (res.data ?? []).flatMap((r) => {
    const [email] = cleanEmails([r.email]);
    if (!email) return [];
    const platform = slotGroupOf(r.owner_platform);
    return [{ email, mc: r.can_manage_mc !== false, admin: r.can_manage_admin !== false && platform !== "shopee", platform }];
  });
}

/** อีเมล Owner ที่จัดการฝั่งนี้ได้ · group = เฉพาะคนที่ดูแลกลุ่มคิวนั้น (ไม่ระบุ = ไม่ดูแพลตฟอร์ม) */
const pickOwners = (rows: OwnerRow[], side: Side, group?: SlotGroup | null) =>
  rows.filter((r) => r[side] && (!group || inGroup(r.platform, group))).map((r) => r.email);

/** Owner ที่จัดการฝั่งนี้ได้ และมีอีเมล · group = คิว TikTok / Shopee (Owner ที่ดูแลอีกแพลตฟอร์มไม่ได้รับ) */
export async function ownerEmails(side: Side, group?: SlotGroup | null) {
  return pickOwners(await ownerRows(), side, group);
}

/** กลุ่มคิวของ slot (Admin = TikTok เสมอ · Mc ตามแท็บ) */
const groupOfSlot = (side: Side, s: Pick<Slot, "sheet_tab"> | undefined): SlotGroup => (side === "admin" ? "tiktok" : groupOfTab(s?.sheet_tab));

/** อีเมลของคนตาม id (ไม่มีอีเมล = ไม่อยู่ใน map) */
async function emailsOf(ids: (number | null | undefined)[]) {
  const want = [...new Set(ids.filter((x): x is number => !!x))];
  if (!want.length) return new Map<number, string>();
  const { data } = await createAdminClient().from("staff").select("id, email").in("id", want);
  return new Map((data ?? []).filter((s) => s.email).map((s) => [s.id as number, String(s.email).trim().toLowerCase()]));
}

type Slot = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
  is_cancelled: boolean; confirmed: boolean | null; person: number | null;
  /** เฉพาะ slot Mc: แท็บ (mc = Deal Mc / shopee = MC Shopee) */
  sheet_tab?: string | null;
};
/** ข้อมูล slot ที่ส่งให้ notifySlotChanges เอง (เช่น slot ที่กำลังจะถูกลบ) */
export type NotifySlot = Slot;
/** คอลัมน์ของ slot ฝั่งนั้น (ฝั่ง Mc มีแท็บของ slot ด้วย) */
const slotCols = (side: Side) =>
  `id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed, person:${personCol(side)}${side === "mc" ? ", sheet_tab" : ""}`;
async function slotsOf(side: Side, ids: number[]) {
  if (!ids.length) return [] as Slot[];
  const { data } = await createAdminClient().from(tableOf(side))
    .select(slotCols(side))
    .in("id", ids).order("starts_at").overrideTypes<Slot[], { merge: false }>();
  return data ?? [];
}

/** "ศ. 17 ต.ค. 09:30–11:30 GLORY VITAL" */
export const slotText = (s: Pick<Slot, "live_date" | "start_time" | "end_time" | "platform">) =>
  `${fmtDayShort.format(parseKey(String(s.live_date)))} ${hm(s.start_time)}–${hm(s.end_time)} ${platformLabel(s.platform)}`;
/** รายการ slot หลายบรรทัด (เกิน 6 = "และอีก N slot") */
const listText = (slots: Slot[]) =>
  slots.slice(0, 6).map(slotText).join("\n") + (slots.length > 6 ? `\nและอีก ${slots.length - 6} slot` : "");

function leadText(ms: number) {
  const h = Math.max(0, Math.floor(ms / 3600_000));
  return h >= 24 ? `${Math.floor(h / 24)} วัน${h % 24 ? ` ${h % 24} ชม.` : ""}` : h ? `${h} ชม.` : `${Math.max(1, Math.round(ms / 60_000))} นาที`;
}

// ---------- เรื่องที่แจ้ง ----------

/** มีคนจองคิว (Mc) / รับคิว (Admin เสริม) ผ่านเว็บ → Owner ฝั่งนั้น */
export async function notifyBooked(side: Side, name: string, actorEmail: string, slotIds: number[]) {
  try {
    const slots = await slotsOf(side, slotIds);
    if (!slots.length) return 0;
    const to = (await ownerEmails(side, groupOfSlot(side, slots[0]))).filter((e) => e !== actorEmail.toLowerCase());
    return notify(to, {
      kind: "booked", page: "home",
      title: `${who(side, name)} ${side === "mc" ? "จองคิว" : "รับคิว Admin"} ${slots.length} slot`,
      body: listText(slots),
    });
  } catch (err) {
    console.error("แจ้งเตือนจองคิวไม่สำเร็จ:", err);
    return 0;
  }
}

/**
 * Mc / Admin เสริมกดยกเลิกคิวผ่านเว็บ (slot ว่างแล้ว)
 *   → Owner ฝั่งนั้น + คู่ไลฟ์ของ slot นั้น + คนอื่นที่จองแทนได้ (slot ยังไม่เริ่ม)
 */
export async function notifyCancelled(side: Side, name: string, actorEmail: string, actorId: number, slotId: number, at = new Date()) {
  try {
    const [s] = await slotsOf(side, [slotId]);
    if (!s) return 0;
    const db = createAdminClient();
    const actor = actorEmail.toLowerCase();
    const before = Date.parse(s.starts_at) - at.getTime();
    const urgent = before < URGENT_HOURS * 3600_000 ? "[ด่วน] " : "";
    const text = slotText(s);
    const items: (Note & { email: string })[] = [];

    for (const email of await ownerEmails(side, groupOfSlot(side, s))) {
      if (email !== actor) items.push({ email, kind: "cancelled", page: "home", title: `${urgent}${who(side, name)} ยกเลิกคิว`, body: `${text}\nก่อนไลฟ์ ${leadText(before)} · slot กลับไปว่างแล้ว` });
    }

    // คู่ไลฟ์ (อีกฝั่ง เวลา + แพลตฟอร์มเดียวกัน ยังไม่ยกเลิก)
    const other: Side = side === "mc" ? "admin" : "mc";
    const { data: pairs } = await db.from(tableOf(other)).select(`person:${personCol(other)}, is_cancelled`)
      .eq("platform", s.platform).eq("starts_at", s.starts_at).eq("ends_at", s.ends_at)
      .not(personCol(other), "is", null).overrideTypes<{ person: number; is_cancelled: boolean }[], { merge: false }>();
    const pairIds = (pairs ?? []).filter((p) => !p.is_cancelled).map((p) => p.person);

    // คนอื่นที่จองแทนได้: Mc ที่ช่วงเปิดจองครอบวันนั้น / Admin เสริม (เฉพาะทีมไลฟ์ที่จองหน้านั้นได้)
    const bs = bookSideOf(side, s);
    let bookable: { id: number; email: string }[] = [];
    if (before > 0) {
      const [staff, settings] = await Promise.all([bookers(bs), getSettings()]);
      bookable = staff.filter((p) => p.id !== actorId && inRange(bookingRange(settings, bs, p.id), s.live_date));
    }

    const pairEmails = await emailsOf(pairIds);
    for (const id of pairIds) {
      const email = pairEmails.get(id);
      if (email && email !== actor) items.push({ email, kind: "cancelled", page: other, title: `${urgent}${who(side, name)} ยกเลิกคิวที่ไลฟ์คู่กับคุณ`, body: `${text}\nกำลังหาคนแทน` });
    }
    const already = new Set(items.map((x) => x.email));
    for (const p of bookable) {
      if (p.email !== actor && !already.has(p.email)) {
        items.push({ email: p.email, kind: "slot_open", page: side, title: `${urgent}มี slot ${roleLabel(bs)} ว่าง: ${text}`, body: `มีคนยกเลิกคิวนี้ ${side === "mc" ? "จองได้" : "รับคิวได้"}ทางเว็บ ใครกดก่อนได้ก่อน` });
      }
    }
    return notifyMany(items);
  } catch (err) {
    console.error("แจ้งเตือนยกเลิกคิวไม่สำเร็จ:", err);
    return 0;
  }
}

/**
 * ขอให้คนอื่นไลฟ์แทน (src/lib/swaps-db.ts · คิว Mc)
 *   request → Mc ทีมเดียวกันที่จองหน้านั้นได้ · claim → Owner ฝั่ง Mc (รออนุมัติ) + คนขอ · unclaim → คนขอ · cancel → คนที่รับไว้
 *   approve → คนขอ + คนรับ + Admin ของ slot · reject → คนขอ + คนรับ
 */
export async function notifySwap(event: "request" | "claim" | "unclaim" | "cancel" | "approve" | "reject", w: { slotId: number; from: number; to: number | null; note: string }) {
  try {
    const db = createAdminClient();
    const [[s], { data: staff }] = await Promise.all([
      slotsOf("mc", [w.slotId]), db.from("staff").select("id, name, email").in("id", [w.from, ...(w.to ? [w.to] : [])]),
    ]);
    if (!s) return 0;
    const person = (id: number | null) => {
      const p = (staff ?? []).find((x) => Number(x.id) === id);
      return { name: p ? who("mc", p.name) : "Mc", email: cleanEmails([p?.email])[0] };
    };
    const from = person(w.from), to = person(w.to), text = slotText(s);
    const items: (Note & { email: string })[] = [];
    const add = (email: string | undefined, title: string, body: string, page: NotePage = "me") => {
      if (email && !items.some((x) => x.email === email)) items.push({ email, kind: "swap", page, title, body });
    };
    if (event === "request") {
      const reason = w.note ? `\nเหตุผล: ${w.note}` : "";
      for (const p of await bookers(bookSideOf("mc", s))) if (p.id !== w.from) add(p.email, `มีคนขอให้ไลฟ์แทน: ${text}`, `${from.name} ขอให้คนอื่นไลฟ์แทน กดรับได้ที่หน้าแรก (Owner อนุมัติก่อนถึงได้คิว)${reason}`);
    } else if (event === "claim") {
      for (const email of await ownerEmails("mc", groupOfSlot("mc", s))) add(email, `รออนุมัติไลฟ์แทน: ${from.name} → ${to.name}`, `${text}\nอนุมัติได้ที่หน้าแรก`, "home");
      add(from.email, `${to.name} รับไลฟ์แทนคุณแล้ว รอ Owner อนุมัติ`, `${text}\nก่อนอนุมัติ คิวนี้ยังเป็นของคุณ`);
    } else if (event === "unclaim") {
      add(from.email, `${to.name} เลิกรับไลฟ์แทน`, `${text}\nคิวยังเป็นของคุณ กำลังรอคนอื่นกดรับ`);
    } else if (event === "cancel") {
      add(to.email, `${from.name} เลิกขอให้ไลฟ์แทนแล้ว`, `${text}\nคุณไม่ต้องไลฟ์คิวนี้`);
    } else if (event === "approve") {
      add(to.email, `คุณได้คิวแทน ${from.name} แล้ว`, `${text}\nOwner อนุมัติแล้ว คิวขึ้นในตารางของฉัน`);
      add(from.email, `อนุมัติแล้ว: ${to.name} ไลฟ์แทนคุณ`, `${text}\nคิวนี้ออกจากตารางของคุณแล้ว`);
      const { data: pairs } = await db.from("admin_slots").select("admin_id").eq("platform", s.platform).eq("starts_at", s.starts_at).eq("ends_at", s.ends_at)
        .eq("is_cancelled", false).not("admin_id", "is", null);
      for (const email of (await emailsOf((pairs ?? []).map((p) => Number(p.admin_id)))).values()) add(email, `เปลี่ยน Mc ที่ไลฟ์คู่กับคุณเป็น ${to.name}`, `${text}\nเดิม ${from.name}`, "admin");
    } else {
      add(from.email, "Owner ไม่อนุมัติให้ไลฟ์แทน", `${text}\nคิวนี้ยังเป็นของคุณ ไลฟ์ไม่ได้ให้ติดต่อทีมงาน`);
      add(to.email, `ไม่ต้องไลฟ์แทน ${from.name}`, `${text}\nOwner ไม่อนุมัติคำขอนี้`);
    }
    return notifyMany(items);
  } catch (err) {
    console.error("แจ้งเตือนไลฟ์แทนไม่สำเร็จ:", err);
    return 0;
  }
}

/**
 * การเปลี่ยน slot ที่ Owner ทำ (หน้าเว็บ / แก้ในชีต): คนก่อน → คนใหม่ / สถานะก่อน
 *   was = แพลตฟอร์ม / วัน / เวลาก่อนแก้ (ไม่ใส่ = วัน / เวลาไม่เปลี่ยน)
 */
export type SlotChange = { id: number; oldPerson: number | null; newPerson: number | null; oldCancelled: boolean; was?: Omit<DaySlot, "id"> };

type PendingPerson = { side: Side; person: number; email: string; touched: Touched };
/** คิวที่เปลี่ยนแล้วรอแจ้ง (globalThis: แต่ละ route อาจโหลดไฟล์นี้คนละชุด ต้องใช้ชุดเดียวกัน) */
function changeQueue() {
  const g = globalThis as { __glorySlotChanges?: { pending: Map<string, PendingPerson>; waiting: (() => void)[]; batcher: ReturnType<typeof createBatcher> } };
  if (!g.__glorySlotChanges) {
    const batcher = createBatcher(sendSlotChanges, undefined, undefined, undefined, "แจ้งเตือนเปลี่ยนคิว");
    g.__glorySlotChanges = { pending: new Map(), waiting: [], batcher };
    // deploy ใหม่ระหว่างรอ = ส่งที่ค้างอยู่ก่อนปิด (Next รอ after() ด้านล่างให้เสร็จก่อนปิดเซิร์ฟเวอร์)
    process.once("SIGTERM", () => { void batcher.flush(); });
  }
  return g.__glorySlotChanges;
}

/**
 * Owner เปลี่ยนคน / แคนคิว / ย้ายวัน-เวลา → คนที่คิวเปลี่ยน (เฉพาะ slot ที่ยังไม่เริ่ม · ไม่แจ้งคนที่แก้เอง)
 *   ข้อความเทียบทั้งวัน "เพิ่มจาก 1 slot เป็น 2 slot · เดิม … · ใหม่ …" (src/lib/slot-diff.ts · ผู้ใช้ขอ 2026-12-22)
 *   รวบการแก้ที่ติดๆ กัน: รอให้หยุดแก้ 1 นาที (อย่างช้า 3 นาที) แล้วส่งคนละข้อความเดียว · แก้แล้วแก้กลับ = ไม่แจ้ง
 * คืนจำนวนคนที่จดไว้ว่าจะแจ้ง
 */
export async function notifySlotChanges(table: Table, changes: SlotChange[], actorEmail = "", known?: NotifySlot[]) {
  try {
    if (!changes.length) return 0;
    const side = sideOf(table);
    // known = ข้อมูล slot ก่อนลบ (slot ที่ลบไปแล้วอ่านจากฐานข้อมูลไม่ได้)
    const [rows, emails] = await Promise.all([
      known ?? slotsOf(side, changes.map((c) => c.id)), emailsOf(changes.flatMap((c) => [c.oldPerson, c.newPerson])),
    ]);
    const slots = new Map(rows.map((s) => [s.id, s]));
    const q = changeQueue();
    const people = new Set<string>();
    const touch = (person: number | null, id: number, before: DaySlot | null) => {
      const email = person ? emails.get(person) : undefined;
      if (!person || !email || email === actorEmail.toLowerCase()) return;
      const key = `${side}:${person}`;
      const p = q.pending.get(key) ?? { side, person, email, touched: new Map() };
      // แก้ slot เดิมหลายครั้งในรอบเดียว = เทียบกับก่อนแก้ครั้งแรก
      if (!p.touched.has(id)) p.touched.set(id, before);
      q.pending.set(key, p);
      people.add(key);
    };
    for (const c of changes) {
      const s = slots.get(c.id);
      // ช่องยืนยันเป็น FALSE (ไม่นับเป็นคิวของเขาอยู่แล้ว) + คนเดิม = ไม่มีอะไรต้องบอก
      if (!s || (c.oldPerson === c.newPerson && s.confirmed === false)) continue;
      const { platform, live_date, start_time, end_time } = c.was ?? s;
      touch(c.oldPerson, c.id, c.oldCancelled ? null : { id: c.id, platform, live_date, start_time, end_time });
      if (c.newPerson !== c.oldPerson) touch(c.newPerson, c.id, null);
    }
    if (!people.size) return 0;
    q.batcher.queue();
    const sent = new Promise<void>((done) => { q.waiting.push(done); });
    try { after(() => sent); } catch { /* ไม่ได้เรียกจาก route = ไม่มีอะไรให้รอ */ }
    return people.size;
  } catch (err) {
    console.error("แจ้งเตือนเปลี่ยนคิวไม่สำเร็จ:", err);
    return 0;
  }
}

/** ส่งแจ้งเตือนคิวที่เปลี่ยนที่รวบไว้ (ตัวจับเวลาใน changeQueue เรียก) · อ่านคิวตอนนี้ไม่ได้ = เก็บไว้ลองใหม่ */
async function sendSlotChanges() {
  const q = changeQueue();
  const batch = [...q.pending.values()];
  q.pending.clear();
  const items: (Note & { email: string })[] = [];
  try {
    const at = Date.now();
    for (const side of ["mc", "admin"] as const) {
      const people = batch.filter((p) => p.side === side);
      if (!people.length) continue;
      const db = createAdminClient(), table = tableOf(side);
      // วันที่เกี่ยวข้อง = วันเดิม + วันปัจจุบันของ slot ที่ถูกแก้
      const ids = [...new Set(people.flatMap((p) => [...p.touched.keys()]))];
      const touchedNow: Slot[] = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data, error } = await db.from(table).select(slotCols(side)).in("id", ids.slice(i, i + 200)).overrideTypes<Slot[], { merge: false }>();
        if (error) throw new Error(error.message);
        touchedNow.push(...(data ?? []));
      }
      const cancelled = new Set(touchedNow.filter((s) => s.is_cancelled).map((s) => s.id));
      const dates = [...new Set([...touchedNow.map((s) => s.live_date), ...people.flatMap((p) => [...p.touched.values()].map((s) => s?.live_date))])]
        .filter((d): d is string => !!d).sort();
      const now: Slot[] = [];
      for (let i = 0; dates.length; i += 1000) {
        const { data, error } = await db.from(table).select(slotCols(side)).in(personCol(side), people.map((p) => p.person))
          .gte("live_date", dates[0]).lte("live_date", dates.at(-1)!).eq("is_cancelled", false)
          .order("id").range(i, i + 999).overrideTypes<Slot[], { merge: false }>();
        if (error) throw new Error(error.message);
        now.push(...(data ?? []));
        if (!data || data.length < 1000) break;
      }
      const active = now.filter((s) => s.confirmed !== false);
      for (const p of people) {
        const note = changeNote(roleLabel(side), dayChanges(p.touched, active.filter((s) => s.person === p.person), cancelled, at), at);
        if (note) items.push({ email: p.email, kind: "changed", page: side, ...note });
      }
    }
  } catch (err) {
    // ปล่อย after() ที่รออยู่ (กันเซิร์ฟเวอร์ปิดไม่ลงถ้าส่งไม่ได้) · รอบลองใหม่ทำต่อเองในเบื้องหลัง
    for (const done of q.waiting.splice(0)) done();
    for (const p of batch) {
      const key = `${p.side}:${p.person}`, later = q.pending.get(key);
      // แก้เพิ่มระหว่างนั้น = รวมกัน โดยยึดค่าก่อนแก้ครั้งแรก
      q.pending.set(key, later ? { ...later, touched: new Map([...later.touched, ...p.touched]) } : p);
    }
    throw err;
  }
  const waiting = q.waiting.splice(0);
  await notifyMany(items);
  for (const done of waiting) done();
  return true;
}

// ---------- slot ใหม่ / เปิดช่วงจอง ----------

const inRange = (r: BookRange, day: string) => !r.empty && day >= r.from && (r.to === null || day <= r.to);

/**
 * slot ว่างที่ยังไม่เริ่มของฝั่งนั้น (Admin = เฉพาะที่เปิดรับ Admin เสริม · Mc TikTok / Mc Shopee = ตามแท็บของ slot)
 *   ids = เฉพาะ slot เหล่านี้ / ไม่ใส่ = ทั้งหมดตั้งแต่วันนี้
 */
async function openFutureSlots(bs: BookSide, ids?: number[]) {
  const now = Date.now();
  const side: Side = bs === "admin" ? "admin" : "mc";
  const cols = `${slotCols(side)}${side === "admin" ? ", needs_extra_admin" : ""}`;
  let q = createAdminClient().from(tableOf(side)).select(cols)
    .is(personCol(side), null).eq("is_cancelled", false).gte("live_date", bkkDay(now));
  if (ids) q = q.in("id", ids.slice(0, 1000));
  const { data, error } = await q.order("starts_at").limit(3000).overrideTypes<(Slot & { needs_extra_admin?: boolean })[], { merge: false }>();
  if (error) throw error;
  return (data ?? []).filter((s) => Date.parse(s.starts_at) > now && bookSideOf(side, s) === bs && (side === "mc" || s.needs_extra_admin === true));
}

/** คนที่จองผ่านเว็บได้ของฝั่งนั้น (มีอีเมล · Admin = เฉพาะ Admin เสริม · ตามทีมไลฟ์: คิว TikTok / คิว Shopee) */
async function bookers(bs: BookSide) {
  type Row = { id: number; email: string; live_platform?: string | null };
  const role = bs === "admin" ? "admin" : "mc";
  const { data } = await withLiveTeam((extra) => {
    let q = createAdminClient().from("staff").select(`id, email${extra}`).eq("role", role).not("email", "is", null);
    if (role === "admin") q = q.eq("is_extra_admin", true);
    return q.overrideTypes<Row[], { merge: false }>();
  });
  return (bs === "shopee" ? shopeeCrew(data ?? []) : tiktokOnly(data ?? [])).map((p) => ({ id: p.id as number, email: String(p.email).trim().toLowerCase() }));
}

/**
 * เจ้าของสร้าง slot ว่างใหม่ (ปุ่มสร้าง slot / Plan Slot Live / พิมพ์แถวใหม่ในชีต / เปิดรับ Admin เสริม)
 *   → Mc ที่ช่วงเปิดจองครอบวันนั้น / Admin เสริม · คนละ 1 ข้อความ (สร้างทีละเยอะ = รวมเป็นข้อความเดียว)
 *   slot Mc แยกตามแท็บ: คิว TikTok → ทีม TikTok / คิว Shopee → ทีม Shopee (ทีม TikTok + Shopee ได้ทั้งสองเรื่อง)
 *   slot นอกช่วงเปิดจองของคนนั้น = ไม่แจ้ง (จะได้แจ้งตอนเปิดช่วงจอง ดู notifyWindowOpened)
 */
export async function notifyNewSlots(side: Side, slotIds: number[], actorEmail = "") {
  try {
    if (!slotIds.length) return 0;
    const sides: BookSide[] = side === "admin" ? ["admin"] : ["mc", "shopee"];
    const settings = await getSettings();
    const verb = side === "mc" ? "จอง" : "รับคิว";
    const items: (Note & { email: string })[] = [];
    for (const bs of sides) {
      const slots = await openFutureSlots(bs, slotIds);
      if (!slots.length) continue;
      for (const p of await bookers(bs)) {
        if (p.email === actorEmail.toLowerCase()) continue;
        const range = bookingRange(settings, bs, p.id);
        const mine = slots.filter((s) => inRange(range, s.live_date));
        if (mine.length) items.push({ email: p.email, kind: "slot_open", page: side, title: `มี slot ${roleLabel(bs)} ใหม่เปิดให้${verb} ${mine.length} slot`, body: listText(mine) });
      }
    }
    return notifyMany(items);
  } catch (err) {
    console.error("แจ้งเตือน slot ใหม่ไม่สำเร็จ:", err);
    return 0;
  }
}

/**
 * เจ้าของเปลี่ยนช่วงเปิดจอง / เดือนสุดท้ายที่เปิดจอง → คนที่ได้จองวันเพิ่ม และวันที่เพิ่มมามี slot ว่าง
 *   before / after = ค่าตั้งก่อน-หลังแก้ (เทียบช่วงของแต่ละคน รวมรายชื่อ "จองก่อน")
 */
export async function notifyWindowOpened(bs: BookSide, before: Settings, after: Settings, actorEmail = "") {
  try {
    const [people, slots] = await Promise.all([bookers(bs), openFutureSlots(bs)]);
    if (!slots.length) return 0;
    const page: Side = bs === "admin" ? "admin" : "mc";
    const verb = page === "mc" ? "จอง" : "รับคิว";
    const items: (Note & { email: string })[] = [];
    for (const p of people) {
      if (p.email === actorEmail.toLowerCase()) continue;
      const was = bookingRange(before, bs, p.id), now = bookingRange(after, bs, p.id);
      const mine = slots.filter((s) => inRange(now, s.live_date) && !inRange(was, s.live_date));
      if (!mine.length) continue;
      items.push({
        email: p.email, kind: "slot_open", page,
        title: `เปิดให้${verb}แล้ว: slot ${roleLabel(bs)} ว่าง ${mine.length} slot`,
        body: `ช่วงที่${verb}ได้: ${rangeText(now)}\n${listText(mine)}`,
      });
    }
    return notifyMany(items);
  } catch (err) {
    console.error("แจ้งเตือนเปิดช่วงจองไม่สำเร็จ:", err);
    return 0;
  }
}

/** slot ที่มีคน (ยังไม่ยกเลิก / ไม่ได้ปฏิเสธ) ในช่วงวันนี้ ของทั้งสองฝั่ง */
async function activeSlots(from: string, to: string) {
  const db = createAdminClient();
  const load = async (side: Side) => {
    const { data, error } = await db.from(tableOf(side))
      .select(`id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed, person:${personCol(side)}`)
      .gte("live_date", from).lte("live_date", to).not(personCol(side), "is", null).eq("is_cancelled", false)
      .order("starts_at").limit(2000).overrideTypes<Slot[], { merge: false }>();
    if (error) throw error;
    return (data ?? []).filter((s) => s.confirmed !== false).map((s) => ({ ...s, side }));
  };
  const [mc, admin] = await Promise.all([load("mc"), load("admin")]);
  return [...mc, ...admin];
}

/** คนที่มีคิวยังไม่จบในช่วงวันนี้ (Mc + Admin ที่มีอีเมล) 1 แถวต่อคิว — ใช้แจ้งบรีฟการแต่งตัว (src/lib/live-frames.ts) */
export async function queuesBetween(from: string, to: string, now = Date.now()) {
  const slots = (await activeSlots(from, to)).filter((s) => Date.parse(s.ends_at) > now);
  const emails = await emailsOf(slots.map((s) => s.person));
  return slots.flatMap((s) => {
    const email = emails.get(s.person!);
    return email ? [{ email, platform: s.platform, date: s.live_date }] : [];
  });
}

/**
 * เตือนก่อนไลฟ์ (cron ทุก 15 นาที) → เจ้าของคิว
 *   คืนก่อนวันไลฟ์: ตั้งแต่ 20:00 สรุปคิวพรุ่งนี้ทั้งหมด (คนละ 1 ข้อความ)
 *   ก่อนเริ่ม ~1 ชม.: ทีละ slot บอกคู่ไลฟ์ด้วย (slot ที่ต่อจากคิวก่อนหน้าของคนเดิมทันที = ไม่เตือน เพราะไลฟ์อยู่แล้ว)
 */
export async function sendPreLiveReminders(now = Date.now(), dryRun = false) {
  const today = bkkDay(now), tomorrow = addDays(today, 1);
  const slots = await activeSlots(addDays(today, -1), tomorrow);
  const emails = await emailsOf(slots.map((s) => s.person));
  const items: (Note & { email: string })[] = [];

  // คืนก่อนวันไลฟ์
  const bkkHour = new Date(now + 7 * 3600_000).getUTCHours();
  if (bkkHour >= EVENING_HOUR) {
    const per = new Map<string, typeof slots>();
    for (const s of slots) {
      const email = emails.get(s.person!);
      if (email && s.live_date === tomorrow) per.set(email, [...(per.get(email) ?? []), s]);
    }
    for (const [email, mine] of per) {
      mine.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
      items.push({
        email, kind: "reminder", page: mine[0].side, dedupe: `eve:${tomorrow}`,
        title: `พรุ่งนี้มีไลฟ์ ${mine.length} คิว`,
        body: mine.map((s) => `${hm(s.start_time)}–${hm(s.end_time)} ${platformLabel(s.platform)}${s.side === "admin" && mine.some((x) => x.side === "mc") ? " (Admin)" : ""}`).join("\n"),
      });
    }
  }

  // ก่อนเริ่ม ~1 ชม.
  const continues = new Set(slots.map((s) => `${s.side}|${s.person}|${Date.parse(s.ends_at)}`));
  const names = new Map<number, string>();
  const soon = slots.filter((s) => {
    const left = Date.parse(s.starts_at) - now;
    return left > 0 && left <= SOON_MIN * 60_000 && !continues.has(`${s.side}|${s.person}|${Date.parse(s.starts_at)}`);
  });
  if (soon.length) {
    const { data } = await createAdminClient().from("staff").select("id, name").in("id", [...new Set(slots.map((s) => s.person!))]);
    for (const p of data ?? []) names.set(p.id, p.name);
  }
  for (const s of soon) {
    const email = emails.get(s.person!);
    if (!email) continue;
    const pair = slots.find((x) => x.side !== s.side && x.platform === s.platform && x.starts_at === s.starts_at && x.ends_at === s.ends_at);
    const pairName = pair ? names.get(pair.person!) : null;
    const mins = Math.max(1, Math.round((Date.parse(s.starts_at) - now) / 60_000));
    items.push({
      email, kind: "reminder", page: s.side, dedupe: `soon:${s.side}:${s.id}`,
      title: `อีก ${mins} นาทีไลฟ์ ${hm(s.start_time)}–${hm(s.end_time)} ${platformLabel(s.platform)}`,
      // คิว Shopee ไม่มี Admin คู่ (ไม่ใช่ "ยังไม่มี")
      body: isShopeePlatform(s.platform) && s.side === "mc" ? "คิว Shopee · เตรียมเข้าไลฟ์ให้ตรงเวลา"
        : pairName ? `คู่ไลฟ์: ${s.side === "mc" ? pairName : `Mc ${pairName}`}` : `${s.side === "mc" ? "ยังไม่มี Admin" : "ยังไม่มี Mc"} ใน slot นี้`,
    });
  }
  // dryRun = ดูว่าจะส่งอะไร (ไม่ส่งจริง) ใช้ตรวจก่อน
  if (dryRun) return { sent: 0, checked: slots.length, items };
  return { sent: await notifyMany(items), checked: slots.length };
}

// ---------- งานค้างของแต่ละคน (cron ทุก 15 นาที) ----------

/** เตือนแนบหลักฐาน / กรอก GMV หลังไลฟ์จบกี่ชั่วโมง */
const PROOF_AFTER_H = 2;
/** สรุปงานค้างรายวัน / เตือนแชร์ปฏิทิน ตั้งแต่กี่โมง (เวลาไทย) */
const DAILY_HOUR = 10;

/**
 * หลักฐานไลฟ์ / GMV ที่ยังค้าง (เกณฑ์เดียวกับหน้าแรก: slot Mc ที่จบแล้วใน 7 วัน มีคน
 *   หลักฐาน = ไม่นับ Mc ประจำ · GMV = นับยอดที่กรอกรวมไว้ใน slot ถัดไปของ Mc คนเดียวกันแล้ว)
 *   คนรับผิดชอบ = Admin ของ slot นั้น (คนที่แนบหลักฐาน / กรอก GMV ในหน้าหลักฐานไลฟ์)
 *   ช่อง TikTok ไม่ต้องกรอก GMV (ผู้ใช้ขอ 2026-12-10): ไม่มียอด = ยังไม่มีไฟล์เจาะไลฟ์ของไลฟ์นั้น (needFile)
 */
async function overdueWork(now: number) {
  const db = createAdminClient();
  const today = bkkDay(now), from = addDays(today, -7);
  type McRow = Slot & { gmv: number | string | null; mc: { name: string; is_salaried: boolean | null } | null };
  const [mcRes, adminRes, proofs] = await Promise.all([
    db.from("mc_slots")
      .select("id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed, gmv, person:mc_id, mc:staff!mc_id(name, is_salaried)")
      // คิว Shopee ยังไม่ต้องแนบหลักฐาน / GMV (ไม่มี Admin ของ slot ที่เป็นคนแนบ — เกณฑ์เดียวกับหน้าแรก)
      .eq("is_cancelled", false).not("mc_id", "is", null).eq("sheet_tab", "mc").gte("live_date", from).lte("live_date", today)
      .order("starts_at").limit(3000).overrideTypes<McRow[], { merge: false }>(),
    db.from("admin_slots").select("platform, starts_at, ends_at, admin_id, is_cancelled")
      .eq("is_cancelled", false).not("admin_id", "is", null).gte("live_date", from).lte("live_date", today).limit(3000),
    proofsBySlot(db, from, today),
  ]);
  if (mcRes.error) throw mcRes.error;
  const assigned = (mcRes.data ?? []).filter((r) => r.confirmed !== false);
  const covered = gmvCoverage(assigned.map((r) => ({
    id: r.id, platform: r.platform, startMs: Date.parse(r.starts_at), endMs: Date.parse(r.ends_at), gmv: r.gmv === null ? null : Number(r.gmv), who: r.person,
  })));
  const key = (x: { platform: string; starts_at: string; ends_at: string }) => `${x.platform}|${Date.parse(x.starts_at)}|${Date.parse(x.ends_at)}`;
  const adminOf = new Map((adminRes.data ?? []).map((a) => [key(a), a.admin_id as number]));
  // คิวที่ยังไม่จบ (ช่อง|เวลาเริ่ม): คิวก่อนหน้าที่ต่อกัน = ไลฟ์ยังไม่จบ ยังโหลดไฟล์เจาะไลฟ์ไม่ได้
  const running = new Set(assigned.filter((r) => Date.parse(r.ends_at) > now).map((r) => `${r.platform}|${Date.parse(r.starts_at)}`));
  return assigned.filter((r) => Date.parse(r.ends_at) <= now).map((r) => ({
    ...r,
    admin: adminOf.get(key(r)) ?? null,
    needProof: !r.mc?.is_salaried && !proofs.has(r.id),
    needGmv: !isTrendPlatform(r.platform) && r.gmv === null && !covered.has(r.id),
    needFile: isTrendPlatform(r.platform) && r.gmv === null && !covered.has(r.id),
    stillLive: running.has(`${r.platform}|${Date.parse(r.ends_at)}`),
  }));
}
type Work = Awaited<ReturnType<typeof overdueWork>>[number];
const missText = (w: Work) => [w.needProof ? "หลักฐาน" : "", w.needGmv ? "GMV" : ""].filter(Boolean).join(" + ");
/** ชื่อเรื่องที่ค้างรวมกันหลายคิว (คิว TikTok ไม่ต้องกรอก GMV = เหลือแค่หลักฐาน) */
const missTitle = (list: Work[]) => [list.some((w) => w.needProof) ? "หลักฐาน" : "", list.some((w) => w.needGmv) ? "GMV" : ""].filter(Boolean).join(" / ");

/** Owner ที่ดูแลหลักฐาน / GMV (จัดการฝั่ง Mc ได้ หรือติ๊กจัดการหลักฐานไลฟ์) */
async function proofOwnerEmails() {
  type Row = { email: string | null; can_manage_mc: boolean | null; can_manage_proofs: boolean | null };
  const { data } = await createAdminClient().from("staff").select("email, can_manage_mc, can_manage_proofs")
    .eq("role", "owner").not("email", "is", null).overrideTypes<Row[], { merge: false }>();
  return cleanEmails((data ?? []).filter((r) => r.can_manage_mc !== false || r.can_manage_proofs === true).map((r) => r.email));
}

/**
 * งานค้างของแต่ละคน (cron ทุก 15 นาที)
 *   หลังไลฟ์จบ ~2 ชม. ยังไม่แนบหลักฐาน / กรอก GMV → Admin ของ slot (ไลฟ์ต่อกันหลาย slot = เตือนครั้งเดียวตอนจบช่วง)
 *   หลังจบไลฟ์ TikTok ~2 ชม. ยังไม่มีไฟล์เจาะไลฟ์ → Admin ของคิวสุดท้ายของไลฟ์คนเดียว (ไฟล์เดียวครอบทุกคิว ไม่ต้องเตือนทุกคน)
 *   ทุกวัน 10:00: ค้างเกิน 24 ชม. → Admin คนนั้น + สรุปรวมถึง Owner
 *   จันทร์ / พฤหัส 10:00: คิวยังไม่ขึ้นปฏิทิน (ยังไม่แชร์) → คนนั้น พร้อมลิงก์วิธีแชร์
 */
export async function sendWorkReminders(now = Date.now(), dryRun = false) {
  const today = bkkDay(now);
  const bkk = new Date(now + 7 * 3600_000);
  const daily = bkk.getUTCHours() >= DAILY_HOUR;
  const items: (Note & { email: string })[] = [];

  // ---- หลักฐาน / GMV ----
  const work = await overdueWork(now);
  const emails = await emailsOf(work.map((w) => w.admin));
  // ช่วงไลฟ์ต่อกันของ Admin คนเดียวกัน (ช่องเดียวกัน slot จบ = slot ถัดไปเริ่ม)
  const chains: Work[][] = [];
  const open = new Map<string, Work[]>();
  for (const w of [...work].sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))) {
    const k = `${w.admin}|${w.platform}`, cur = open.get(k);
    if (cur && Date.parse(cur[cur.length - 1].ends_at) === Date.parse(w.starts_at)) cur.push(w);
    else { const c = [w]; chains.push(c); open.set(k, c); }
  }
  const line = (w: Work) => `${slotText(w)} · ขาด ${missText(w)}`;
  const late: Work[] = []; // ค้างเกิน 24 ชม.
  for (const c of chains) {
    const missing = c.filter((w) => w.needProof || w.needGmv);
    if (!missing.length) continue;
    const ago = now - Date.parse(c[c.length - 1].ends_at);
    if (ago >= 24 * 3600_000) late.push(...missing);
    const email = c[0].admin ? emails.get(c[0].admin) : undefined;
    if (!email || ago < PROOF_AFTER_H * 3600_000 || ago >= 24 * 3600_000) continue;
    items.push({
      email, kind: "proof", page: "proof", dedupe: `proof:${c[c.length - 1].id}`,
      title: `อย่าลืม${[missing.some((w) => w.needProof) ? "แนบหลักฐาน" : "", missing.some((w) => w.needGmv) ? "กรอก GMV" : ""].filter(Boolean).join(" / ")} ${missing.length} slot`,
      body: missing.map(line).join("\n"),
    });
  }
  // ---- ไฟล์เจาะไลฟ์ (GMV ของช่อง TikTok) ---- สาย = คิวช่องเดียวกันที่เวลาต่อกัน ไม่ว่า Admin คนไหน
  const lives: Work[][] = [];
  const last = new Map<string, Work[]>();
  for (const w of work.filter((x) => isTrendPlatform(x.platform)).sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at))) {
    const cur = last.get(w.platform);
    if (cur && Date.parse(cur[cur.length - 1].ends_at) === Date.parse(w.starts_at)) cur.push(w);
    else { const c = [w]; lives.push(c); last.set(w.platform, c); }
  }
  const lateFiles: { slots: Work[]; admin: number | null }[] = [];
  const liveLine = (list: Work[]) => `${slotText({ ...list[0], end_time: list[list.length - 1].end_time })} · ${list.length} คิว`;
  for (const c of lives) {
    const missing = c.filter((w) => w.needFile);
    const end = c[c.length - 1], ago = now - Date.parse(end.ends_at);
    if (!missing.length || end.stillLive) continue;
    const admin = [...c].reverse().find((w) => w.admin)?.admin ?? null;
    if (ago >= 24 * 3600_000) { lateFiles.push({ slots: missing, admin }); continue; }
    const email = admin ? emails.get(admin) : undefined;
    if (!email || ago < PROOF_AFTER_H * 3600_000) continue;
    items.push({
      email, kind: "proof", page: "trend", dedupe: `trend:${end.id}`,
      title: `ยังไม่มีไฟล์เจาะไลฟ์ ${platformLabel(end.platform)}`,
      body: `${liveLine(missing)}\nโหลดไฟล์ที่ชื่อลงท้าย _trend_stats.xlsx จาก TikTok มาอัปโหลดที่หน้าเจาะไลฟ์ · GMV ของ Mc ขึ้นเองทุกคิว ไม่ต้องกรอก`,
    });
  }
  if (daily && lateFiles.length) {
    const per = new Map<string, string[]>();
    for (const f of lateFiles) {
      const email = f.admin ? emails.get(f.admin) : undefined;
      if (email) per.set(email, [...(per.get(email) ?? []), liveLine(f.slots)]);
    }
    const body = (lines: string[]) => lines.slice(0, 6).join("\n") + (lines.length > 6 ? `\nและอีก ${lines.length - 6} ไลฟ์` : "");
    for (const [email, lines] of per) {
      items.push({ email, kind: "proof", page: "trend", dedupe: `trendday:${today}`, title: `[ค้าง] ไฟล์เจาะไลฟ์เกิน 24 ชม. ${lines.length} ไลฟ์`, body: body(lines) });
    }
    for (const email of await proofOwnerEmails()) {
      items.push({
        email, kind: "proof", page: "trend", dedupe: `trendowner:${today}`,
        title: `ไฟล์เจาะไลฟ์ค้างเกิน 24 ชม. ${lateFiles.length} ไลฟ์ (GMV ของ Mc ยังไม่ขึ้น)`, body: body(lateFiles.map((f) => liveLine(f.slots))),
      });
    }
  }
  if (daily && late.length) {
    // Admin แต่ละคน
    const per = new Map<string, Work[]>();
    for (const w of late) {
      const email = w.admin ? emails.get(w.admin) : undefined;
      if (email) per.set(email, [...(per.get(email) ?? []), w]);
    }
    for (const [email, mine] of per) {
      items.push({
        email, kind: "proof", page: "proof", dedupe: `proofday:${today}`,
        title: `[ค้าง] ${missTitle(mine)}เกิน 24 ชม. ${mine.length} slot`,
        body: mine.slice(0, 6).map(line).join("\n") + (mine.length > 6 ? `\nและอีก ${mine.length - 6} slot` : ""),
      });
    }
    // สรุปถึง Owner (แยกตาม Admin)
    const { data: staff } = await createAdminClient().from("staff").select("id, name").in("id", [...new Set(late.map((w) => w.admin).filter((x): x is number => !!x))]);
    const nameOf = new Map((staff ?? []).map((s) => [s.id as number, String(s.name)]));
    const byAdmin = new Map<string, number>();
    for (const w of late) {
      const n = w.admin ? nameOf.get(w.admin) ?? "–" : "(ยังไม่มี Admin)";
      byAdmin.set(n, (byAdmin.get(n) ?? 0) + 1);
    }
    for (const email of await proofOwnerEmails()) {
      items.push({
        email, kind: "proof", page: "home", dedupe: `proofowner:${today}`,
        title: `${missTitle(late)}ค้างเกิน 24 ชม. ${late.length} slot`,
        body: [...byAdmin].sort((a, b) => b[1] - a[1]).map(([n, k]) => `${n}: ${k} slot`).join("\n"),
      });
    }
  }

  // ---- ยังไม่แชร์ปฏิทิน (จันทร์ / พฤหัส) ----
  const weekday = bkk.getUTCDay();
  if (daily && (weekday === 1 || weekday === 4)) {
    const counts = await missingCalendarCounts();
    const calEmails = await emailsOf([...counts.keys()]);
    for (const [id, n] of counts) {
      const email = calEmails.get(id);
      if (!email) continue;
      items.push({
        email, kind: "calendar", page: "guide", dedupe: `cal:${today}`,
        title: `คิวของคุณ ${n} คิวยังไม่ขึ้น Google Calendar`,
        body: "เพราะยังไม่ได้แชร์ปฏิทินให้ระบบ แตะเพื่อดูวิธีแชร์ (ใช้เวลา 2 นาที) แชร์แล้วคิวทั้งหมดจะขึ้นปฏิทินเอง",
      });
    }
  }

  if (dryRun) return { sent: 0, items };
  return { sent: await notifyMany(items), items: [] };
}

// ---------- แจ้ง Owner ทันที (cron ทุก 15 นาที) ----------

/** slot ว่างที่เหลือไม่ถึงกี่ชั่วโมงก่อนไลฟ์ = [ด่วน] */
const URGENT_OPEN_H = 6;
/** สรุปรายสัปดาห์ วันอาทิตย์ตั้งแต่กี่โมง (เวลาไทย) */
const WEEKLY_HOUR = 18;

/**
 * แจ้ง Owner ทันที (cron ทุก 15 นาที · ไม่แจ้งซ้ำเรื่องเดิม)
 *   [ด่วน] slot ยังไม่มี Mc / Admin และเหลือไม่ถึง 6 ชม. ก่อนไลฟ์ (ไลฟ์ต่อกันหลาย slot = ข้อความเดียว)
 *   ข้อมูลผิด: คนละคนซ้อน slot / แถวซ้ำในชีต / slot มีแถวฝั่งเดียว (เกณฑ์เดียวกับ "ข้อมูลที่ควรแก้" ในหน้าแรก)
 */
export async function sendOwnerAlerts(now = Date.now(), dryRun = false) {
  const db = createAdminClient();
  const today = bkkDay(now);
  const items: (Note & { email: string })[] = [];
  // Owner ที่ดูแลแพลตฟอร์มเดียว ได้เฉพาะเรื่องของกลุ่มคิวนั้น (ผู้ใช้ขอ 2026-12-08)
  const ownerList = await ownerRows();
  const owners = (side: Side, group?: SlotGroup | null) => pickOwners(ownerList, side, group);

  // ---- slot ว่างใกล้ไลฟ์ ----
  for (const side of ["mc", "admin"] as const) {
    const { data, error } = await db.from(tableOf(side))
      .select(`id, platform, live_date, start_time, end_time, starts_at, ends_at, confirmed${side === "mc" ? ", sheet_tab" : ""}`)
      .is(personCol(side), null).eq("is_cancelled", false).gte("live_date", addDays(today, -1)).lte("live_date", addDays(today, 1))
      .order("starts_at").overrideTypes<Slot[], { merge: false }>();
    if (error) throw error;
    const open = (data ?? []).filter((s) => {
      const left = Date.parse(s.starts_at) - now;
      return s.confirmed !== false && left > 0 && left <= URGENT_OPEN_H * 3600_000;
    });
    // ไลฟ์ต่อกัน (ช่องเดียวกัน) = ข้อความเดียว
    const chains: Slot[][] = [];
    for (const s of open) {
      const c = chains.find((x) => x[x.length - 1].platform === s.platform && x[x.length - 1].ends_at === s.starts_at);
      if (c) c.push(s); else chains.push([s]);
    }
    for (const c of chains) {
      const h = Math.max(1, Math.round((Date.parse(c[0].starts_at) - now) / 3600_000));
      for (const email of owners(side, groupOfSlot(side, c[0]))) {
        items.push({
          email, kind: "open_soon", page: "home", dedupe: `urgent:${side}:${c[0].id}`,
          title: `[ด่วน] slot ${roleLabel(side)} ยังว่าง อีก ${h} ชม. ไลฟ์`,
          body: `${c.map(slotText).join("\n")}\nยังไม่มี ${roleLabel(side)} — ควรหาคนแทนโดยตรง`,
        });
      }
    }
  }

  // ---- ช่วงเปิดจองใกล้หมด / หมดแล้ว (วันละครั้ง ตั้งแต่ 10:00 ไม่ปลุกกลางคืน) ----
  if (new Date(now + 7 * 3600_000).getUTCHours() >= DAILY_HOUR) {
    for (const w of windowAlerts(await getSettings(db), ["mc", "admin", "shopee"])) {
      const when = w.ended ? `หมดแล้ว (วันสุดท้าย ${fmtDay(w.to)})` : w.daysLeft === 0 ? `หมดวันนี้ (${fmtDay(w.to)})` : `จะหมดในอีก ${w.daysLeft} วัน (วันสุดท้าย ${fmtDay(w.to)})`;
      for (const email of owners(w.role === "admin" ? "admin" : "mc", w.role === "shopee" ? "shopee" : "tiktok")) {
        items.push({
          email, kind: "window", page: "home", dedupe: `window:${w.role}:${today}`,
          title: `ช่วงเปิดจอง ${roleLabel(w.role)} ${when}`,
          body: `${w.ended ? `${roleLabel(w.role)} จองคิวใหม่ผ่านเว็บไม่ได้แล้ว` : `หลังวันสุดท้าย ${roleLabel(w.role)} จะจองคิวใหม่ผ่านเว็บไม่ได้`} — ตั้งช่วงเปิดจองรอบถัดไปที่หน้าเจ้าของ > ตาราง slot > รายวัน`,
        });
      }
    }
  }

  // ---- ข้อมูลผิด ----
  const health = await dataHealth({ mc: true, admin: true });
  const day = (d: string) => fmtDayShort.format(parseKey(d));
  // group = กลุ่มคิวของเรื่องนั้น (จากช่อง) · ไม่รู้ช่อง (คนเดียวอยู่หลาย slot) = Owner ฝั่งนั้นทุกคน
  const toOwners = (sides: Side[], group: SlotGroup | null, key: string, title: string, body: string) => {
    const emails = sides.length === 2 ? owners("mc", group).filter((e) => owners("admin", group).includes(e)) : owners(sides[0], group);
    for (const email of emails) items.push({ email, kind: "data", page: "home", dedupe: `health:${key}`, title, body });
  };
  for (const x of health.overlap) {
    toOwners([x.role], groupOfPlatform(x.platform), `overlap:${x.role}|${x.date}|${x.platform}|${x.time}|${x.names.join(",")}`,
      `ข้อมูลผิด: คนซ้อน slot ${roleLabel(x.role)}`, `${day(x.date)} ${x.time} ${x.platform}\n${x.names.join(" + ")} อยู่ช่องเดียวกันเวลาทับกัน (ชั่วโมง / ค่าจ้างนับทั้งคู่)`);
  }
  for (const x of health.selfOverlap) {
    toOwners([x.role], null, `self:${x.role}|${x.date}|${x.name}|${x.slots.join(",")}`,
      `ข้อมูลผิด: ${x.name} อยู่ ${x.slots.length} slot เวลาทับกัน`, `${day(x.date)}\n${x.slots.join("\n")}\nคนเดียวไลฟ์พร้อมกันไม่ได้ (ชั่วโมง / ค่าจ้างนับทุก slot) — เปลี่ยนคนใน slot ที่ไม่ได้ไลฟ์จริง`);
  }
  for (const x of health.dupRows) {
    toOwners([x.role], groupOfPlatform(x.platform), `dup:${x.role}|${x.date}|${x.platform}|${x.time}|${x.rows}`,
      `ข้อมูลผิด: แถวซ้ำในชีต ${roleLabel(x.role)}`, `${day(x.date)} ${x.time} ${x.platform}\n${x.rows} แถว (${x.note})`);
  }
  for (const x of health.noPair) {
    toOwners(["mc", "admin"], "tiktok", `nopair:${x.missing}|${x.date}|${x.platform}|${x.time}`,
      `ข้อมูลผิด: slot ขาดแถว ${roleLabel(x.missing)}`, `${day(x.date)} ${x.time} ${x.platform}\nมีแถวแค่ฝั่ง ${roleLabel(x.missing === "mc" ? "admin" : "mc")} (แท็บ Deal Mc กับ Admin เสริมไม่ตรงกัน)`);
  }

  if (dryRun) return { sent: 0, items };
  return { sent: await notifyMany(items), items: [] };
}

/**
 * สรุปรายสัปดาห์ (อาทิตย์ 18:00) → ทุกคนที่มีคิวสัปดาห์หน้า (จันทร์–อาทิตย์) คนละ 1 ข้อความ
 *   ไม่มีคิว = ไม่ส่ง · เป็นทั้ง Mc และ Admin = รวมกัน บอก (Admin) ท้ายคิว Admin
 */
export async function sendWeeklySummary(now = Date.now(), dryRun = false) {
  const bkk = new Date(now + 7 * 3600_000);
  if (bkk.getUTCDay() !== 0 || bkk.getUTCHours() < WEEKLY_HOUR) return { sent: 0, items: [] as (Note & { email: string })[] };
  const monday = addDays(bkkDay(now), 1), sunday = addDays(monday, 6);
  const slots = (await activeSlots(monday, sunday)).filter((s) => s.live_date >= monday);
  const emails = await emailsOf(slots.map((s) => s.person));
  const per = new Map<string, typeof slots>();
  for (const s of slots) {
    const email = emails.get(s.person!);
    if (email) per.set(email, [...(per.get(email) ?? []), s]);
  }
  const items: (Note & { email: string })[] = [];
  for (const [email, mine] of per) {
    mine.sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
    const mixed = new Set(mine.map((s) => s.side)).size > 1;
    const days = new Set(mine.map((s) => s.live_date)).size;
    const lines = mine.map((s) => `${slotText(s)}${mixed && s.side === "admin" ? " (Admin)" : ""}`);
    items.push({
      email, kind: "weekly", page: mine[0].side, dedupe: `week:${monday}`,
      title: `สัปดาห์หน้าคุณมีไลฟ์ ${mine.length} คิว (${days} วัน)`,
      body: lines.slice(0, 10).join("\n") + (lines.length > 10 ? `\nและอีก ${lines.length - 10} คิว` : ""),
    });
  }
  if (dryRun) return { sent: 0, items };
  return { sent: await notifyMany(items), items: [] };
}

/** เช้า: slot ยังว่างใน 48 ชม. → Owner ฝั่งนั้น (คนละ 1 ข้อความ ติ๊กสองฝั่ง = รวมกัน) */
export async function notifyOpenSoon(open: { mc: Pick<Slot, "live_date" | "start_time" | "end_time" | "platform">[]; admin: Pick<Slot, "live_date" | "start_time" | "end_time" | "platform">[] }, now = Date.now()) {
  try {
    // Owner ที่ดูแลแพลตฟอร์มเดียว เห็นเฉพาะ slot ของกลุ่มนั้น (กลุ่มจากช่อง · Admin = TikTok)
    const label = (s: Side) => (s === "mc" ? "Mc" : "Admin");
    const items = (await ownerRows()).flatMap((o) => {
      const mine = (["mc", "admin"] as const).map((side) => ({
        side, list: o[side] ? open[side].filter((x) => inGroup(o.platform, side === "admin" ? "tiktok" : groupOfPlatform(x.platform))) : [],
      })).filter((x) => x.list.length);
      if (!mine.length) return [];
      return [{
        email: o.email, kind: "open_soon" as const, page: "home" as const, dedupe: `open:${bkkDay(now)}`,
        title: `slot ยังว่างใน 48 ชม.: ${mine.map((x) => `${label(x.side)} ${x.list.length}`).join(" · ")}`,
        body: mine.map((x) => `ยังไม่มี ${label(x.side)}:\n${x.list.slice(0, 5).map(slotText).join("\n")}${x.list.length > 5 ? `\nและอีก ${x.list.length - 5} slot` : ""}`).join("\n\n"),
      }];
    });
    return notifyMany(items);
  } catch (err) {
    console.error("แจ้งเตือน slot ว่างไม่สำเร็จ:", err);
    return 0;
  }
}

/** ลบแจ้งเตือนเก่า (เกิน 60 วัน) */
export async function pruneNotifications(now = Date.now()) {
  await createAdminClient().from("notifications").delete().lt("created_at", new Date(now - 60 * 86400_000).toISOString());
}
