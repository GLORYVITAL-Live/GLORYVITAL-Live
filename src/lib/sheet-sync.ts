import "server-only";
import type { sheets_v4 } from "googleapis";
import { deleteCalendarEvent } from "@/lib/calendar";
import { canonicalCampaign } from "@/lib/campaign";
import { bkkToday } from "@/lib/data";
import { withSyncLock } from "@/lib/lock";
import { createHash } from "node:crypto";
import { notifyMany, notifySlotChanges, ownerEmails, type SlotChange } from "@/lib/notifications";
import { platformLabel, platformRaw } from "@/lib/platform";
import { addDays } from "@/lib/window";
import {
  SYNC_RELEASE, SYNC_TAKE, diffLines, personDiffs, removeDiffs, sortDiffs, type SheetDiff,
} from "@/lib/sheet-diff";
import { createAdminClient } from "@/lib/supabase/server";
import {
  COLS, LAST_WRITE_COL, SHEET_ID, TABLE_OF, TAB_OF, TABS, colLetter, dateSerial, hoursOf, isMcTab, normalizeMcName, parseRow,
  readTab, sheetIdOf, sheetTabOf, sheetsApi, str, tabOfSheetTab, timeSerial, type Cell, type Row, type SheetSlot, type TabKey,
} from "@/lib/sheet";

/**
 * ซิงค์สองทางกับ Google Sheet (แท็บ Deal Mc / Admin เสริม / MC Shopee)
 *
 * เว็บ -> ชีต (processSheetJobs): งานใน sheet_jobs (DB trigger จดให้ทุกครั้งที่ slot เปลี่ยน)
 *   หาแถวจากรหัสในคอลัมน์ V แล้วเขียนเฉพาะช่องที่ต่าง ถ้ายังไม่มีแถว = slot ใหม่
 *   แทรกแถวในกลุ่มวันเดียวกัน เรียงตามเวลาเริ่ม (คัดลอกรูปแบบ/checkbox/สูตรจากแถวข้างบน)
 *
 * ชีต -> เว็บ (applySheetEdits): อ่านแถวที่ถูกแก้ แล้วอัปเดต DB เฉพาะฟิลด์ในคอลัมน์ที่ถูกแก้
 *   แถวที่ยังไม่มีรหัสและกรอกวัน/เวลาครบ = slot ใหม่ สร้างใน DB แล้วเขียนรหัสลงคอลัมน์ V
 *
 * แท็บ Deal Mc กับ MC Shopee อยู่ในตาราง mc_slots เดียวกัน แยกด้วย sheet_tab ('mc' / 'shopee')
 *   ทุกคำสั่งที่อ่านทั้งตารางต้องกรองตามแท็บ ไม่งั้น slot ของอีกแท็บจะถูกนับว่า "ไม่มีแถวในชีต" แล้วถูกลบ
 *
 * แถวคู่: พิมพ์แถวใหม่/แก้เวลาในแท็บหนึ่ง = สร้าง/ย้ายแถวคู่ในอีกแท็บ (ดูหัวข้อ "slot คู่" ด้านล่าง)
 *   เฉพาะ Deal Mc <-> Admin เสริม · MC Shopee ไม่มีแถวคู่
 *
 * ลบแถวในชีต (removeSlotsDeletedInSheet): slot ตั้งแต่วันนี้ที่รหัสไม่อยู่ในชีตแล้ว = ถูกลบในชีต
 *   ลบออกจาก DB (+ ลบ event ในปฏิทิน) เว็บจะไม่แสดงให้จองอีก และไม่เขียนแถวกลับลงชีต
 *
 * ทุกงานที่แก้ชีตทำภายใต้ล็อกเดียวกัน (sync_locks) เพราะการแทรก/ลบแถวทำให้เลขแถวเลื่อน
 * ถ้าแก้ slot เดียวกันพร้อมกันทั้งสองที่ ค่าที่แก้ทีหลังชนะ
 */

type Table = "mc_slots" | "admin_slots";
type DbSlot = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string;
  campaign?: string; confirmed: boolean | null; status: string; remark: string; late: number | null; bonus: number | null;
  personId: number | null; personName: string;
  /** ยกเลิกแล้ว (คิดจากสถานะในฐานข้อมูล) — ใช้แจ้งเตือนตอนแคนคิวในชีต */
  cancelled: boolean;
};

const hm = (t: string) => t.slice(0, 5);
const minutes = (v: Cell) => (typeof v === "number" ? Math.round((v - Math.floor(v)) * 1440) % 1440 : null);

// ---------- ล็อก ----------

const withSheetLock = <T>(fn: () => Promise<T>, waitMs = 25_000) => withSyncLock("sheet", fn, waitMs);

// ---------- อ่าน slot จาก DB ----------

/** slot ของแท็บนี้ (ids = เฉพาะรหัสเหล่านี้ / ไม่ใส่ = ทั้งแท็บ) — รหัสของอีกแท็บใน mc_slots ไม่อยู่ใน map */
async function loadSlots(tab: TabKey, ids?: number[]): Promise<Map<number, DbSlot>> {
  const db = createAdminClient();
  const table = TABLE_OF[tab], sheetTab = sheetTabOf(tab);
  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  const cols = `id, platform, live_date, start_time, end_time, ${table === "mc_slots" ? "campaign, " : ""}confirmed, status, remark, late_minutes, bonus_minutes, is_cancelled, ${personCol}, person:staff!${personCol}(name)`;
  type Raw = Omit<DbSlot, "personId" | "personName" | "late" | "bonus" | "cancelled"> & Record<string, unknown> & { person: { name: string } | null };
  const out = new Map<number, DbSlot>();
  const add = (rows: Raw[]) => {
    for (const r of rows) {
      out.set(r.id, {
        id: r.id, platform: r.platform, live_date: r.live_date, start_time: hm(r.start_time), end_time: hm(r.end_time),
        campaign: r.campaign as string | undefined, confirmed: r.confirmed, status: r.status, remark: r.remark,
        late: (r.late_minutes as number | null) ?? null,
        bonus: (r.bonus_minutes as number | null) ?? null,
        personId: (r[personCol] as number | null) ?? null, personName: r.person?.name ?? "",
        cancelled: r.is_cancelled === true,
      });
    }
  };
  if (ids) {
    for (let i = 0; i < ids.length; i += 200) {
      let q = db.from(table).select(cols).in("id", ids.slice(i, i + 200));
      if (sheetTab) q = q.eq("sheet_tab", sheetTab);
      const { data, error } = await q;
      if (error) throw error;
      add((data ?? []) as unknown as Raw[]);
    }
  } else {
    for (let from = 0; ; from += 1000) {
      let q = db.from(table).select(cols);
      if (sheetTab) q = q.eq("sheet_tab", sheetTab);
      const { data, error } = await q.order("id").range(from, from + 999);
      if (error) throw error;
      add((data ?? []) as unknown as Raw[]);
      if (!data || data.length < 1000) break;
    }
  }
  return out;
}

// ---------- รหัสซ้ำในชีต ----------

type SlotKey = Pick<DbSlot, "platform" | "live_date" | "start_time" | "end_time">;
const keyFields = (s: SlotKey): SlotKey => ({ platform: s.platform, live_date: s.live_date, start_time: s.start_time, end_time: s.end_time });
const sameSlot = (a: SlotKey, b: SlotKey) =>
  a.platform === b.platform && a.live_date === b.live_date && a.start_time === b.start_time && a.end_time === b.end_time;
const keyOf = (p: SlotKey) => `${p.platform}|${p.live_date}|${hm(p.start_time)}|${hm(p.end_time)}`;

/**
 * รหัสที่อยู่หลายแถว (เช่น คัดลอกทั้งแถวรวมคอลัมน์ V) -> เลขแถว (เริ่ม 1) ที่เป็นเจ้าของรหัสจริง
 *   = แถวแรกที่แพลตฟอร์ม/วัน/เวลาตรงกับ DB ถ้าไม่มีแถวไหนตรง = แถวแรก
 * แถวอื่นที่มีรหัสเดียวกันถือเป็นแถวคัดลอก ห้ามเอาไปแก้ slot เดิม
 */
export function duplicateOwners(tab: TabKey, rows: Row[], slots: Map<number, DbSlot>) {
  const rowsOf = new Map<number, { r: number; p: SheetSlot }[]>();
  rows.forEach((vals, i) => {
    const p = parseRow(tab, vals);
    if (p?.id) rowsOf.set(p.id, [...(rowsOf.get(p.id) ?? []), { r: i + 1, p }]);
  });
  const owner = new Map<number, number>();
  for (const [id, list] of rowsOf) {
    if (list.length < 2) continue;
    const s = slots.get(id);
    owner.set(id, ((s && list.find((x) => sameSlot(x.p, s))) || list[0]).r);
  }
  return owner;
}

// ---------- เว็บ -> ชีต ----------

/** ค่าที่ควรอยู่ในแต่ละช่องของแถว (คอลัมน์ -> ค่า) */
function desiredCells(tab: TabKey, s: DbSlot): Map<number, Cell> {
  const c = COLS[tab];
  const m = new Map<number, Cell>([
    // ชื่อช่องปัจจุบัน (GLORY MALL -> GLORY VITAL, Skin Expert -> GLORY LOVE) · แถวที่เป็นชื่อเดิมอยู่แล้วไม่เขียนทับ (sameCell)
    [c.platform, platformLabel(s.platform)],
    [c.date, dateSerial(s.live_date)],
    [c.start, timeSerial(s.start_time)],
    [c.end, timeSerial(s.end_time)],
    [c.person, s.personName ? (isMcTab(tab) ? `Mc ${s.personName}` : s.personName) : ""],
    [c.confirm, s.confirmed === null ? "" : s.confirmed],
    [c.status, s.status],
    [c.remark, s.remark],
  ]);
  if (tab === "mc") {
    // ชื่อที่เป็นตัวเลข (10.10 / 3.3) ใส่ ' นำหน้า ให้ชีตเก็บเป็นข้อความ ไม่แปลงเป็นเลข 10.1
    const camp = canonicalCampaign(s.campaign);
    m.set(COLS.mc.campaign, /^\d+(\.\d+)?$/.test(camp) ? `'${camp}` : camp);
  }
  return m;
}

function sameCell(tab: TabKey, col: number, have: Cell, want: Cell) {
  const c = COLS[tab];
  if (col === c.platform) return platformRaw(str(have)) === platformRaw(str(want));
  if (col === c.start || col === c.end) return minutes(have) === minutes(want);
  if (col === c.date) return typeof have === "number" && Math.floor(have) === want;
  if (col === c.confirm) {
    const norm = (v: Cell) => (v === true || v === "TRUE" ? true : v === false || v === "FALSE" ? false : "");
    return norm(have) === norm(want);
  }
  if (col === c.person && isMcTab(tab)) return normalizeMcName(have) === normalizeMcName(want);
  if (tab === "mc" && col === COLS.mc.campaign) {
    // ช่องที่ชีตเก็บเป็นตัวเลข (10.1) ต้องเขียนใหม่เป็นข้อความ / ข้อความ "10.10" = ตรงกับ '10.10
    if (typeof have === "number" && typeof want === "string" && want.startsWith("'")) return false;
    return canonicalCampaign(have) === canonicalCampaign(want);
  }
  return str(have) === str(want);
}

type Item = { vals: Row; isNew?: boolean };

/** ลำดับกลุ่มแพลตฟอร์มในแต่ละวัน: GLORY MALL อยู่บนสุดเสมอ แพลตฟอร์มอื่นต่อท้ายตามลำดับที่ลงชีต */
const platformRank = (p: string) => (platformRaw(p.trim()).toUpperCase() === "GLORY MALL" ? 0 : 1);

/**
 * ตำแหน่งแทรกแถวใหม่ ให้อยู่ในกลุ่ม วันเดียวกัน -> แพลตฟอร์มเดียวกัน -> เรียงตามเวลาเริ่ม (แบบที่ทีมจัดในชีต)
 *   1) ต่อจากแถวสุดท้ายของวัน+แพลตฟอร์มเดียวกันที่เวลาเริ่ม <= slot ใหม่
 *   2) ไม่มี (slot ใหม่เริ่มเร็วสุดของแพลตฟอร์มนั้น) = ก่อนแถวแรกของวัน+แพลตฟอร์มเดียวกัน
 *   3) วันนั้นยังไม่มีแพลตฟอร์มนี้ = ก่อนกลุ่มแรกของวันที่ลำดับต่ำกว่า (GLORY MALL ขึ้นก่อน) ไม่มี = ต่อท้ายกลุ่มวันนั้น
 *   4) ยังไม่มีวันนั้น = ต่อจากวันก่อนหน้าที่ใกล้ที่สุด
 */
export function insertIndex(tab: TabKey, items: Item[], s: Pick<DbSlot, "platform" | "live_date" | "start_time">) {
  const c = COLS[tab];
  const day = dateSerial(s.live_date);
  const start = Math.round(timeSerial(s.start_time) * 1440);
  const rank = platformRank(s.platform);
  let lastLE = -1, firstSame = -1, lastOfDay = -1, firstLower = -1, prevIdx = -1, prevDay = -Infinity;
  items.forEach((it, i) => {
    const dv = it.vals[c.date];
    if (typeof dv !== "number" || dv < 1) return;
    const d = Math.floor(dv);
    if (d === day) {
      lastOfDay = i;
      const p = platformRaw(str(it.vals[c.platform]));
      if (firstLower < 0 && platformRank(p) > rank) firstLower = i;
      if (p !== s.platform) return;
      if (firstSame < 0) firstSame = i;
      const sv = minutes(it.vals[c.start]);
      if (sv !== null && sv <= start) lastLE = i;
    } else if (d < day && d >= prevDay) {
      prevDay = d;
      prevIdx = i;
    }
  });
  if (lastLE >= 0) return lastLE + 1;
  if (firstSame >= 0) return firstSame;
  if (firstLower >= 0) return firstLower;
  if (lastOfDay >= 0) return lastOfDay + 1;
  if (prevIdx >= 0) return prevIdx + 1;
  return items.length;
}

async function writeSlotsToSheet(tab: TabKey, ids: number[]) {
  const table = TABLE_OF[tab];
  const c = COLS[tab];
  const slots = await loadSlots(tab, ids);
  if (!slots.size) return { updated: 0, inserted: 0, removed: 0 };

  const items: Item[] = (await readTab(tab)).map((vals) => ({ vals }));
  const present = sheetContents(tab, items.map((it) => it.vals));
  const byId = new Map<number, Item>();
  const byKey = new Map<string, Item[]>(); // แถวที่ยังไม่มีรหัส (เผื่อจับคู่ด้วยวัน/เวลา)
  const owner = duplicateOwners(tab, items.map((it) => it.vals), slots);
  items.forEach((it, i) => {
    const p = parseRow(tab, it.vals);
    if (p?.id) {
      if (!owner.has(p.id) || owner.get(p.id) === i + 1) byId.set(p.id, it); // ไม่เขียนทับแถวคัดลอก
    } else if (p) byKey.set(keyOf(p), [...(byKey.get(keyOf(p)) ?? []), it]);
  });

  const cellWrites: { item: Item; col: number; value: Cell }[] = [];
  const inserts: number[] = []; // index ตอนแทรก (ตามลำดับ)
  const newItems: { item: Item; slot: DbSlot }[] = [];
  // slot ที่เคยอยู่ในชีตแล้วแต่ตอนนี้หาแถวไม่เจอ = ถูกลบแถวในชีต ห้ามแทรกกลับ
  const wasInSheet = await everInSheet(table, [...slots.keys()].filter((id) => !byId.has(id)));
  const gone: number[] = [];

  for (const s of slots.values()) {
    let it = byId.get(s.id);
    if (!it) {
      it = byKey.get(keyOf(s))?.shift();
      if (it) cellWrites.push({ item: it, col: c.id, value: s.id });
    }
    if (!it && present.ids.has(s.id)) continue; // รหัสอยู่ในแถวที่อ่านไม่ได้ (เช่น เวลาเริ่ม = เวลาจบ) ไม่แทรกซ้ำ
    if (!it && wasInSheet.has(s.id)) {
      gone.push(s.id);
      continue;
    }
    if (!it) {
      const vals: Row = [];
      for (const [col, v] of desiredCells(tab, s)) vals[col] = v;
      vals[c.hourG] = hoursOf(s.start_time, s.end_time);
      vals[c.id] = s.id;
      const item = { vals, isNew: true };
      const idx = insertIndex(tab, items, s);
      items.splice(idx, 0, item);
      inserts.push(idx);
      newItems.push({ item, slot: s });
      byId.set(s.id, item);
      continue;
    }
    let timeChanged = false;
    for (const [col, want] of desiredCells(tab, s)) {
      if (!sameCell(tab, col, it.vals[col], want)) {
        cellWrites.push({ item: it, col, value: want });
        if (col === c.start || col === c.end) timeChanged = true;
      }
    }
    if (timeChanged) cellWrites.push({ item: it, col: c.hourG, value: hoursOf(s.start_time, s.end_time) });
  }

  const api = sheetsApi();
  const rowOf = new Map<Item, number>();
  const reindex = () => items.forEach((it, i) => rowOf.set(it, i + 1));

  // 1) แทรกแถว + คัดลอก checkbox จากแถวข้างเคียง
  if (inserts.length) {
    const sheetId = await sheetIdOf(tab);
    reindex();
    const requests: sheets_v4.Schema$Request[] = inserts.map((idx) => ({
      insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: idx, endIndex: idx + 1 }, inheritFromBefore: idx > 0 },
    }));
    for (const { item } of newItems) {
      const r = rowOf.get(item)! - 1;
      let src = r - 1;
      while (src >= 0 && items[src].isNew) src--;
      if (src < 0) { src = r + 1; while (src < items.length && items[src].isNew) src++; }
      if (src < 0 || src >= items.length) continue;
      requests.push({
        copyPaste: {
          source: { sheetId, startRowIndex: src, endRowIndex: src + 1, startColumnIndex: 0, endColumnIndex: 12 },
          destination: { sheetId, startRowIndex: r, endRowIndex: r + 1, startColumnIndex: 0, endColumnIndex: 12 },
          pasteType: "PASTE_DATA_VALIDATION",
        },
      });
    }
    await api.spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests } });
  }
  reindex();

  // 2) เขียนค่า
  const title = TABS[tab];
  const data: sheets_v4.Schema$ValueRange[] = [];
  const lastCol = LAST_WRITE_COL[tab];
  for (const { item } of newItems) {
    const r = rowOf.get(item)!;
    const row: Cell[] = [];
    for (let col = 1; col <= lastCol; col++) row.push(item.vals[col] ?? "");
    row[c.hourF - 1] = `=SUM(E${r}-D${r})`;
    data.push({ range: `'${title}'!B${r}:${colLetter(lastCol)}${r}`, values: [row] });
    data.push({ range: `'${title}'!${colLetter(c.id)}${r}`, values: [[item.vals[c.id]]] });
  }
  for (const w of cellWrites) {
    const r = rowOf.get(w.item)!;
    data.push({ range: `'${title}'!${colLetter(w.col)}${r}`, values: [[w.value ?? ""]] });
  }
  if (data.length) {
    await api.spreadsheets.values.batchUpdate({
      spreadsheetId: SHEET_ID,
      requestBody: { valueInputOption: "USER_ENTERED", data },
    });
  }
  const removed = gone.length ? await deleteGoneSlots(tab, gone) : 0;
  return { updated: cellWrites.length, inserted: newItems.length, removed };
}

/**
 * จัดกลุ่มแพลตฟอร์มในแต่ละวันให้ GLORY MALL อยู่บนสุด (แถวที่ลงไว้ก่อนแก้ลำดับ) ช่วงวัน from..to (YYYY-MM-DD)
 *   ย้ายทั้งแถว (moveDimension) ข้อมูล / รหัส / สูตรไปกับแถว ลำดับในกลุ่มเดิมไม่เปลี่ยน
 *   ทำเฉพาะวันที่แถวอยู่ติดกันเป็นก้อนเดียว dryRun = นับอย่างเดียว ไม่แก้ชีต
 */
export async function sortDaysGloryFirst(tab: TabKey, from: string, to: string, dryRun = false) {
  const run = async () => {
    const c = COLS[tab];
    const rows = await readTab(tab);
    const lo = dateSerial(from), hi = dateSerial(to);
    const dayOf = (r: Row | undefined) => (typeof r?.[c.date] === "number" ? Math.floor(r[c.date] as number) : NaN);
    // ก้อนของวันเดียวกันที่อยู่ติดกัน [start, end)
    const blocks: { start: number; end: number }[] = [];
    for (let i = 0; i < rows.length;) {
      const d = dayOf(rows[i]);
      let j = i + 1;
      while (j < rows.length && dayOf(rows[j]) === d) j++;
      if (d >= lo && d <= hi) blocks.push({ start: i, end: j });
      i = j;
    }
    const days = new Map<number, number>(); // วัน -> จำนวนก้อน (วันที่แยกหลายก้อนไม่แตะ)
    for (const b of blocks) days.set(dayOf(rows[b.start]), (days.get(dayOf(rows[b.start])) ?? 0) + 1);

    const sheetId = await sheetIdOf(tab);
    const requests: sheets_v4.Schema$Request[] = [];
    let fixedDays = 0, skipped = 0;
    // จากล่างขึ้นบน: ย้ายในวันล่างไม่กระทบเลขแถวของวันบน
    for (const b of [...blocks].reverse()) {
      if ((days.get(dayOf(rows[b.start])) ?? 0) > 1) { skipped++; continue; }
      const order = Array.from({ length: b.end - b.start }, (_, k) => b.start + k); // เลขแถวเดิมตามตำแหน่งปัจจุบัน
      const glory = order.filter((r) => platformRank(str(rows[r][c.platform])) === 0);
      let moved = false;
      glory.forEach((r, k) => {
        const at = order.indexOf(r);
        if (at === k) return; // อยู่ที่แล้ว
        requests.push({
          moveDimension: {
            source: { sheetId, dimension: "ROWS", startIndex: b.start + at, endIndex: b.start + at + 1 },
            destinationIndex: b.start + k,
          },
        });
        order.splice(at, 1);
        order.splice(k, 0, r);
        moved = true;
      });
      if (moved) fixedDays++;
    }
    if (!dryRun && requests.length) {
      for (let i = 0; i < requests.length; i += 200) {
        await sheetsApi().spreadsheets.batchUpdate({ spreadsheetId: SHEET_ID, requestBody: { requests: requests.slice(i, i + 200) } });
      }
    }
    return { days: fixedDays, moves: requests.length, skipped };
  };
  return dryRun ? run() : withSheetLock(run);
}

/**
 * เจ้าของใส่ "มาสาย" ให้ Admin จากเว็บ: เขียนช่องสายของแถวนั้น (แท็บ Admin เสริม คอลัมน์ M) — ช่องเดียวกับที่ทีมพิมพ์เอง
 *   ไลฟ์ชดเชยที่อยู่ช่องเดียวกันเก็บไว้ ("สาย 20 ชดเชย 10" — parseLateMinutes / parseBonusMinutes อ่านได้ทั้งคู่) · late null = ลบเฉพาะสาย
 *   หาแถวจากรหัสในคอลัมน์ V (รหัสซ้ำหลายแถว = แถวที่วัน / เวลาตรงกับ slot) · ไม่เจอ = error (ไม่เขียน)
 */
export async function writeAdminLate(slot: SlotKey & { id: number }, late: number | null, bonus: number | null) {
  const c = COLS.admin;
  const text = [late ? `สาย ${late}` : "", bonus !== null ? `ชดเชย ${bonus}` : ""].filter(Boolean).join(" ");
  const done = await withSheetLock(async () => {
    const rows = await readTab("admin");
    const hits = rows.map((r, i) => ({ r, row: i + 1 })).filter(({ r }) => Number(str(r[c.id])) === slot.id);
    if (!hits.length) throw new Error("ไม่พบแถวของคิวนี้ในชีต (แท็บ Admin เสริม) — ซิงค์ชีตก่อนแล้วลองใหม่");
    const want = { platform: slot.platform, live_date: slot.live_date, start_time: hm(slot.start_time), end_time: hm(slot.end_time) };
    const hit = hits.find(({ r }) => { const p = parseRow("admin", r); return !!p && sameSlot(p, want); }) ?? hits[0];
    await sheetsApi().spreadsheets.values.update({
      spreadsheetId: SHEET_ID, range: `'${TABS.admin}'!${colLetter(c.late)}${hit.row}`,
      valueInputOption: "USER_ENTERED", requestBody: { values: [[text]] },
    });
    return true;
  });
  if (!done) throw new Error("มีงานซิงค์ชีตอื่นกำลังทำอยู่ ลองใหม่อีกครั้งในอีกสักครู่");
}

/** แทรกแถวไม่ได้เพราะแท็บเปิดตัวกรอง (filter) ซ่อนแถวอยู่ — ไม่ใช่ความผิดของงาน ลองใหม่ได้เรื่อยๆ จนกว่าจะปิดตัวกรอง */
export const isFilteredError = (msg: string | null | undefined) => /filtered rows|คัดกรอง/i.test(msg ?? "");

/**
 * เขียนการเปลี่ยนแปลงจากเว็บลงชีต (งานค้างใน sheet_jobs)
 *   เขียนทั้งชุดต่อแท็บ · ชุดพลาด = ลองทีละ slot (slot ที่แทรกแถวไม่ได้ไม่ถ่วง slot อื่นที่แก้แถวเดิม)
 *   พลาดเพราะเปิดตัวกรอง = ไม่นับครั้ง (ลองใหม่รอบหน้า — cron ทุก 15 นาที) · พลาดอย่างอื่น = นับครั้ง ครบ 5 ครั้งเลิกลอง
 *   ค้างนาน = ขึ้นเตือนใน "ข้อมูลที่ควรแก้" หน้าแรก (home.ts)
 */
export async function processSheetJobs() {
  const db = createAdminClient();
  const result = await withSheetLock(async () => {
    let done = 0, failed = 0;
    const skip = new Set<number>(); // พลาดในรอบนี้แล้ว ไม่ลองซ้ำในการเรียกครั้งเดียวกัน
    type Job = { id: number; slot_table: string; slot_id: number; attempts: number };
    const fail = async (list: Job[], msg: string) => {
      failed += list.length;
      for (const j of list) {
        skip.add(j.id);
        await db.from("sheet_jobs").update({ attempts: isFilteredError(msg) ? j.attempts : j.attempts + 1, last_error: msg }).eq("id", j.id);
      }
    };
    const write = async (tab: TabKey, list: Job[]) => {
      await writeSlotsToSheet(tab, [...new Set(list.map((j) => j.slot_id))]);
      await db.from("sheet_jobs").update({ done_at: new Date().toISOString(), last_error: null }).in("id", list.map((j) => j.id));
      done += list.length;
    };
    const msgOf = (err: unknown) => String((err as Error)?.message ?? err).slice(0, 500);
    for (let round = 0; round < 5; round++) {
      const { data, error } = await db.from("sheet_jobs").select("id, slot_table, slot_id, attempts")
        .is("done_at", null).lt("attempts", 5).order("created_at").limit(300);
      if (error) throw error;
      const jobs = ((data ?? []) as Job[]).filter((j) => !skip.has(j.id));
      if (!jobs.length) break;
      // งานของ mc_slots: แยกตามแท็บของ slot (Deal Mc / MC Shopee) · slot ที่ถูกลบไปแล้ว = แท็บ Deal Mc (ไม่มีอะไรให้เขียน งานปิดเอง)
      const mcIds = [...new Set(jobs.filter((j) => j.slot_table === "mc_slots").map((j) => j.slot_id))];
      const shopeeIds = new Set<number>();
      for (let i = 0; i < mcIds.length; i += 200) {
        const { data: rows, error: tabErr } = await db.from("mc_slots").select("id, sheet_tab").in("id", mcIds.slice(i, i + 200));
        if (tabErr) throw tabErr;
        for (const s of rows ?? []) if (tabOfSheetTab(s.sheet_tab) === "shopee") shopeeIds.add(Number(s.id));
      }
      const tabOfJob = (j: Job): TabKey => (j.slot_table === "admin_slots" ? "admin" : shopeeIds.has(j.slot_id) ? "shopee" : "mc");
      for (const tab of ["mc", "admin", "shopee"] as const) {
        const mine = jobs.filter((j) => tabOfJob(j) === tab);
        if (!mine.length) continue;
        try {
          await write(tab, mine);
        } catch (err) {
          console.warn(`เขียนชีตไม่สำเร็จ (${tab}):`, msgOf(err));
          const bySlot = new Map<number, Job[]>();
          for (const j of mine) bySlot.set(j.slot_id, [...(bySlot.get(j.slot_id) ?? []), j]);
          if (bySlot.size === 1) { await fail(mine, msgOf(err)); continue; }
          for (const list of bySlot.values()) {
            try { await write(tab, list); } catch (e) { await fail(list, msgOf(e)); }
          }
        }
      }
    }
    return { done, failed };
  });
  return result ?? { done: 0, failed: 0, skipped: "มีงานซิงค์ชีตอื่นกำลังทำอยู่" };
}

/**
 * ลบแถวในชีตของ slot ที่ถูกลบในเว็บ (ส่งค่าของ slot ก่อนลบมาด้วย · mc_slots ส่ง sheet_tab มาด้วย ไม่ส่ง = แท็บ Deal Mc)
 * ถ้ารหัสอยู่หลายแถว ลบเฉพาะแถวที่แพลตฟอร์ม/วัน/เวลาตรงกับ slot ไม่ลบแถวคัดลอกทิ้งไปด้วย
 */
export async function deleteSheetRows(table: Table, deleted: (SlotKey & { id: number; sheet_tab?: unknown })[]) {
  const tabs: TabKey[] = table === "admin_slots" ? ["admin"] : ["mc", "shopee"];
  await withSheetLock(async () => {
    for (const tab of tabs) {
      const mine = table === "admin_slots" ? deleted : deleted.filter((s) => tabOfSheetTab(s.sheet_tab) === tab);
      if (mine.length) await deleteRowsLocked(tab, mine);
    }
  });
}

/** ตัวทำงานของ deleteSheetRows (เรียกเมื่อถือล็อกชีตอยู่แล้วเท่านั้น) */
async function deleteRowsLocked(tab: TabKey, deleted: (SlotKey & { id: number })[]) {
  const want = new Map(deleted.map((s) => [s.id, { ...s, start_time: hm(s.start_time), end_time: hm(s.end_time) }]));
  const rows = await readTab(tab);
  const found = new Map<number, { i: number; p: SheetSlot }[]>();
  rows.forEach((r, i) => {
    const p = parseRow(tab, r);
    if (p?.id && want.has(p.id)) found.set(p.id, [...(found.get(p.id) ?? []), { i, p }]);
  });
  const idx: number[] = [];
  for (const [id, list] of found) {
    const hits = list.length === 1 ? list : list.filter((x) => sameSlot(x.p, want.get(id)!));
    if (!hits.length) console.warn(`รหัส ${id} อยู่ ${list.length} แถวในชีตแต่ไม่มีแถวไหนตรงกับ slot ที่ลบ จึงไม่ลบแถว`);
    idx.push(...hits.slice(0, 1).map((x) => x.i));
  }
  idx.sort((a, b) => b - a);
  if (!idx.length) return;
  const sheetId = await sheetIdOf(tab);
  await sheetsApi().spreadsheets.batchUpdate({
    spreadsheetId: SHEET_ID,
    requestBody: {
      requests: idx.map((i) => ({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: i, endIndex: i + 1 } } })),
    },
  });
}

// ---------- slot คู่ (Mc <-> Admin ของไลฟ์เดียวกัน) ----------
// พิมพ์แถวใหม่ในแท็บหนึ่ง = สร้างแถวคู่ในอีกแท็บให้ / แก้แพลตฟอร์ม-วัน-เวลา = แถวคู่เปลี่ยนตาม
// ลบแถว (= ยกเลิกไลฟ์) = ลบแถวคู่ในอีกแท็บที่ยังไม่มีคนจอง/รับ

const EXTRA_ADMIN = "Admin เสริม";
const otherTable = (t: Table): Table => (t === "mc_slots" ? "admin_slots" : "mc_slots");
const personColOf = (t: Table) => (t === "mc_slots" ? "mc_id" : "admin_id");

/** slot ในอีกตารางที่แพลตฟอร์ม/วัน/เวลาตรงกัน (ฝั่ง Mc = เฉพาะแท็บ Deal Mc) */
async function findPartners(table: Table, k: SlotKey) {
  const other = otherTable(table);
  const col = personColOf(other);
  let q = createAdminClient().from(other).select(`id, ${col}, is_cancelled`)
    .eq("platform", k.platform).eq("live_date", k.live_date)
    .eq("start_time", hm(k.start_time)).eq("end_time", hm(k.end_time));
  if (other === "mc_slots") q = q.eq("sheet_tab", "mc");
  const { data, error } = await q;
  if (error) throw error;
  return ((data ?? []) as unknown as ({ id: number; is_cancelled: boolean } & Record<string, unknown>)[])
    .map((x) => ({ id: x.id, personId: (x[col] as number | null) ?? null, cancelled: x.is_cancelled === true }));
}

/** slot ใหม่จากชีต (ตั้งแต่วันนี้): ถ้าอีกแท็บยังไม่มี slot คู่ สร้างให้ (แท็บ Admin ใส่หมายเหตุ "Admin เสริม") */
async function mirrorNewSlot(table: Table, k: SlotKey) {
  if (k.live_date < bkkToday() || (await findPartners(table, k)).length) return 0;
  const other = otherTable(table);
  const { error } = await createAdminClient().from(other).insert({
    platform: k.platform, live_date: k.live_date, start_time: hm(k.start_time), end_time: hm(k.end_time),
    ...(other === "admin_slots" ? { remark: EXTRA_ADMIN } : {}),
  });
  if (error) throw error;
  return 1;
}

/** slot ที่ยังใช้อยู่ (ไม่ยกเลิก) ในตารางนี้ ที่แพลตฟอร์ม/วัน/เวลาตรงกัน (ฝั่ง Mc = เฉพาะแท็บ Deal Mc) */
async function liveAt(table: Table, k: SlotKey) {
  let q = createAdminClient().from(table).select("id")
    .eq("platform", k.platform).eq("live_date", k.live_date)
    .eq("start_time", hm(k.start_time)).eq("end_time", hm(k.end_time)).eq("is_cancelled", false);
  if (table === "mc_slots") q = q.eq("sheet_tab", "mc");
  const { data, error } = await q;
  if (error) throw error;
  return (data ?? []).map((x) => x.id as number);
}

/**
 * แก้แพลตฟอร์ม/วัน/เวลาในชีต: ย้าย slot คู่ในอีกแท็บตาม (ไลฟ์ย้ายจริงทั้ง Mc และ Admin)
 *   ย้ายเฉพาะเมื่อแน่ใจว่าเป็นการย้ายไลฟ์ ไม่ใช่การแก้แถวที่ลงวัน/เวลาผิด:
 *   - ที่เดิมมีคู่ตัวเดียว (ไม่งั้นไม่รู้ว่าตัวไหน)
 *   - ที่เดิมไม่เหลือแถวอื่นในแท็บนี้ (ยังเหลือ = แถวคู่เป็นของแถวนั้น เช่น แก้ Mc ที่ลงซ้อนกันผิดวัน)
 *   - ที่ใหม่อีกแท็บยังไม่มีแถว (มีแล้ว = ช่องนั้นมีคู่อยู่แล้ว ย้ายไปจะซ้อนกัน)
 *   เคยพลาด: แก้ Mc 31 -> 30 ต.ค. แล้ว Admin ของวันที่ 31 ถูกย้ายไปซ้อนกับ Admin ของวันที่ 30
 * คืนการเปลี่ยนของ slot คู่ที่มีคนอยู่ (ไว้แจ้งเตือนคนนั้นว่าเวลาเปลี่ยน) · ไม่ได้ย้าย / ไม่มีคน = null
 */
async function mirrorKeyChange(table: Table, id: number, old: SlotKey, row: Record<string, unknown>): Promise<SlotChange | null> {
  const change: Record<string, unknown> = {};
  for (const k of ["platform", "live_date", "start_time", "end_time"] as const) {
    if (k in row && row[k] !== old[k]) change[k] = row[k];
  }
  if (!Object.keys(change).length) return null;
  const partners = await findPartners(table, old);
  if (partners.length !== 1) return null;
  const other = otherTable(table);
  const next = { ...old, ...change } as SlotKey;
  const [ownLeft, otherThere] = await Promise.all([liveAt(table, old), liveAt(other, next)]);
  if (ownLeft.some((x) => x !== id) || otherThere.length) return null;
  const db = createAdminClient();
  const { error } = await db.from(other).update(change).eq("id", partners[0].id);
  if (error) throw error;
  if (partners[0].personId) await db.from("calendar_jobs").insert({ slot_table: other, slot_id: partners[0].id });
  await db.from("booking_logs").insert({
    role: "Sheet", name: TABS[TAB_OF[table]], action: `ย้าย slot คู่ตาม (แก้แพลตฟอร์ม/วัน/เวลาในแท็บ ${TABS[TAB_OF[table]]})`,
    slot_table: other, slot_id: partners[0].id, platform: next.platform, live_date: next.live_date,
    time_range: `${hm(next.start_time)}-${hm(next.end_time)}`, result: "สำเร็จ",
  });
  const [{ id: slot, personId, cancelled }] = partners;
  return personId ? { id: slot, oldPerson: personId, newPerson: personId, oldCancelled: cancelled, was: keyFields(old) } : null;
}

/**
 * ลบแถว = ยกเลิกไลฟ์นั้น: ลบ slot คู่ในอีกแท็บที่ยังไม่มีคนจอง/รับ (DB + แถวในชีต)
 * คู่ที่มีคนแล้วไม่แตะ (ให้ทีมจัดการเอง ระบบอัปเดตหมายเหตุในปฏิทินให้)
 */
async function removeFreePartners(table: Table, gone: (SlotKey & { starts_at: string; ends_at: string })[]) {
  const db = createAdminClient();
  const other = otherTable(table);
  type Partner = SlotKey & { id: number };
  const partners: Partner[] = [];
  for (const s of gone) {
    let q = db.from(other).select("id, platform, live_date, start_time, end_time")
      .eq("platform", s.platform).eq("starts_at", s.starts_at).eq("ends_at", s.ends_at)
      .is(personColOf(other), null).gte("live_date", bkkToday());
    if (other === "mc_slots") q = q.eq("sheet_tab", "mc");
    const { data, error } = await q;
    if (error) throw error;
    partners.push(...((data ?? []) as Partner[]));
  }
  if (!partners.length) return 0;
  const { error } = await db.from(other).delete().in("id", partners.map((p) => p.id));
  if (error) throw error;
  await deleteRowsLocked(TAB_OF[other], partners);
  await db.from("booking_logs").insert(partners.map((p) => ({
    role: "Sheet", name: TABS[TAB_OF[table]], action: `ลบ slot คู่ (ลบแถวในแท็บ ${TABS[TAB_OF[table]]})`,
    slot_table: other, slot_id: p.id, platform: p.platform, live_date: p.live_date,
    time_range: `${hm(p.start_time)}-${hm(p.end_time)}`, result: "สำเร็จ",
  })));
  return partners.length;
}

// ---------- ลบแถวในชีต -> ลบในเว็บ ----------

/** แถวที่ไม่มีแพลตฟอร์ม/วัน/เวลาเลย (ถูกล้างข้อมูล หรือแถวว่าง) */
const isBlankRow = (tab: TabKey, r: Row) => {
  const c = COLS[tab];
  return [c.platform, c.date, c.start, c.end].every((i) => str(r[i]) === "");
};

/** รหัสที่ยังอยู่ในชีต + วัน/เวลาของแถวที่ยังไม่มีรหัส (แถวที่ล้างข้อมูลทั้งแถวแล้วไม่นับ แม้คอลัมน์ V ยังค้าง) */
function sheetContents(tab: TabKey, rows: Row[]) {
  const c = COLS[tab];
  const ids = new Set<number>(), keys = new Set<string>();
  for (const r of rows) {
    if (isBlankRow(tab, r)) continue;
    const id = Number(str(r[c.id]));
    if (Number.isInteger(id) && id > 0) ids.add(id);
    const p = parseRow(tab, r);
    if (p && !p.id) keys.add(keyOf(p));
  }
  return { ids, keys };
}

/** slot ที่เคยอยู่ในชีตแน่ๆ: นำเข้าจากชีต (sheet_row) หรือเคยเขียนลงชีตสำเร็จแล้ว */
async function everInSheet(table: Table, ids: number[]) {
  const db = createAdminClient();
  const out = new Set<number>();
  for (let i = 0; i < ids.length; i += 200) {
    const part = ids.slice(i, i + 200);
    const [imported, written] = await Promise.all([
      db.from(table).select("id").in("id", part).not("sheet_row", "is", null),
      db.from("sheet_jobs").select("slot_id").eq("slot_table", table).in("slot_id", part).not("done_at", "is", null),
    ]);
    if (imported.error) throw imported.error;
    if (written.error) throw written.error;
    for (const x of imported.data ?? []) out.add(x.id);
    for (const x of written.data ?? []) out.add(x.slot_id);
  }
  return out;
}

/**
 * ลบ slot ที่ถูกลบแถวในชีตออกจาก DB (เฉพาะตั้งแต่วันนี้ ของเก่าเก็บไว้ให้สรุปรายเดือน)
 * ลบ event ในปฏิทินก่อน แล้วให้ slot คู่ของอีกฝั่งอัปเดตหมายเหตุใน event (แท็บ MC Shopee ไม่มี slot คู่)
 */
async function deleteGoneSlots(tab: TabKey, ids: number[]) {
  const db = createAdminClient();
  const table = TABLE_OF[tab];
  const personCol = table === "mc_slots" ? "mc_id" : "admin_id";
  type Gone = SlotKey & {
    id: number; starts_at: string; ends_at: string; calendar_email: string | null; calendar_event_id: string | null;
    is_cancelled: boolean; confirmed: boolean | null;
  } & Record<string, unknown>;
  const rows: Gone[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await db.from(table)
      .select(`id, platform, live_date, start_time, end_time, starts_at, ends_at, is_cancelled, confirmed, ${personCol}${table === "mc_slots" ? ", sheet_tab" : ""}, calendar_email, calendar_event_id`)
      .in("id", ids.slice(i, i + 200)).gte("live_date", bkkToday());
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as Gone[]));
  }
  if (!rows.length) return 0;

  const calendarFailed = new Set<number>();
  for (const s of rows) {
    if (!s.calendar_email || !s.calendar_event_id) continue;
    try {
      await deleteCalendarEvent(s.calendar_email, s.calendar_event_id);
    } catch (err) {
      calendarFailed.add(s.id);
      console.warn(`ลบ event ของ slot ${s.id} ไม่สำเร็จ:`, err);
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const { error } = await db.from(table).delete().in("id", rows.slice(i, i + 200).map((s) => s.id));
    if (error) throw error;
  }
  if (tab !== "shopee") {
    await removeFreePartners(table, rows);

    // slot คู่ของอีกฝั่ง: หมายเหตุใน event มีชื่อคนของ slot ที่ถูกลบ
    const other: Table = table === "mc_slots" ? "admin_slots" : "mc_slots";
    const otherCol = other === "mc_slots" ? "mc_id" : "admin_id";
    const partnerJobs: { slot_table: Table; slot_id: number }[] = [];
    for (const s of rows.filter((x) => x[personCol])) {
      let q = db.from(other).select("id")
        .eq("platform", s.platform).eq("starts_at", s.starts_at).eq("ends_at", s.ends_at).not(otherCol, "is", null);
      if (other === "mc_slots") q = q.eq("sheet_tab", "mc");
      const { data } = await q;
      for (const p of data ?? []) partnerJobs.push({ slot_table: other, slot_id: p.id });
    }
    if (partnerJobs.length) await db.from("calendar_jobs").insert(partnerJobs);
  }

  await db.from("booking_logs").insert(rows.map((s) => ({
    role: "Sheet", name: TABS[tab], action: "ลบ slot (ลบแถวในชีต)",
    slot_table: table, slot_id: s.id, platform: s.platform, live_date: s.live_date,
    time_range: `${hm(s.start_time)}-${hm(s.end_time)}`,
    result: calendarFailed.has(s.id) ? "ลบแล้ว แต่ลบ event ในปฏิทินไม่สำเร็จ" : "สำเร็จ",
  })));
  console.log(`ลบ slot ที่ถูกลบแถวในชีต (${TABS[tab]}): ${rows.map((s) => s.id).join(", ")}`);
  // คนที่ถือคิวที่ถูกลบ = แจ้งว่าถูกเอาออก (เดิมหายเงียบ ผู้ใช้เจอ 2026-12-07) · slot ลบไปแล้ว จึงส่งข้อมูล slot ให้เอง
  const held = rows.filter((s) => s[personCol] && !s.is_cancelled);
  if (held.length) {
    await notifySlotChanges(table,
      held.map((s) => ({ id: s.id, oldPerson: s[personCol] as number, newPerson: null, oldCancelled: false })), "",
      held.map((s) => ({
        id: s.id, platform: s.platform, live_date: s.live_date, start_time: s.start_time, end_time: s.end_time,
        starts_at: s.starts_at, ends_at: s.ends_at, is_cancelled: false, confirmed: s.confirmed, person: s[personCol] as number,
        sheet_tab: (s.sheet_tab as string | null | undefined) ?? null,
      })));
  }
  return rows.length;
}

/**
 * หา slot ตั้งแต่วันนี้ที่เคยอยู่ในชีตแต่ตอนนี้ไม่มีแถวแล้ว แล้วลบออกจาก DB (เรียกภายใต้ล็อกชีต)
 * ข้าม slot ที่เว็บเพิ่งสร้าง/แก้แต่ยังไม่ได้เขียนลงชีต · เทียบเฉพาะ slot ของแท็บนี้ (mc_slots มีสองแท็บ)
 */
async function removeMissing(tab: TabKey, rows: Row[]) {
  const gone = await goneFromSheet(tab, rows);
  return gone.length ? deleteGoneSlots(tab, gone) : 0;
}

/** รหัส slot ตั้งแต่วันนี้ที่ไม่มีแถวในชีตแล้ว (= ซิงค์จะลบ) · หายเกินครึ่ง = throw ไม่ลบให้อัตโนมัติ · ไม่เขียนอะไร */
async function goneFromSheet(tab: TabKey, rows: Row[]): Promise<number[]> {
  const db = createAdminClient();
  const table = TABLE_OF[tab], sheetTab = sheetTabOf(tab);
  type Future = SlotKey & { id: number };
  const future: Future[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select("id, platform, live_date, start_time, end_time").gte("live_date", bkkToday());
    if (sheetTab) q = q.eq("sheet_tab", sheetTab);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    future.push(...((data ?? []) as Future[]));
    if (!data || data.length < 1000) break;
  }

  const present = sheetContents(tab, rows);
  const missing = future.filter((s) => !present.ids.has(s.id) && !present.keys.has(keyOf(s))).map((s) => s.id);
  if (!missing.length) return [];

  const known = await everInSheet(table, missing);
  const pending = new Set<number>();
  for (let i = 0; i < missing.length; i += 200) {
    const { data: jobs, error } = await db.from("sheet_jobs").select("slot_id")
      .eq("slot_table", table).is("done_at", null).in("slot_id", missing.slice(i, i + 200));
    if (error) throw error;
    for (const j of jobs ?? []) pending.add(j.slot_id);
  }
  const gone = missing.filter((id) => known.has(id) && !pending.has(id));
  if (!gone.length) return [];

  // กันพลาด: ถ้าหายไปเกินครึ่ง อาจอ่านชีตผิด/คอลัมน์ V ถูกล้าง ไม่ลบให้อัตโนมัติ
  if (gone.length > 20 && gone.length > future.length / 2) {
    throw new Error(
      `slot ในแท็บ "${TABS[tab]}" หายจากชีต ${gone.length} จาก ${future.length} slot ` +
      "ระบบจึงไม่ลบให้อัตโนมัติ (ตรวจว่าคอลัมน์ V ไม่ถูกลบ) ถ้าตั้งใจลบจริง ให้ลบใน \"จัดการ slot\" ของเว็บ",
    );
  }
  return gone;
}

/**
 * วันที่ผ่านมาแล้ว (ย้อนหลังไม่เกิน 120 วัน) ที่ชีตยังมีแถวของวันนั้นอยู่ แต่ slot ในระบบไม่มีแถวในชีตแล้ว
 *   = แถวถูกแก้ / ลบในชีต -> ยกเลิก slot นั้นในระบบ = สถานะ "แคน" (ไม่ลบ: ประวัติ / หลักฐาน / GMV ยังอยู่)
 *   เดิมเก็บไว้ทั้งหมด ทำให้แถวเก่าค้างซ้อนกับแถวใหม่ (ค่าจ้างนับซ้ำ / หน้าหลักฐานแสดงชื่อ Admin ของแถวเก่า เช่น 2 ต.ค. 2026)
 *   วันที่ไม่มีในชีตเลย (ลบทั้งเดือนออกจากชีตเพื่อเก็บถาวร) = ไม่แตะ ยังเก็บไว้ให้สรุปรายเดือนเหมือนเดิม
 */
async function cancelPastMissing(tab: TabKey, rows: Row[]) {
  const db = createAdminClient();
  const table = TABLE_OF[tab], sheetTab = sheetTabOf(tab);
  const today = bkkToday();
  const dates = new Set(rows.map((r) => parseRow(tab, r)?.live_date).filter((d): d is string => !!d && d < today));
  if (!dates.size) return 0;
  type Past = SlotKey & { id: number };
  const past: Past[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db.from(table).select("id, platform, live_date, start_time, end_time")
      .gte("live_date", addDays(today, -120)).lt("live_date", today).eq("is_cancelled", false);
    if (sheetTab) q = q.eq("sheet_tab", sheetTab);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    past.push(...((data ?? []) as Past[]));
    if (!data || data.length < 1000) break;
  }
  const present = sheetContents(tab, rows);
  const missing = past.filter((s) => dates.has(s.live_date) && !present.ids.has(s.id) && !present.keys.has(keyOf(s))).map((s) => s.id);
  if (!missing.length) return 0;
  // กันพลาด: หายพร้อมกันเยอะ อาจอ่านชีตผิด / คอลัมน์ V ถูกล้าง -> ไม่ยกเลิกให้อัตโนมัติ
  if (missing.length > 20) {
    throw new Error(`slot ย้อนหลังในแท็บ "${TABS[tab]}" ไม่มีแถวในชีต ${missing.length} slot ระบบจึงไม่ยกเลิกให้อัตโนมัติ (ตรวจว่าคอลัมน์ V ไม่ถูกลบ)`);
  }
  const known = await everInSheet(table, missing);
  const { data: jobs, error: jobErr } = await db.from("sheet_jobs").select("slot_id").eq("slot_table", table).is("done_at", null).in("slot_id", missing);
  if (jobErr) throw jobErr;
  const pending = new Set((jobs ?? []).map((j) => j.slot_id));
  const gone = past.filter((s) => missing.includes(s.id) && known.has(s.id) && !pending.has(s.id));
  if (!gone.length) return 0;
  // ยกเลิก = ตั้งสถานะ "แคน" (is_cancelled คิดจากสถานะเอง เขียนตรงไม่ได้)
  // งานเขียนชีตที่เกิดจากการแก้นี้ไม่ต้องทำ (แถวไม่มีในชีตแล้ว และระบบไม่แทรกแถวที่เคยอยู่ในชีตกลับเข้าไปอยู่แล้ว)
  const ids = gone.map((s) => s.id);
  const { data: lastJob } = await db.from("sheet_jobs").select("id").order("id", { ascending: false }).limit(1).maybeSingle();
  const { error } = await db.from(table).update({ status: "แคน" }).in("id", ids);
  if (error) throw error;
  await db.from("sheet_jobs").update({ done_at: new Date().toISOString(), last_error: "ยกเลิก slot ย้อนหลังที่ไม่มีแถวในชีตแล้ว ไม่ต้องเขียนกลับ" })
    .eq("slot_table", table).in("slot_id", ids).gt("id", Number(lastJob?.id ?? 0)).is("done_at", null);
  await db.from("booking_logs").insert(gone.map((s) => ({
    role: "Sheet", name: TABS[tab], action: "ยกเลิก slot ย้อนหลัง (แถวถูกแก้ / ลบในชีตแล้ว)",
    slot_table: table, slot_id: s.id, platform: s.platform, live_date: s.live_date, time_range: `${hm(s.start_time)}-${hm(s.end_time)}`, result: "สำเร็จ",
  })));
  console.log(`ยกเลิก slot ย้อนหลังที่ไม่มีแถวในชีตแล้ว (${table}): ${gone.map((s) => s.id).join(", ")}`);
  return gone.length;
}

/** เรียกเมื่อมีการลบแถวในแท็บ (Apps Script onChange) / ซิงค์ทั้งหมด / cron */
export async function removeSlotsDeletedInSheet(tab: TabKey) {
  const result = await withSheetLock(async () => {
    const rows = await readTab(tab);
    return (await removeMissing(tab, rows)) + (await cancelPastMissing(tab, rows));
  });
  if (result === null) throw new Error("ระบบกำลังซิงค์ชีตอยู่ กรุณาลองใหม่อีกครั้ง");
  return { removed: result };
}

// ---------- ชีต -> เว็บ ----------

type Field = "platform" | "date" | "start" | "end" | "campaign" | "person" | "confirm" | "status" | "remark" | "late" | "bonus";
const FIELDS: Field[] = ["platform", "date", "start", "end", "campaign", "person", "confirm", "status", "remark", "late", "bonus"];

/**
 * อัปเดต DB ตามแถวในชีต
 *   rowNumbers: เลขแถว (เริ่ม 1) ที่ถูกแก้ ไม่ระบุ = ทุกแถว (ซิงค์ทั้งหมด)
 *   cols: ช่วงคอลัมน์ที่ถูกแก้ (เริ่ม 1) ใช้อัปเดตเฉพาะฟิลด์นั้น ไม่ทับค่าที่เว็บเพิ่งเปลี่ยนในช่องอื่น
 *   openAlerts: ซิงค์ทั้งหมดแต่ยังคืน newOpen (slot ที่เพิ่งเปิดรับ Admin เสริม) ไว้แจ้งเตือน — ใช้กับซิงค์ทุกชั่วโมงของ cron
 *     (ปุ่มซิงค์ทั้งหมดไม่แจ้ง slot ว่างใหม่ กันแจ้งรัว · การแก้ remark ในชีตบางครั้งไม่เข้าเว็บ ผู้ใช้เจอ 2026-11-23)
 *   mirrored: slot คู่ในอีกแท็บที่ถูกย้ายวัน / เวลาตาม และมีคนอยู่ (แก้รายแถวเท่านั้น · คนละตารางกับ changes)
 *   changes: คิวที่เปลี่ยนคน / สถานะ / แพลตฟอร์ม-วัน-เวลา (ทั้งแก้รายแถวและซิงค์ทั้งหมด) — ซิงค์ทั้งหมดต้องส่งต่อให้ reportSyncChanges
 *     (เดิมซิงค์ทั้งหมดเปลี่ยนคนเงียบๆ: Mc ทีโน่หลุด 8 คิวโดยไม่รู้ตัว ผู้ใช้เจอ 2026-12-07)
 */
export async function applySheetEdits(tab: TabKey, rowNumbers?: number[], cols?: [number, number], opts: { openAlerts?: boolean } = {}) {
  const result = await withSheetLock(async () => {
    const db = createAdminClient();
    const table = TABLE_OF[tab];
    const c = COLS[tab];
    // งานเขียนชีตที่มีอยู่ก่อนเริ่ม (งานที่เกิดหลังจากนี้จากการอัปเดตของเราเอง = เสียงสะท้อน ต้องยกเลิก ดูท้ายฟังก์ชัน)
    const { data: lastJob } = await db.from("sheet_jobs").select("id").order("id", { ascending: false }).limit(1).maybeSingle();
    const jobsBefore = Number(lastJob?.id ?? 0);
    const touched: number[] = []; // slot ที่อัปเดต/สร้างจากชีตรอบนี้
    const all = await readTab(tab);
    const targets = (rowNumbers ?? all.map((_, i) => i + 1))
      .map((r) => ({ r, p: parseRow(tab, all[r - 1] ?? []) }))
      .filter((x): x is { r: number; p: SheetSlot } => !!x.p);

    // ฟิลด์ที่อยู่ในช่วงคอลัมน์ที่ถูกแก้
    const colOf: Record<Field, number> = {
      platform: c.platform, date: c.date, start: c.start, end: c.end,
      campaign: tab === "mc" ? COLS.mc.campaign : -1, person: c.person, confirm: c.confirm, status: c.status, remark: c.remark,
      late: c.late,
      bonus: c.late, // ไลฟ์ชดเชย "+10" อยู่ช่องเดียวกับเวลาสาย (Mc = L / Admin = M)
    };
    const fields = FIELDS.filter((f) => colOf[f] >= 0 && (!cols || (colOf[f] + 1 >= cols[0] && colOf[f] + 1 <= cols[1])));

    const ids = targets.map((x) => x.p.id).filter((x): x is number => !!x);
    const slots = rowNumbers ? await loadSlots(tab, ids) : await loadSlots(tab);
    const sheetTab = sheetTabOf(tab);

    // ซิงค์ทั้งหมด: ข้าม slot ที่เว็บเพิ่งเปลี่ยนแต่ยังไม่ได้เขียนลงชีต (ไม่งั้นค่าในเว็บจะถูกทับ)
    const pending = new Set<number>();
    if (!rowNumbers) {
      const { data } = await db.from("sheet_jobs").select("slot_id").eq("slot_table", table).is("done_at", null);
      for (const j of data ?? []) pending.add(j.slot_id);
    }

    // รายชื่อคน (ชื่อ -> id) สร้างให้ถ้ายังไม่มี (เหมือนตอนนำเข้า · ชื่อใหม่จากแท็บ MC Shopee = ทีม Shopee)
    const role = isMcTab(tab) ? "mc" : "admin";
    const { data: staffRows, error: staffErr } = await db.from("staff").select("id, name").eq("role", role);
    if (staffErr) throw staffErr;
    const staffId = new Map((staffRows ?? []).map((s) => [s.name, s.id as number]));
    const missing = [...new Set(targets.map((x) => x.p.person).filter((n) => n && !staffId.has(n)))];
    if (missing.length) {
      const { data, error } = await db.from("staff")
        .insert(missing.map((name) => ({ role, name, ...(tab === "shopee" ? { live_platform: "shopee" } : {}) }))).select("id, name");
      if (error) throw error;
      for (const s of data ?? []) staffId.set(s.name, s.id);
    }

    const personCol = isMcTab(tab) ? "mc_id" : "admin_id";
    const toRow = (p: SheetSlot, only: Field[]) => {
      const row: Record<string, unknown> = {};
      if (only.includes("platform")) row.platform = p.platform;
      if (only.includes("date")) row.live_date = p.live_date;
      if (only.includes("start")) row.start_time = p.start_time;
      if (only.includes("end")) row.end_time = p.end_time;
      if (only.includes("campaign") && tab === "mc") row.campaign = p.campaign;
      if (only.includes("person")) row[personCol] = p.person ? staffId.get(p.person) ?? null : null;
      if (only.includes("confirm")) row.confirmed = p.confirmed;
      if (only.includes("status")) row.status = p.status;
      if (only.includes("remark")) row.remark = p.remark;
      if (only.includes("late")) row.late_minutes = p.late;
      if (only.includes("bonus")) row.bonus_minutes = p.bonus;
      return row;
    };
    const differs = (s: DbSlot, row: Record<string, unknown>) => Object.entries(row).some(([k, v]) => {
      const cur: unknown = {
        platform: s.platform, live_date: s.live_date, start_time: s.start_time, end_time: s.end_time,
        campaign: s.campaign ?? "", [personCol]: s.personId, confirmed: s.confirmed, status: s.status, remark: s.remark,
        late_minutes: s.late,
        bonus_minutes: s.bonus,
      }[k];
      return (cur ?? null) !== (v ?? null);
    });

    let updated = 0, created = 0, paired = 0;
    // แก้รายแถว: เปลี่ยนคน / สถานะ → แจ้งเตือนคนที่ได้ / เสียคิว (ซิงค์ทั้งหมดไม่แจ้ง กันแจ้งรัว)
    const changes: SlotChange[] = [], mirrored: SlotChange[] = [];
    const newOpen: number[] = []; // แถวใหม่ที่ยังไม่มีคน = slot ว่างใหม่ → แจ้งคนที่จองได้
    const calendar: { slot_table: Table; slot_id: number }[] = [];
    const idWrites: sheets_v4.Schema$ValueRange[] = [];
    // แถวคัดลอกที่ติดรหัสของแถวอื่นมา = slot ใหม่ (สร้างใหม่แล้วเขียนรหัสใหม่ทับ) ไม่ใช่การแก้ slot เดิม
    const owner = duplicateOwners(tab, all, slots);
    const present = sheetContents(tab, all);
    // ซิงค์ทั้งหมด: slot ทั้งแท็บตามแพลตฟอร์ม + วัน + เวลา (ใช้ผูกแถวที่ยังไม่มีรหัส) + แถวที่ต้องสร้าง slot ใหม่
    const byKeyAll = new Map<string, DbSlot[]>();
    if (!rowNumbers) for (const s of slots.values()) byKeyAll.set(keyOf(s), [...(byKeyAll.get(keyOf(s)) ?? []), s]);
    const toCreate: { r: number; p: SheetSlot }[] = [];

    for (const { r, p } of targets) {
      if (p.id && owner.has(p.id) && owner.get(p.id) !== r) {
        console.warn(`แถว ${r} ในแท็บ ${TABS[tab]} มีรหัส ${p.id} ซ้ำกับแถว ${owner.get(p.id)} จึงสร้างเป็น slot ใหม่`);
        p.id = null;
      }
      // แก้แถวที่รหัสไม่มีในระบบแล้ว (เช่น ลบแถวแล้วกดย้อนกลับ) = สร้าง slot ใหม่ให้แถวนี้
      if (p.id && rowNumbers && !slots.has(p.id)) {
        console.warn(`แถว ${r} ในแท็บ ${TABS[tab]} มีรหัส ${p.id} ที่ไม่มีในระบบแล้ว จึงสร้างเป็น slot ใหม่`);
        p.id = null;
      }
      if (p.id) {
        const s = slots.get(p.id);
        if (!s || pending.has(p.id)) continue; // ลบในเว็บแล้ว / เว็บเพิ่งแก้
        const row = toRow(p, fields);
        if (!Object.keys(row).length || !differs(s, row)) continue;
        const { error } = await db.from(table).update(row).eq("id", p.id);
        if (error) throw error;
        calendar.push({ slot_table: table, slot_id: p.id });
        touched.push(p.id);
        updated++;
        // แก้หมายเหตุเป็น "Admin เสริม" ใน slot Admin ที่ยังว่าง = เปิดรับ Admin เสริม (notifyNewSlots ตรวจ needs_extra_admin เอง)
        if ((rowNumbers || opts.openAlerts) && tab === "admin" && "remark" in row && row.remark !== s.remark && !s.personId && !row[personCol]) newOpen.push(p.id);
        // ซิงค์ทั้งหมดก็เก็บด้วย: ผู้เรียกแจ้งเตือน + บันทึกประวัติ (reportSyncChanges) ไม่เปลี่ยนคนเงียบๆ อีก (ผู้ใช้เจอ 2026-12-07)
        //   แก้วัน / เวลา / ช่องของคิวที่มีคน = เก็บค่าเดิมไว้บอกคนนั้นด้วย (เดิมเปลี่ยนเวลาแล้วไม่มีแจ้งเตือน ผู้ใช้ขอ 2026-12-22)
        const moved = (["platform", "live_date", "start_time", "end_time"] as const).some((k) => k in row && row[k] !== s[k]);
        if (personCol in row || "status" in row || moved) {
          changes.push({
            id: p.id, oldPerson: s.personId, newPerson: personCol in row ? (row[personCol] as number | null) : s.personId, oldCancelled: s.cancelled,
            ...(moved ? { was: keyFields(s) } : {}),
          });
        }
        if (rowNumbers && tab !== "shopee") {
          const pair = await mirrorKeyChange(table, p.id, s, row);
          if (pair) mirrored.push(pair);
        }
      } else {
        // มี slot นี้อยู่แล้วแต่ยังไม่มีแถวในชีต (เช่น ระบบเพิ่งสร้างเป็นแถวคู่ให้ แต่ยังเขียนลงชีตไม่ทัน / ซิงค์รอบก่อนหมดเวลาก่อนเขียนรหัส)
        // = ผูกแถวนี้กับ slot เดิม ไม่สร้างซ้ำ (เฉพาะ slot ของแท็บนี้)
        //   ซิงค์ทั้งหมด: หาจาก slot ทั้งแท็บที่โหลดไว้แล้ว (ไม่ยิงฐานข้อมูลทีละแถว — แถวเยอะจะเกินเวลา 60 วินาที)
        let unplaced: { id: number; slot?: DbSlot } | undefined;
        if (rowNumbers) {
          let sameQ = db.from(table).select("id")
            .eq("platform", p.platform).eq("live_date", p.live_date).eq("start_time", p.start_time).eq("end_time", p.end_time);
          if (sheetTab) sameQ = sameQ.eq("sheet_tab", sheetTab);
          const { data: same, error: sameErr } = await sameQ;
          if (sameErr) throw sameErr;
          unplaced = (same ?? []).find((x) => !present.ids.has(x.id));
        } else {
          const s = (byKeyAll.get(keyOf(p)) ?? []).find((x) => !present.ids.has(x.id));
          unplaced = s ? { id: s.id, slot: s } : undefined;
        }
        let id: number;
        if (unplaced) {
          id = unplaced.id;
          const row = toRow(p, FIELDS);
          // ค่าตรงกับในชีตอยู่แล้ว = แค่ผูกรหัส ไม่ต้องอัปเดต
          if (!unplaced.slot || differs(unplaced.slot, row)) {
            const { error } = await db.from(table).update(row).eq("id", id);
            if (error) throw error;
          }
          const was = unplaced.slot;
          if (was && (was.personId !== (row[personCol] ?? null) || was.status !== row.status)) {
            changes.push({ id, oldPerson: was.personId, newPerson: (row[personCol] as number | null) ?? null, oldCancelled: was.cancelled });
          }
          updated++;
        } else if (!rowNumbers) {
          // ซิงค์ทั้งหมด: slot ใหม่สร้างทีละชุดหลังจบรอบ (ด้านล่าง)
          toCreate.push({ r, p });
          continue;
        } else {
          const { data, error } = await db.from(table)
            .insert({ ...toRow(p, FIELDS), ...(tab === "shopee" ? { sheet_tab: "shopee" } : {}) }).select("id").single();
          if (error) throw error;
          id = data.id;
          created++;
          const person = p.person ? staffId.get(p.person) ?? null : null;
          if (rowNumbers && person) changes.push({ id, oldPerson: null, newPerson: person, oldCancelled: false });
          else if (rowNumbers) newOpen.push(id);
          if (rowNumbers && tab !== "shopee") paired += await mirrorNewSlot(table, p);
        }
        present.ids.add(id);
        touched.push(id);
        idWrites.push({ range: `'${TABS[tab]}'!${colLetter(c.id)}${r}`, values: [[id]] });
        // slot เดิมอาจมีคนอยู่แล้ว (มี event ในปฏิทิน) -> sync ปฏิทินเสมอ
        if (p.person || unplaced) calendar.push({ slot_table: table, slot_id: id });
      }
    }

    // ซิงค์ทั้งหมด: สร้าง slot ใหม่ทีละชุด (จับคู่รหัสที่ได้กลับกับแถวด้วยแพลตฟอร์ม + วัน + เวลา)
    for (let i = 0; i < toCreate.length; i += 200) {
      const part = toCreate.slice(i, i + 200);
      const { data, error } = await db.from(table)
        .insert(part.map(({ p }) => ({ ...toRow(p, FIELDS), ...(tab === "shopee" ? { sheet_tab: "shopee" } : {}) })))
        .select("id, platform, live_date, start_time, end_time");
      if (error) throw error;
      const made = new Map<string, number[]>();
      for (const x of (data ?? []) as (SlotKey & { id: number })[]) made.set(keyOf(x), [...(made.get(keyOf(x)) ?? []), Number(x.id)]);
      for (const { r, p } of part) {
        const id = made.get(keyOf(p))?.shift();
        if (!id) continue;
        created++;
        present.ids.add(id);
        touched.push(id);
        idWrites.push({ range: `'${TABS[tab]}'!${colLetter(c.id)}${r}`, values: [[id]] });
        if (p.person) {
          calendar.push({ slot_table: table, slot_id: id });
          const person = staffId.get(p.person) ?? null;
          if (person) changes.push({ id, oldPerson: null, newPerson: person, oldCancelled: false });
        }
        // แถวใหม่ที่ยังว่าง (ซิงค์ทุกชั่วโมง) = slot ว่างใหม่ → แจ้งคนที่จองได้ (notifyNewSlots ตรวจ needs_extra_admin เอง)
        else if (opts.openAlerts) newOpen.push(id);
      }
    }

    if (idWrites.length) {
      await sheetsApi().spreadsheets.values.batchUpdate({
        spreadsheetId: SHEET_ID,
        requestBody: { valueInputOption: "RAW", data: idWrites },
      });
    }
    if (calendar.length) await db.from("calendar_jobs").insert(calendar);

    // ยกเลิกงาน "เขียนชีตกลับ" ที่เกิดจากการอัปเดตของเราเอง: ค่ามาจากชีตอยู่แล้ว ถ้าปล่อยไว้
    // แล้วผู้ใช้แก้ช่องเดิมซ้ำภายในไม่กี่วินาที งานนี้จะเขียนค่าเก่าทับค่าที่เพิ่งแก้ (เช่น ลบชื่อแล้วชื่อเด้งกลับ)
    // งานของฝั่งเว็บที่มีอยู่ก่อนเริ่มรอบนี้ (id <= jobsBefore) ไม่แตะ / slot คู่ในอีกแท็บไม่แตะ (คนละตาราง)
    for (let i = 0; i < touched.length; i += 200) {
      await db.from("sheet_jobs").update({ done_at: new Date().toISOString(), last_error: "ค่ามาจากชีต ไม่ต้องเขียนกลับ" })
        .eq("slot_table", table).in("slot_id", touched.slice(i, i + 200)).gt("id", jobsBefore).is("done_at", null);
    }

    // ซิงค์ทั้งหมด หรือมีแถวถูกล้างข้อมูลทั้งแถว (เลือกแถวแล้วกด Delete ซึ่งรหัสในคอลัมน์ V อาจหายไปด้วย)
    // = ตรวจหา slot ที่ไม่มีแถวในชีตแล้วลบออก
    const cleared = rowNumbers?.some((r) => isBlankRow(tab, all[r - 1] ?? [])) ?? true;
    const removed = cleared ? (await removeMissing(tab, all)) + (await cancelPastMissing(tab, all)) : 0;
    return { updated, created, removed, paired, changes, mirrored, newOpen };
  });
  if (!result) throw new Error("ระบบกำลังซิงค์ชีตอยู่ กรุณาลองใหม่อีกครั้ง");
  return result;
}

// ---------- ซิงค์ทั้งหมด: ดูก่อน / แจ้งเตือน + ประวัติ / เตือนเจ้าของเมื่อไม่ตรงกัน ----------
// ผู้ใช้เจอ 2026-12-07: การแก้ชีตไม่เข้าเว็บ ~42 ชม. (28–30 พ.ย.) แล้วกดซิงค์ทั้งหมดเอา Mc ทีโน่ออก 8 คิวเงียบๆ

/**
 * ซิงค์ทั้งแท็บจะเปลี่ยน "คน" ในคิวไหนบ้าง (อ่านอย่างเดียว ไม่เขียนอะไร)
 *   ข้าม slot ที่เว็บเพิ่งแก้แต่ยังไม่ได้เขียนลงชีต (เหมือนตอนซิงค์จริง) · เรียก processSheetJobs ก่อนจะได้ผลตรงที่สุด
 *   error = ส่วนที่ซิงค์จะไม่ทำให้อัตโนมัติ (เช่น slot หายจากชีตเกินครึ่ง)
 */
export async function previewSheetSync(tab: TabKey): Promise<{ diffs: SheetDiff[]; error: string | null }> {
  const db = createAdminClient();
  const table = TABLE_OF[tab];
  const [all, slots, staff, jobs] = await Promise.all([
    readTab(tab),
    loadSlots(tab),
    db.from("staff").select("id, name").eq("role", isMcTab(tab) ? "mc" : "admin"),
    db.from("sheet_jobs").select("slot_id").eq("slot_table", table).is("done_at", null),
  ]);
  if (staff.error) throw staff.error;
  if (jobs.error) throw jobs.error;
  const staffId = new Map((staff.data ?? []).map((s) => [String(s.name), Number(s.id)]));
  const pending = new Set((jobs.data ?? []).map((j) => Number(j.slot_id)));
  const diffs = personDiffs(tab, all, slots, staffId, { pending, owner: duplicateOwners(tab, all, slots) });
  let error: string | null = null;
  try {
    diffs.push(...removeDiffs(tab, slots, await goneFromSheet(tab, all)));
  } catch (err) {
    error = String((err as Error)?.message ?? err);
  }
  return { diffs: sortDiffs(diffs), error };
}

/**
 * หลังซิงค์ทั้งแท็บ (ปุ่มซิงค์ทั้งหมด / cron รายชั่วโมง): บันทึกประวัติการเปลี่ยนคน + แจ้งคนที่ได้ / เสียคิว
 *   ประวัติ: ใส่คน = SYNC_TAKE · เอาออก = SYNC_RELEASE (หน้าสรุป "คิวหลุด" นับด้วย) · by = คนกดปุ่ม หรือ { role: "Sheet" } ถ้าระบบทำเอง
 *     สลับคน A → B = 2 แถว (เอา A ออก แล้วใส่ B) · ชื่อคนต่อท้ายในวงเล็บ เช่น "ซิงค์จากชีต: เอาคนออก (Mc ทีโน่)" (drops.ts อ่านชื่อจากตรงนี้)
 *   การแก้ทีละแถวในชีตยังแจ้งเตือนที่ /api/sync/sheet เหมือนเดิม (ไม่บันทึกประวัติ)
 */
export async function reportSyncChanges(tab: TabKey, changes: SlotChange[], by: { email: string | null; role: string; name: string }) {
  const table = TABLE_OF[tab];
  const moved = changes.filter((c) => c.oldPerson !== c.newPerson);
  if (moved.length) {
    try {
      const db = createAdminClient();
      const ids = [...new Set(moved.map((c) => c.id))];
      const people = [...new Set(moved.flatMap((c) => [c.oldPerson, c.newPerson]).filter((x): x is number => !!x))];
      const [slots, staff] = await Promise.all([
        db.from(table).select("id, platform, live_date, start_time, end_time").in("id", ids),
        db.from("staff").select("id, name").in("id", people.length ? people : [0]),
      ]);
      const slot = new Map(((slots.data ?? []) as (SlotKey & { id: number })[]).map((s) => [Number(s.id), s]));
      const label = isMcTab(tab) ? "Mc" : "Admin";
      const nameOf = new Map((staff.data ?? []).map((s) => [Number(s.id), `${label} ${s.name}`]));
      const row = (id: number, action: string, person: number) => {
        const s = slot.get(id);
        const who = nameOf.get(person);
        return {
          email: by.email, role: by.role, name: by.name, action: who ? `${action} (${who})` : action,
          slot_table: table, slot_id: id, platform: s?.platform ?? null, live_date: s?.live_date ?? null,
          time_range: s ? `${hm(s.start_time)}-${hm(s.end_time)}` : null, result: "สำเร็จ",
        };
      };
      const { error } = await db.from("booking_logs").insert(moved.flatMap((c) => [
        ...(c.oldPerson ? [row(c.id, SYNC_RELEASE, c.oldPerson)] : []),
        ...(c.newPerson ? [row(c.id, SYNC_TAKE, c.newPerson)] : []),
      ]));
      if (error) throw error;
    } catch (err) {
      console.warn("บันทึกประวัติการซิงค์ชีตไม่สำเร็จ:", err);
    }
  }
  const notified = await notifySlotChanges(table, changes, by.email ?? "");
  return { moved: moved.length, notified };
}

/**
 * ทุกชั่วโมง: แท็บ Deal Mc กับเว็บไม่ตรงกันเรื่อง "คน" (คิวตั้งแต่วันนี้) = การแก้ชีตอาจไม่เข้าเว็บ → แจ้งเจ้าของฝั่ง Mc
 *   ไม่เปลี่ยนอะไรเอง (เจ้าของเลือกว่าชีตหรือเว็บถูก) · ชุดเดิมแจ้งวันละครั้ง ชุดเปลี่ยน = แจ้งใหม่ · แจ้งเฉพาะ 08:00–21:59
 *   แท็บ Admin เสริม / MC Shopee ไม่ต้อง: cron ซิงค์ทั้งแท็บทุกชั่วโมงอยู่แล้ว (พร้อมแจ้งเตือน + ประวัติ)
 */
export async function sendSheetMismatchAlert(now = Date.now()) {
  const hour = new Date(now + 7 * 3600_000).getUTCHours();
  if (hour < 8 || hour > 21) return { diffs: 0, sent: 0 };
  const today = bkkToday();
  const check = async () => {
    const { diffs, error } = await previewSheetSync("mc");
    return { future: diffs.filter((d) => d.date >= today), error };
  };
  const first = await check();
  if (!first.future.length && !first.error) return { diffs: 0, sent: 0 };
  // ตรวจซ้ำหลัง 15 วินาที: เพิ่งแก้ชีตแล้วกำลังส่งเข้าเว็บ (Apps Script) = ไม่ใช่ปัญหา ไม่ต้องเตือน
  await new Promise((r) => setTimeout(r, 15_000));
  const again = await check();
  const seen = new Set(first.future.map((d) => `${d.id}|${d.kind}|${d.sheet}`));
  const future = again.future.filter((d) => seen.has(`${d.id}|${d.kind}|${d.sheet}`));
  const error = first.error && again.error ? again.error : null;
  if (!future.length && !error) return { diffs: 0, sent: 0 };
  const sig = createHash("sha1")
    .update([...future.map((d) => `${d.id}|${d.kind}|${d.web}|${d.sheet}`), error ?? ""].join("\n")).digest("hex").slice(0, 16);
  const body = [
    future.length ? `แท็บ "${TABS.mc}" กับเว็บไม่ตรงกัน ${future.length} คิว (เว็บ → ชีต):` : "",
    ...diffLines(future, 8),
    error ?? "",
    "ชีตถูก = กด \"ซิงค์จากชีต TikTok\" ที่หน้าเจ้าของ > ตาราง slot (ระบบให้ดูรายการก่อนยืนยัน) · เว็บถูก = แก้ชีตให้ตรง",
  ].filter(Boolean).join("\n");
  const title = future.length ? `ชีตกับเว็บไม่ตรงกัน ${future.length} คิว` : "ชีตกับเว็บไม่ตรงกัน";
  // แท็บ Deal Mc = คิว TikTok → Owner ที่ดูแลเฉพาะ Shopee ไม่ได้รับ
  const emails = await ownerEmails("mc", "tiktok");
  const sent = await notifyMany(emails.map((email) => ({ email, kind: "data" as const, page: "home" as const, dedupe: `sheet-diff:${today}:${sig}`, title, body })));
  return { diffs: future.length, sent };
}
