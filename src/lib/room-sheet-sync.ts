import "server-only";
import type { sheets_v4 } from "googleapis";
import { fetchAll } from "@/lib/data";
import { spreadsheetIdOf } from "@/lib/frames";
import { withSyncLock } from "@/lib/lock";
import {
  ROOM_AGENCIES, ROOM_COLS, buildRoomSheet, footprintCells, keepTeamAdmins, keepTeamCells, pairRoomSlots,
  roomSheetText, teamTabTitle, webFootprint,
  type GridCell, type RawAgency, type RawSide, type RoomCell, type RoomSheet,
} from "@/lib/room-sheet";
import {
  EXTRA_KEY, OFF_COLORS, SUMMARY_COL, WEB_FG, buildSummary, isLateEnd, offRules, parseSummary, personKey, summaryInput, summarySig,
  type SummaryCell, type SummaryOut, type SummaryPerson, type SummarySlot,
} from "@/lib/room-summary";
import { sheetsApi } from "@/lib/sheet";
import { isTestAccount } from "@/lib/staff-check";
import { createAdminClient } from "@/lib/supabase/server";

// เขียนตารางห้องไลฟ์ลงชีตตารางไลฟ์ของแอดมินประจำ (หน้าตา + กติกาอยู่ที่ src/lib/room-sheet.ts)
//   ลิงก์ชีตอยู่ที่ settings.room_sheet_id (ตั้งด้วย SQL ไม่อยู่ในโค้ด เพราะ repo เป็นสาธารณะ · SQL 20261201000000_room_sheet)
//   ทุกชั่วโมง (cron notify รอบต้นชั่วโมง) เดือนนี้ + เดือนหน้า · ปุ่ม "ลงตารางห้องไลฟ์" ในหน้า Plan Slot Live = เดือนที่เปิดอยู่
//     + ไม่กี่นาทีหลังแก้แท็บ Admin เสริมในชีต (src/lib/room-sheet-soon.ts)
//   เขียนเฉพาะเมื่อข้อความ / ช่องที่รวมไว้ต่างจากในแท็บ (ไม่มีอะไรเปลี่ยน = ไม่แตะชีต) · แท็บเดิมที่ทีมทำมือไม่ถูกแตะ
//   ชื่อแอดมินที่ทีมพิมพ์ในตารางก่อนลงแท็บ Admin เสริม = เก็บไว้ (src/lib/room-sheet.ts keepTeamAdmins)
//   ช่องที่ทีมใส่เองนอกช่องคิว (กิจกรรม ข้อความ สี ช่องรวม) = เก็บไว้ (keepTeamCells · ตำแหน่งช่องคิวจดไว้ที่ CELLS_KEY)
//   เขียนเฉพาะช่วงตาราง (แถว 1 ถึงวันสุดท้าย) — แถวใต้ตารางที่ทีมเพิ่มเอง (สรุปวันหยุดแอดมิน) ไม่ถูกแตะ (META_KEY)
//   เดือนที่ยังไม่มีคิวเลยและยังไม่มีแท็บ = ไม่สร้างแท็บว่าง (ยกเว้นกดปุ่มเอง)
//   สรุปวันทำงาน / วันหยุดของพนักงานประจำใต้ตาราง (ผู้ใช้ขอ 2026-12-04): เว็บสร้างทั้งบล็อก (src/lib/room-summary.ts)
//     เก็บข้อความที่ทีมพิมพ์ (off / ลา / วันหยุดที่ยกมา) · จำนวนแถวของสรุปจดไว้ที่ SUM_KEY · แถวใต้สรุปเป็นของทีม ไม่แตะ

export type RoomSyncResult = {
  month: string; title: string; url: string; placed: number; skipped: string[];
  /** true = เขียนแท็บใหม่ · false = ไม่มีอะไรเปลี่ยน / ไม่มีคิว */
  written: boolean;
  created: boolean;
  /** จำนวนแถวของสรุปวันทำงานใต้ตารางที่เขียนใหม่ (0 = ไม่มีอะไรเปลี่ยน) */
  summary: number;
};

const NOTE = "ตาราง (แถว 1 ถึงวันสุดท้าย) เว็บสร้างให้อัตโนมัติจากคิว Mc + Admin ในเว็บ (อัปเดตทุกชั่วโมง + ไม่กี่นาทีหลังใส่ชื่อในแท็บ Admin เสริม หรือกดปุ่ม \"ลงตารางห้องไลฟ์\" ในหน้า Plan Slot Live)"
  + " — แก้ในตารางจะถูกเขียนทับ ให้แก้คิวที่เว็บแทน ยกเว้นชื่อแอดมิน (แถวสีฟ้า) ที่พิมพ์ไว้ในคิวที่เว็บยังไม่มีชื่อแอดมิน = เว็บเก็บไว้ (ลงแท็บ Admin เสริมแล้ว ชื่อจากเว็บจะแทน · คิวย้ายเวลา = ชื่อไม่ตามไป)"
  + " · ช่องว่างนอกคิวที่ทีมใส่เอง (กิจกรรม ข้อความ สี ช่องรวม) เว็บเก็บไว้ ยกเว้นคิวจริงย้ายมาลงตรงนั้น"
  + " · สรุปวันทำงานใต้ตาราง เว็บสร้างให้ (จำนวนคิว ชั่วโมง คิวดึก) — พิมพ์ off / AL / Holiday / Sick leave / Business leave ในช่องวัน"
  + " และกรอกวันหยุดที่ยกมา / เหลือวันหยุด ได้ เว็บเก็บไว้ · แถวใต้สรุปเป็นของทีม เว็บไม่แตะ";

const rgb = (hex: string) => ({
  red: parseInt(hex.slice(1, 3), 16) / 255, green: parseInt(hex.slice(3, 5), 16) / 255, blue: parseInt(hex.slice(5, 7), 16) / 255,
});
const LINE = { style: "SOLID", color: rgb("#000000") };

function cellData(c: RoomCell | null, note?: string): sheets_v4.Schema$CellData {
  if (!c) return {};
  // ช่องที่ทีมใส่เอง: ค่า + รูปแบบเดิมทุกอย่าง (สี / ฟอนต์ / เส้นขอบ)
  if (c.raw) {
    return {
      ...(c.raw.value ? { userEnteredValue: c.raw.value as sheets_v4.Schema$ExtendedValue } : {}),
      ...(c.raw.format ? { userEnteredFormat: c.raw.format as sheets_v4.Schema$CellFormat } : {}),
    };
  }
  return {
    ...(c.text ? { userEnteredValue: { stringValue: c.text } } : {}),
    userEnteredFormat: {
      backgroundColor: rgb(c.bg),
      horizontalAlignment: "CENTER",
      verticalAlignment: "MIDDLE",
      wrapStrategy: c.wrap ? "WRAP" : "OVERFLOW_CELL",
      textFormat: { fontFamily: c.prompt ? "Prompt" : "Arial", fontSize: c.size ?? 10, bold: !!c.bold, foregroundColor: rgb(c.fg ?? "#000000") },
      ...(c.border ? { borders: { top: LINE, bottom: LINE, left: LINE, right: LINE } } : {}),
    },
    ...(note ? { note } : {}),
  };
}

const mergeKey = (m: { r0: number; r1: number; c0: number; c1: number }) => `${m.r0},${m.r1},${m.c0},${m.c1}`;

/** id ชีตจาก settings (ยังไม่รัน SQL / ยังไม่ตั้ง = ข้าม พร้อมเหตุผล) */
export async function roomSheetId(): Promise<{ id: string } | { skipped: string }> {
  const { data, error } = await createAdminClient().from("settings").select("room_sheet_id").eq("id", 1).maybeSingle();
  if (error) return { skipped: /room_sheet_id/.test(error.message) ? "ยังไม่ได้รัน SQL 20261201000000_room_sheet ใน Supabase" : error.message };
  const raw = String(data?.room_sheet_id ?? "").trim();
  if (!raw) return { skipped: "ยังไม่ได้ตั้งลิงก์ชีตตารางห้องไลฟ์ (settings.room_sheet_id)" };
  const id = spreadsheetIdOf(raw);
  return id ? { id } : { skipped: "ค่า settings.room_sheet_id ไม่ใช่ลิงก์หรือ id ของ Google Sheets" };
}

/**
 * คิว Mc (แท็บ Deal Mc) + Admin ของเดือน · วันที่ = วันไลฟ์ (หลังเที่ยงคืนนับเป็นวันเดิม)
 *   โหลดเผื่อวันสุดท้ายของเดือนก่อน (คิว 05:00–07:29 ของวันนั้น = เช้าวันที่ 1 ตามปฏิทิน) · ตัดคิวนอกเดือนตอนวางลงตาราง
 */
export async function loadRoomSlots(month: string) {
  const db = createAdminClient();
  const [y, m] = month.split("-").map(Number);
  const first = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
  const next = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
  type Row = Omit<RawSide, "name"> & { person: { name: string } | null };
  const all = async (table: "mc_slots" | "admin_slots") => {
    const cols = "platform, live_date, start_time, end_time, is_cancelled, confirmed";
    const out: Row[] = [];
    for (let from = 0; ; from += 1000) {
      const q = table === "mc_slots"
        ? db.from(table).select(`${cols}, campaign, person:staff!mc_id(name)`).eq("sheet_tab", "mc")
        : db.from(table).select(`${cols}, person:staff!admin_id(name)`);
      const { data, error } = await q.gte("live_date", first).lt("live_date", next).order("id").range(from, from + 999);
      if (error) throw new Error(error.message);
      out.push(...((data ?? []) as unknown as Row[]));
      if ((data ?? []).length < 1000) return out.map(({ person, ...x }) => ({ ...x, name: person?.name ?? null }));
    }
  };
  // แพลนของ Agency ที่ไลฟ์ในห้องของเรา (TDH = ห้อง 1 · ผู้ใช้ขอ 2026-11-20)
  const agency = async () => {
    const { data, error } = await db.from("agency_slots").select("agency, platform, live_date, start_time, end_time")
      .in("agency", Object.keys(ROOM_AGENCIES)).gte("live_date", first).lt("live_date", next).order("id").limit(5000);
    if (error) throw new Error(error.message);
    return (data ?? []) as RawAgency[];
  };
  const [mc, admin, agencies] = await Promise.all([all("mc_slots"), all("admin_slots"), agency()]);
  return pairRoomSlots(mc, admin, agencies);
}

function heightRuns(sheetId: number, heights: number[]): sheets_v4.Schema$Request[] {
  const out: sheets_v4.Schema$Request[] = [];
  for (let i = 0; i < heights.length;) {
    let j = i;
    while (j < heights.length && heights[j] === heights[i]) j++;
    out.push({
      updateDimensionProperties: {
        range: { sheetId, dimension: "ROWS", startIndex: i, endIndex: j }, properties: { pixelSize: heights[i] }, fields: "pixelSize",
      },
    });
    i = j;
  }
  return out;
}

/**
 * จำนวนแถวของตารางที่เว็บเขียนไว้ล่าสุด (developer metadata ของแท็บ — ไม่แสดงในชีต)
 *   แถวใต้ตารางเป็นของทีม (เช่น สรุปวันหยุดแอดมิน ผู้ใช้เพิ่ม 2026-11-16) เว็บไม่แตะเด็ดขาด
 *   ตารางสูงขึ้น / เตี้ยลง (จำนวนห้องต่อวันเปลี่ยน เช่น ตัดแถว "อื่นๆ" ออก 2026-12-10) = แทรก / ลบแถวท้ายตาราง ส่วนของทีมเลื่อนตามไม่ถูกทับ
 */
const META_KEY = "glory-room-table-rows";
/** ตำแหน่งช่องคิวที่เว็บเขียนรอบล่าสุด (src/lib/room-sheet.ts webFootprint) — ช่องนอกนี้ที่มีของ = ทีมใส่เอง เก็บไว้ */
const CELLS_KEY = "glory-room-web-cells";
/** จำนวนแถวของสรุปวันทำงานใต้ตารางที่เว็บเขียนรอบล่าสุด (แถวใต้จากนั้นเป็นของทีม) */
const SUM_KEY = "glory-room-summary-rows";

type TabInfo = {
  props: sheets_v4.Schema$SheetProperties; metaId: number | null; oldRows: number | null;
  cellsMetaId: number | null; cells: string | null;
  sumMetaId: number | null; sumRows: number | null;
};

/** สีพื้นที่ไม่ใช่ขาว (ทีมระบายสี) */
function colored(f: sheets_v4.Schema$CellFormat | undefined) {
  const c = f?.backgroundColorStyle?.rgbColor ?? f?.backgroundColor;
  if (!c) return false;
  return (c.red ?? 0) < 0.99 || (c.green ?? 0) < 0.99 || (c.blue ?? 0) < 0.99;
}
const bordered = (f: sheets_v4.Schema$CellFormat | undefined) =>
  !!f?.borders && Object.values(f.borders).some((b) => b && (b as sheets_v4.Schema$Border).style && (b as sheets_v4.Schema$Border).style !== "NONE");

function writeRequests(tab: TabInfo, built: RoomSheet, created: boolean): sheets_v4.Schema$Request[] {
  const sheetId = tab.props.sheetId!;
  const rows = built.rows.length;
  const grid = tab.props.gridProperties?.rowCount ?? rows;
  const old = tab.oldRows ?? rows;
  const out: sheets_v4.Schema$Request[] = [];
  if (rows > old) {
    out.push(old >= grid
      ? { appendDimension: { sheetId, dimension: "ROWS", length: rows - old } }
      : { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: old, endIndex: rows }, inheritFromBefore: false } });
  } else if (rows < old) {
    out.push({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: rows, endIndex: old } } });
  }
  const table = { sheetId, startRowIndex: 0, endRowIndex: rows, startColumnIndex: 0, endColumnIndex: ROOM_COLS };
  out.push(
    // ล้างเฉพาะช่วงตาราง (ช่องรวม + ค่า + รูปแบบ + โน้ต) แล้วเขียนใหม่ · แถวใต้ตารางไม่แตะ
    { unmergeCells: { range: table } },
    { updateCells: { range: table, fields: "userEnteredValue,userEnteredFormat,note" } },
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 2, frozenColumnCount: 3 } },
        fields: "gridProperties(frozenRowCount,frozenColumnCount)",
      },
    },
  );
  out.push(
    {
      updateCells: {
        start: { sheetId, rowIndex: 0, columnIndex: 0 },
        rows: built.rows.map((row, r) => ({ values: row.map((c, k) => cellData(c, r === 0 && k === 0 ? NOTE : undefined)) })),
        fields: "userEnteredValue,userEnteredFormat,note",
      },
    },
    ...built.merges.map((m) => ({
      mergeCells: { range: { sheetId, startRowIndex: m.r0, endRowIndex: m.r1, startColumnIndex: m.c0, endColumnIndex: m.c1 }, mergeType: "MERGE_ALL" },
    })),
    ...heightRuns(sheetId, built.heights),
  );
  // ความกว้างคอลัมน์ตั้งครั้งเดียวตอนสร้างแท็บ (ทีมปรับเองได้ ไม่ถูกตั้งกลับ)
  if (created) {
    out.push({
      updateDimensionProperties: {
        range: { sheetId, dimension: "COLUMNS", startIndex: 0, endIndex: ROOM_COLS }, properties: { pixelSize: 100 }, fields: "pixelSize",
      },
    });
  }
  // จำตำแหน่งช่องคิวรอบนี้ไว้ (รอบหน้าแยกได้ว่าช่องไหนเป็นของทีม)
  const cells = webFootprint(built);
  if (tab.cellsMetaId !== null && tab.cellsMetaId >= 0) {
    if (tab.cells !== cells) {
      out.push({
        updateDeveloperMetadata: {
          dataFilters: [{ developerMetadataLookup: { metadataId: tab.cellsMetaId } }],
          developerMetadata: { metadataValue: cells }, fields: "metadataValue",
        },
      });
    }
  } else if (tab.cellsMetaId === null) {
    out.push({
      createDeveloperMetadata: {
        developerMetadata: { metadataKey: CELLS_KEY, metadataValue: cells, location: { sheetId }, visibility: "DOCUMENT" },
      },
    });
  }
  // จำความสูงตารางไว้ใช้รอบหน้า
  const value = String(rows);
  if (tab.metaId !== null) {
    if (tab.oldRows !== rows) {
      out.push({
        updateDeveloperMetadata: {
          dataFilters: [{ developerMetadataLookup: { metadataId: tab.metaId } }],
          developerMetadata: { metadataValue: value }, fields: "metadataValue",
        },
      });
    }
  } else {
    out.push({
      createDeveloperMetadata: {
        developerMetadata: { metadataKey: META_KEY, metadataValue: value, location: { sheetId }, visibility: "DOCUMENT" },
      },
    });
  }
  return out;
}

/** error จาก Google → บอกว่าต้องแก้อะไร */
function googleError(err: unknown) {
  const msg = String((err as Error)?.message ?? err);
  if (/requested entity was not found/i.test(msg)) return "ไม่พบชีตตาม settings.room_sheet_id — ตรวจว่าคัดลอกลิงก์ครบ";
  if (/permission|forbidden/i.test(msg)) return "บัญชี Google ของระบบไม่มีสิทธิ์แก้ชีตตารางห้องไลฟ์ — แชร์สิทธิ์ผู้แก้ไขให้บัญชีระบบ";
  return `เขียนตารางห้องไลฟ์ไม่สำเร็จ: ${msg.slice(0, 200)}`;
}

type Api = ReturnType<typeof sheetsApi>;

/**
 * ตารางของเดือน: เทียบกับในแท็บ แล้วเขียนเมื่อเปลี่ยน (ยังไม่มีแท็บ = สร้าง)
 *   หลังเขียน: อัปเดตจำนวนแถวของแท็บ / ความสูงตารางใน tabs ให้ตรง (ใช้ต่อในรอบเดียวกัน)
 */
async function ensureTable(api: Api, spreadsheetId: string, tabs: TabInfo[], month: string, built: RoomSheet) {
  const rows = built.rows.length;
  let tab = tabs.find((t) => t.props.title === built.title);
  if (tab) {
    // แท็บที่เขียนก่อนมีค่าความสูงตาราง (ห้อง 1–3 เสมอ) = ตาราง 3 ห้องของเดือนนั้น
    const old = tab.oldRows ?? buildRoomSheet(month, []).rows.length;
    tab.oldRows = old;
    // เทียบเฉพาะช่วงตาราง: ข้อความทุกช่อง + ช่องที่รวมไว้ + ความสูงตาราง เหมือนเดิม = ไม่ต้องเขียน
    //   สีตัวอักษรไว้แยกชื่อแอดมินที่เว็บเขียน (WEB_ADMIN_FG) กับชื่อที่ทีมพิมพ์เอง
    const range = `'${built.title}'!A1:AC${Math.min(old, tab.props.gridProperties?.rowCount ?? 1)}`;
    const [vals, merged] = await Promise.all([
      api.spreadsheets.values.get({ spreadsheetId, range }),
      // ค่า + รูปแบบดิบทุกช่อง: แยกชื่อแอดมินที่เว็บเขียน (สีตัวอักษร) + คัดลอกช่องที่ทีมใส่เองกลับ
      api.spreadsheets.get({ spreadsheetId, ranges: [range], fields: "sheets(merges,data(rowData(values(userEnteredValue,userEnteredFormat,formattedValue))))" }),
    ]);
    const formats = merged.data.sheets?.[0]?.data?.[0]?.rowData ?? [];
    const webWritten = (r: number, c: number) => {
      const fg = formats[r]?.values?.[c]?.userEnteredFormat?.textFormat?.foregroundColor;
      return !!fg && !fg.red && !fg.green && Math.round((fg.blue ?? 0) * 255) === 1;
    };
    // ชื่อแอดมินที่ทีมพิมพ์ไว้ในคิวที่เว็บยังไม่มีชื่อ = เก็บไว้ (เทียบรวมด้วย ไม่มีอะไรเปลี่ยน = ไม่เขียน)
    keepTeamAdmins(built, (vals.data.values ?? []) as string[][], webWritten);
    // กิจกรรม / ข้อความ / สี ที่ทีมใส่เองนอกช่องคิว = เก็บไว้ (ผู้ใช้ขอ 2026-11-23)
    const existingMerges = (merged.data.sheets?.[0]?.merges ?? []).filter((m) => (m.startRowIndex ?? 0) < old).map((m) => ({
      r0: m.startRowIndex ?? 0, r1: m.endRowIndex ?? 0, c0: m.startColumnIndex ?? 0, c1: m.endColumnIndex ?? 0,
    }));
    const grid: GridCell[][] = formats.map((row) => (row.values ?? []).map((v) => ({
      text: v.formattedValue ?? "", value: v.userEnteredValue ?? undefined, format: v.userEnteredFormat ?? undefined,
      filled: !!v.userEnteredValue || colored(v.userEnteredFormat ?? undefined) || bordered(v.userEnteredFormat ?? undefined),
    })));
    // ยังไม่เคยจดตำแหน่งช่องคิว (รอบแรกหลังมีระบบนี้) = แยกไม่ได้ว่าช่องไหนเป็นคิวเก่าที่ย้ายไปแล้ว → เขียนใหม่ทั้งตารางแบบเดิม 1 รอบ แล้วจดไว้
    const prev = footprintCells(tab.cells);
    if (prev) keepTeamCells(built, grid, existingMerges, prev);
    const sameText = JSON.stringify(vals.data.values ?? []) === JSON.stringify(roomSheetText(built.rows));
    const have = existingMerges.map(mergeKey).sort();
    const sameMerges = JSON.stringify(have) === JSON.stringify(built.merges.map(mergeKey).sort());
    // ยังไม่มีค่าความสูงตาราง / ตำแหน่งช่องคิวในแท็บ = เขียนรอบนี้เพื่อจดไว้
    if (sameText && sameMerges && old === rows && tab.metaId !== null && tab.cells === webFootprint(built)) return { tab, written: false, created: false };
  }
  let created = false;
  if (!tab) {
    // วางต่อจากแท็บของทีมเดือนเดียวกัน (ไม่มี = ต่อจากแท็บแรก)
    const team = tabs.find((t) => t.props.title === teamTabTitle(month));
    const added = await api.spreadsheets.batchUpdate({
      spreadsheetId,
      requestBody: {
        requests: [{
          addSheet: {
            properties: {
              title: built.title, index: (team?.props.index ?? 0) + 1,
              gridProperties: { rowCount: rows, columnCount: ROOM_COLS, frozenRowCount: 2, frozenColumnCount: 3 },
            },
          },
        }],
      },
    });
    const props = added.data.replies?.[0]?.addSheet?.properties;
    if (props?.sheetId === undefined || props.sheetId === null) throw new Error("สร้างแท็บไม่สำเร็จ");
    // แท็บที่อยู่ถัดไปเลื่อนไป 1 ลำดับ (เดือนถัดไปจะได้วางต่อจากแท็บของทีมถูกที่)
    const at = props.index ?? 0;
    for (const t of tabs) if ((t.props.index ?? 0) >= at) t.props.index = (t.props.index ?? 0) + 1;
    tab = { props, metaId: null, oldRows: rows, cellsMetaId: null, cells: null, sumMetaId: null, sumRows: null };
    tabs.push(tab);
    created = true;
  }
  await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: writeRequests(tab, built, created) } });
  // แทรก / ลบแถวท้ายตาราง = จำนวนแถวของแท็บเปลี่ยนเท่ากัน
  const grid = tab.props.gridProperties?.rowCount ?? rows;
  tab.props.gridProperties = { ...tab.props.gridProperties, rowCount: grid + rows - (tab.oldRows ?? rows) };
  tab.oldRows = rows;
  tab.metaId ??= -1; // จดค่าแล้ว (id จริงไม่ต้องใช้ในรอบนี้)
  tab.cellsMetaId ??= -1;
  tab.cells = webFootprint(built);
  return { tab, written: true, created };
}

// ---------- สรุปวันทำงาน / วันหยุดใต้ตาราง (src/lib/room-summary.ts) ----------

/**
 * พนักงานประจำ (Admin ก่อน Mc · ไม่รวมบัญชีทดสอบ) + คิวที่นับของเดือน
 *   คิว = ไม่ยกเลิก · ไม่ติ๊กไม่นับ · ทุกช่อง (แบบเกณฑ์ทำงานในหน้าแรก) · วัน = วันไลฟ์
 *   คิวของแอดมินเสริม (ไม่ใช่พนักงานประจำ) รวมเป็นคอลัมน์ Adminเสริม
 */
export async function loadSummaryData(month: string): Promise<{ people: SummaryPerson[]; slots: SummarySlot[] }> {
  const db = createAdminClient();
  type Staff = { id: number; name: string; role: string; is_salaried: boolean | null; is_extra_admin: boolean | null };
  const { data, error } = await db.from("staff").select("id, name, role, is_salaried, is_extra_admin")
    .in("role", ["admin", "mc"]).or("is_salaried.eq.true,is_extra_admin.eq.true").order("id");
  if (error) throw new Error(error.message);
  const staff = ((data ?? []) as Staff[]).filter((s) => !isTestAccount(s.name));
  const own = staff.filter((s) => s.is_salaried).sort((a, b) => (a.role === b.role ? 0 : a.role === "admin" ? -1 : 1));
  const keyOf = new Map<string, string>(); // "role:id" -> คอลัมน์
  for (const s of own) keyOf.set(`${s.role}:${s.id}`, personKey(s.name));
  for (const s of staff) if (!s.is_salaried && s.role === "admin" && s.is_extra_admin) keyOf.set(`admin:${s.id}`, EXTRA_KEY);
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
  type Row = { pid: number; live_date: string; starts_at: string; ends_at: string; end_time: string; confirmed: boolean | null };
  const slots: SummarySlot[] = [];
  for (const role of ["mc", "admin"] as const) {
    const ids = [...keyOf.keys()].filter((k) => k.startsWith(`${role}:`)).map((k) => Number(k.slice(role.length + 1)));
    if (!ids.length) continue;
    const col = role === "mc" ? "mc_id" : "admin_id";
    const rows = await fetchAll<Row>((a, b) => db.from(role === "mc" ? "mc_slots" : "admin_slots")
      .select(`pid:${col}, live_date, starts_at, ends_at, end_time, confirmed`).in(col, ids).eq("is_cancelled", false)
      .gte("live_date", `${month}-01`).lte("live_date", last).order("id").range(a, b) as never);
    for (const r of rows) {
      const key = keyOf.get(`${role}:${r.pid}`);
      if (!key || r.confirmed === false) continue;
      slots.push({ key, date: r.live_date, hours: (Date.parse(r.ends_at) - Date.parse(r.starts_at)) / 3600_000, late: isLateEnd(r.end_time) });
    }
  }
  return { people: own.map((s) => ({ key: personKey(s.name), name: s.name.trim() })), slots };
}

/** ช่องที่อ่านจากชีต -> ค่าที่กรอก + ตัวเลขของเว็บ (สี WEB_FG) */
function toSummaryCell(v: sheets_v4.Schema$CellData): SummaryCell {
  const u = v.userEnteredValue;
  const input = u?.formulaValue
    ?? (typeof u?.numberValue === "number" ? String(u.numberValue) : u?.stringValue ?? (typeof u?.boolValue === "boolean" ? String(u.boolValue) : ""));
  const fg = v.userEnteredFormat?.textFormat?.foregroundColor;
  return { text: v.formattedValue ?? "", input, web: !!fg && !fg.red && !fg.green && Math.round((fg.blue ?? 0) * 255) === 1 };
}

function summaryCellData(c: SummaryOut): sheets_v4.Schema$CellData {
  if (!c) return {};
  const s = c.s;
  const value: sheets_v4.Schema$ExtendedValue | null = c.f ? { formulaValue: c.f }
    : typeof c.v === "number" ? { numberValue: c.v } : c.v ? { stringValue: c.v } : null;
  return {
    ...(value ? { userEnteredValue: value } : {}),
    userEnteredFormat: {
      backgroundColor: rgb(s.bg),
      horizontalAlignment: "CENTER",
      verticalAlignment: "MIDDLE",
      textFormat: { fontFamily: "Noto Sans Thai", fontSize: s.size ?? 12, bold: !!s.bold, foregroundColor: rgb(c.web ? WEB_FG : s.fg ?? "#000000") },
      ...(s.nf ? { numberFormat: s.nf } : {}),
      ...(s.line === "head" ? { borders: { bottom: { style: "SOLID_MEDIUM", color: rgb("#000000") } } }
        : s.line === "box" ? { borders: { top: LINE, bottom: LINE } } : {}),
    },
  };
}

/**
 * สรุปใต้ตารางของแท็บนี้: สร้างใหม่ แล้วเขียนเมื่อต่างจากในแท็บ · คืนจำนวนแถวที่เขียน (0 = ไม่มีอะไรเปลี่ยน)
 *   สรุปเดิมยาว / สั้นกว่า = แทรก / ลบแถวท้ายสรุป (ของทีมที่อยู่ใต้สรุปเลื่อนตาม ไม่ถูกทับ)
 *   ยังไม่เคยจดจำนวนแถว (สรุปที่ทีมทำมือ) = หาขอบล่างจากหัวข้อของสรุป (parseSummary)
 *   สรุปไม่เปลี่ยนแต่กฎสีหยุด / ลาล้ำขึ้นไปคลุมตาราง (offRules) = ตั้งกฎสีใหม่อย่างเดียว
 */
async function syncSummary(api: Api, spreadsheetId: string, tab: TabInfo, month: string, tableRows: number) {
  const sheetId = tab.props.sheetId!;
  const grid = tab.props.gridProperties?.rowCount ?? tableRows;
  const readTo = Math.min(grid, tableRows + (tab.sumRows ?? 400));
  // โหลดคิว + กฎสีก่อน แล้วอ่านช่องในชีตเป็นอย่างสุดท้ายก่อนเขียน: ทีมอาจกำลังพิมพ์ off / ลาอยู่ ช่วงอ่าน → เขียนต้องสั้นที่สุด
  const data = await loadSummaryData(month);
  // อ่านหลังเขียนตารางแล้ว: ตารางเพิ่มแถวในรอบนี้ กฎสีก็ขยายตามไปแล้ว
  const cf = await api.spreadsheets.get({ spreadsheetId, fields: "sheets(properties(sheetId),conditionalFormats(ranges,booleanRule(condition)))" });
  let cells: SummaryCell[][] = [];
  if (readTo > tableRows) {
    const res = await api.spreadsheets.get({
      spreadsheetId, ranges: [`'${tab.props.title}'!A${tableRows + 1}:AC${readTo}`],
      fields: "sheets(data(rowData(values(userEnteredValue,formattedValue,userEnteredFormat(textFormat(foregroundColor))))))",
    });
    cells = (res.data.sheets?.[0]?.data?.[0]?.rowData ?? []).map((row) => (row.values ?? []).map(toSummaryCell));
  }
  const prev = parseSummary(cells, month);
  const extent = tab.sumRows ?? prev.extent;
  if (!data.people.length && !extent) return 0;
  const built = buildSummary(month, data.people, data.slots, prev, tableRows);
  const size = built.rows.length;
  const have = summarySig(Array.from({ length: extent }, (_, r) => (cells[r] ?? []).slice(SUMMARY_COL).map((c) => (c ? c.input + (c.web ? "*" : "") : ""))));
  const want = summarySig(built.rows.map((row) => row.map(summaryInput)));
  const start = tableRows, end = tableRows + extent;
  const rules = offRules(cf.data.sheets?.find((s) => s.properties?.sheetId === sheetId)?.conditionalFormats ?? [], start, start + Math.max(extent, 1));
  // กฎสีหยุด / ลา: ลบกฎเดิม (จากลำดับท้ายก่อน ลำดับของกฎที่เหลือไม่เลื่อน) แล้วตั้งใหม่เฉพาะช่องของคนในสรุป
  const people = { sheetId, startRowIndex: start, endRowIndex: start + size, startColumnIndex: SUMMARY_COL + 2, endColumnIndex: SUMMARY_COL + built.width };
  const recolor: sheets_v4.Schema$Request[] = [
    ...[...rules.remove].reverse().map((index) => ({ deleteConditionalFormatRule: { sheetId, index } })),
    ...OFF_COLORS.map(([text, bg], index) => ({
      addConditionalFormatRule: {
        index, rule: { ranges: [people], booleanRule: { condition: { type: "TEXT_CONTAINS", values: [{ userEnteredValue: text }] }, format: { backgroundColor: rgb(bg) } } },
      },
    })),
  ];
  if (extent === size && tab.sumMetaId !== null && JSON.stringify(have) === JSON.stringify(want)) {
    if (rules.drifted) await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests: recolor } });
    return 0;
  }

  const requests: sheets_v4.Schema$Request[] = [];
  if (size > extent) {
    requests.push(end >= grid
      ? { appendDimension: { sheetId, dimension: "ROWS", length: size - extent } }
      : { insertDimension: { range: { sheetId, dimension: "ROWS", startIndex: end, endIndex: start + size }, inheritFromBefore: false } });
  } else if (size < extent) {
    requests.push({ deleteDimension: { range: { sheetId, dimension: "ROWS", startIndex: start + size, endIndex: end } } });
  }
  const area = { sheetId, startRowIndex: start, endRowIndex: start + size, startColumnIndex: SUMMARY_COL, endColumnIndex: ROOM_COLS };
  requests.push(
    { unmergeCells: { range: area } },
    { updateCells: { range: area, fields: "userEnteredValue,userEnteredFormat,note" } },
    {
      updateCells: {
        start: { sheetId, rowIndex: start, columnIndex: SUMMARY_COL },
        rows: built.rows.map((row) => ({ values: row.map(summaryCellData) })),
        fields: "userEnteredValue,userEnteredFormat",
      },
    },
    ...built.merges.map((m) => ({
      mergeCells: { range: { sheetId, startRowIndex: start + m.r0, endRowIndex: start + m.r1, startColumnIndex: m.c0, endColumnIndex: m.c1 }, mergeType: "MERGE_ALL" },
    })),
  );
  requests.push(...recolor);
  requests.push(tab.sumMetaId !== null && tab.sumMetaId >= 0
    ? {
      updateDeveloperMetadata: {
        dataFilters: [{ developerMetadataLookup: { metadataId: tab.sumMetaId } }], developerMetadata: { metadataValue: String(size) }, fields: "metadataValue",
      },
    }
    : { createDeveloperMetadata: { developerMetadata: { metadataKey: SUM_KEY, metadataValue: String(size), location: { sheetId }, visibility: "DOCUMENT" } } });
  await api.spreadsheets.batchUpdate({ spreadsheetId, requestBody: { requests } });
  tab.props.gridProperties = { ...tab.props.gridProperties, rowCount: grid + size - extent };
  tab.sumRows = size;
  tab.sumMetaId ??= -1; // จดค่าแล้ว (id จริงไม่ต้องใช้ในรอบนี้)
  return size;
}

async function run(months: string[], createEmpty: boolean, idOverride?: string): Promise<RoomSyncResult[] | { skipped: string }> {
  const target = idOverride ? { id: idOverride } : await roomSheetId();
  if ("skipped" in target) return target;
  const spreadsheetId = target.id;
  const api = sheetsApi();
  const url = (gid: number) => `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit#gid=${gid}`;
  try {
    const meta = await api.spreadsheets.get({
      spreadsheetId,
      fields: "sheets(properties(sheetId,title,index,gridProperties(rowCount)),developerMetadata(metadataId,metadataKey,metadataValue))",
    });
    const tabs: TabInfo[] = (meta.data.sheets ?? []).map((s) => {
      const d = (s.developerMetadata ?? []).find((x) => x.metadataKey === META_KEY);
      const k = (s.developerMetadata ?? []).find((x) => x.metadataKey === CELLS_KEY);
      const sum = (s.developerMetadata ?? []).find((x) => x.metadataKey === SUM_KEY);
      const n = Number(d?.metadataValue);
      const sn = Number(sum?.metadataValue);
      return {
        props: s.properties!, metaId: d?.metadataId ?? null, oldRows: Number.isInteger(n) && n > 0 ? n : null,
        cellsMetaId: k?.metadataId ?? null, cells: k?.metadataValue ?? null,
        sumMetaId: sum?.metadataId ?? null, sumRows: Number.isInteger(sn) && sn >= 0 && sum ? sn : null,
      };
    });
    const out: RoomSyncResult[] = [];
    for (const month of months) {
      const slots = await loadRoomSlots(month);
      const built = buildRoomSheet(month, slots);
      const rows = built.rows.length;
      const base = { month, title: built.title, placed: built.placed, skipped: built.skipped };
      if (!tabs.some((t) => t.props.title === built.title) && !built.placed && !createEmpty) {
        out.push({ ...base, url: "", written: false, created: false, summary: 0 });
        continue;
      }
      const { tab, written, created } = await ensureTable(api, spreadsheetId, tabs, month, built);
      // สรุปวันทำงาน / วันหยุดของพนักงานประจำใต้ตาราง (เขียนเฉพาะเมื่อเปลี่ยน)
      const summary = await syncSummary(api, spreadsheetId, tab, month, rows);
      out.push({ ...base, url: url(tab.props.sheetId!), written, created, summary });
    }
    return out;
  } catch (err) {
    throw new Error(googleError(err));
  }
}

/**
 * อัปเดตตารางห้องไลฟ์ของเดือนที่ระบุ (YYYY-MM)
 *   createEmpty = สร้างแท็บแม้ยังไม่มีคิว (กดปุ่มเอง) · waitMs = รอล็อกได้นานเท่าไร (ไม่ได้ล็อก = { skipped })
 *   spreadsheetId = เขียนลงชีตอื่นแทนค่าใน settings (ไว้ทดสอบกับสำเนาชีตเท่านั้น)
 */
export async function syncRoomSheet(months: string[], { createEmpty = false, waitMs = 1_000, spreadsheetId = "" } = {}) {
  const res = await withSyncLock("room-sheet", () => run(months, createEmpty, spreadsheetId || undefined), waitMs);
  return res ?? { skipped: "กำลังอัปเดตตารางห้องไลฟ์อยู่ ลองใหม่อีกครั้ง" };
}
