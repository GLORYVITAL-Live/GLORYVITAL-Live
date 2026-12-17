// เฟรมไลฟ์จากแท็บ "Frame live" ในชีตวางแผน — อ่านโครงชีต / หาเฟรมของ slot (ไม่แตะฐานข้อมูล เทสได้)
//   โครงชีต: แต่ละบล็อก = 1 ช่อง (คอลัมน์ B เช่น "GLORY MALL") แถวหัวมีช่วงวันที่คอลัมน์ C, E, G, ... (เช่น "25-31 Oct")
//   ใต้ช่วงวันในบล็อกเดียวกัน: แถวที่คอลัมน์นั้นเขียน "sticker" / "Frame Live" / "Product" ลิงก์ Google Drive อยู่คอลัมน์ถัดไป
//   ช่วงวันซ้ำ (คอลัมน์ที่คัดลอกมา เฟรมเดียวกัน) = นับครั้งเดียว

import { fmtDayMonth, parseKey } from "@/lib/format";

export type FrameWindow = {
  /** platform|from|to — ใช้ผูกบรีฟการแต่งตัว */
  key: string;
  /** ชื่อช่องในระบบ (ตรงกับ slot): GLORY MALL / Cherry Glory / Skin Expert / Shopee */
  platform: string;
  from: string;
  to: string;
  /** id ไฟล์ในไดรฟ์ (null = ช่องว่าง) */
  frameId: string | null;
  productId: string | null;
  stickerId: string | null;
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthOf = (s: string) => MONTHS.indexOf(s.trim().slice(0, 3).toLowerCase());
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;

/** ชื่อช่องในชีต → ชื่อช่องในระบบ ("GLORY Skin Expert" → "Skin Expert") */
export function framePlatform(raw: string) {
  const s = raw.trim();
  if (/mall|vital/i.test(s)) return "GLORY MALL";
  if (/cherry/i.test(s)) return "Cherry Glory";
  if (/skin|love/i.test(s)) return "Skin Expert"; // ช่องเปลี่ยนชื่อเป็น GLORY LOVE (2026-12-09)
  if (/shopee/i.test(s)) return "Shopee";
  return s;
}

/**
 * "1-3 Jul" / "1 Aug" / "25-31 Oct" / "28 Oct - 3 Nov" → { from, to } (YYYY-MM-DD) · อ่านไม่ได้ = null
 *   ปี = ปีที่ทำให้ใกล้วันนี้ที่สุด (ปีที่แล้ว / ปีนี้ / ปีหน้า) · ข้ามปี (Dec → Jan) = วันจบปีถัดไป
 */
export function parseFrameRange(text: string, today: string): { from: string; to: string } | null {
  const s = text.replace(/\s+/g, " ").trim();
  const m = s.match(/^(\d{1,2})\s*([A-Za-z]{3,})?\s*(?:[-–]\s*(\d{1,2})\s*([A-Za-z]{3,})?)?$/);
  if (!m) return null;
  const d1 = Number(m[1]), d2 = m[3] ? Number(m[3]) : d1;
  const m2 = monthOf(m[4] ?? m[2] ?? "");
  const m1 = m[2] ? monthOf(m[2]) : m2;
  if (m1 < 0 || m2 < 0 || d1 < 1 || d1 > 31 || d2 < 1 || d2 > 31) return null;
  const t = Date.parse(`${today}T00:00:00Z`);
  const y0 = Number(today.slice(0, 4));
  const year = [y0 - 1, y0, y0 + 1].sort((a, b) => Math.abs(Date.UTC(a, m1, d1) - t) - Math.abs(Date.UTC(b, m1, d1) - t))[0];
  const from = iso(year, m1, d1);
  const to = iso(m2 < m1 ? year + 1 : year, m2, d2);
  return to < from ? null : { from, to };
}

/** id ไฟล์ / โฟลเดอร์จากลิงก์ Google Drive · ไม่ใช่ลิงก์ไดรฟ์ = null */
export function driveIdOf(raw: unknown) {
  const s = String(raw ?? "").trim();
  return s.match(/\/d\/([\w-]{10,})/)?.[1] ?? s.match(/folders\/([\w-]{10,})/)?.[1] ?? s.match(/[?&]id=([\w-]{10,})/)?.[1] ?? null;
}

/**
 * id ชีตเฟรมจากค่าที่ตั้งใน settings.frame_sheet_id: ลิงก์ชีตเต็ม หรือ id อย่างเดียว (เครื่องหมายคำพูด / ช่องว่างติดมาได้)
 *   วาง id ซ้ำติดกัน 2 รอบ = ใช้ชุดเดียว · ไม่ใช่ลิงก์ / id = null
 */
export function spreadsheetIdOf(raw: unknown) {
  const s = String(raw ?? "").trim().replace(/^["'`]+|["'`]+$/g, "").trim();
  const id = s.match(/\/d\/([\w-]{20,})/)?.[1] ?? s.match(/[?&]id=([\w-]{20,})/)?.[1] ?? (/^[\w-]{20,}$/.test(s) ? s : null);
  if (!id) return null;
  const half = id.length / 2;
  return id.length % 2 === 0 && id.slice(0, half) === id.slice(half) ? id.slice(0, half) : id;
}

/** error ตอนอ่านชีตเฟรม → บอกว่าต้องแก้อะไร (ไม่รู้จัก = null ใช้ข้อความเดิม) */
export function frameSheetError(msg: string) {
  if (/requested entity was not found|not found/i.test(msg)) {
    return "ไม่พบชีตตามลิงก์ / id ที่ตั้งไว้ (settings.frame_sheet_id) — ตรวจว่าคัดลอกครบ ไม่ซ้ำ และเป็นไฟล์ Google Sheets";
  }
  if (/not supported for this document/i.test(msg)) {
    return "ไฟล์นี้ไม่ใช่ Google Sheets (เช่น .xlsx) — เปิดไฟล์แล้วกด ไฟล์ > บันทึกเป็น Google ชีต แล้วตั้งลิงก์ของไฟล์ใหม่";
  }
  if (/caller does not have permission|permission denied/i.test(msg)) {
    return "บัญชีระบบเปิดชีตเฟรมไม่ได้ — แชร์ชีตให้บัญชี Google ที่เว็บใช้อยู่ (อย่างน้อยผู้มีสิทธิ์อ่าน)";
  }
  return null;
}

/** อ่านทั้งแท็บ (แถว x คอลัมน์ เป็นข้อความ) → เฟรมทุกช่อง ทุกช่วงวัน */
export function parseFrameSheet(rows: unknown[][], today: string): FrameWindow[] {
  const cell = (i: number, j: number) => String(rows[i]?.[j] ?? "").trim();
  // แถวหัวบล็อก = คอลัมน์ B มีชื่อช่อง และมีช่วงวันอย่างน้อย 1 ช่อง
  const heads: { i: number; platform: string; cols: { j: number; from: string; to: string }[] }[] = [];
  rows.forEach((r, i) => {
    if (!cell(i, 1)) return;
    const cols = (r ?? []).flatMap((_, j) => {
      if (j < 2) return [];
      const range = parseFrameRange(cell(i, j), today);
      return range ? [{ j, ...range }] : [];
    });
    if (cols.length) heads.push({ i, platform: framePlatform(cell(i, 1)), cols });
  });
  const out = new Map<string, FrameWindow>();
  heads.forEach((h, n) => {
    const end = heads[n + 1]?.i ?? rows.length;
    for (const c of h.cols) {
      // ลิงก์อยู่คอลัมน์ถัดจากคำว่า Frame Live / Product / sticker ในบล็อกนี้
      const linkOf = (re: RegExp) => {
        for (let i = h.i + 1; i < end; i++) if (re.test(cell(i, c.j))) return driveIdOf(cell(i, c.j + 1));
        return null;
      };
      const key = `${h.platform}|${c.from}|${c.to}`;
      if (out.has(key)) continue;
      out.set(key, {
        key, platform: h.platform, from: c.from, to: c.to,
        frameId: linkOf(/frame\s*live/i), productId: linkOf(/product/i), stickerId: linkOf(/sticker/i),
      });
    }
  });
  return [...out.values()].sort((a, b) => a.from.localeCompare(b.from) || a.platform.localeCompare(b.platform));
}

/**
 * บรีฟการแต่งตัว 1 ชุดต่อช่วงวัน ใช้กับทุกช่อง (ส่วนใหญ่แคมเปญเดียวกัน เฟรมคล้ายกัน) — เก็บใน live_briefs ช่อง "all"
 *   บรีฟแยกช่องแบบเดิม (ก่อนมีบรีฟรวม) ยังใช้กับช่องนั้นจนกว่าจะเขียนบรีฟรวมของช่วงนั้น
 */
export const BRIEF_ALL = "all";
export const briefKey = (from: string, to: string) => `${BRIEF_ALL}|${from}|${to}`;
/** บรีฟของเฟรมนี้: บรีฟรวมของช่วงวัน ก่อนบรีฟแยกช่องแบบเดิม (byKey = "ช่อง|วันเริ่ม|วันจบ") */
export const pickBrief = <T,>(byKey: Map<string, T>, w: Pick<FrameWindow, "key" | "from" | "to">) =>
  byKey.get(briefKey(w.from, w.to)) ?? byKey.get(w.key) ?? null;

/** เฟรมของ slot (ช่อง + วันไลฟ์) — หลายช่วงครอบวันเดียวกัน = ช่วงที่สั้นที่สุด (เจาะจงกว่า) · ไม่มี = null */
export function frameFor(windows: FrameWindow[], platform: string, date: string) {
  const p = framePlatform(platform);
  const span = (w: FrameWindow) => Date.parse(w.to) - Date.parse(w.from);
  return windows.filter((w) => w.platform === p && w.from <= date && date <= w.to).sort((a, b) => span(a) - span(b))[0] ?? null;
}

/** ช่วงวันของเฟรม: "25–31 ต.ค." / "9 ต.ค." / "28 ต.ค. – 3 พ.ย." */
export function frameRangeText(from: string, to: string) {
  if (from === to) return fmtDayMonth.format(parseKey(from));
  if (from.slice(0, 7) === to.slice(0, 7)) return `${Number(from.slice(8))}–${fmtDayMonth.format(parseKey(to))}`;
  return `${fmtDayMonth.format(parseKey(from))} – ${fmtDayMonth.format(parseKey(to))}`;
}

/** ข้อความบรีฟในแจ้งเตือนยาวสุดกี่ตัวอักษร (ให้บรรทัด "คิวของคุณ" ยังเห็น) */
const NOTE_MAX = 400;

/**
 * แจ้งเตือนเมื่อแก้บรีฟการแต่งตัว: คนที่มีคิวที่ใช้บรีฟนี้ คนละ 1 ข้อความ + บอกวันที่ของคิวตัวเอง
 *   queues = คิวที่ยังไม่จบ (ผู้เรียกกรองมาแล้ว) · คิวที่มีเฟรมเจาะจงกว่าในวันนั้น = ใช้บรีฟอื่น ไม่แจ้ง
 *   kind note = บันทึกข้อความ (ว่าง = ลบข้อความ) · photo = เพิ่มรูปชุดตัวอย่าง · first = ช่วงนี้ยังไม่เคยมีบรีฟ
 */
export function briefNotes(
  windows: FrameWindow[], target: Pick<FrameWindow, "platform" | "from" | "to">,
  queues: { email: string; platform: string; date: string }[], change: { kind: "note" | "photo"; note: string; first: boolean },
) {
  const days = new Map<string, Set<string>>();
  for (const q of queues) {
    const w = frameFor(windows, q.platform, q.date);
    if (!w || w.from !== target.from || w.to !== target.to) continue;
    if (target.platform !== BRIEF_ALL && target.platform !== w.platform) continue;
    days.set(q.email, (days.get(q.email) ?? new Set()).add(q.date));
  }
  const range = frameRangeText(target.from, target.to);
  const title = change.kind === "photo" ? `เพิ่มรูปชุดตัวอย่าง ${range}`
    : !change.note ? `ลบข้อความบรีฟการแต่งตัว ${range}`
      : `${change.first ? "" : "เปลี่ยน"}บรีฟการแต่งตัว ${range}`;
  const text = change.note.length > NOTE_MAX ? `${change.note.slice(0, NOTE_MAX).trimEnd()}…`
    : change.note || (change.kind === "photo" ? "กดดูรูปที่หน้าเฟรมไลฟ์/แต่งตัว" : "ไม่ใช้ข้อความเดิมแล้ว ดูล่าสุดที่หน้าเฟรมไลฟ์/แต่งตัว");
  return [...days].map(([email, set]) => {
    const mine = [...set].sort().map((d) => fmtDayMonth.format(parseKey(d)));
    const list = mine.slice(0, 3).join(", ") + (mine.length > 3 ? ` และอีก ${mine.length - 3} วัน` : "");
    return { email, title, body: `${text}\nคิวของคุณ: ${list}` };
  });
}
