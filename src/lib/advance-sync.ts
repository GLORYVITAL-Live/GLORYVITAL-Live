import "server-only";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  ADVANCE_FROM, advanceDays, advanceLayout, advanceMonthOf, advanceNewTab, advancePlan, advanceSig, advanceTabName, advanceTemplates, daysIn,
  patchAdvanceBook, patchAdvanceXml,
  type AdvanceCell, type AdvanceChange, type AdvanceDay, type AdvanceLayout, type AdvanceTab, type AdvanceWrite,
} from "@/lib/advance";
import { fail, monthRange, requireOwner } from "@/lib/api";
import { ownerSummary } from "@/lib/data";
import { todayKey } from "@/lib/format";
import { spreadsheetIdOf } from "@/lib/frames";
import { googleAuth } from "@/lib/google";
import { withSyncLock } from "@/lib/lock";
import { mcnAccess, mcnClaim } from "@/lib/mcn";
import { mcnTotals, mcnSlotMoney } from "@/lib/mcn-calc";
import { hasRateOf, payOfItems, salariedOf } from "@/lib/owner-pay";
import { payRounds } from "@/lib/pay-rounds";
import { applyPeriods } from "@/lib/periods";
import { sheetsApi } from "@/lib/sheet";
import { createAdminClient } from "@/lib/supabase/server";

// แผ่นแปะ "ตารางคุม Advance Payment": จำลิงก์ไฟล์ / เทียบยอดรายวัน / Sync ลงชีต / Export Excel (กติกาที่ src/lib/advance.ts)
//   ลิงก์อยู่ที่ settings.advance_sheet_id (SQL 20261223000000_advance_sheet) · เขียนชีตเฉพาะตอนคนกดยืนยัน ไม่มีงานอัตโนมัติ

type Actor = { email: string; name: string };
type Grid = { sheetId: number; index: number };

export const ADVANCE_SQL = "ยังไม่ได้รัน SQL 20261223000000_advance_sheet ใน Supabase";
const DENIED = "บัญชีนี้ไม่มีสิทธิ์ใช้แผ่นแปะ Advance Payment";

/** จัดการได้ทั้ง Mc และ Admin ทุกแพลตฟอร์ม + ดู Cost MCN ได้ (ยอดรายวันรวมทุกส่วน แยกซ่อนไม่ได้) */
export async function requireAdvance() {
  const r = await requireOwner(DENIED);
  if ("res" in r) return r;
  if (!r.scope.full || !(await mcnAccess(r.me))) return { res: fail(DENIED, 403) };
  return { me: r.me };
}

/** ลิงก์ที่ตั้งไว้ · ready false = ยังไม่ได้รัน SQL · id null = ยังไม่ได้ตั้ง */
async function savedId(): Promise<{ ready: boolean; id: string | null }> {
  const { data, error } = await createAdminClient().from("settings").select("advance_sheet_id").eq("id", 1).maybeSingle();
  if (error) {
    if (/advance_sheet_id/.test(error.message)) return { ready: false, id: null };
    throw new Error(error.message);
  }
  return { ready: true, id: spreadsheetIdOf(data?.advance_sheet_id) };
}

/** error จาก Google → บอกว่าต้องแก้อะไร */
function sheetError(err: unknown) {
  const msg = String((err as Error)?.message ?? err);
  if (/not found/i.test(msg)) return "ไม่พบไฟล์ตามลิงก์ที่ตั้งไว้ ตรวจว่าคัดลอกลิงก์ครบ";
  if (/not supported for this document/i.test(msg)) return "ไฟล์นี้ไม่ใช่ Google Sheets (เช่น .xlsx) ให้บันทึกเป็น Google ชีตก่อน แล้วใช้ลิงก์ของไฟล์ใหม่";
  if (/permission/i.test(msg)) return "บัญชีที่เว็บใช้เปิด / แก้ไฟล์นี้ไม่ได้ ให้แชร์ไฟล์ให้บัญชีนั้นแบบแก้ไขได้";
  return msg.slice(0, 200);
}

/** แท็บรายเดือนทั้งหมดในไฟล์ */
async function monthTabs(id: string): Promise<AdvanceTab<Grid>[]> {
  const meta = await sheetsApi().spreadsheets.get({ spreadsheetId: id, fields: "sheets.properties(sheetId,title,index)" });
  return (meta.data.sheets ?? []).flatMap((s) => {
    const title = s.properties?.title ?? "", month = advanceMonthOf(title);
    return month ? [{ title, month, ref: { sheetId: s.properties!.sheetId!, index: s.properties!.index ?? 0 } }] : [];
  });
}

const rangeOf = (title: string, a1: string) => `'${title.replace(/'/g, "''")}'!${a1}`;

async function layoutOf(id: string, title: string): Promise<AdvanceLayout> {
  const api = sheetsApi(), range = rangeOf(title, "A1:J70");
  const [values, formulas] = await Promise.all(["UNFORMATTED_VALUE", "FORMULA"].map((valueRenderOption) => (
    api.spreadsheets.values.get({ spreadsheetId: id, range, valueRenderOption })
  )));
  return advanceLayout((values.data.values ?? []) as AdvanceCell[][], (formulas.data.values ?? []) as AdvanceCell[][]);
}

/**
 * ค่าตัวรายวันจากเว็บ: สูตรเดียวกับสรุปรายเดือน / ไฟล์เบิก (ไม่นับคนประจำ · งวดที่ปิดแล้ว = ตัวเลขตอนปิด) + MCN จากแพลน × เรท
 *   ไลฟ์ข้ามเที่ยงคืน = วันที่เริ่มไลฟ์
 */
async function webDays(month: string): Promise<{ days: AdvanceDay[]; warnings: string[] }> {
  const { first, last } = monthRange(month);
  const [summary, mcn] = await Promise.all([
    ownerSummary(month, first, last).then(async (s) => { await applyPeriods(s, month, ["mc", "admin"]); return s; }),
    mcnClaim(month, first, last),
  ]);
  const live = summary.details.filter((d) => !d.cancelled);
  const unrated = live.filter((d) => !salariedOf(summary, d.type, d.name) && !hasRateOf(summary, d.type, d.name)).length;
  const items = live.map((d) => ({
    date: d.date, kind: d.type === "Admin" ? "admin" as const : d.shopee ? "shopee" as const : "tiktok" as const, amount: payOfItems(summary, d.type, [d]),
  }));
  // รวมช่วงที่ต่อกันก่อนคิดเงิน = ยอดเดียวกับไฟล์เบิก MCN
  for (const g of mcnTotals(mcn).groups) {
    for (const s of g.slots) items.push({ date: s.date, kind: g.platform === "Shopee" ? "shopee" : "tiktok", amount: mcn.rate ? mcnSlotMoney(s, mcn.rate) : 0 });
  }
  return {
    days: advanceDays(month, items),
    warnings: [
      ...(unrated ? [`มี ${unrated} คิวที่ยังไม่ได้ตั้งค่าจ้าง จึงยังไม่อยู่ในยอด`] : []),
      ...(mcn.slots.length && !mcn.rate ? ["ยังไม่ตั้งเรท MCN ของเดือนนี้ ยอด MCN จึงยังไม่อยู่ในยอด"] : []),
    ],
  };
}

/** ใส่ถึงวันไหนถ้าไม่ได้เลือก: เดือนที่เบิก 2 รอบและยังอยู่ในรอบแรก = วันตัดรอบ · นอกนั้น = ทั้งเดือน */
function defaultUntil(month: string, today: string) {
  const first = payRounds(month)[0];
  return first && today <= first.to ? +first.to.slice(8) : daysIn(month);
}

export type AdvanceStatus = {
  month: string;
  /** false = ยังไม่ได้รัน SQL */
  ready: boolean;
  /** ตั้งลิงก์ไฟล์แล้ว */
  linked: boolean;
  /** เปิดแท็บของเดือนนี้ (ยังไม่มีแท็บ = เปิดไฟล์) */
  url: string | null;
  /** แท็บของเดือนนี้ · null = ยังไม่มี (Sync จะสร้างให้จาก template) */
  tab: string | null;
  newTab: string | null; template: string | null;
  /** false = เดือนก่อน ADVANCE_FROM: ใช้ยอดในชีตอย่างเดียว */
  web: boolean;
  until: number; today: string;
  days: (AdvanceDay & { sheet: number | null })[];
  extras: { row: number; text: string; amount: number }[];
  changes: AdvanceChange[]; fixDates: boolean;
  /** ลายเซ็นของสิ่งที่จะเขียน · "" = ไม่มีอะไรต้องเขียน */
  sig: string;
  warnings: string[]; error: string | null;
};

type Prepared = { status: AdvanceStatus; id: string; source: AdvanceTab<Grid>; layout: AdvanceLayout; writes: AdvanceWrite[] };

/** อ่านชีต + คิดยอด + สิ่งที่ต้องเขียน (ยังไม่เขียน) · full null = Sync / Export ไม่ได้ (เหตุผลอยู่ใน status) */
async function prepare(month: string, wantUntil: number | null): Promise<{ status: AdvanceStatus; full: Prepared | null }> {
  const today = todayKey(), last = daysIn(month), web = month >= ADVANCE_FROM;
  const until = wantUntil && wantUntil >= 1 && wantUntil <= last ? wantUntil : defaultUntil(month, today);
  const status: AdvanceStatus = {
    month, ready: true, linked: false, url: null, tab: null, newTab: null, template: null, web, until, today,
    days: [], extras: [], changes: [], fixDates: false, sig: "", warnings: [], error: null,
  };
  const saved = await savedId();
  if (!saved.ready || !saved.id) return { status: { ...status, ready: saved.ready }, full: null };
  const id = saved.id;
  status.linked = true;
  status.url = `https://docs.google.com/spreadsheets/d/${id}/edit`;
  const own = web ? await webDays(month) : { days: advanceDays(month, []), warnings: [] };
  status.warnings = own.warnings;
  status.days = own.days.map((d) => ({ ...d, sheet: null }));
  try {
    const tabs = await monthTabs(id);
    if (!tabs.length) throw new Error('ไฟล์นี้ไม่มีแท็บชื่อ "ตารางคุม Advance Payment <เดือน> <ปี>"');
    const tab = tabs.find((t) => t.month === month);
    if (tab) {
      status.tab = tab.title.trim();
      status.url += `#gid=${tab.ref.sheetId}`;
      const layout = await layoutOf(id, tab.title);
      const plan = advancePlan(layout, month, own.days, web ? until : 0);
      status.days = own.days.map((d, i) => ({ ...d, sheet: plan.sheet[i] }));
      status.extras = plan.extras;
      const writes = web ? plan.writes : [];
      Object.assign(status, { changes: web ? plan.changes : [], fixDates: web && plan.fixDates, sig: advanceSig(writes) });
      return { status, full: { status, id, source: tab, layout, writes } };
    }
    if (!web) return { status, full: null };
    // ยังไม่มีแท็บ: คัดลอกจากเดือนล่าสุดที่มีแถวพอ
    let reason = "ไม่มีแท็บเดือนก่อนหน้าให้ใช้เป็นต้นแบบ";
    for (const source of advanceTemplates(tabs, month).slice(0, 4)) {
      try {
        const layout = await layoutOf(id, source.title);
        const writes = advanceNewTab(layout, month, own.days, until);
        Object.assign(status, {
          newTab: advanceTabName(month), template: source.title.trim(), sig: advanceSig(writes),
          changes: own.days.filter((d) => d.day <= until && d.total).map((d) => ({ day: d.day, from: null, to: d.total, formula: false })),
        });
        return { status, full: { status, id, source, layout, writes } };
      } catch (err) {
        reason = (err as Error).message;
      }
    }
    throw new Error(reason);
  } catch (err) {
    return { status: { ...status, error: sheetError(err) }, full: null };
  }
}

export const advanceStatus = async (month: string, until: number | null) => (await prepare(month, until)).status;

/** จำลิงก์ไฟล์แผ่นแปะ (ใช้ทุกเดือน) · เปิดไม่ได้ / ไม่มีแท็บรายเดือน = ไม่บันทึก */
export async function saveAdvanceLink(raw: string) {
  const id = spreadsheetIdOf(raw);
  if (!id) throw new Error("ลิงก์ไม่ถูกต้อง ให้คัดลอกลิงก์ของ Google Sheets มาวางทั้งบรรทัด");
  if (!(await savedId()).ready) throw new Error(ADVANCE_SQL);
  let tabs: AdvanceTab<Grid>[];
  try { tabs = await monthTabs(id); } catch (err) { throw new Error(sheetError(err)); }
  if (!tabs.length) throw new Error('ไฟล์นี้ไม่มีแท็บชื่อ "ตารางคุม Advance Payment <เดือน> <ปี>" ตรวจว่าเป็นไฟล์แผ่นแปะ');
  const { error } = await createAdminClient().from("settings").update({ advance_sheet_id: id }).eq("id", 1);
  if (error) throw new Error(error.message);
  return tabs.length;
}

const colIndex = (col: string) => col.charCodeAt(0) - 65;

/** เขียนลงชีต · sig = สิ่งที่คนกดเห็นตอนยืนยัน ไม่ตรงกับตอนนี้ = ไม่เขียน */
export async function syncAdvance(month: string, until: number, sig: string, actor: Actor) {
  const res = await withSyncLock("advance-sheet", async () => {
    const { status, full } = await prepare(month, until);
    if (!status.web) throw new Error("เดือนนี้ใช้ยอดในชีต เว็บไม่เขียนทับ");
    if (!full) throw new Error(status.error ?? (status.ready ? "ยังไม่ได้ตั้งลิงก์ไฟล์แผ่นแปะ" : ADVANCE_SQL));
    if (!full.writes.length) return { changed: 0, created: false };
    if (status.sig !== sig) throw new Error("ยอดในเว็บหรือในชีตเพิ่งเปลี่ยน ยังไม่ได้เขียนอะไร กดดูยอดล่าสุดแล้วยืนยันอีกครั้ง");
    const created = !status.tab, sheets = sheetsApi().spreadsheets;
    // แท็บใหม่: คัดลอก + เขียนอยู่ในคำขอเดียว (พลาด = ไม่มีแท็บที่ยังเป็นยอดของเดือนเก่าค้างอยู่)
    const sheetId = created ? 1 + Math.floor(Math.random() * 2_000_000_000) : full.source.ref.sheetId;
    await sheets.batchUpdate({
      spreadsheetId: full.id,
      requestBody: {
        requests: [
          ...(created ? [{
            duplicateSheet: { sourceSheetId: full.source.ref.sheetId, insertSheetIndex: full.source.ref.index, newSheetId: sheetId, newSheetName: status.newTab! },
          }] : []),
          ...full.writes.map((w) => ({
            updateCells: {
              range: { sheetId, startRowIndex: w.row - 1, endRowIndex: w.row, startColumnIndex: colIndex(w.col), endColumnIndex: colIndex(w.col) + 1 },
              rows: [{
                values: [w.value === null ? {} : {
                  userEnteredValue: typeof w.value === "number" ? { numberValue: w.value } : w.value.startsWith("=") ? { formulaValue: w.value } : { stringValue: w.value },
                }],
              }],
              fields: "userEnteredValue",
            },
          })),
        ],
      },
    }).catch((err) => { throw new Error(sheetError(err)); });
    const list = status.changes.map((c) => `${c.day}: ${c.from ?? "ว่าง"}→${c.to}`).join(", ");
    await createAdminClient().from("booking_logs").insert({
      email: actor.email, role: "Owner", name: actor.name, result: "สำเร็จ",
      action: `แผ่นแปะ ${month}: ${created ? "สร้างแท็บ + " : ""}Sync ถึงวันที่ ${until} (${status.changes.length} วัน) ${list}`.slice(0, 500),
    });
    return { changed: status.changes.length, created };
  }, 20_000);
  if (!res) throw new Error("มีคนกำลัง Sync แผ่นแปะอยู่ ลองใหม่อีกครั้ง");
  return res;
}

/**
 * ไฟล์ Excel ของเดือนนี้: ให้ Google ส่งออกแท็บจริง (โลโก้ / ช่องเซ็น / ขนาดกระดาษเหมือนต้นฉบับ) แล้วใส่ยอดจากเว็บในไฟล์
 *   ไม่แตะชีต · เดือนก่อน ADVANCE_FROM = ไฟล์ตามที่อยู่ในชีต
 */
export async function advanceFile(month: string, until: number | null): Promise<{ name: string; bytes: Uint8Array }> {
  const { status, full } = await prepare(month, until);
  if (!full) throw new Error(status.error ?? (!status.ready ? ADVANCE_SQL : status.linked ? "ในไฟล์แผ่นแปะยังไม่มีแท็บของเดือนนี้" : "ยังไม่ได้ตั้งลิงก์ไฟล์แผ่นแปะ"));
  const token = await googleAuth()?.getAccessToken();
  const bearer = typeof token === "string" ? token : token?.token;
  if (!bearer) throw new Error("เว็บยังไม่ได้เชื่อมบัญชี Google");
  const res = await fetch(`https://docs.google.com/spreadsheets/d/${full.id}/export?format=xlsx&gid=${full.source.ref.sheetId}`, {
    headers: { Authorization: `Bearer ${bearer}` }, cache: "no-store", signal: AbortSignal.timeout(40_000),
  });
  const raw = new Uint8Array(await res.arrayBuffer());
  // เปิดไม่ได้ Google ตอบเป็นหน้าเว็บ (HTML) ไม่ใช่ไฟล์
  if (!res.ok || raw[0] !== 0x50 || raw[1] !== 0x4b) throw new Error(`โหลดไฟล์จาก Google ไม่สำเร็จ (HTTP ${res.status}) ลองใหม่อีกครั้ง`);
  const name = `${advanceTabName(month)}.xlsx`;
  if (!status.web) return { name, bytes: raw };
  const files = unzipSync(raw), sheet = "xl/worksheets/sheet1.xml", book = "xl/workbook.xml";
  if (!files[sheet] || !files[book]) throw new Error("ไฟล์จาก Google ไม่อยู่ในรูปแบบที่รู้จัก");
  files[sheet] = strToU8(patchAdvanceXml(strFromU8(files[sheet]), full.layout, full.writes));
  files[book] = strToU8(patchAdvanceBook(strFromU8(files[book]), month));
  return { name, bytes: zipSync(files, { level: 6 }) };
}
