"use client";

import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  CheckIcon, ChevronLeftIcon, ChevronRightIcon, ClockIcon, CopyIcon, MinusIcon, PlusIcon, TagIcon, Trash2Icon, Undo2Icon, UserIcon,
  UserXIcon, WandSparklesIcon, XIcon,
} from "lucide-react";
import {
  AppDialog, DialogActions, DialogBody, IconButton, LoadError, LoadingBlock, Notice, PlatformBadge, StateBox, api,
  useConfirm, useToast,
} from "@/components/shared";
import { DatePicker, DateRangePicker, MonthPicker, TimePicker } from "@/components/date-picker";
import { ExportMenu } from "@/components/ExportMenu";
import { syncForecast } from "@/components/forecast-sync";
import { RoomSheetButton } from "@/components/RoomSheetButton";
import { agencyCampaign, agencySheet, agencyStatus, clock, dayEn, hmText, mergeRanges } from "@/lib/agency-sheet";
import type { Cell, ExportBook, ExportSheet, RowStyle } from "@/lib/export";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { fmtDayLong, fmtDayMonth, fmtWeekShort, monthKey, monthLabel, num, parseKey, todayKey } from "@/lib/format";
import { readLocal, useLocal, writeLocal } from "@/lib/hooks";
import { canonicalCampaign, standardCampaigns } from "@/lib/campaign";
import { FACEBOOK_LIVE, platformLabel, platformRaw } from "@/lib/platform";
import { clashes, firstClash, ownerText } from "@/lib/plan-clash";
import { STUDIO_ROOMS, roomFull, roomOverflow } from "@/lib/studio-rooms";
import { cn } from "@/lib/utils";

// ---------- ข้อมูล ----------

/** personId = รหัส Mc / Admin ที่ลงชื่อใน slot นั้น (ว่าง = null) */
type Side = { id: number; personId?: number | null; name: string; cancelled: boolean; free: boolean };
type Existing = {
  key: string; date: string; platform: string; start: string; end: string; campaign: string;
  mc: Side | null; admin: (Side & { extra: boolean }) | null;
};
/** แพลนของ Agency (ตาราง agency_slots ไม่ลงชีต) campaign = Campaign ของแพลน Shopee (ว่าง = ไม่มี) */
type AgencySlot = { id: number; agency: string; platform: string; date: string; start: string; end: string; campaign?: string };
type PlanData = {
  month: string; slots: Existing[]; platforms: string[]; campaigns: string[];
  agencySlots: AgencySlot[]; agencyReady: boolean; // agencyReady = false: ยังไม่ได้รัน SQL ตาราง agency_slots
  agencyCampaignReady?: boolean; // false = ยังไม่ได้รัน SQL 20261210000000_agency_campaign (Campaign ของแพลน Shopee)
  agencyAdjusted: { agency: string; date: string }[]; // วันที่ตั้ง Adjusted ของแต่ละ Agency
  regulars?: { id: number; name: string }[]; // Mc ประจำ ที่เลือกลงชื่อตอนติ๊กได้
};
/** agency = แพลนของ Agency (เช่น "TDH") ไม่ระบุ / null = slot ของเรา (ลงชีต) / mcId = ลงชื่อ Mc ประจำไว้เลย */
type NewSlot = { date: string; platform: string; start: string; end: string; campaign: string; agency?: string | null; mcId?: number | null };
/** ช่องติ๊ก 1 ช่อง (ช่อง + วัน + เวลา) */
type SlotRef = { date: string; platform: string; start: string; end: string };
/**
 * ช่วงวันที่ตั้ง Campaign ไว้ (slot ที่ติ๊กเพิ่มทีหลังในช่วงนี้ได้ Campaign นี้อัตโนมัติ) platform = ALL = ทุกแพลตฟอร์ม
 *   mode = แท็บที่ตั้ง (ไม่มี = TikTok ร่างเก่า) — ช่วงของ TikTok ไม่ใช้กับ Shopee และกลับกัน
 */
type CampaignRange = { from: string; to: string; platform: string; campaign: string; mode?: Mode };
/**
 * ร่างของเดือน: slot ใหม่ (ของเรา + Agency) / Campaign ที่แก้ของ slot เดิม (ตาม key) / slot เดิมที่จะลบ (key)
 *   / ช่วง Campaign / แพลน Agency เดิมที่จะลบ (key ของ Agency) / ลงชื่อ Mc ใน slot เดิมที่ยังว่าง (key -> รหัส Mc)
 *   / สถานะ Adjusted ที่จะเปลี่ยน (adjustKey -> ค่าใหม่)
 */
type Draft = {
  add: NewSlot[]; campaign: Record<string, string>; del: string[]; ranges: CampaignRange[]; agencyDel: string[]; assign: Record<string, number>;
  adjust: Record<string, boolean>;
  /** slot เดิมที่จะเอาชื่อ Mc ออก (key) — slot ยังอยู่ ว่างให้ลงคนอื่น (โหมดติ๊กเป็น Mc ประจำ กดช่องของ Mc คนนั้นซ้ำ) */
  unassign: string[];
};
/** กลุ่มคอลัมน์ติ๊ก: แพลตฟอร์ม (+ Agency ที่ไลฟ์ผ่านช่องนั้น) */
type Column = { platform: string; agency?: string; times: { start: string; end: string }[] };
/** slot หนึ่งแถวในหน้า (ทั้งที่มีอยู่แล้วและร่างใหม่) agency = แพลนของ Agency (agencyId = มีในระบบแล้ว) */
type Item = {
  key: string; date: string; platform: string; start: string; end: string; campaign: string; agency: string | null;
  existing: Existing | null; agencyId: number | null; deleting: boolean; campaignChanged: boolean; overlap: boolean;
  /** Mc ประจำที่ลงชื่อในร่าง (ยังไม่บันทึก) */
  assign: { id: number; name: string } | null;
  /** slot เดิมที่จะเอาชื่อ Mc ออกตอนบันทึก */
  unassigning: boolean;
};

const EMPTY: Draft = { add: [], campaign: {}, del: [], ranges: [], agencyDel: [], assign: {}, adjust: {}, unassign: [] };
const DRAFT_KEY = "glory_plan_draft_";
const MONTH_KEY = "glory_plan_month";
const VIEW_KEY = "glory_plan_view";
const MODE_KEY = "glory_plan_mode";
const WEEKDAYS = ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
const ALL = "__all";
const OURS = "__ours"; // ToggleGroup ใช้ค่าว่างไม่ได้ จึงแทน "ของเรา" ด้วยค่านี้

const keyOf = (s: { platform: string; date: string; start: string; end: string }) => `${s.platform}|${s.date}|${s.start}|${s.end}`;
/** key ของแพลน Agency (แยกจาก slot ของเราที่เวลาเดียวกัน) */
const agencyKey = (agency: string, k: string) => `@${agency}|${k}`;
/** key ของช่องติ๊ก: ของเรา = keyOf / Agency = agencyKey */
const ownKey = (k: string, agency: string | null | undefined) => (agency ? agencyKey(agency, k) : k);
/** key ของสถานะ Adjusted (ต่อ Agency ต่อวัน) */
const adjustKey = (agency: string, date: string) => `${agency}|${date}`;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const fmtMin = (m: number) => `${String(Math.floor((((m % 1440) + 1440) % 1440) / 60)).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
/** ความยาว slot เป็นนาที (เวลาจบก่อนเวลาเริ่ม = ข้ามเที่ยงคืน) */
const lenOf = (s: { start: string; end: string }) => (toMin(s.end) - toMin(s.start) + 1440) % 1440;
const canDelete = (s: Existing) => (!s.mc || s.mc.free) && (!s.admin || s.admin.free);
/**
 * ฝั่งที่ Owner คนนี้เอาคนออกได้ (สิทธิ์จัดการ Mc / Admin) — ผู้ใช้ขอ 2026-11-10: ช่องที่ Mc จองแล้วเอาติ๊กออกได้จากหน้าแพลน
 *   ตอนบันทึก = เอาคนออก + ลบนัดในปฏิทิน + แจ้งคนนั้น แล้วลบ slot (วันที่ผ่านไปแล้วเอาออกไม่ได้ ค่าจ้างของคิวนั้นต้องอยู่)
 */
type Release = { mc: boolean; admin: boolean };
const canRelease = (s: Existing, r: Release, today: string) => s.date >= today
  && (!s.mc || s.mc.free || r.mc) && (!s.admin || s.admin.free || r.admin);
/** slot เดิมที่เอาออกได้ (ว่าง = ลบได้เลย / มีคนจอง = ฝั่งที่มีสิทธิ์ + ยังไม่ถึงวัน) */
const removable = (s: Existing, r: Release, today: string) => canDelete(s) || canRelease(s, r, today);
/** ชื่อคนที่จะถูกเอาออกจาก slot นี้ เช่น "Mc ปิ่น · Admin ฝน" */
const bookedText = (s: Existing) => [s.mc && !s.mc.free && s.mc.name ? `Mc ${s.mc.name.replace(/^mc\s*/i, "")}` : "", s.admin && !s.admin.free && s.admin.name ? `Admin ${s.admin.name}` : ""]
  .filter(Boolean).join(" · ") || "คิวที่มีนัดในปฏิทิน";
const fmtDayNum = (d: string) => `${fmtWeekShort.format(parseKey(d))} ${parseKey(d).getUTCDate()}`;
const fmtRange = (r: { from: string; to: string }) => r.from === r.to ? fmtDayMonth.format(parseKey(r.from))
  : `${parseKey(r.from).getUTCDate()}–${fmtDayMonth.format(parseKey(r.to))}`;
/** ช่วง 2 ชม. ที่เริ่มเวลานี้ */
const two = (start: string) => ({ start, end: fmtMin(toMin(start) + 120) });

/**
 * หน้าแพลน: TikTok (ช่อง GLORY MALL / Skin Expert / Cherry Glory + Facebook Live ลงชีต Deal Mc) หรือ Shopee (แพลนในเว็บ ไม่ลงชีต)
 *   Facebook Live อยู่แท็บเดียวกับ TikTok (ผู้ใช้เลือก 2026-12-09: ช่องของเรา ลงชีต Mc จองได้) ชื่อแท็บจึงเป็น "TikTok / FB"
 */
type Mode = "tiktok" | "shopee";
const SHOPEE = "Shopee";
const modeOf = (platform: string): Mode => (platform.trim().toLowerCase() === "shopee" ? "shopee" : "tiktok");
const MODE_LABEL: Record<Mode, string> = { tiktok: "TikTok / FB", shopee: "Shopee" };
/** โหมดของ key ในร่าง: ของเรา = "แพลตฟอร์ม|วัน|..." / Agency = "@ชื่อ|แพลตฟอร์ม|วัน|..." */
const keyMode = (k: string): Mode => modeOf(k.split("|")[k.startsWith("@") ? 1 : 0]);
/** แท็บของช่วง Campaign (ร่างเก่าที่ไม่มี mode = TikTok) */
const rangeMode = (r: CampaignRange): Mode => r.mode ?? "tiktok";
const sameRange = (a: CampaignRange, b: CampaignRange) =>
  a.from === b.from && a.to === b.to && a.platform === b.platform && rangeMode(a) === rangeMode(b);

/**
 * วันไลฟ์เริ่ม 07:30 (Shopee 06:00) แล้วไล่ไปจนข้ามเที่ยงคืน (หลังเที่ยงคืนยังนับเป็นวันเดิม เหมือนในชีต)
 * ใช้เรียงคอลัมน์เวลา: เวลาเริ่มวันก่อน ส่วนหลังเที่ยงคืนอยู่ท้าย
 */
const DAY_START = toMin("07:30");
const SHOPEE_START = toMin("06:00");
const dayStartOf = (platform: string) => (modeOf(platform) === "shopee" ? SHOPEE_START : DAY_START);
const dayOrder = (start: string, platform = "") => (toMin(start) - dayStartOf(platform) + 1440) % 1440;
/** ครบ 24 ชม.: ช่วงละ 2 ชม. ตั้งแต่ 07:30 ถึง 07:30 ของคืนนั้น (12 ช่วง) */
const DAY_TIMES = Array.from({ length: 12 }, (_, i) => two(fmtMin(DAY_START + i * 120)));
/** ช่วงเวลา Shopee ตามแท็บ "ลงตาราง MC Shopee" (ยาวไม่เท่ากัน รวม 20 ชม.) */
const SHOPEE_TIMES = [["06:00", "09:00"], ["09:00", "11:00"], ["11:00", "13:00"], ["13:00", "17:00"], ["17:00", "19:00"], ["19:00", "22:00"], ["22:00", "02:00"]]
  .map(([start, end]) => ({ start, end }));

/**
 * ช่องไลฟ์หลัก + ช่วงเวลาให้ติ๊ก เรียงตามคอลัมน์ในหน้า
 * ช่วงเวลาอื่นที่มีในเดือนนั้น / แพลตฟอร์มอื่นที่มี slot จะเพิ่มเป็นคอลัมน์ให้เอง
 * agency = กลุ่มที่แพลนในเว็บ ไม่ลงชีต (เช่น Agency TDH ผ่าน GLORY MALL / Shopee ทั้ง 3 กลุ่ม)
 *   ช่วงเวลาเดียวกันของช่องเดียวกันเป็นของกลุ่มใดกลุ่มหนึ่ง
 */
const CHANNELS: Column[] = [
  { platform: "GLORY MALL", times: DAY_TIMES },
  { platform: "GLORY MALL", agency: "TDH", times: DAY_TIMES },
  { platform: "Skin Expert", times: DAY_TIMES },
  { platform: "Cherry Glory", times: DAY_TIMES },
  // ช่องของเรา ใช้ห้องสตูร่วมกับ 3 ช่องข้างบน (ห้องมี 3 ห้อง — src/lib/studio-rooms.ts)
  { platform: FACEBOOK_LIVE, times: DAY_TIMES },
  { platform: SHOPEE, agency: "In house", times: SHOPEE_TIMES },
  { platform: SHOPEE, agency: "Infinite", times: SHOPEE_TIMES },
  { platform: SHOPEE, agency: "MCN", times: SHOPEE_TIMES },
  // KOL ที่ไลฟ์ Shopee บางสล็อต (ไม่มีงบ · hasBudget)
  { platform: SHOPEE, agency: "Vis", times: SHOPEE_TIMES },
];
/** ชื่อกลุ่มที่แสดง (ชื่อที่เก็บ -> ชื่อเต็ม) ใช้ชื่อเดียวกับหน้าสถิติไลฟ์ / Cost */
const ownerLabel = ownerText;

function daysOf(month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Array.from({ length: last }, (_, i) => `${month}-${String(i + 1).padStart(2, "0")}`);
}

function parseDraft(raw: string | null): Draft | null {
  if (raw === null) return null;
  try {
    const v = JSON.parse(raw);
    return {
      add: Array.isArray(v?.add) ? v.add : [],
      campaign: v?.campaign && typeof v.campaign === "object" ? v.campaign : {},
      del: Array.isArray(v?.del) ? v.del : [],
      ranges: Array.isArray(v?.ranges) ? v.ranges : [],
      agencyDel: Array.isArray(v?.agencyDel) ? v.agencyDel : [],
      assign: v?.assign && typeof v.assign === "object" ? v.assign : {},
      adjust: v?.adjust && typeof v.adjust === "object" ? v.adjust : {},
      unassign: Array.isArray(v?.unassign) ? v.unassign : [],
    };
  } catch {
    return null;
  }
}

/** ร่างของเดือนนี้ เก็บในเครื่อง (ปิดหน้าแล้วกลับมาทำต่อได้) ใช้ localStorage ไม่ได้ = จำไว้ในหน้าอย่างเดียว */
function useDraft(month: string) {
  const key = DRAFT_KEY + month;
  const raw = useLocal(key);
  const [mem, setMem] = useState<Record<string, Draft>>({});
  const draft = useMemo(() => parseDraft(raw) ?? mem[month] ?? EMPTY, [raw, mem, month]);
  const update = (fn: (d: Draft) => Draft) => {
    const next = fn(parseDraft(readLocal(key)) ?? mem[month] ?? EMPTY);
    setMem((m) => ({ ...m, [month]: next }));
    writeLocal(key, JSON.stringify(next));
  };
  return [draft, update] as const;
}

// ---------- ส่งออก (Excel / Google Sheet) ----------

// ---------- ส่งออก Shopee แบบตารางส่งทีม (แบบที่ใช้ส่ง Agency / MCN) ----------

/** สีหัวกลุ่ม Shopee (เหมือนชีตที่ทีมใช้) */
const SHOPEE_COLORS: Record<string, string> = { Infinite: "00FFFF", MCN: "FF9900", "In house": "FFFF00", Vis: "F9CB9C" };
const SHOPEE_ORDER = ["Infinite", "MCN", "In house", "Vis"];

/**
 * ตาราง Shopee แบบส่งทีม: หัวตาราง (ดำ) > หัวกลุ่ม (สีของกลุ่ม + ชั่วโมงรวม) > วันละแถว (ช่วงที่ต่อกันรวมเป็นช่วงเดียว)
 *   คอลัมน์: DATE / Time Start / Time End / ชั่วโมง (h:mm) / Total hrs
 */
function shopeeTeamSheet(name: string, groups: { agency: string; items: Item[] }[]): ExportSheet {
  const rows: Cell[][] = [["DATE", "Time Start", "Time End", "", "Total hrs"]];
  const rowStyles: Record<number, RowStyle> = { 0: { bg: "000000", color: "FFFFFF", bold: true } };
  groups.forEach((g, gi) => {
    if (gi > 0) rows.push([]);
    const total = g.items.reduce((m, x) => m + lenOf(x), 0);
    rowStyles[rows.length] = { bg: SHOPEE_COLORS[g.agency] ?? "D9D9D9", bold: true };
    rows.push([ownerLabel(g.agency), "", "", "", { v: total / 60, f: "money" }]);
    const dates = [...new Set(g.items.map((x) => x.date))].sort();
    for (const d of dates) {
      // สลับสีทีละสัปดาห์ (ชมพู / ฟ้า) ให้อ่านง่าย
      const week = Math.floor((Number(d.slice(8)) - 1) / 7);
      for (const r of mergeRanges(g.items.filter((x) => x.date === d), (x) => dayOrder(x.start, x.platform))) {
        rowStyles[rows.length] = { bg: week % 2 ? "CFE2F3" : "EAD1DC" };
        rows.push([dayEn(d), clock(r.start), clock(r.end), hmText(r.min), { v: r.min / 60, f: "money" }]);
      }
    }
  });
  return { name, rows, rowStyles };
}

// ชื่อช่องที่แสดง / ส่งออก ใช้ platformLabel (เช่น GLORY MALL -> GLORY VITAL) ข้างในยังใช้ชื่อในชีต
const groupName = (c: Pick<Column, "platform" | "agency">) =>
  (c.agency ? `${platformLabel(c.platform)} › ${ownerLabel(c.agency)}` : platformLabel(c.platform));
const hoursCell = (h: number): Cell => (h ? { v: h, f: "dec" } : null);

/**
 * แพลนทั้งเดือนตามที่เห็นในหน้า (รวมร่างที่ยังไม่บันทึก ไม่รวมที่จะลบ)
 *   ภาพรวม = แถววัน x ช่อง/ช่วงเวลา (✓ / ชื่อ Mc / ร่าง) + รวม ชม./วัน ของแต่ละกลุ่ม
 *   สรุปชั่วโมง = ชม./วัน ของแต่ละกลุ่ม / รายการ slot = แบบชีต (ของเรา + Agency)
 */
function planBook(
  month: string, columns: Column[], items: Item[], mode: Mode,
  isAdjusted: (agency: string, date: string) => boolean,
): ExportBook {
  const days = daysOf(month);
  const live = items.filter((x) => !x.deleting && !x.existing?.mc?.cancelled);
  const own = (c: Column, x: Item) => x.platform === c.platform && x.agency === (c.agency ?? null);
  const byKey = new Map(live.map((x) => [x.key, x]));
  const hoursOf = (c: Column, d?: string) => live.filter((x) => own(c, x) && (!d || x.date === d)).reduce((h, x) => h + lenOf(x) / 60, 0);
  const dayText = (d: string) => fmtDayMonth.format(parseKey(d));
  const weekday = (d: string) => fmtWeekShort.format(parseKey(d));
  const mark = (x: Item | undefined) => !x ? ""
    : x.agency ? (x.agencyId ? "✓" : "✓ ร่าง")
      : x.assign ? `Mc ${x.assign.name} (ร่าง)`
        : !x.existing ? "✓ ร่าง"
          : x.existing.mc?.name ? `Mc ${x.existing.mc.name}` : "✓";

  // ภาพรวม: แถว 1 = ชื่อกลุ่ม, แถว 2 = ช่วงเวลา (หัวตาราง)
  const groupRow: Cell[] = ["", ""];
  const head: Cell[] = ["วันที่", "วัน"];
  for (const c of columns) {
    c.times.forEach((t, i) => { groupRow.push(i === 0 ? groupName(c) : ""); head.push(`${t.start}–${t.end}`); });
    groupRow.push("");
    head.push("รวม ชม.");
  }
  groupRow.push("");
  head.push("Campaign");
  const grid: Cell[][] = [groupRow, head];
  for (const d of days) {
    const row: Cell[] = [dayText(d), weekday(d)];
    for (const c of columns) {
      for (const t of c.times) row.push(mark(byKey.get(ownKey(keyOf({ platform: c.platform, date: d, start: t.start, end: t.end }), c.agency))));
      row.push(hoursCell(hoursOf(c, d)));
    }
    row.push([...new Set(live.filter((x) => x.date === d).map((x) => x.campaign).filter(Boolean))].join(", "));
    grid.push(row);
  }
  const totalRow: Cell[] = ["รวมทั้งเดือน", ""];
  for (const c of columns) {
    c.times.forEach((t) => totalRow.push(live.filter((x) => own(c, x) && x.start === t.start && x.end === t.end).length || ""));
    totalRow.push(hoursCell(hoursOf(c)));
  }
  grid.push(totalRow);

  // สรุปชั่วโมงต่อวัน
  const ourCols = columns.filter((c) => !c.agency);
  const sumHead: Cell[] = ["วันที่", "วัน", ...columns.map((c) => `${groupName(c)} (ชม.)`), "รวมของเรา (ชม.)", "รวมทั้งหมด (ชม.)"];
  const sumRow = (d?: string): Cell[] => {
    const ours = ourCols.reduce((h, c) => h + hoursOf(c, d), 0);
    return [...columns.map((c) => hoursCell(hoursOf(c, d))), hoursCell(ours), hoursCell(columns.reduce((h, c) => h + hoursOf(c, d), 0))];
  };
  const summary: Cell[][] = [sumHead, ...days.map((d) => [dayText(d), weekday(d), ...sumRow(d)]), ["รวมทั้งเดือน", "", ...sumRow()]];

  // รายการ slot แบบชีต เรียง: วัน > GLORY MALL ก่อน > แพลตฟอร์ม > เวลา (หลังเที่ยงคืนอยู่ท้ายวัน)
  const sorted = [...live].sort((a, b) => a.date.localeCompare(b.date)
    || Number(a.platform !== "GLORY MALL") - Number(b.platform !== "GLORY MALL") || a.platform.localeCompare(b.platform)
    || Number(!!a.agency) - Number(!!b.agency) || (a.agency ?? "").localeCompare(b.agency ?? "") || dayOrder(a.start, a.platform) - dayOrder(b.start, b.platform));
  const listHead: Cell[] = ["Platform", "วันที่", "วัน", "เวลาเริ่ม", "เวลาจบ", "ชม.", "ผู้ไลฟ์", "Campaign", "Mc", "Admin", "สถานะ"];
  const listRow = (x: Item): Cell[] => [
    platformLabel(x.platform), dayText(x.date), weekday(x.date), x.start, x.end, hoursCell(lenOf(x) / 60),
    ownerLabel(x.agency), x.campaign,
    x.assign ? `Mc ${x.assign.name} (ร่าง)` : x.existing?.mc?.name ? `Mc ${x.existing.mc.name}` : "", x.existing?.admin?.name ?? "",
    x.agency ? (x.agencyId ? "แพลนในเว็บ (ไม่ลงชีต)" : "ร่าง (แพลนในเว็บ)") : x.existing ? "มีในชีตแล้ว" : "ร่าง (ยังไม่บันทึก)",
  ];
  const totalOf = (list: Item[]): Cell[] => ["รวม", "", "", "", `${list.length} slot`, hoursCell(list.reduce((h, x) => h + lenOf(x) / 60, 0))];
  const list: Cell[][] = [listHead, ...sorted.map(listRow), totalOf(sorted)];

  // สรุปรายช่อง + Agency: จำนวน slot / ชั่วโมง / วันที่มีไลฟ์ / Mc จองแล้ว / ยังว่าง / ร่าง
  const used = columns.filter((c) => live.some((x) => own(c, x)));
  const stat = (name: string, list: Item[]): Cell[] => {
    const hours = list.reduce((h, x) => h + lenOf(x) / 60, 0);
    const liveDays = new Set(list.map((x) => x.date)).size;
    const booked = list.filter((x) => x.existing?.mc?.name).length;
    const drafts = list.filter((x) => (x.agency ? !x.agencyId : !x.existing)).length;
    return [
      name, list.length, hoursCell(hours), liveDays, liveDays ? { v: hours / liveDays, f: "dec" } : null,
      list.some((x) => x.agency) ? "" : booked, list.some((x) => x.agency) ? "" : list.length - booked - drafts, drafts,
    ];
  };
  const ourLive = live.filter((x) => !x.agency);
  const agencyLive = live.filter((x) => x.agency);
  const byChannel: Cell[][] = [
    ["ช่อง", "จำนวน slot", "ชั่วโมงรวม", "วันที่มีไลฟ์", "เฉลี่ย ชม./วัน", "Mc จองแล้ว (slot)", "Mc ยังว่าง (slot)", "ร่างยังไม่บันทึก (slot)"],
    ...used.filter((c) => !c.agency).map((c) => stat(platformLabel(c.platform), live.filter((x) => own(c, x)))),
    stat("รวมของเรา (ลงชีต)", ourLive),
    [],
    ...used.filter((c) => c.agency).map((c) => stat(`${ownerLabel(c.agency)} (${platformLabel(c.platform)} ไม่ลงชีต)`, live.filter((x) => own(c, x)))),
    ...(agencyLive.length ? [stat("รวมแพลนในเว็บ (ไม่ลงชีต)", agencyLive), []] : []),
    stat("รวมทั้งหมด", live),
  ];

  /** Campaign ของแพลน Agency = ของ slot เราวันเดียวกันในช่องนั้น (ช่องนั้นไม่มี slot = ดูจากช่องอื่น) */
  const agencyCampaignOf = (x: Item) => {
    const sameDay = live.filter((y) => !y.agency && y.date === x.date);
    const sameChannel = sameDay.filter((y) => y.platform === x.platform);
    return agencyCampaign((sameChannel.length ? sameChannel : sameDay).map((y) => y.campaign));
  };
  // แผ่นงานแยกของแต่ละช่อง (รายการ slot + แถวรวม) / Agency (หน้าตาตารางที่ทีมใช้คุยกับ Agency)
  const perGroup = used.map((c) => {
    const mine = sorted.filter((x) => own(c, x));
    if (!c.agency) return { name: c.platform, rows: [listHead, ...mine.map(listRow), totalOf(mine)] };
    return agencySheet(`${c.platform === SHOPEE ? "Shopee " : ""}${ownerLabel(c.agency)}`, month, mine.map((x) => (
      { date: x.date, start: x.start, end: x.end, campaign: agencyCampaignOf(x), draft: !x.agencyId, adjusted: isAdjusted(c.agency!, x.date) }
    )));
  });

  const base: ExportSheet[] = [
    { name: "ภาพรวม", rows: grid, header: 1 },
    { name: "สรุปรายช่อง", rows: byChannel },
    { name: "สรุปชั่วโมงต่อวัน", rows: summary },
  ];
  if (mode === "shopee") {
    // Shopee: ตารางส่งทีมขึ้นก่อน (รวมทุกกลุ่ม + แยกกลุ่ม ไว้ส่งให้ Agency / MCN) แล้วตามด้วยสรุปแบบปกติ
    const agencies = [...new Set(live.filter((x) => x.agency).map((x) => x.agency!))]
      .sort((a, b) => (SHOPEE_ORDER.indexOf(a) + 1 || 99) - (SHOPEE_ORDER.indexOf(b) + 1 || 99));
    const groups = agencies.map((agency) => ({ agency, items: live.filter((x) => x.agency === agency) }));
    return {
      title: `Plan Slot Live Shopee ${monthLabel(month)}`,
      sheets: [
        shopeeTeamSheet("Shopee ทุกกลุ่ม", groups),
        ...groups.map((g) => shopeeTeamSheet(ownerLabel(g.agency), [g])),
        ...base,
        { name: "รายการ slot ทั้งหมด", rows: list },
      ],
    };
  }
  return {
    title: `Plan Slot Live ${monthLabel(month)}`,
    sheets: [...base, ...perGroup, { name: "รายการ slot ทั้งหมด", rows: list }],
  };
}

// ---------- หน้า ----------

/**
 * หน้า Plan Slot Live: แพลน slot ทั้งเดือน (ร่างก่อน) แล้วกดบันทึกลงชีตทั้ง Deal Mc + Admin เสริม
 * readOnly = สิทธิ์ดูได้อย่างเดียว: เห็นแพลน / สรุปชั่วโมง / ส่งออกได้ แต่ติ๊ก / ตั้ง Campaign / บันทึกไม่ได้
 */
const NO_RELEASE: Release = { mc: false, admin: false };

/** only = Owner ที่ดูแลแพลตฟอร์มเดียว (staff.owner_platform): เห็น / แพลนได้เฉพาะแท็บนั้น ไม่มีปุ่มสลับ */
export function PlanSlots({ readOnly = false, release = NO_RELEASE, only = null }: { readOnly?: boolean; release?: Release; only?: Mode | null }) {
  const toast = useToast();
  const confirm = useConfirm();
  const savedMonth = useLocal(MONTH_KEY);
  const month = savedMonth && /^\d{4}-\d{2}$/.test(savedMonth) ? savedMonth : monthKey();
  const setMonth = (m: string) => writeLocal(MONTH_KEY, m);
  const view = useLocal(VIEW_KEY) === "sheet" ? "sheet" : "tick";
  const savedMode: Mode = useLocal(MODE_KEY) === "shopee" ? "shopee" : "tiktok";
  const mode: Mode = only ?? savedMode;
  const [data, setData] = useState<PlanData | null>(null);
  const [error, setError] = useState<{ month: string; message: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [savedDraft, updateDraft] = useDraft(month);
  // ดูได้อย่างเดียว: ไม่ใช้ร่างในเครื่อง (เห็นเฉพาะที่บันทึกแล้ว) และแก้ร่างไม่ได้
  const draft = readOnly ? EMPTY : savedDraft;
  const viewOnly = () => toast("บัญชีนี้ดูแพลนได้อย่างเดียว แก้ไม่ได้", "error");
  const update: typeof updateDraft = readOnly ? viewOnly : updateDraft;
  const [openDay, setOpenDay] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const reload = () => setTick((n) => n + 1);

  useEffect(() => {
    let alive = true;
    api<PlanData>(`/api/plan?month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(null); }
      })
      .catch((err) => { if (alive) setError({ month, message: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, tick]);

  const plan = data?.month === month ? data : null;
  // ชื่อ Campaign ให้เลือก: ชื่อมาตรฐานของเดือนนี้ก่อน (เช่น 10.10 / Pay Day / Mid Month) แล้วตามด้วยที่ใช้บ่อย (แปลงเป็นชื่อมาตรฐาน ไม่ซ้ำ)
  const campaignChoices = [...new Set([...standardCampaigns(month), ...(plan?.campaigns ?? []).map(canonicalCampaign)].filter(Boolean))];
  // "ติ๊กเป็น": null = slot ว่าง (เปิดให้ Mc จอง) / รหัส Mc ประจำ = ลงชื่อ Mc คนนั้นในช่องที่ติ๊ก (เฉพาะ TikTok ช่องของเรา)
  const [brush, setBrush] = useState<number | null>(null);
  const regulars = plan?.regulars ?? [];
  const brushId = mode === "tiktok" && regulars.some((m) => m.id === brush) ? brush : null;
  const existingMap = useMemo(() => new Map((plan?.slots ?? []).map((s) => [s.key, s])), [plan]);
  const agencyMap = useMemo(() => new Map((plan?.agencySlots ?? []).map((s) => [agencyKey(s.agency, keyOf(s)), s])), [plan]);
  const adjustedSaved = useMemo(() => new Set((plan?.agencyAdjusted ?? []).map((x) => adjustKey(x.agency, x.date))), [plan]);
  /** สถานะ Adjusted ของ Agency ในวันนั้น (รวมร่าง) */
  const isAdjusted = (agency: string, date: string) => draft.adjust[adjustKey(agency, date)] ?? adjustedSaved.has(adjustKey(agency, date));
  /** สลับ Adjusted ลงร่าง: กลับมาเท่าค่าที่บันทึกไว้ = ไม่มีอะไรต้องบันทึก */
  function toggleAdjusted(agency: string, date: string) {
    const k = adjustKey(agency, date);
    update((d) => {
      const { [k]: cur, ...rest } = d.adjust;
      const on = !(cur ?? adjustedSaved.has(k));
      return { ...d, adjust: on === adjustedSaved.has(k) ? rest : { ...rest, [k]: on } };
    });
  }

  // รวม slot เดิม + ร่างใหม่ (ของเรา + แพลน Agency) เรียงตามชีต (วัน > แพลตฟอร์ม > เวลา) และหาเวลาที่ทับกันในแพลตฟอร์มเดียวกัน
  const items = useMemo<Item[]>(() => {
    if (!plan) return [];
    const del = new Set(draft.del);
    const agencyDel = new Set(draft.agencyDel);
    const unassign = new Set(draft.unassign);
    const regular = new Map((plan.regulars ?? []).map((m) => [m.id, m.name]));
    const assignOf = (id: number | null | undefined) => (id ? { id, name: regular.get(id) ?? `#${id}` } : null);
    const list: Item[] = [
      ...plan.slots.map((s) => {
        const campaign = draft.campaign[s.key] ?? s.campaign;
        return {
          key: s.key, date: s.date, platform: s.platform, start: s.start, end: s.end, campaign, agency: null,
          existing: s, agencyId: null, deleting: del.has(s.key), campaignChanged: !!s.mc && campaign !== s.campaign, overlap: false,
          assign: s.mc?.free ? assignOf(draft.assign[s.key]) : null,
          unassigning: !del.has(s.key) && !!s.mc?.personId && unassign.has(s.key),
        };
      }),
      ...plan.agencySlots.map((s) => {
        const key = agencyKey(s.agency, keyOf(s));
        // Campaign ของแพลน Agency = ที่บันทึกไว้ (แท็บ Shopee ตั้งได้) / แก้ในร่าง
        const saved = s.campaign ?? "";
        const campaign = draft.campaign[key] ?? saved;
        return {
          key, date: s.date, platform: s.platform, start: s.start, end: s.end, campaign, agency: s.agency,
          existing: null, agencyId: s.id, deleting: agencyDel.has(key), campaignChanged: campaign !== saved, overlap: false, assign: null, unassigning: false,
        };
      }),
      ...draft.add.filter((s) => s.date.startsWith(month) && (s.agency ? !agencyMap.has(agencyKey(s.agency, keyOf(s))) : !existingMap.has(keyOf(s))))
        .map((s) => ({
          ...s, campaign: s.campaign ?? "", agency: s.agency ?? null, key: ownKey(keyOf(s), s.agency),
          existing: null, agencyId: null, deleting: false, campaignChanged: false, overlap: false, assign: s.agency ? null : assignOf(s.mcId), unassigning: false,
        })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform) || dayOrder(a.start, a.platform) - dayOrder(b.start, b.platform));
    // เวลาทับกันในช่องเดียวกัน (รวมของเรากับ Agency เพราะไลฟ์บัญชีเดียวกัน — src/lib/plan-clash.ts) เทียบทุกคู่ในวัน + ช่องเดียวกัน
    const live = list.filter((x) => !x.deleting && !x.existing?.mc?.cancelled);
    const span = (x: Item) => ({ date: x.date, platform: x.platform, start: x.start, end: x.end, owner: x.agency });
    for (let i = 0; i < live.length; i++) {
      for (let j = i + 1; j < live.length && live[j].date === live[i].date && live[j].platform === live[i].platform; j++) {
        if (clashes(span(live[i]), span(live[j]))) live[i].overlap = live[j].overlap = true;
      }
    }
    return list;
  }, [plan, draft, month, existingMap, agencyMap]);
  /** slot ของเรา (ลงชีต) — ใช้กับแบบชีต / Campaign / แก้รายวัน */
  const ours = useMemo(() => items.filter((x) => !x.agency), [items]);

  // คอลัมน์ติ๊ก: ช่องหลัก (+ ช่วงเวลาอื่นที่มีในเดือนนี้) แล้วต่อด้วยแพลตฟอร์มอื่นที่มี slot
  const columns = useMemo<Column[]>(() => {
    const cols = CHANNELS.map((c) => ({ platform: c.platform, agency: c.agency, set: new Set(c.times.map((t) => `${t.start}-${t.end}`)) }));
    for (const x of items) {
      let col = cols.find((c) => c.platform === x.platform && (c.agency ?? null) === x.agency);
      if (!col) cols.push(col = { platform: x.platform, agency: x.agency ?? undefined, set: new Set() });
      col.set.add(`${x.start}-${x.end}`);
    }
    return cols.map((c) => ({
      platform: c.platform, agency: c.agency,
      times: [...c.set].map((t) => ({ start: t.slice(0, 5), end: t.slice(6, 11) }))
        .sort((a, b) => dayOrder(a.start, c.platform) - dayOrder(b.start, c.platform) || lenOf(a) - lenOf(b)),
    }));
  }, [items]);
  const platforms = [...new Set(columns.map((c) => c.platform))];
  const tagIndex = (p: string) => Math.max(0, platforms.indexOf(p)) % 4;

  /** Campaign ของช่วงวันที่ตั้งไว้ (ช่วงที่ตั้งทีหลังชนะ) */
  const campaignFor = (date: string, platform: string) =>
    draft.ranges.findLast((r) => rangeMode(r) === modeOf(platform) && r.from <= date && date <= r.to && (r.platform === ALL || r.platform === platform))?.campaign ?? "";

  /** Agency ไลฟ์ช่องของแพลตฟอร์มไหน (TDH = TikTok / In house, Infinite, MCN, Vis = Shopee) ใช้แยกสถานะ Adjusted ตามโหมด */
  const agencyModeOf = useMemo(() => {
    const map = new Map(columns.filter((c) => c.agency).map((c) => [c.agency!, modeOf(c.platform)]));
    return (agency: string): Mode => map.get(agency) ?? "tiktok";
  }, [columns]);

  // สิ่งที่จะบันทึก แยกตามโหมด — ผู้ใช้ขอ 2026-12-08: ปุ่มบันทึกของ TikTok บันทึกเฉพาะ TikTok / ของ Shopee เฉพาะ Shopee
  const changesBy = useMemo(() => {
    const build = (m: Mode) => {
      const its = items.filter((x) => modeOf(x.platform) === m);
      const our = its.filter((x) => !x.agency);
      const create = our.filter((x) => !x.existing);
      const campaigns = our.filter((x) => x.existing?.mc && x.campaignChanged && !x.deleting)
        .map((x) => ({ mcId: x.existing!.mc!.id, campaign: x.campaign }));
      const deletes = our.filter((x) => x.deleting && x.existing && removable(x.existing, release, todayKey())).map((x) => x.existing!);
      const agencyCreate = its.filter((x) => x.agency && !x.agencyId);
      const agencyDelete = its.filter((x) => x.agencyId && x.deleting).map((x) => x.agencyId!);
      // Campaign ที่แก้ของแพลน Agency เดิม (แท็บ Shopee)
      const agencyCampaigns = its.filter((x) => x.agencyId && x.campaignChanged && !x.deleting).map((x) => ({ id: x.agencyId!, campaign: x.campaign }));
      // ลงชื่อ Mc ประจำใน slot เดิมที่ยังว่าง
      const assigns = our.filter((x) => x.existing?.mc && x.assign && !x.deleting)
        .map((x) => ({ slotId: x.existing!.mc!.id, personId: x.assign!.id }));
      const agencyAdjust = Object.entries(draft.adjust).filter(([k, on]) => on !== adjustedSaved.has(k) && agencyModeOf(k.split("|")[0]) === m)
        .map(([k, on]) => ({ agency: k.split("|")[0], date: k.split("|")[1], on }));
      // เอาชื่อ Mc ออกจาก slot เดิม (slot ยังอยู่) — ส่งรหัส Mc เดิมไปด้วย กันเอาคนที่เพิ่งเปลี่ยนเข้ามาออก
      const unassigns = our.filter((x) => x.unassigning && x.existing?.mc?.personId && !x.deleting && canRelease(x.existing, release, todayKey()))
        .map((x) => ({ slotId: x.existing!.mc!.id, personId: x.existing!.mc!.personId!, item: x }));
      // ลงชื่อ Mc ประจำในร่าง (slot ใหม่ที่มีชื่อ + slot เดิมที่ลงชื่อ)
      const named = our.filter((x) => x.assign && !x.deleting);
      // slot ใหม่ในร่าง (ของเรา / Agency / ยกเลิกการลบ) ที่ทับกันในช่องเดียวกัน = บันทึกไม่ได้ (ของเดิมที่ทับอยู่แล้ว = เตือนอย่างเดียว)
      const clashes = its.filter((x) => x.overlap && !x.deleting && (x.agency ? !x.agencyId : !x.existing)).length;
      return {
        create, campaigns, deletes, agencyCreate, agencyDelete, agencyCampaigns, assigns, agencyAdjust, unassigns, named, clashes,
        total: create.length + campaigns.length + deletes.length + agencyCreate.length + agencyDelete.length + agencyCampaigns.length
          + assigns.length + agencyAdjust.length + unassigns.length,
      };
    };
    return { tiktok: build("tiktok"), shopee: build("shopee") };
  }, [items, draft.adjust, adjustedSaved, release, agencyModeOf]);
  const changes = changesBy[mode];
  const otherMode: Mode = mode === "tiktok" ? "shopee" : "tiktok";
  const otherChanges = changesBy[otherMode];

  /** เอาร่างของโหมด m ออก (หลังบันทึก / ล้างร่าง) ร่างของอีกโหมดอยู่ต่อ · withRanges = ล้างช่วง Campaign ของโหมดนั้นด้วย */
  function dropMode(d: Draft, m: Mode, withRanges = false): Draft {
    const keep = (k: string) => keyMode(k) !== m;
    const pick = <T,>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).filter(([k]) => keep(k)));
    return {
      ...d,
      add: d.add.filter((s) => modeOf(s.platform) !== m),
      campaign: pick(d.campaign),
      del: d.del.filter(keep),
      agencyDel: d.agencyDel.filter(keep),
      assign: pick(d.assign),
      unassign: d.unassign.filter(keep),
      adjust: Object.fromEntries(Object.entries(d.adjust).filter(([k]) => agencyModeOf(k.split("|")[0]) !== m)),
      ranges: withRanges ? d.ranges.filter((r) => rangeMode(r) !== m) : d.ranges,
    };
  }

  // ---------- ติ๊ก ----------
  // ช่องเดียวกัน (แพลตฟอร์ม + วัน + เวลา) เป็นของเรา (agency = null) หรือของ Agency อย่างใดอย่างหนึ่ง

  /** ช่อง k ของเจ้าของ agency ติ๊กอยู่ในร่าง d หรือไม่ */
  function isOn(d: Draft, k: string, agency: string | null) {
    if (agency) {
      const ak = agencyKey(agency, k);
      if (agencyMap.has(ak)) return !d.agencyDel.includes(ak);
      return d.add.some((s) => s.agency === agency && keyOf(s) === k);
    }
    if (existingMap.has(k)) return !d.del.includes(k);
    return d.add.some((s) => !s.agency && keyOf(s) === k);
  }
  /** เจ้าของอื่นที่ติ๊กช่อง k อยู่ (undefined = ไม่มี) ของเรา = null */
  function otherOwner(d: Draft, k: string, agency: string | null, platform: string): string | null | undefined {
    const owners = [null, ...CHANNELS.filter((c) => c.platform === platform && c.agency).map((c) => c.agency!)];
    for (const a of [...owners, ...d.add.filter((s) => s.agency && keyOf(s) === k).map((s) => s.agency!)]) {
      if (a !== agency && isOn(d, k, a)) return a;
    }
    return undefined;
  }
  /**
   * ช่องเดียวกัน (บัญชีเดียวกัน เช่น GLORY VITAL กับ Agency TDH) ไลฟ์ทับเวลากันไม่ได้เด็ดขาด — ต่อกันพอดีได้
   *   ตรวจ slot นี้ในร่าง d (ของเดิมที่ยังไม่ลบ / ยกเลิกในชีต = ไม่นับ + แพลน Agency + ร่างใหม่) คืนข้อความแจ้ง (null = ไม่ทับ)
   */
  function channelClash(d: Draft, slot: { date: string; platform: string; start: string; end: string }, agency: string | null) {
    const others = [
      ...(plan?.slots ?? []).filter((s) => !d.del.includes(s.key) && !s.mc?.cancelled).map((s) => ({ ...s, owner: null })),
      ...(plan?.agencySlots ?? []).filter((s) => !d.agencyDel.includes(agencyKey(s.agency, keyOf(s)))).map((s) => ({ ...s, owner: s.agency })),
      ...d.add.filter((s) => (s.agency ? !agencyMap.has(agencyKey(s.agency, keyOf(s))) : !existingMap.has(keyOf(s)))).map((s) => ({ ...s, owner: s.agency ?? null })),
    ];
    const hit = firstClash({ ...slot, owner: agency }, others);
    return hit
      ? `เวลาทับกับ ${ownerText(hit.owner)} ${hit.start}–${hit.end} (${platformLabel(slot.platform)} บัญชีเดียวกัน ไลฟ์ต่อกันได้ แต่ทับกันไม่ได้)`
      : null;
  }
  /**
   * ห้องสตูมี 3 ห้อง (ผู้ใช้ขอ 2026-12-09 ตอนเพิ่ม Facebook Live): slot ของเรา (ไม่ใช่ Agency / Shopee) ที่จะเพิ่ม
   *   ถ้าเวลานั้นมีไลฟ์ของเราใช้ห้องครบแล้ว = ติ๊กไม่ได้ · คืน slot ที่ใช้ห้องอยู่ (ยังว่าง = null) — src/lib/studio-rooms.ts
   */
  function roomBusy(d: Draft, slot: { date: string; platform: string; start: string; end: string }, agency: string | null) {
    if (agency) return null;
    const others = [
      ...(plan?.slots ?? []).filter((s) => !d.del.includes(s.key) && !s.mc?.cancelled).map((s) => ({ ...s, owner: null })),
      ...d.add.filter((s) => !s.agency && !existingMap.has(keyOf(s))).map((s) => ({ ...s, owner: null })),
    ];
    return roomFull({ ...slot, owner: null }, others);
  }
  /** เด้งเตือนห้องเต็ม: ช่องเดียว = บอกว่าใครใช้ห้องอยู่ · หลายช่อง (ลาก / ทั้งคอลัมน์ / เติมทั้งเดือน) = รายการช่องที่ข้าม */
  function roomAlert(skipped: SlotRef[], peak?: SlotRef[] | null) {
    const at = (s: SlotRef) => `${fmtDayNum(s.date)} ${s.start}–${s.end} ${platformLabel(s.platform)}`;
    const one = skipped.length === 1 && peak?.length ? peak : null;
    const shown = skipped.slice(0, 8);
    void confirm({
      title: one ? `ห้องสตูเต็มแล้ว (${STUDIO_ROOMS} ห้อง)` : `ห้องสตูเต็ม — ข้าม ${skipped.length} ช่อง`,
      description: one ? (
        <>
          แพลน {at(skipped[0])} ไม่ได้ เวลานี้มีไลฟ์ใช้ห้องครบ {STUDIO_ROOMS} ห้องแล้ว:
          {one.map((p) => <span key={keyOf(p)} className="block font-medium text-foreground">• {platformLabel(p.platform)} {p.start}–{p.end}</span>)}
          <span className="mt-2 block">เอาติ๊กช่องใดช่องหนึ่งออกก่อน หรือเลือกเวลาอื่น</span>
        </>
      ) : (
        <>
          ช่องเหล่านี้ไม่ได้ติ๊ก เพราะเวลานั้นมีไลฟ์ของเราใช้ห้องครบ {STUDIO_ROOMS} ห้องแล้ว:
          {shown.map((s) => <span key={keyOf(s)} className="block font-medium text-foreground">• {at(s)}</span>)}
          {skipped.length > shown.length ? <span className="block">และอีก {skipped.length - shown.length} ช่อง</span> : null}
        </>
      ),
      confirmText: "รับทราบ",
      alert: true,
    });
  }
  /** ติ๊ก: ร่างใหม่ / ยกเลิกการลบ slot เดิม */
  function withOn(d: Draft, slot: Omit<NewSlot, "campaign">, agency: string | null, campaign?: string): Draft {
    const k = keyOf(slot);
    if (agency) {
      const ak = agencyKey(agency, k);
      if (agencyMap.has(ak)) return { ...d, agencyDel: d.agencyDel.filter((x) => x !== ak) };
      // แท็บ Shopee มี Campaign ของตัวเอง (ช่วงที่ตั้งไว้ใช้กับช่องที่ติ๊กเพิ่ม) · Agency TDH ใช้ของ slot เราวันเดียวกัน
      const own = modeOf(slot.platform) === "shopee" ? campaign ?? campaignFor(slot.date, slot.platform) : "";
      return { ...d, add: [...d.add, { ...slot, agency, campaign: own }] };
    }
    if (existingMap.has(k)) return { ...d, del: d.del.filter((x) => x !== k) };
    return { ...d, add: [...d.add, { ...slot, agency: null, campaign: campaign ?? campaignFor(slot.date, slot.platform) }] };
  }
  /** เอาติ๊กออก: ร่างใหม่ = ลบจากร่าง / ของเดิม = ลบตอนบันทึก (ชื่อ Mc ที่ลงไว้ในร่างหายด้วย) */
  function withOff(d: Draft, k: string, agency: string | null): Draft {
    if (!agency && d.assign[k]) d = withMc(d, k, null);
    if (!agency && d.unassign.includes(k)) d = withUnassign(d, k, false); // ลบทั้ง slot แล้ว ไม่ต้องเอาชื่อออกแยก
    if (agency) {
      const ak = agencyKey(agency, k);
      if (agencyMap.has(ak)) return { ...d, agencyDel: d.agencyDel.includes(ak) ? d.agencyDel : [...d.agencyDel, ak] };
      return { ...d, add: d.add.filter((s) => !(s.agency === agency && keyOf(s) === k)) };
    }
    if (existingMap.has(k)) return { ...d, del: d.del.includes(k) ? d.del : [...d.del, k] };
    return { ...d, add: d.add.filter((s) => !(!s.agency && keyOf(s) === k)) };
  }
  /** slot ของเราที่มีคนจองแล้วและเอาออกไม่ได้ (วันที่ผ่านไปแล้ว / ไม่มีสิทธิ์จัดการคนฝั่งนั้น) · มีสิทธิ์ = เอาติ๊กออกได้ ตอนบันทึกเอาคนออกให้ */
  const locked = (k: string, agency: string | null) => {
    const ex = agency ? undefined : existingMap.get(k);
    return !!ex && !removable(ex, release, todayKey());
  };
  const lockedMsg = "slot นี้มีคนจองแล้ว เอาออกไม่ได้ (วันที่ผ่านไปแล้ว หรือบัญชีนี้ไม่มีสิทธิ์จัดการคนฝั่งนี้)";
  const ownerName = ownerLabel;

  // ---------- ลงชื่อ Mc ประจำตอนติ๊ก (เลือกที่ "ติ๊กเป็น") ----------

  /**
   * Mc ของช่อง k (slot ของเรา) ตามร่าง: ร่างใหม่ = mcId / slot เดิม = ลงชื่อในร่าง หรือคนที่อยู่ใน slot แล้ว (ยกเว้นที่จะเอาชื่อออก)
   */
  function mcOf(d: Draft, k: string): number | null {
    const ex = existingMap.get(k);
    if (ex) {
      if (d.del.includes(k)) return null;
      if (d.assign[k]) return d.assign[k];
      return ex.mc?.personId && !ex.mc.free && !d.unassign.includes(k) ? ex.mc.personId : null;
    }
    return d.add.find((s) => !s.agency && keyOf(s) === k)?.mcId ?? null;
  }
  /** เอาชื่อ Mc ออกจาก slot เดิม (on) / ยกเลิก (off) */
  function withUnassign(d: Draft, k: string, on: boolean): Draft {
    const has = d.unassign.includes(k);
    if (on === has) return d;
    return { ...d, unassign: on ? [...d.unassign, k] : d.unassign.filter((x) => x !== k) };
  }
  /** slot เดิมที่มีชื่อ Mc คนนี้ เอาชื่อออกได้ไหม (มีสิทธิ์จัดการ Mc + ยังไม่ถึงวัน) */
  const canUnassign = (ex: Existing) => release.mc && ex.date >= todayKey();
  function withMc(d: Draft, k: string, mcId: number | null): Draft {
    if (existingMap.has(k)) {
      const assign = { ...d.assign };
      if (mcId) assign[k] = mcId;
      else delete assign[k];
      return { ...d, assign };
    }
    return { ...d, add: d.add.map((s) => (!s.agency && keyOf(s) === k ? { ...s, mcId } : s)) };
  }
  /** Mc คนนี้มีไลฟ์เวลาทับกันในวันนั้นแล้วหรือไม่ (ช่องอื่น) คืนข้อความแจ้ง */
  function mcBusy(d: Draft, mcId: number, slot: { date: string; platform: string; start: string; end: string }) {
    const k = keyOf(slot);
    const from = dayOrder(slot.start, slot.platform), to = from + lenOf(slot);
    const mine = [
      ...(plan?.slots ?? []).filter((s) => !d.del.includes(s.key) && !s.mc?.cancelled
        && ((s.mc?.personId === mcId && !d.unassign.includes(s.key)) || d.assign[s.key] === mcId)),
      ...d.add.filter((s) => !s.agency && s.mcId === mcId),
    ];
    const hit = mine.find((s) => s.date === slot.date && keyOf(s) !== k
      && dayOrder(s.start, s.platform) < to && from < dayOrder(s.start, s.platform) + lenOf(s));
    return hit ? `Mc ${regulars.find((m) => m.id === mcId)?.name ?? ""} มีไลฟ์ ${platformLabel(hit.platform)} ${hit.start}–${hit.end} วันนี้อยู่แล้ว (เวลาทับกัน)` : null;
  }
  /** ติ๊กด้วย Mc ประจำ: ช่องว่าง = สร้างพร้อมชื่อ / slot ว่าง = ลงชื่อ / ช่องที่ลงชื่อ Mc นี้ในร่างแล้ว = ยกเลิก */
  function brushCell(slot: { date: string; platform: string; start: string; end: string }, mcId: number) {
    const k = keyOf(slot);
    const ex = existingMap.get(k);
    const name = `Mc ${regulars.find((m) => m.id === mcId)?.name ?? ""}`;
    if (ex?.mc && !ex.mc.free) {
      if (ex.mc.personId !== mcId) {
        toast(`slot นี้ ${ex.mc.name ? `Mc ${ex.mc.name.replace(/^mc\s*/i, "")}` : "มีคน"}จองแล้ว (จะลบ slot ให้เลือก "ติ๊กปกติ" แล้วเอาติ๊กออก)`, "error");
        return;
      }
      // ชื่อ Mc นี้อยู่ใน slot แล้ว (บันทึกแล้ว): กดซ้ำ = เอาชื่อออกตอนบันทึก (slot ยังอยู่) / กดอีกครั้ง = ยกเลิก
      if (!draft.unassign.includes(k) && !canUnassign(ex)) {
        toast(`เอา ${name} ออกไม่ได้ (วันที่ผ่านไปแล้ว หรือบัญชีนี้ไม่มีสิทธิ์จัดการ Mc)`, "error");
        return;
      }
      update((d) => withUnassign(d, k, !d.unassign.includes(k)));
      return;
    }
    const on = isOn(draft, k, null);
    if (on && mcOf(draft, k) === mcId) {
      // กดซ้ำ: slot เดิม = เอาชื่อออก (slot ยังอยู่) / ร่างใหม่ = เอาออกจากร่าง
      update((d) => (ex ? withMc(d, k, null) : withOff(d, k, null)));
      return;
    }
    const busy = mcBusy(draft, mcId, slot);
    if (busy) { toast(busy, "error"); return; }
    const other = otherOwner(draft, k, null, slot.platform);
    if (other !== undefined) {
      if (locked(k, other)) { toast(`เวลานี้มี slot ${ownerName(other)}ที่มีคนจองแล้ว ย้ายไม่ได้`, "error"); return; }
      const moved = withOn(withOff(draft, k, other), slot, null);
      const clash = channelClash(moved, slot, null);
      if (clash) { toast(clash, "error"); return; }
      // ย้ายจาก Agency (ไม่ใช้ห้องเรา) มาเป็นของเรา = ใช้ห้องเพิ่ม 1 ห้อง
      const full = roomBusy(withOff(draft, k, other), slot, null);
      if (full) { roomAlert([slot], full); return; }
      update((d) => withMc(withOn(withOff(d, k, other), slot, null), k, mcId));
      toast(`ย้าย ${platformLabel(slot.platform)} ${slot.start}–${slot.end} จาก ${ownerName(other)} เป็น ${name}`);
      return;
    }
    if (!on) {
      const clash = channelClash(draft, slot, null);
      if (clash) { toast(clash, "error"); return; }
      const full = roomBusy(draft, slot, null);
      if (full) { roomAlert([slot], full); return; }
    }
    update((d) => withMc(on ? d : withOn(d, slot, null), k, mcId));
  }
  /** ลงชื่อ / เอาชื่อ Mc ประจำหลายช่อง (ช่องที่แก้ไม่ได้ข้าม นับไว้ใน kept · ห้องสตูเต็ม = full) */
  function paintMc(d: Draft, slots: SlotRef[], mcId: number, off: boolean) {
    let kept = 0, changed = 0;
    const full: SlotRef[] = [];
    let next = d;
    for (const s of slots) {
      const k = keyOf(s);
      const ex = existingMap.get(k);
      // slot เดิมที่ Mc คนนี้อยู่แล้ว (บันทึกแล้ว): ลากเอาออก = เอาชื่อออกตอนบันทึก / ลากใส่ = ยกเลิกการเอาชื่อออก
      const saved = !!ex?.mc && !ex.mc.free && ex.mc.personId === mcId && !next.del.includes(k);
      if (off) {
        if (saved) {
          if (next.unassign.includes(k)) continue;
          if (canUnassign(ex!)) { next = withUnassign(next, k, true); changed++; } else kept++;
        } else if (mcOf(next, k) === mcId) { next = ex ? withMc(next, k, null) : withOff(next, k, null); changed++; }
      } else if (saved) {
        if (next.unassign.includes(k)) { next = withUnassign(next, k, false); changed++; }
      } else if (mcOf(next, k) !== mcId) {
        if ((ex?.mc && !ex.mc.free) || otherOwner(next, k, null, s.platform) !== undefined || mcBusy(next, mcId, s)) kept++;
        else if (!isOn(next, k, null) && channelClash(next, s, null)) kept++; // ทับกับ Agency ในบัญชีเดียวกัน
        else if (!isOn(next, k, null) && roomBusy(next, s, null)) full.push(s); // ห้องสตูเต็ม
        else { next = withMc(isOn(next, k, null) ? next : withOn(next, s, null), k, mcId); changed++; }
      }
    }
    return { next, kept, changed, full };
  }
  /** หัวคอลัมน์ด้วย Mc ประจำ: ลงชื่อทุกวัน (ตั้งแต่วันนี้) ถ้าลงครบแล้ว = ยกเลิกทั้งหมด */
  function brushColumn(platform: string, t: { start: string; end: string }, mcId: number) {
    const today = todayKey();
    const slots = daysOf(month).filter((d) => d >= today).map((date) => ({ date, platform, start: t.start, end: t.end }));
    if (!slots.length) { toast("เดือนนี้ผ่านไปแล้ว", "error"); return; }
    const allOn = slots.every((s) => mcOf(draft, keyOf(s)) === mcId);
    const { next, kept, full } = paintMc(draft, slots, mcId, allOn);
    update(() => next);
    const name = `Mc ${regulars.find((m) => m.id === mcId)?.name ?? ""}`;
    toast(`${allOn ? `ยกเลิก ${name}` : `ลงชื่อ ${name}`} ${platformLabel(platform)} ${t.start}–${t.end} ตั้งแต่วันนี้ถึงสิ้นเดือน`
      + (kept ? ` (ข้าม ${kept} slot ที่มีคนจอง / เป็นของ Agency / เวลาทับ)` : ""));
    if (full.length) roomAlert(full);
  }

  /** ติ๊ก / เอาติ๊กออก 1 ช่อง ถ้าอีกฝั่งติ๊กเวลานี้อยู่ = ย้ายมาฝั่งนี้ (เอาออกจากอีกฝั่ง) */
  function toggleCell(date: string, platform: string, t: { start: string; end: string }, agency: string | null = null) {
    if (readOnly) { viewOnly(); return; }
    const slot = { date, platform, start: t.start, end: t.end };
    const k = keyOf(slot);
    if (!agency && brushId) { brushCell(slot, brushId); return; }
    if (isOn(draft, k, agency)) {
      if (locked(k, agency)) { toast(lockedMsg, "error"); return; }
      update((d) => withOff(d, k, agency));
      return;
    }
    const other = otherOwner(draft, k, agency, platform);
    if (other !== undefined) {
      if (locked(k, other)) { toast(`เวลานี้มี slot ${ownerName(other)}ที่มีคนจองแล้ว ย้ายไม่ได้`, "error"); return; }
      // ย้ายเวลาเดียวกันมาอีกฝั่ง: ตรวจหลังเอาของอีกฝั่งออกแล้ว (ช่วงอื่นของอีกฝั่งอาจยังทับอยู่)
      const clash = channelClash(withOff(draft, k, other), slot, agency);
      if (clash) { toast(clash, "error"); return; }
      const full = roomBusy(withOff(draft, k, other), slot, agency);
      if (full) { roomAlert([slot], full); return; }
      update((d) => withOn(withOff(d, k, other), slot, agency));
      toast(`ย้าย ${platformLabel(platform)} ${t.start}–${t.end} จาก ${ownerName(other)} เป็น ${ownerName(agency)}`);
      return;
    }
    const clash = channelClash(draft, slot, agency);
    if (clash) { toast(clash, "error"); return; }
    const full = roomBusy(draft, slot, agency);
    if (full) { roomAlert([slot], full); return; }
    update((d) => withOn(d, slot, agency));
  }

  /** ติ๊ก / เอาติ๊กออกหลายช่อง (ช่องที่แก้ไม่ได้ข้าม นับไว้ใน kept · ห้องสตูเต็ม = full · ไม่ย้ายจากอีกฝั่งให้ทีละหลายช่อง) */
  function paintTick(d: Draft, slots: SlotRef[], agency: string | null, off: boolean) {
    let kept = 0, changed = 0;
    const full: SlotRef[] = [];
    let next = d;
    for (const s of slots) {
      const k = keyOf(s);
      if (isOn(next, k, agency) !== off) continue; // เป็นแบบที่ต้องการอยู่แล้ว
      if (off) {
        if (locked(k, agency)) kept++;
        else { next = withOff(next, k, agency); changed++; }
      } else if (otherOwner(next, k, agency, s.platform) !== undefined) kept++; // เป็นของอีกฝั่งอยู่แล้ว
      else if (channelClash(next, s, agency)) kept++; // ทับเวลากับอีกฝั่งในบัญชีเดียวกัน
      else if (roomBusy(next, s, agency)) full.push(s); // ห้องสตูเต็ม
      else { next = withOn(next, s, agency); changed++; }
    }
    return { next, kept, changed, full };
  }

  /** กดหัวคอลัมน์: ติ๊กเวลานี้ทุกวัน (ตั้งแต่วันนี้) ถ้าติ๊กครบแล้ว = เอาติ๊กออกทั้งหมด (slot ที่มีคนจอง / เป็นของอีกฝั่ง คงไว้) */
  function toggleColumn(platform: string, t: { start: string; end: string }, agency: string | null = null) {
    if (readOnly) { viewOnly(); return; }
    if (!agency && brushId) { brushColumn(platform, t, brushId); return; }
    const today = todayKey();
    const slots = daysOf(month).filter((d) => d >= today).map((date) => ({ date, platform, start: t.start, end: t.end }));
    if (!slots.length) { toast("เดือนนี้ผ่านไปแล้ว", "error"); return; }
    const allOn = slots.every((s) => isOn(draft, keyOf(s), agency));
    const { next, kept, full } = paintTick(draft, slots, agency, allOn);
    update(() => next);
    toast(`${allOn ? "เอาติ๊กออก" : "ติ๊ก"} ${agency ? `${ownerLabel(agency)} ` : ""}${platformLabel(platform)} ${t.start}–${t.end} ตั้งแต่วันนี้ถึงสิ้นเดือน`
      + (kept ? ` (ข้าม ${kept} slot ที่มีคนจองแล้ว / เป็นของอีกฝั่ง / เวลาทับกับอีกฝั่ง)` : ""));
    if (full.length) roomAlert(full);
  }

  /** ช่องนี้ติ๊กอยู่ไหม (ติ๊กเป็น Mc ประจำ = ดูว่าลงชื่อ Mc คนนี้ในร่างแล้วหรือยัง) — ช่องแรกที่กดลากใช้ตัดสินว่าติ๊ก หรือเอาติ๊กออก */
  function tickedNow(slot: SlotRef, agency: string | null) {
    const k = keyOf(slot);
    return !agency && brushId ? mcOf(draft, k) === brushId : isOn(draft, k, agency);
  }
  /** คลิกค้างแล้วลาก: ติ๊ก / เอาติ๊กออกหลายช่องของกลุ่มเดียวกัน (ข้ามวันที่ผ่านไปแล้ว + ช่องที่แก้ไม่ได้) เห็นผลในตารางอยู่แล้ว จึงแจ้งเฉพาะเมื่อมีช่องที่ข้าม */
  function paintCells(cells: SlotRef[], agency: string | null, off: boolean) {
    const today = todayKey();
    const slots = cells.filter((s) => s.date >= today);
    const { next, kept, changed, full } = !agency && brushId ? paintMc(draft, slots, brushId, off) : paintTick(draft, slots, agency, off);
    if (changed) update(() => next);
    const past = cells.length - slots.length;
    const notes = [past ? `ข้าม ${past} ช่องของวันที่ผ่านไปแล้ว` : "", kept ? `ข้าม ${kept} ช่องที่มีคนจอง / เป็นของอีกฝั่ง / เวลาทับ` : ""].filter(Boolean);
    if (notes.length) toast(`${off ? "เอาติ๊กออก" : "ติ๊ก"} ${changed} ช่อง (${notes.join(" · ")})`, changed ? undefined : "error");
    // ลากช่องเดียว (คลิก) ที่ห้องเต็ม = บอกว่าใครใช้ห้องอยู่ · หลายช่อง = รายการช่องที่ข้าม
    if (full.length) roomAlert(full, full.length === 1 ? roomBusy(next, full[0], null) : null);
  }

  // เพิ่ม slot ลงร่าง (ข้ามที่มีอยู่แล้ว / เวลาที่อีกฝั่งใช้อยู่ ถ้าเป็นของเดิมที่กดลบไว้ = ยกเลิกการลบ)
  function addSlots(list: NewSlot[]) {
    let next = draft;
    let added = 0, skipped = 0, clashed = 0;
    const full: SlotRef[] = [];
    for (const s of list) {
      const k = keyOf(s);
      const agency = s.agency ?? null;
      if (isOn(next, k, agency) || otherOwner(next, k, agency, s.platform) !== undefined) { skipped++; continue; }
      if (channelClash(next, s, agency)) { clashed++; continue; }
      if (roomBusy(next, s, agency)) { full.push(s); continue; } // ห้องสตูเต็ม
      next = withOn(next, s, agency, s.campaign);
      added++;
    }
    const result = next;
    update(() => result);
    // เพิ่มทีละช่อง (กล่องรายวัน) ที่ห้องเต็ม = บอกว่าใครใช้ห้องอยู่
    if (full.length) roomAlert(full, list.length === 1 ? roomBusy(next, full[0], null) : null);
    return { added, skipped, clashed, full: full.length };
  }
  const report = ({ added, skipped, clashed, full }: { added: number; skipped: number; clashed: number; full: number }) => {
    const notes = [
      skipped ? `ข้าม ${skipped} ที่มีอยู่แล้ว` : "", clashed ? `ข้าม ${clashed} ที่เวลาทับกับอีกฝั่งในบัญชีเดียวกัน` : "",
      full ? `ข้าม ${full} ที่ห้องสตูเต็ม` : "",
    ].filter(Boolean);
    toast(`${added ? `เพิ่มลงร่าง ${added} slot` : "ไม่มี slot ใหม่"}${notes.length ? ` (${notes.join(" · ")})` : ""}`, (clashed || full) && !added ? "error" : undefined);
  };

  const removeNew = (key: string) => update((d) => ({ ...d, add: d.add.filter((s) => s.agency || keyOf(s) !== key) }));
  const toggleDelete = (key: string) =>
    update((d) => ({ ...d, del: d.del.includes(key) ? d.del.filter((k) => k !== key) : [...d.del, key] }));

  /** ตั้ง Campaign ให้หลาย slot (ของเรา / แพลน Shopee) ร่างใหม่ = แก้ในร่าง / slot เดิม = จดว่าจะแก้ */
  const setCampaign = (keys: string[], campaign: string) => update(withCampaign(keys, campaign));
  function withCampaign(keys: string[], raw: string) {
    // ชื่อมาตรฐาน: payday -> Pay Day, 10.1 -> 10.10 (ทุก slot ใช้ชื่อเดียวกัน หน้าผลงาน Mc / แคมเปญ จับกลุ่มได้ถูก)
    const campaign = canonicalCampaign(raw);
    const want = new Set(keys);
    return (d: Draft): Draft => {
      const next = { ...d.campaign };
      for (const k of want) {
        // ค่าที่บันทึกไว้: แพลน Agency (key ขึ้นต้น @) / slot ของเราที่มีฝั่ง Mc
        const saved = k.startsWith("@") ? (agencyMap.has(k) ? agencyMap.get(k)!.campaign ?? "" : null) : (existingMap.get(k)?.mc ? existingMap.get(k)!.campaign : null);
        if (saved === null) continue;
        if (campaign === saved) delete next[k];
        else next[k] = campaign;
      }
      return { ...d, add: d.add.map((s) => (want.has(ownKey(keyOf(s), s.agency)) ? { ...s, campaign } : s)), campaign: next };
    };
  }

  /** ตั้ง Campaign ทั้งช่วงวัน: slot ที่มีตอนนี้ + จำช่วงไว้ให้ slot ที่ติ๊กเพิ่มทีหลัง (ว่าง = ล้าง) */
  /** slot ที่ตั้ง Campaign ได้ของแท็บ m: TikTok = slot ของเรา (เดิมต้องมีฝั่ง Mc) / Shopee = แพลน Shopee ทุกกลุ่ม */
  const campaignTargets = (m: Mode) => items.filter((x) => modeOf(x.platform) === m && !x.deleting
    && (m === "shopee" ? !!x.agency : !x.agency && (!x.existing || !!x.existing.mc)));
  /** ตั้ง Campaign ทั้งช่วงวัน (แท็บที่เปิดอยู่): slot ที่มีตอนนี้ + จำช่วงไว้ให้ slot ที่ติ๊กเพิ่มทีหลัง (ว่าง = ล้าง) */
  function applyRange(r: CampaignRange) {
    const keys = campaignTargets(mode).filter((x) => x.date >= r.from && x.date <= r.to && (r.platform === ALL || x.platform === r.platform)).map((x) => x.key);
    const named: CampaignRange = { ...r, campaign: canonicalCampaign(r.campaign), mode };
    update((d) => {
      const n = withCampaign(keys, named.campaign)(d);
      const others = n.ranges.filter((x) => !sameRange(x, named));
      return { ...n, ranges: named.campaign ? [...others, named] : others };
    });
    toast(`ตั้ง Campaign ${keys.length} slot ในร่างแล้ว${r.campaign ? " — slot ที่ติ๊กเพิ่มในช่วงนี้จะได้ Campaign นี้ด้วย" : ""}`);
  }
  const removeRange = (r: CampaignRange) => update((d) => ({ ...d, ranges: d.ranges.filter((x) => !(sameRange(x, r) && x.campaign === r.campaign)) }));

  async function copyPrevMonth() {
    const prev = monthKey(-1, month);
    try {
      const res = await api<PlanData>(`/api/plan?month=${prev}`);
      if (!res.ok) throw new Error(res.message);
      // ช่วงเวลาที่ใช้บ่อยของแต่ละวันในสัปดาห์ (อย่างน้อยครึ่งหนึ่งของวันนั้นๆ ที่มีไลฟ์แพลตฟอร์มนั้น)
      const days = new Map<string, Set<string>>();
      const freq = new Map<string, { platform: string; wd: number; start: string; end: string; agency: string | null; mcId: number | null; n: number }>();
      const prevSlots = [
        // Mc ประจำที่ลงชื่อเดือนก่อน คัดลอกชื่อมาด้วย (Mc ทั่วไปจองเองผ่านเว็บ)
        ...res.slots.filter((s) => !s.mc?.cancelled).map((s) => ({
          ...s, agency: null as string | null, mcId: regulars.some((m) => m.id === s.mc?.personId) ? s.mc!.personId! : null,
        })),
        ...(res.agencySlots ?? []).map((s) => ({ ...s, agency: s.agency as string | null, mcId: null as number | null })),
      // คัดลอกเฉพาะแท็บที่เปิดอยู่ (TikTok / Shopee แยกกัน — ผู้ใช้ขอ 2026-12-08)
      ].filter((s) => modeOf(s.platform) === mode);
      for (const s of prevSlots) {
        const wd = parseKey(s.date).getUTCDay();
        const pk = `${s.platform}|${wd}`;
        days.set(pk, (days.get(pk) ?? new Set()).add(s.date));
        // เวลาเดียวกันแต่คนละเจ้าของ (ของเรา / Agency) นับแยกกัน
        const tk = `${pk}|${s.start}|${s.end}|${s.agency ?? ""}|${s.mcId ?? ""}`;
        const cur = freq.get(tk) ?? { platform: s.platform, wd, start: s.start, end: s.end, agency: s.agency, mcId: s.mcId, n: 0 };
        freq.set(tk, { ...cur, n: cur.n + 1 });
      }
      const pattern = [...freq.values()].filter((p) => p.n >= Math.max(1, Math.ceil((days.get(`${p.platform}|${p.wd}`)?.size ?? 0) / 2)));
      if (!pattern.length) { toast(`${monthLabel(prev)} ไม่มี slot ${MODE_LABEL[mode]} ให้คัดลอก`, "error"); return; }
      const from = month === todayKey().slice(0, 7) ? todayKey() : `${month}-01`;
      const list = daysOf(month).filter((d) => d >= from).flatMap((d) => {
        const wd = parseKey(d).getUTCDay();
        return pattern.filter((p) => p.wd === wd)
          .map((p) => ({ date: d, platform: p.platform, start: p.start, end: p.end, agency: p.agency, mcId: p.mcId, campaign: "" }));
      });
      const ok = await confirm({
        title: `คัดลอกรูปแบบ ${MODE_LABEL[mode]} จาก ${monthLabel(prev)}?`,
        description: `ใช้ช่วงเวลาที่ไลฟ์ประจำของแต่ละวันในสัปดาห์ (${[...new Set(pattern.map((p) => p.platform))].join(", ")}) `
          + `มาเติมลงร่าง${from > `${month}-01` ? "ตั้งแต่วันนี้" : "ทั้งเดือน"} ประมาณ ${list.length} slot (slot ที่มีอยู่แล้วจะถูกข้าม) แก้ในร่างได้ก่อนบันทึก`,
        confirmText: "เติมลงร่าง",
      });
      if (ok) report(addSlots(list));
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }

  /** บันทึกร่างของโหมดที่เปิดอยู่เท่านั้น (ร่างของอีกโหมดอยู่ต่อ บันทึกแยกที่แท็บนั้น) */
  async function save() {
    const m = mode;
    const { create, campaigns, deletes, agencyCreate, agencyDelete, agencyCampaigns, assigns, agencyAdjust, unassigns } = changes;
    const campaignEdits = campaigns.length + agencyCampaigns.length;
    const named = create.filter((s) => s.assign).length + assigns.length;
    // slot ที่มีคนจองแล้ว: บันทึก = เอาคนออก + ลบนัดในปฏิทิน + แจ้งคนนั้น แล้วลบ slot (ต้องเห็นชื่อก่อนยืนยัน)
    const booked = deletes.filter((s) => !canDelete(s));
    const free = deletes.length - booked.length;
    const bookedList = booked.slice(0, 8).map((s) => `${fmtDayNum(s.date)} ${s.start}–${s.end} ${platformLabel(s.platform)}: ${bookedText(s)}`);
    // เอาชื่อ Mc ออก (slot ยังอยู่): บอกชื่อ + วันเวลาก่อนยืนยันเหมือนกัน
    const unassignList = unassigns.slice(0, 8).map(({ item: x }) => `${fmtDayNum(x.date)} ${x.start}–${x.end} ${platformLabel(x.platform)}: ${bookedText({ ...x.existing!, admin: null })}`);
    const ok = await confirm({
      title: `บันทึกแพลน ${MODE_LABEL[m]} ${monthLabel(month)}?`,
      description: (
        <>
          {[
            create.length ? `สร้าง ${create.length} slot (เขียนทั้งแท็บ Deal Mc และ Admin เสริม)` : "",
            named ? `ลงชื่อ Mc ประจำ ${named} slot (ลงชีต + ปฏิทินให้)` : "",
            campaignEdits ? `แก้ Campaign ${campaignEdits} slot` : "",
            free ? `ลบ ${free} slot ที่ยังว่าง` : "",
            agencyCreate.length || agencyDelete.length
              ? `แพลนในเว็บ (Agency / Shopee) +${agencyCreate.length} / ลบ ${agencyDelete.length} slot (เก็บในเว็บ ไม่ลงชีต)` : "",
            agencyAdjust.length ? `เปลี่ยนสถานะ Agency ${agencyAdjust.length} วัน` : "",
          ].filter(Boolean).join(" · ")}
          {otherChanges.total ? (
            <span className="mt-2 block text-xs text-muted-foreground">
              ร่าง {MODE_LABEL[otherMode]} ({otherChanges.total} รายการ) ไม่ถูกบันทึกรอบนี้ — บันทึกแยกที่แท็บ {MODE_LABEL[otherMode]}
            </span>
          ) : null}
          {booked.length ? (
            <span className="mt-2 block rounded-md border border-destructive/40 bg-destructive/5 p-2 text-destructive">
              <b>เอาคนออกและลบ {booked.length} slot ที่มีคนจองแล้ว</b> — ลบนัดในปฏิทิน + แจ้งเตือนคนนั้นให้
              {bookedList.map((t) => <span key={t} className="block text-xs">• {t}</span>)}
              {booked.length > bookedList.length ? <span className="block text-xs">และอีก {booked.length - bookedList.length} slot</span> : null}
            </span>
          ) : null}
          {unassigns.length ? (
            <span className="mt-2 block rounded-md border border-destructive/40 bg-destructive/5 p-2 text-destructive">
              <b>เอาชื่อ Mc ออก {unassigns.length} slot</b> (slot ยังอยู่ ว่างให้ลงคนอื่น) — ลบนัดในปฏิทิน + แจ้งเตือน Mc ให้
              {unassignList.map((t) => <span key={t} className="block text-xs">• {t}</span>)}
              {unassigns.length > unassignList.length ? <span className="block text-xs">และอีก {unassigns.length - unassignList.length} slot</span> : null}
            </span>
          ) : null}
        </>
      ),
      confirmText: booked.length || unassigns.length ? `บันทึก ${MODE_LABEL[m]} + เอาคนออก ${booked.length + unassigns.length} slot` : `บันทึก ${MODE_LABEL[m]}`,
      destructive: booked.length + unassigns.length > 0,
    });
    if (!ok) return;
    setSaving(true);
    try {
      if (deletes.length) {
        const res = await api<{ deleted: number; kept: number; released: number }>("/api/plan", {
          slots: deletes.map((s) => ({ mcId: s.mc?.id, adminId: s.admin?.id })),
          release: booked.length > 0,
        }, "DELETE");
        if (!res.ok) throw new Error(res.message);
        update((d) => ({ ...d, del: d.del.filter((k) => keyMode(k) !== m) }));
        if (res.kept) toast(`มี ${res.kept} slot ที่ไม่ได้ลบ (มีคนจองเข้ามาระหว่างนั้น / ลบนัดในปฏิทินไม่สำเร็จ / ไม่มีสิทธิ์) ลองใหม่อีกครั้ง`, "error");
      }
      if (create.length || campaignEdits || agencyCreate.length || agencyDelete.length || assigns.length || agencyAdjust.length || unassigns.length) {
        const res = await api<{ created: number; skipped: number; updated: number; assignSkipped: number; unassignSkipped?: number; loanWarnings?: string[] }>("/api/plan", {
          create: create.map((s) => ({
            date: s.date, platform: s.platform, start: s.start, end: s.end, campaign: s.campaign, mcId: s.assign?.id ?? null,
          })),
          campaigns,
          agencyCreate: agencyCreate.map((s) => ({ agency: s.agency, date: s.date, platform: s.platform, start: s.start, end: s.end, campaign: s.campaign })),
          agencyDelete,
          agencyCampaigns,
          agencyAdjust,
          assigns,
          unassigns: unassigns.map(({ slotId, personId }) => ({ slotId, personId })),
        });
        if (!res.ok) throw new Error(res.message);
        if (res.assignSkipped) toast(`มี ${res.assignSkipped} slot ที่มี Mc จองเข้ามาก่อน ไม่ได้ลงชื่อ Mc ประจำ`, "error");
        if (res.unassignSkipped) toast(`มี ${res.unassignSkipped} slot ที่ไม่ได้เอาชื่อออก (เปลี่ยนคนไปแล้ว / เริ่มไลฟ์แล้ว)`, "error");
        // ไลฟ์ที่เพิ่มชนของที่อนุมัติให้ยืมไปแล้ว (ไฟ / กล้องประจำห้องไม่พอ) — แจ้งคนจัดการอุปกรณ์ให้แล้ว
        if (res.loanWarnings?.length) {
          toast(`ไลฟ์ชนอุปกรณ์ที่ให้ยืมอยู่: ${res.loanWarnings.join(" | ")} — แจ้งคนจัดการอุปกรณ์แล้ว`, "error");
        }
      }
      update((d) => dropMode(d, m));
      const rest = otherChanges.total ? ` · ร่าง ${MODE_LABEL[otherMode]} ยังไม่บันทึก` : "";
      toast((create.length || campaigns.length || deletes.length || assigns.length || unassigns.length
        ? `บันทึกแพลน ${MODE_LABEL[m]} แล้ว ระบบกำลังเขียนลงชีต (อาจใช้เวลา 1–2 นาที)` : `บันทึกแพลน ${MODE_LABEL[m]} ในเว็บแล้ว`) + rest);
      reload();
      // ชั่วโมงในแพลนเปลี่ยน → Forecast ใน Sum 2 ตามทันที (หน้า Cost ตรงกับแพลน · ไม่รอรอบ 23:00) · แก้แค่ Campaign / Adjusted = ไม่ต้อง
      if (create.length || deletes.length || agencyCreate.length || agencyDelete.length || assigns.length || unassigns.length) {
        void syncForecast(month, toast);
      }
    } catch (err) {
      toast((err as Error).message, "error");
      reload();
    } finally {
      setSaving(false);
    }
  }

  async function clearDraft() {
    const m = mode;
    if (!(await confirm({
      title: `ล้างร่าง ${MODE_LABEL[m]} ของเดือนนี้?`,
      description: `slot ที่บันทึกแล้วไม่หาย${otherChanges.total ? ` · ร่าง ${MODE_LABEL[otherMode]} ไม่ถูกล้าง` : ""}`,
      confirmText: `ล้างร่าง ${MODE_LABEL[m]}`,
      destructive: true,
    }))) return;
    update((d) => dropMode(d, m, true));
  }

  // แสดงเฉพาะโหมดที่เลือก (TikTok / Shopee) ร่างของแต่ละโหมดบันทึกแยกกัน (ปุ่มบันทึกในแถบล่างของโหมดนั้น)
  const shownColumns = columns.filter((c) => modeOf(c.platform) === mode);
  const shownItems = items.filter((x) => modeOf(x.platform) === mode);
  const shownMap = new Map(shownItems.map((x) => [x.key, x]));
  const shownPlatforms = [...new Set(shownColumns.map((c) => c.platform))];
  // สรุปบนตาราง: slot ของเรา (ลงชีต) แยกกับแพลนในเว็บ (Agency / Shopee)
  const live = shownItems.filter((x) => !x.agency && !x.deleting && !x.existing?.mc?.cancelled);
  const hours = live.reduce((h, x) => h + lenOf(x) / 60, 0);
  const agencyLive = shownItems.filter((x) => x.agency && !x.deleting);
  const agencyNames = [...new Set(agencyLive.map((x) => x.agency!))];
  const days = daysOf(month);
  const overlaps = shownItems.filter((x) => x.overlap).length;
  // ไลฟ์ของเราพร้อมกันเกินจำนวนห้องสตู (ข้อมูลเดิม เช่น ทีมพิมพ์ลงชีตเอง · ติ๊กในเว็บเกินไม่ได้อยู่แล้ว)
  const roomOver = mode === "tiktok" ? [...roomOverflow(live)] : [];
  const roomOverDays = [...new Set(roomOver.map((x) => x.date))].sort();
  // slot ใหม่ที่ทับกันของโหมดนี้ = บันทึกโหมดนี้ไม่ได้ (ทับกันได้แค่ในช่องเดียวกัน จึงไม่ข้ามโหมด)
  const newClashes = changes.clashes;
  const allHours = [...live, ...agencyLive].reduce((h, x) => h + lenOf(x) / 60, 0);
  /** ชั่วโมงรวมของรายการ slot */
  const hrs = (list: { start: string; end: string }[]) => list.reduce((h, x) => h + lenOf(x) / 60, 0);
  // ร่างที่ลงชื่อ Mc ประจำ (slot ใหม่ที่มีชื่อ + slot เดิมที่ลงชื่อ)
  const namedDraft = ours.filter((x) => x.assign && !x.deleting);
  // ชั่วโมง Mc ประจำเดือนนี้: ลงชีตแล้ว (ชื่ออยู่ใน slot แล้ว) / ในร่าง
  const regularHours = regulars.map((m) => {
    // ลงชีตแล้ว (ชื่ออยู่ใน slot) · ในร่างจะเอาชื่อออก / ลบ slot = หักออกจากยอดรวม
    const inSheet = ours.filter((x) => !x.existing?.mc?.cancelled && x.existing?.mc?.personId === m.id);
    const leaving = inSheet.filter((x) => x.unassigning || x.deleting);
    const draftOnes = namedDraft.filter((x) => x.assign!.id === m.id);
    return {
      ...m, saved: hrs(inSheet), draft: hrs(draftOnes), removed: hrs(leaving),
      slots: inSheet.length - leaving.length + draftOnes.length, total: hrs(inSheet) - hrs(leaving) + hrs(draftOnes),
    };
  });

  return (
    <div className="pb-28">
      <div data-tour="plan-bar" className="my-2 flex flex-wrap items-center gap-2">
        {only ? (
          <span className="rounded-md border bg-card px-3 py-1.5 text-sm font-semibold">แพลน {MODE_LABEL[only]}</span>
        ) : (
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            value={mode}
            onValueChange={(v) => { if (v) writeLocal(MODE_KEY, v); }}
            aria-label="แพลนของ"
            className="bg-card"
          >
            <ToggleGroupItem value="tiktok" className="font-semibold">{MODE_LABEL.tiktok}</ToggleGroupItem>
            <ToggleGroupItem value="shopee" className="font-semibold">Shopee</ToggleGroupItem>
          </ToggleGroup>
        )}
        {/* < เดือน > อยู่ด้วยกันเสมอ (จอแคบขึ้นบรรทัดใหม่ทั้งชุด ไม่ให้ปุ่ม > ตกบรรทัดคนเดียว) */}
        <div className="flex items-center gap-1.5">
          <IconButton label="เดือนก่อนหน้า" onClick={() => setMonth(monthKey(-1, month))}><ChevronLeftIcon /></IconButton>
          <MonthPicker value={month} onChange={setMonth} aria-label="เลือกเดือน" className="w-auto rounded-full" />
          <IconButton label="เดือนถัดไป" onClick={() => setMonth(monthKey(1, month))}><ChevronRightIcon /></IconButton>
        </div>
        {mode === "tiktok" ? (
          <ToggleGroup
            type="single"
            variant="outline"
            spacing={0}
            value={view}
            onValueChange={(v) => { if (v) writeLocal(VIEW_KEY, v); }}
            aria-label="มุมมอง"
            className="ml-auto bg-card"
          >
            <ToggleGroupItem value="tick" className="font-semibold">ติ๊กเลือก slot</ToggleGroupItem>
            <ToggleGroupItem value="sheet" className="font-semibold">แบบชีต</ToggleGroupItem>
          </ToggleGroup>
        ) : null}
        {plan ? (
          <ExportMenu
            label="ส่งออก"
            build={() => planBook(month, shownColumns, shownItems, mode, isAdjusted)}
            className={cn("bg-card", mode === "shopee" && "ml-auto")}
          />
        ) : null}
        {plan && mode === "tiktok" && !readOnly ? <RoomSheetButton month={month} /> : null}
      </div>

      {error?.month === month && !plan ? (
        <LoadError title="โหลดแพลนไม่สำเร็จ" message={error.message} onRetry={reload} />
      ) : !plan ? (
        <LoadingBlock />
      ) : (
        <>
          {readOnly ? <Notice>ดูแพลนได้อย่างเดียว — ติ๊ก / ตั้ง Campaign / บันทึกไม่ได้ (ดูสรุปชั่วโมงและส่งออกได้)</Notice> : null}
          {readOnly ? null : <PatternPanel
            key={`${month}-${mode}`}
            month={month}
            platforms={mode === "shopee" ? shownPlatforms : [...new Set([...shownPlatforms, ...plan.platforms.filter((p) => modeOf(p) === mode)])]}
            campaigns={campaignChoices}
            onAdd={(list) => report(addSlots(list))}
            onCopyPrev={copyPrevMonth}
          />}
          {!readOnly ? (
            <CampaignPanel
              key={`c-${month}-${mode}`}
              month={month}
              mode={mode}
              items={campaignTargets(mode)}
              platforms={shownPlatforms}
              ranges={draft.ranges.filter((r) => rangeMode(r) === mode)}
              choices={campaignChoices}
              onApply={applyRange}
              onRemove={removeRange}
            />
          ) : null}
          {mode === "shopee" && plan.agencyCampaignReady === false && !readOnly ? (
            <Notice variant="warning">ยังบันทึก Campaign ของแพลน Shopee ไม่ได้ ต้องรัน SQL 20261210000000_agency_campaign ใน Supabase ก่อน (ตั้งในร่างได้)</Notice>
          ) : null}
          <datalist id="plan-campaigns">{campaignChoices.map((c) => <option key={c} value={c} />)}</datalist>
          <datalist id="plan-platforms">{[...new Set([...platforms, ...plan.platforms])].filter((p) => modeOf(p) === mode).map((p) => <option key={p} value={platformLabel(p)} />)}</datalist>

          <div data-tour="plan-summary" className="mt-4 mb-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm">
            <strong className="text-base">{mode === "shopee" ? "Shopee " : ""}{monthLabel(month)}</strong>
            <span className="text-muted-foreground tabular-nums">
              {mode === "shopee" ? `${agencyLive.length} slot · ${num(allHours)} ชม.` : `${live.length} slot · ${num(hours)} ชม.`}
            </span>
            {shownPlatforms.map((p) => {
              const mine = live.filter((x) => x.platform === p);
              return !mine.length ? null : (
                <span key={p} className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                  <PlatformBadge name={p} index={tagIndex(p)} />{mine.length} slot · {num(mine.reduce((h, x) => h + lenOf(x) / 60, 0))} ชม.
                </span>
              );
            })}
            {agencyNames.map((a) => {
              const mine = agencyLive.filter((x) => x.agency === a);
              return (
                <span key={a} className="flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                  <Badge className="bg-foreground text-[11px] font-semibold text-background">{ownerLabel(a)}</Badge>
                  {mine.length} slot · {num(mine.reduce((h, x) => h + lenOf(x) / 60, 0))} ชม.{mode === "tiktok" ? " (ไม่ลงชีต)" : ""}
                </span>
              );
            })}
          </div>
          <RangeSummary key={`r-${month}-${mode}`} month={month} items={shownItems} tagIndex={tagIndex} />
          {!plan.agencyReady && !readOnly ? (
            <Notice variant="warning">ยังบันทึกแพลนของ Agency ไม่ได้ ต้องรัน SQL 20261017000000_plan_slots ใน Supabase ก่อน (ติ๊กดูในร่างได้)</Notice>
          ) : null}
          {mode === "tiktok" && regulars.length && readOnly ? (
            <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 rounded-xl border bg-card px-3 py-2 text-xs">
              {regularHours.map((m) => (
                <span key={m.id} className="tabular-nums">
                  <strong>Mc {m.name}</strong> (ประจำ) {monthLabel(month)}: <strong className="text-p2">{num(m.saved)} ชม.</strong> ({m.slots} slot)
                </span>
              ))}
            </div>
          ) : mode === "tiktok" && regulars.length ? (
            <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
              <span className="font-semibold">ติ๊กเป็น</span>
              <ToggleGroup
                type="single"
                variant="outline"
                size="sm"
                spacing={0}
                value={brushId ? String(brushId) : "open"}
                onValueChange={(v) => { if (v) setBrush(v === "open" ? null : Number(v)); }}
                aria-label="ติ๊กเป็น"
              >
                <ToggleGroupItem value="open" className="text-xs font-semibold">slot ว่าง (เปิดให้ Mc จอง)</ToggleGroupItem>
                {regulars.map((m) => (
                  <ToggleGroupItem key={m.id} value={String(m.id)} className="text-xs font-semibold">
                    <UserIcon />Mc {m.name} (ประจำ)
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">
                {brushId
                  ? `ช่องที่ติ๊กจะลงชื่อ Mc ${regulars.find((m) => m.id === brushId)?.name} ไว้เลย (ลงชีต + ปฏิทินตอนบันทึก) · กดช่องที่มีชื่อ Mc คนนี้ซ้ำ (รวมที่บันทึกแล้ว) = เอาชื่อออก slot ยังอยู่ · ช่อง Agency ไม่ลงชื่อ`
                  : "เลือก Mc ประจำเพื่อลงชื่อในช่องที่ติ๊ก ไม่ต้องรอ Mc จองเอง"}
              </span>
              {/* ชั่วโมงของ Mc ประจำเดือนนี้: ลงชีตแล้ว + ในร่าง */}
              <div className="flex w-full flex-wrap gap-x-4 gap-y-1 border-t pt-1.5 text-xs">
                {regularHours.map((m) => (
                  <span key={m.id} className="tabular-nums">
                    <strong>Mc {m.name}</strong> {monthLabel(month)}:{" "}
                    <strong className="text-p2">{num(m.total)} ชม.</strong> ({m.slots} slot)
                    <span className="text-muted-foreground"> · ลงชีตแล้ว {num(m.saved)} ชม. · ร่าง +{num(m.draft)} ชม.</span>
                    {m.removed ? <span className="font-semibold text-destructive"> −{num(m.removed)} ชม.</span> : null}
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          <Legend tick={view === "tick" || mode === "shopee"} />
          {roomOver.length ? (
            <Notice variant="warning">
              ห้องสตูมี {STUDIO_ROOMS} ห้อง แต่มี {roomOver.length} slot ที่ไลฟ์ของเราพร้อมกันเกิน {STUDIO_ROOMS} ช่อง
              ({roomOverDays.slice(0, 6).map(fmtDayNum).join(", ")}{roomOverDays.length > 6 ? ` และอีก ${roomOverDays.length - 6} วัน` : ""}) — เอาติ๊กช่องใดช่องหนึ่งออก
            </Notice>
          ) : null}
          {overlaps ? (
            <Notice variant="warning">
              มี {overlaps} slot ที่เวลาทับกันในช่องเดียวกัน (กรอบสีส้ม) — ช่องเดียวกันใช้บัญชีเดียวกัน (เช่น GLORY VITAL กับ Agency TDH) ไลฟ์ทับกันไม่ได้
              ต้องไลฟ์ต่อกัน เช่น ของเรา 07:30–21:30 → Agency TDH 21:30–02:30 · เอาติ๊กฝั่งใดฝั่งหนึ่งออก{newClashes ? " (บันทึกไม่ได้จนกว่าจะแก้ slot ใหม่ที่ทับ)" : ""}
            </Notice>
          ) : null}

          {view === "tick" || mode === "shopee" ? (
            <>
              <p className="mb-2 text-xs text-muted-foreground">
                {readOnly ? "ชี้ที่ช่องเพื่อดูรายละเอียด · กดวันที่ = ดู slot + Campaign ของวันนั้น" : mode === "shopee"
                  ? "แพลน Shopee (In house / Agency Infinite / MCN / Vis (KOL)) เก็บในเว็บไว้ดูภาพรวม ไม่เขียนลงชีต · ช่วงเวลาเดียวกันเป็นของกลุ่มใดกลุ่มหนึ่ง กดช่องของอีกกลุ่ม = ย้ายมา · คลิกค้างแล้วลากด้วยเมาส์ = ติ๊ก / เอาติ๊กออกหลายช่องพร้อมกัน (กด Esc = ยกเลิก) · กดเวลาที่หัวคอลัมน์ = ติ๊กเวลานั้นทุกวันตั้งแต่วันนี้"
                  : `ติ๊กช่องเพื่อเพิ่ม slot · เอาติ๊กออก = ลบ (ช่องที่มีคนจองแล้ว = เอาคนออกด้วย ตอนบันทึกจะถามยืนยันพร้อมรายชื่อ) ·คลิกค้างแล้วลากด้วยเมาส์ = ติ๊ก / เอาติ๊กออกหลายช่องพร้อมกัน (กด Esc = ยกเลิก) · กดเวลาที่หัวคอลัมน์ = ติ๊กเวลานั้นทุกวันตั้งแต่วันนี้ · กดวันที่ = เพิ่มเวลาอื่น / ใส่ Campaign รายวัน · แพลนของ Agency เก็บในเว็บไว้ดูภาพรวม ไม่เขียนลงชีต · กดป้ายสถานะของ Agency = สลับ Confirmed / Adjusted (ไฟล์ส่งออกแสดงตามนี้) · ห้องสตูมี ${STUDIO_ROOMS} ห้อง: ไลฟ์ของเรา (รวม Facebook Live ไม่นับ Agency) พร้อมกันได้ไม่เกิน ${STUDIO_ROOMS} ช่อง`}
              </p>
              <TickView
                month={month}
                columns={shownColumns}
                itemMap={shownMap}
                tagIndex={tagIndex}
                brush={brushId}
                onToggle={toggleCell}
                onColumn={toggleColumn}
                isTicked={tickedNow}
                onPaint={readOnly ? undefined : paintCells}
                onOpenDay={mode === "tiktok" ? setOpenDay : undefined}
                showCampaign
                adjust={mode === "tiktok" ? {
                  isOn: isAdjusted,
                  changed: (agency, date) => changes.agencyAdjust.some((x) => x.agency === agency && x.date === date),
                  onToggle: readOnly ? undefined : toggleAdjusted,
                } : undefined}
              />
            </>
          ) : !ours.length ? (
            <StateBox title={`${monthLabel(month)} ยังไม่มี slot`}>ติ๊กเลือก slot ในมุมมอง &quot;ติ๊กเลือก slot&quot; หรือใช้ &quot;เติมทั้งเดือน&quot; ด้านบน</StateBox>
          ) : (
            <SheetView items={ours.filter((x) => modeOf(x.platform) === "tiktok")} tagIndex={tagIndex} onOpenDay={setOpenDay} />
          )}
        </>
      )}

      {openDay && plan ? (
        <DayDialog
          key={openDay}
          date={openDay}
          items={ours.filter((x) => x.date === openDay && modeOf(x.platform) === "tiktok")}
          platforms={platforms.filter((p) => modeOf(p) === "tiktok")}
          tagIndex={tagIndex}
          readOnly={readOnly}
          onAdd={(s) => addSlots([s])}
          onRemoveNew={removeNew}
          onToggleDelete={toggleDelete}
          canRemove={(ex) => removable(ex, release, todayKey())}
          onCampaign={setCampaign}
          onMove={(n) => setOpenDay(days[days.indexOf(openDay) + n] ?? openDay)}
          onClose={() => setOpenDay(null)}
        />
      ) : null}

      {(changes.total || otherChanges.total) && !readOnly ? (
        <div data-plan-bar className="slot-bar-open app-bar fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto flex max-w-[1200px] items-center gap-2">
            <div className="min-w-0 flex-1 text-sm">
              {changes.total ? (
                <>
                  <strong>ร่าง {MODE_LABEL[mode]} {monthLabel(month)}</strong>
                  <span className="block truncate text-xs text-muted-foreground">
                    {[
                      changes.create.length ? `+${changes.create.length} slot ใหม่ (${num(hrs(changes.create))} ชม.)` : "",
                      changes.campaigns.length + changes.agencyCampaigns.length ? `แก้ Campaign ${changes.campaigns.length + changes.agencyCampaigns.length}` : "",
                      changes.deletes.length ? `ลบ ${changes.deletes.length} (-${num(hrs(changes.deletes))} ชม.)` : "",
                      changes.named.length ? `ลงชื่อ Mc ประจำ ${changes.named.length} (${num(hrs(changes.named))} ชม.)` : "",
                      changes.unassigns.length ? `เอาชื่อ Mc ออก ${changes.unassigns.length} (${num(hrs(changes.unassigns.map((u) => u.item)))} ชม.)` : "",
                      changes.agencyCreate.length || changes.agencyDelete.length
                        ? `แพลนในเว็บ +${changes.agencyCreate.length} (${num(hrs(changes.agencyCreate))} ชม.)${changes.agencyDelete.length ? ` / ลบ ${changes.agencyDelete.length}` : ""}` : "",
                      changes.agencyAdjust.length ? `เปลี่ยนสถานะ Agency ${changes.agencyAdjust.length} วัน` : "",
                    ].filter(Boolean).join(" · ")} — ยังไม่บันทึกจนกว่าจะกด บันทึก {MODE_LABEL[mode]}
                  </span>
                </>
              ) : (
                <strong>ไม่มีร่าง {MODE_LABEL[mode]}</strong>
              )}
              {otherChanges.total && !only ? (
                <span className="block truncate text-xs text-muted-foreground">
                  ร่าง {MODE_LABEL[otherMode]} {otherChanges.total} รายการยังไม่บันทึก (บันทึกแยกที่แท็บ {MODE_LABEL[otherMode]})
                </span>
              ) : null}
              {changes.total && newClashes ? (
                <span className="block text-xs font-semibold text-destructive">
                  มี {newClashes} slot ใหม่ที่เวลาทับกับอีกฝั่งในบัญชีเดียวกัน (กรอบสีส้ม) เอาติ๊กออกก่อนถึงจะบันทึกได้
                </span>
              ) : null}
            </div>
            {changes.total ? (
              <>
                <Button variant="outline" size="lg" disabled={saving} onClick={clearDraft}>ล้างร่าง</Button>
                <Button size="lg" disabled={saving || !!newClashes} onClick={save}>
                  {saving ? <><Spinner />กำลังบันทึก...</> : `บันทึก ${MODE_LABEL[mode]}`}
                </Button>
              </>
            ) : only ? null : (
              <Button variant="outline" size="lg" onClick={() => writeLocal(MODE_KEY, otherMode)}>
                ไปที่ {MODE_LABEL[otherMode]}
              </Button>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

// ---------- ชิ้นส่วนแสดงผล ----------

function chipClass(x: Item) {
  return cn(
    "inline-flex items-center rounded-md border px-1.5 py-0.5 text-xs whitespace-nowrap tabular-nums",
    x.deleting ? "border-destructive/60 bg-destructive/10 text-destructive line-through"
      : !x.existing ? "border-dashed border-primary bg-primary/10 font-semibold text-primary"
        : x.existing.mc?.cancelled ? "bg-muted text-muted-foreground line-through"
          : x.existing.mc?.name ? "border-transparent bg-secondary text-secondary-foreground"
            : "bg-card",
    x.overlap && "ring-2 ring-warning-border",
  );
}

/** ข้อความช่อง Mc: Agency / ชื่อ Mc / ว่าง */
const mcText = (x: Item) => (x.agency ? ownerLabel(x.agency)
  : x.assign ? `Mc ${x.assign.name} (ร่าง)` : x.existing?.mc?.name ? `Mc ${x.existing.mc.name}` : "Mc ว่าง");

const chipTitle = (x: Item) => [
  `${x.agency ? `${ownerLabel(x.agency)} · ` : ""}${platformLabel(x.platform)} ${x.start}–${x.end}`,
  x.campaign ? `Campaign: ${x.campaign}` : "",
  x.agency ? `แพลนในเว็บ (ไม่ลงชีต)${x.agencyId ? "" : " · ร่างใหม่"}`
    : !x.existing ? "ร่างใหม่ (ยังไม่ลงชีต)"
      : `${mcText(x)} · Admin: ${x.existing.admin?.name || "ว่าง"}${x.existing.mc?.cancelled ? " · แคน" : ""}`,
  x.deleting ? "จะลบตอนบันทึก" : "",
].filter(Boolean).join("\n");

function Legend({ tick }: { tick: boolean }) {
  const sample = (cls: string, text: string) => (
    <span className="flex items-center gap-1"><span className={cn("inline-block rounded border", tick ? "size-3.5" : "h-3.5 w-6", cls)} />{text}</span>
  );
  return (
    <div className="mb-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {tick ? (
        <>
          {sample("border-2 border-dashed border-primary bg-primary/15", "ร่างใหม่")}
          {sample("border-primary bg-primary", "มีในชีตแล้ว (ยังว่าง)")}
          {sample("border-p2 bg-p2", "Mc จองแล้ว (เอาติ๊กออก = เอา Mc ออกตอนบันทึก)")}
          {sample("border-2 border-warning-border bg-warning", "Admin จองแล้ว ยังไม่มี Mc")}
          {sample("border-2 border-dashed border-p2 bg-p2/20", "ร่างลงชื่อ Mc ประจำ")}
          {sample("border-2 border-dashed border-destructive bg-p2/15", "ร่างเอาชื่อ Mc ออก (slot ยังอยู่)")}
          {sample("border-destructive bg-destructive/15", "จะลบ")}
        </>
      ) : (
        <>
          {sample("bg-card", "มีในชีตแล้ว (ยังว่าง)")}
          {sample("border-transparent bg-secondary", "มีคนจองแล้ว")}
          {sample("border-dashed border-primary bg-primary/10", "ร่างใหม่")}
          {sample("border-destructive/60 bg-destructive/10", "จะลบ")}
        </>
      )}
    </div>
  );
}

type TickState = "none" | "other" | "del" | "have" | "new" | "assign" | "cancel" | "taken" | "noMc" | "unassign";

/**
 * หน้าตาช่องระหว่างลาก (ยังไม่ลงร่างจนกว่าจะปล่อยเมาส์): เปลี่ยนเฉพาะช่องที่จะเปลี่ยนจริง ช่องที่เป็นของอีกฝั่งคงเดิม
 *   ช่องที่มีคนจอง: ลากเอาออก = จะลบ (ช่องที่ไม่มีสิทธิ์ / วันที่ผ่านไปแล้ว ข้ามตอนปล่อยเมาส์ + แจ้งจำนวน)
 *   ติ๊กเป็น Mc ประจำ: ช่องที่ Mc คนนั้นอยู่แล้ว ลากเอาออก = เอาชื่อออก
 */
function previewState(st: TickState, item: Item | undefined, preview: "on" | "off", brush: number | null): TickState {
  const mine = !!brush && item?.existing?.mc?.personId === brush && !item.existing.mc.free;
  if (preview === "on") {
    if (brush) return mine && st === "unassign" ? "taken" : st === "none" || st === "del" || st === "have" || st === "new" ? "assign" : st;
    return st === "none" ? "new" : st === "del" ? "have" : st;
  }
  if (brush) return mine && st === "taken" ? "unassign" : item?.assign?.id === brush ? (item.existing ? "have" : "none") : st;
  if (st === "have" || st === "taken" || st === "noMc" || st === "cancel" || st === "unassign") return "del";
  if (st === "new") return "none";
  return st === "assign" ? (item?.existing ? "del" : "none") : st;
}

/**
 * ช่องติ๊ก 1 slot ของคอลัมน์ (เจ้าของ = agency)
 *   slot เดียวกันที่เป็นของอีกฝั่ง (ของเรา / Agency) แสดงเป็นขีดจาง กด = ย้ายมาฝั่งนี้
 */
function Tick({ item, other, agency, label, preview, brush, onClick }: {
  item: Item | undefined; other: Item | undefined; agency: string | null; label: string;
  preview: "on" | "off" | null; brush: number | null; onClick: () => void;
}) {
  const now: TickState = !item || (item.deleting && other) ? (other ? "other" : "none")
    : item.deleting ? "del"
      : item.agency ? (item.agencyId ? "have" : "new")
        : item.unassigning ? "unassign"
        : item.assign ? "assign"
        : !item.existing ? "new"
          : item.existing.mc?.cancelled ? "cancel" : item.existing.mc?.name ? "taken"
            // Admin ลงแล้วแต่ยังไม่มี Mc = ยังต้องหา Mc (ลบไม่ได้เพราะมี Admin)
            : !canDelete(item.existing) ? "noMc" : "have";
  const st = preview ? previewState(now, item, preview, brush) : now;
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={st !== "none" && st !== "del" && st !== "other"}
      aria-label={label}
      title={st === "other" && other ? `${chipTitle(other)}\n(กดเพื่อย้ายมาเป็น${ownerLabel(agency)})`
        : item && st !== "none" ? chipTitle(item) : `${label} (กดเพื่อเพิ่ม)`}
      onClick={onClick}
      className={cn(
        "mx-auto grid size-6 place-items-center rounded-md border transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5",
        st === "none" && "bg-card hover:border-primary hover:bg-primary/10",
        st === "other" && "border-dashed bg-muted/60 text-muted-foreground/60 hover:border-primary hover:text-primary",
        st === "new" && "border-2 border-dashed border-primary bg-primary/15 text-primary",
        st === "have" && "border-primary bg-primary text-primary-foreground",
        st === "taken" && "border-p2 bg-p2 text-white",
        st === "noMc" && "border-2 border-warning-border bg-warning text-warning-foreground",
        st === "assign" && "border-2 border-dashed border-p2 bg-p2/20 text-p2",
        st === "unassign" && "border-2 border-dashed border-destructive bg-p2/15 text-destructive",
        st === "cancel" && "bg-muted text-muted-foreground",
        st === "del" && "border-destructive bg-destructive/15 text-destructive",
        st !== "other" && item?.overlap && "ring-2 ring-warning-border",
      )}
    >
      {st === "new" || st === "have" ? <CheckIcon /> : st === "taken" || st === "assign" ? <UserIcon /> : st === "noMc" || st === "unassign" ? <UserXIcon /> : st === "del" ? <XIcon />
        : st === "cancel" || st === "other" ? <MinusIcon /> : null}
    </button>
  );
}

/** ช่วงที่กำลังลาก: กลุ่ม g, แถววัน r0–r1, ช่วงเวลา i0–i1 · off = เอาติ๊กออก (ตามช่องแรกที่กด) */
type DragRange = { g: number; r0: number; i0: number; r1: number; i1: number; off: boolean };
const DRAG_ZONE = 40; // ลากเข้าใกล้ขอบตารางเท่านี้ (px) = เลื่อนตาราง
const DRAG_SPEED = 16; // px ต่อเฟรมที่ชิดขอบสุด
const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);
const between = (v: number, a: number, b: number) => v >= Math.min(a, b) && v <= Math.max(a, b);
/** แถววัน + กลุ่ม + ช่วงเวลาของตารางติ๊กที่ element นี้อยู่ (ไม่อยู่ในแถว / ช่อง = null) */
function cellAt(el: Element | null) {
  const r = el?.closest<HTMLElement>("tr[data-r]")?.dataset.r;
  const td = el?.closest<HTMLElement>("td[data-g]")?.dataset;
  return { r: r === undefined ? null : Number(r), g: td ? Number(td.g) : null, i: td ? Number(td.i) : null };
}

/** ป้ายสถานะของ Agency ในวันนั้น กด = สลับ Confirmed / Adjusted (ไม่มี onToggle = ดูอย่างเดียว) เส้นประ = ยังไม่บันทึก */
function AgencyStatusChip({ adjusted, draft, changed, label, onToggle }: {
  adjusted: boolean; draft: boolean; changed: boolean; label: string; onToggle?: () => void;
}) {
  const status = agencyStatus(adjusted, draft);
  const cls = cn(
    "inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
    status === "Adjusted" ? "border-destructive/40 bg-destructive/10 text-destructive"
      : status === "Draft" ? "border-warning-border bg-warning text-warning-foreground" : "border-success/40 bg-success/10 text-success",
    changed && "border-dashed border-current",
  );
  if (!onToggle) return <span className={cls}>{status}</span>;
  return (
    <button
      type="button"
      aria-pressed={adjusted}
      aria-label={`${label}: ${status}`}
      title={`${adjusted ? "กดเพื่อเอา Adjusted ออก" : "กดเพื่อตั้งเป็น Adjusted"}${changed ? " · ยังไม่บันทึก" : ""}`}
      onClick={onToggle}
      className={cn(cls, "outline-none hover:brightness-95 focus-visible:ring-2 focus-visible:ring-ring")}
    >
      {status}
    </button>
  );
}

/** ตารางติ๊ก: แถว = วันทั้งเดือน, คอลัมน์ = ช่อง x ช่วงเวลา · คลิกค้างแล้วลาก (เมาส์) = ติ๊กหลายช่องในกลุ่มเดียวกัน */
function TickView({ month, columns, itemMap, tagIndex, brush, onToggle, onColumn, isTicked, onPaint, onOpenDay, showCampaign = !!onOpenDay, adjust }: {
  month: string;
  columns: Column[];
  itemMap: Map<string, Item>;
  tagIndex: (p: string) => number;
  brush: number | null;
  onToggle: (date: string, platform: string, t: { start: string; end: string }, agency: string | null) => void;
  onColumn: (platform: string, t: { start: string; end: string }, agency: string | null) => void;
  isTicked: (slot: SlotRef, agency: string | null) => boolean;
  onPaint?: (cells: SlotRef[], agency: string | null, off: boolean) => void; // ไม่ระบุ = ลากไม่ได้ (ดูอย่างเดียว)
  onOpenDay?: (d: string) => void; // ไม่ระบุ = กดวันที่ไม่ได้ (แพลน Shopee)
  /** คอลัมน์ Campaign ท้ายตาราง (ค่าเริ่มต้น = มีเมื่อกดวันที่ได้ · แพลน Shopee = ดูอย่างเดียว ตั้งจากกล่อง "ตั้ง Campaign") */
  showCampaign?: boolean;
  /** สถานะรายวันของ Agency ไม่ระบุ = ไม่มีคอลัมน์สถานะ (แพลน Shopee) */
  adjust?: {
    isOn: (agency: string, date: string) => boolean;
    changed: (agency: string, date: string) => boolean;
    onToggle?: (agency: string, date: string) => void; // ไม่ระบุ = ดูอย่างเดียว
  };
}) {
  const days = daysOf(month);
  const today = todayKey();
  const items = [...itemMap.values()];
  const boxRef = useRef<HTMLDivElement>(null);
  const dragged = useRef(false); // ลากแล้ว: ไม่นับ click ที่ตามมาตอนปล่อยเมาส์
  const [drag, setDrag] = useState<DragRange | null>(null);

  /** กดค้างที่ช่องติ๊ก: ยังไม่เริ่มลากจนกว่าจะออกจากช่องแรก (กดแล้วปล่อยในช่องเดิม = click ปกติ) ปล่อยเมาส์แล้วค่อยลงร่างทีเดียว */
  function startDrag(e: ReactPointerEvent) {
    dragged.current = false;
    const box = boxRef.current;
    const el = e.target instanceof Element ? e.target : null;
    if (!onPaint || !box || e.pointerType !== "mouse" || e.button !== 0 || !el?.closest("[role=checkbox]")) return;
    const { r: r0, g, i: i0 } = cellAt(el);
    if (r0 === null || g === null || i0 === null) return;
    const paint = onPaint;
    const col = columns[g];
    const agency = col.agency ?? null;
    const off = isTicked({ date: days[r0], platform: col.platform, ...col.times[i0] }, agency);
    let x = e.clientX, y = e.clientY, raf = 0, stopped = false;
    let cur: DragRange | null = null;

    // ส่วนที่เห็นแถววันจริง: ใต้หัวตาราง / ขวาของคอลัมน์วันที่ / เหนือแถบบันทึก
    const edges = () => {
      const rect = box.getBoundingClientRect();
      const bar = document.querySelector("[data-plan-bar]")?.getBoundingClientRect().top ?? innerHeight;
      return {
        rect,
        left: box.querySelector("tbody th")?.getBoundingClientRect().right ?? rect.left,
        right: Math.min(rect.left + box.clientWidth, innerWidth),
        top: Math.max(box.querySelector("thead")?.getBoundingClientRect().bottom ?? rect.top, 0),
        bottom: Math.min(rect.top + box.clientHeight, innerHeight, bar),
      };
    };
    // เมาส์ออกนอกตาราง / ข้ามไปกลุ่มอื่น = ยึดกับแถว / ช่วงเวลาที่ขอบ (ลากได้แค่กลุ่มเดียว ไม่ติ๊กข้ามช่องโดยไม่ตั้งใจ)
    const track = () => {
      const { left, right, top, bottom } = edges();
      const p = cellAt(document.elementFromPoint(clamp(x, left + 1, right - 1), clamp(y, top + 1, bottom - 1)));
      const was = { r: cur?.r1 ?? r0, i: cur?.i1 ?? i0 };
      const r1 = p.r ?? was.r;
      const i1 = p.g === null || p.i === null ? was.i : p.g === g ? p.i : p.g > g ? col.times.length - 1 : 0;
      if (r1 === was.r && i1 === was.i) return;
      if (!cur) { dragged.current = true; raf = requestAnimationFrame(scroll); }
      cur = { g, r0, i0, r1, i1, off };
      setDrag(cur);
    };
    // ใกล้ขอบ = เลื่อนตาราง (ตารางสุดแล้วแต่ยังโดนจอ / แถบบันทึกบังอยู่ = เลื่อนหน้าต่อ)
    const scroll = () => {
      const { rect, left, right, top, bottom } = edges();
      const speed = (over: number) => Math.round(clamp(over / DRAG_ZONE, 0, 1) * DRAG_SPEED);
      const dy = speed(y - (bottom - DRAG_ZONE)) - speed(top + DRAG_ZONE - y);
      const dx = speed(x - (right - DRAG_ZONE)) - speed(left + DRAG_ZONE - x);
      if (dx || dy) {
        const before = box.scrollTop;
        box.scrollBy(dx, dy);
        if (dy && box.scrollTop === before && (dy > 0 ? rect.top + box.clientHeight > bottom : rect.top < 0)) window.scrollBy(0, dy);
        track();
      }
      raf = requestAnimationFrame(scroll);
    };
    const finish = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", esc);
      setDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (stopped) return;
      x = ev.clientX; y = ev.clientY;
      track();
    };
    const up = () => {
      const range = cur;
      finish();
      if (range) {
        const cells = days.flatMap((date, r) => (between(r, range.r0, range.r1)
          ? col.times.filter((_, i) => between(i, range.i0, range.i1)).map((t) => ({ date, platform: col.platform, start: t.start, end: t.end })) : []));
        paint(cells, agency, off);
      }
      setTimeout(() => { dragged.current = false; }); // หลัง click ที่ตามมาตอนปล่อยเมาส์
    };
    // Esc = ยกเลิกการลาก (click ตอนปล่อยเมาส์ยังไม่นับ)
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== "Escape") return;
      cur = null; stopped = true;
      cancelAnimationFrame(raf);
      setDrag(null);
    };
    const cancel = () => { cur = null; finish(); dragged.current = false; };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", esc);
  }

  const colKey = (c: Column) => `${c.platform}|${c.agency ?? ""}`;
  /** กลุ่มนี้มีคอลัมน์สถานะไหม */
  const hasStatus = (c: Column) => !!adjust && !!c.agency;
  // กลุ่มของ Agency พื้นสีอ่อนแยกจากช่องหลัก
  const tint = (c: Column) => (c.agency ? "bg-p0/[0.06]" : "");
  // ช่วงหลังเที่ยงคืน (00:00–07:29) ยังนับเป็นวันไลฟ์เดิม แยกสีให้เห็น
  const night = (c: Column, t: { start: string }) => toMin(t.start) < dayStartOf(c.platform);
  // ช่องเวลาเดียวกันที่อีกฝั่ง (ของเรา / Agency) ติ๊กอยู่
  const liveAt = new Map<string, Item[]>();
  for (const x of items) {
    if (x.deleting) continue;
    const k = keyOf(x);
    liveAt.set(k, [...(liveAt.get(k) ?? []), x]);
  }
  /** ชั่วโมงของกลุ่มนี้ในวันนั้น / ทั้งเดือน (ไม่นับที่จะลบ / แคน) */
  const groupHours = (c: Column, d?: string) => items
    .filter((x) => x.platform === c.platform && x.agency === (c.agency ?? null) && (!d || x.date === d) && !x.deleting && !x.existing?.mc?.cancelled)
    .reduce((h, x) => h + lenOf(x) / 60, 0);
  return (
    <div
      ref={boxRef}
      onPointerDown={startDrag}
      onClickCapture={(e) => { if (dragged.current) { e.preventDefault(); e.stopPropagation(); } }}
      className={cn("max-h-[78vh] overflow-auto rounded-xl border bg-card", drag && "select-none")}
    >
      <table className="w-max min-w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th rowSpan={2} className="sticky top-0 left-0 z-30 border-b bg-muted px-2 text-left text-xs font-semibold">วันที่</th>
            {columns.map((c) => {
              // สรุปของช่องนี้ทั้งเดือน (รวมร่าง ไม่นับที่จะลบ / แคน)
              const mine = items.filter((x) => x.platform === c.platform && x.agency === (c.agency ?? null)
                && !x.deleting && !x.existing?.mc?.cancelled);
              const hours = groupHours(c);
              return (
                <th key={colKey(c)} colSpan={c.times.length + (hasStatus(c) ? 2 : 1)} className="sticky top-0 z-20 h-8 border-b border-l bg-muted px-2 text-left whitespace-nowrap">
                  <PlatformBadge name={c.platform} index={tagIndex(c.platform)} />
                  {c.agency ? (
                    <>
                      <span className="mx-1 text-muted-foreground">›</span>
                      <Badge className="bg-foreground text-[11px] font-semibold text-background">{ownerLabel(c.agency)}</Badge>
                      <span className="ml-1 text-[11px] font-normal text-muted-foreground">(ไม่ลงชีต)</span>
                    </>
                  ) : null}
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground tabular-nums">
                    {mine.length} slot · <strong className="font-semibold text-foreground">{num(hours)} ชม.</strong>
                  </span>
                </th>
              );
            })}
            {showCampaign ? (
              <th rowSpan={2} className="sticky top-0 z-20 min-w-36 border-b border-l bg-muted px-2 text-left text-xs font-semibold">Campaign</th>
            ) : null}
          </tr>
          <tr>
            {columns.flatMap((c) => [...c.times.map((t, i) => (
              <th key={`${colKey(c)}|${t.start}|${t.end}`} className={cn("sticky top-8 z-20 border-b bg-muted px-0.5 py-1 font-medium", i === 0 && "border-l", night(c, t) && "text-p3")}>
                <button
                  type="button"
                  title={`ติ๊ก / เอาติ๊กออก ${c.agency ? `${ownerLabel(c.agency)} ` : ""}${platformLabel(c.platform)} ${t.start}–${t.end} ทุกวันตั้งแต่วันนี้${night(c, t) ? " (หลังเที่ยงคืน นับเป็นวันเดิม)" : ""}`}
                  onClick={() => onColumn(c.platform, t, c.agency ?? null)}
                  className="rounded px-1 text-[11px] leading-tight tabular-nums outline-none hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {t.start}<br /><span className="text-muted-foreground">{t.end}</span>
                </button>
              </th>
            )), (
              <th key={`${colKey(c)}|sum`} className="sticky top-8 z-20 border-b bg-muted px-1.5 py-1 text-[11px] font-semibold whitespace-nowrap">
                รวม<br /><span className="font-normal text-muted-foreground">ชม./วัน</span>
              </th>
            ), ...(hasStatus(c) ? [
              <th key={`${colKey(c)}|status`} className="sticky top-8 z-20 border-b bg-muted px-1.5 py-1 text-[11px] font-semibold whitespace-nowrap">สถานะ</th>,
            ] : [])])}
          </tr>
        </thead>
        <tbody>
          {days.map((d, r) => {
            const wd = parseKey(d).getUTCDay();
            const weekend = wd === 0 || wd === 6;
            const camps = [...new Set(items.filter((x) => x.date === d && !x.deleting).map((x) => x.campaign).filter(Boolean))];
            return (
              <tr key={d} data-r={r} className={cn(d < today && "opacity-55", weekend && "bg-muted/40")}>
                <th
                  scope="row"
                  className={cn(
                    "sticky left-0 z-10 border-b px-2 py-1 text-left font-semibold whitespace-nowrap",
                    weekend ? "bg-[color-mix(in_oklab,var(--muted)_40%,var(--card))]" : "bg-card",
                  )}
                >
                  {onOpenDay ? (
                    <button
                      type="button"
                      onClick={() => onOpenDay(d)}
                      title="เพิ่มเวลาอื่น / ใส่ Campaign ของวันนี้"
                      className={cn("rounded px-1 outline-none hover:bg-primary/10 hover:text-primary focus-visible:ring-2 focus-visible:ring-ring", d === today && "text-primary")}
                    >
                      {fmtDayNum(d)}
                    </button>
                  ) : <span className={cn("px-1", d === today && "text-primary")}>{fmtDayNum(d)}</span>}
                </th>
                {columns.flatMap((c, g) => [...c.times.map((t, i) => {
                  const k = keyOf({ platform: c.platform, date: d, start: t.start, end: t.end });
                  const agency = c.agency ?? null;
                  // ในกรอบที่กำลังลาก (วันที่ผ่านไปแล้วไม่นับ)
                  const inDrag = !!drag && drag.g === g && between(r, drag.r0, drag.r1) && between(i, drag.i0, drag.i1) && d >= today;
                  return (
                    <td
                      key={`${colKey(c)}|${t.start}|${t.end}`}
                      data-g={g}
                      data-i={i}
                      className={cn("border-b px-1 py-1 text-center", i === 0 && "border-l", tint(c), night(c, t) && "bg-p3/[0.06]", inDrag && "bg-primary/10")}
                    >
                      <Tick
                        item={itemMap.get(ownKey(k, agency))}
                        other={liveAt.get(k)?.find((x) => x.agency !== agency)}
                        agency={agency}
                        label={`${fmtDayNum(d)} ${c.agency ? `${ownerLabel(c.agency)} ` : ""}${platformLabel(c.platform)} ${t.start}–${t.end}`}
                        preview={inDrag ? (drag.off ? "off" : "on") : null}
                        brush={agency ? null : brush}
                        onClick={() => onToggle(d, c.platform, t, agency)}
                      />
                    </td>
                  );
                }), (
                  <td key={`${colKey(c)}|sum`} data-g={g} data-i={c.times.length - 1} className={cn("border-b px-1.5 py-1 text-right text-xs font-semibold tabular-nums", tint(c))}>
                    {groupHours(c, d) ? num(groupHours(c, d)) : <span className="font-normal text-muted-foreground/50">–</span>}
                  </td>
                ), ...(adjust && c.agency ? [
                  <td key={`${colKey(c)}|status`} data-g={g} data-i={c.times.length - 1} className={cn("border-b px-1.5 py-1 text-center", tint(c))}>
                    {groupHours(c, d) ? (
                      <AgencyStatusChip
                        adjusted={adjust.isOn(c.agency, d)}
                        draft={items.some((x) => x.date === d && x.platform === c.platform && x.agency === c.agency && !x.deleting && !x.agencyId)}
                        changed={adjust.changed(c.agency, d)}
                        label={`สถานะ ${ownerLabel(c.agency)} ${fmtDayNum(d)}`}
                        onToggle={adjust.onToggle ? () => adjust.onToggle!(c.agency!, d) : undefined}
                      />
                    ) : <span className="text-xs text-muted-foreground/50">–</span>}
                  </td>,
                ] : [])])}
                {onOpenDay ? (
                  <td className="border-b border-l px-2 py-1">
                    <button
                      type="button"
                      onClick={() => onOpenDay(d)}
                      aria-label={`Campaign ${fmtDayNum(d)}`}
                      className="flex min-h-6 w-full flex-wrap items-center gap-1 text-left outline-none"
                    >
                      {camps.length ? camps.map((c) => <Badge key={c} variant="secondary" className="text-[11px]">{c}</Badge>)
                        : <span className="text-xs text-muted-foreground/60">+ Campaign</span>}
                    </button>
                  </td>
                ) : showCampaign ? (
                  <td className="border-b border-l px-2 py-1">
                    <span className="flex min-h-6 flex-wrap items-center gap-1">
                      {camps.length ? camps.map((c) => <Badge key={c} variant="secondary" className="text-[11px]">{c}</Badge>)
                        : <span className="text-xs text-muted-foreground/50">–</span>}
                    </span>
                  </td>
                ) : null}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** แบบชีต: เรียงและคอลัมน์เหมือนแท็บ "ลงตาราง Deal Mc" (Admin เพิ่มเป็นอีกคอลัมน์) */
function SheetView({ items, tagIndex, onOpenDay }: { items: Item[]; tagIndex: (p: string) => number; onOpenDay: (d: string) => void }) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-[720px] border-collapse text-sm">
        <thead>
          <tr className="border-b bg-muted/50 text-left text-xs">
            {["Platform", "วันที่", "เวลาเริ่ม", "เวลาจบ", "Campaign", "Mc", "Admin", ""].map((h, i) => (
              <th key={i} className="px-2 py-2 font-semibold whitespace-nowrap">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((x) => (
            <tr
              key={x.key}
              onClick={() => onOpenDay(x.date)}
              className={cn(
                "cursor-pointer border-b last:border-b-0 hover:bg-muted/60",
                !x.existing && "bg-primary/5",
                x.deleting && "text-destructive line-through",
                x.overlap && "bg-warning",
              )}
            >
              <td className="px-2 py-1.5"><PlatformBadge name={x.platform} index={tagIndex(x.platform)} /></td>
              <td className="px-2 py-1.5 whitespace-nowrap">{fmtDayNum(x.date)}</td>
              <td className="px-2 py-1.5 tabular-nums">{x.start}</td>
              <td className="px-2 py-1.5 tabular-nums">{x.end}</td>
              <td className={cn("px-2 py-1.5", x.campaignChanged && "font-semibold text-primary")}>{x.campaign}</td>
              <td className="px-2 py-1.5">
                {x.assign ? <span className="font-semibold text-primary">Mc {x.assign.name} (ร่าง)</span>
                  : x.existing?.mc?.name ? `Mc ${x.existing.mc.name}` : x.existing ? <span className="text-muted-foreground">ว่าง</span> : ""}
              </td>
              <td className="px-2 py-1.5">
                {x.existing ? (x.existing.admin?.name || <span className="text-muted-foreground">{x.existing.admin ? "ว่าง" : "–"}</span>) : ""}
              </td>
              <td className="px-2 py-1.5 text-right text-xs whitespace-nowrap">
                {x.deleting ? <Badge variant="destructive">จะลบ</Badge>
                  : !x.existing ? <Badge>ร่างใหม่</Badge>
                    : x.existing.mc?.cancelled ? <Badge variant="secondary">แคน</Badge>
                      : x.campaignChanged ? <Badge variant="outline">แก้ Campaign</Badge> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------- เติมทั้งเดือน ----------

function PatternPanel({ month, platforms, campaigns, onAdd, onCopyPrev }: {
  month: string;
  platforms: string[];
  campaigns: string[];
  onAdd: (list: NewSlot[]) => void;
  onCopyPrev: () => void;
}) {
  const ids = { platform: useId(), campaign: useId() };
  const days = daysOf(month);
  const first = days[0], last = days[days.length - 1];
  const today = todayKey();
  const [platform, setPlatform] = useState(platforms[0] ?? "");
  const [from, setFrom] = useState(today > first && today <= last ? today : first);
  const [to, setTo] = useState(last);
  const [weekdays, setWeekdays] = useState<Set<number>>(new Set([0, 1, 2, 3, 4, 5, 6]));
  // Shopee เริ่มด้วยช่วงเวลาตามแท็บ MC Shopee
  const [times, setTimes] = useState(() => (modeOf(platforms[0] ?? "") === "shopee" ? SHOPEE_TIMES : [{ start: "09:30", end: "11:30" }]));
  const [campaign, setCampaign] = useState("");
  // ผู้ไลฟ์: ของเรา ("") หรือ Agency ที่ไลฟ์ผ่านช่องนี้ (เช่น TDH ผ่าน GLORY MALL)
  const [owner, setOwner] = useState("");
  const agencies = CHANNELS.filter((c) => c.platform === platform.trim() && c.agency).map((c) => c.agency!);
  // มีช่องของเรา (ลงชีต) ไหม: Shopee มีแต่กลุ่มแพลนในเว็บ (In house / Infinite / MCN)
  const hasOurs = !CHANNELS.some((c) => c.platform === platform.trim()) || CHANNELS.some((c) => c.platform === platform.trim() && !c.agency);
  const agency = agencies.includes(owner) ? owner : hasOurs ? null : agencies[0] ?? null;
  // เติมช่วงต่อกัน เช่น 09:30 ถึง 23:30 ช่วงละ 2 ชม. = 7 ช่วง
  const [span, setSpan] = useState({ start: "09:30", end: "23:30", hours: "2" });

  const dates = days.filter((d) => d >= from && d <= to && weekdays.has(parseKey(d).getUTCDay()));
  const valid = times.filter((t) => t.start && t.end && t.start !== t.end);
  const total = dates.length * valid.length;

  function setTime(i: number, field: "start" | "end", value: string) {
    setTimes(times.map((t, j) => (j === i ? { ...t, [field]: value } : t)));
  }
  function addTime() {
    const lastT = times[times.length - 1];
    if (!lastT) { setTimes([{ start: "09:30", end: "11:30" }]); return; }
    const len = lenOf(lastT) || 120;
    setTimes([...times, { start: lastT.end, end: fmtMin(toMin(lastT.end) + len) }]);
  }
  function fillSpan() {
    const step = Math.round(Number(span.hours) * 60);
    if (!(step >= 15) || !span.start || !span.end) return;
    const totalLen = (toMin(span.end) - toMin(span.start) + 1440) % 1440 || 1440;
    const out: { start: string; end: string }[] = [];
    for (let m = 0; m + step <= totalLen && out.length < 24; m += step) {
      out.push({ start: fmtMin(toMin(span.start) + m), end: fmtMin(toMin(span.start) + m + step) });
    }
    if (out.length) setTimes(out);
  }

  return (
    <Card data-tour="plan-pattern" className="my-3 shadow-card">
      <CardContent className="space-y-4 text-sm">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <strong className="flex items-center gap-1.5 text-base"><WandSparklesIcon className="size-4 text-primary" />เติมทั้งเดือน</strong>
          <Button variant="outline" onClick={onCopyPrev}><CopyIcon />คัดลอกรูปแบบจาก {monthLabel(monthKey(-1, month))}</Button>
        </div>

        {/* grid-cols-1 + min-w-0: คอลัมน์ grid ไม่ขยายตามความกว้างเนื้อหา (เดิมล้นขวาบนจอ 375px) */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="min-w-0 space-y-4">
            <div>
              <Label htmlFor={ids.platform} className="mb-1.5 font-semibold">แพลตฟอร์ม</Label>
              <Input
                id={ids.platform}
                list="plan-platforms"
                value={platformLabel(platform)}
                onChange={(e) => setPlatform(platformRaw(e.target.value))}
                placeholder="เช่น Shopee, TikTok"
              />
              {platforms.length > 1 ? (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {platforms.slice(0, 6).map((p) => (
                    <Button key={p} size="xs" variant={p === platform ? "selected" : "outline"} onClick={() => setPlatform(p)}>{platformLabel(p)}</Button>
                  ))}
                </div>
              ) : null}
              {agencies.length ? (
                <ToggleGroup
                  type="single"
                  variant="outline"
                  size="sm"
                  spacing={0}
                  value={agency ?? OURS}
                  onValueChange={(v) => { if (v) setOwner(v); }}
                  aria-label="ผู้ไลฟ์"
                  className="mt-2"
                >
                  {hasOurs ? <ToggleGroupItem value={OURS} className="text-xs font-semibold">ไลฟ์โดยเรา</ToggleGroupItem> : null}
                  {agencies.map((a) => <ToggleGroupItem key={a} value={a} className="text-xs font-semibold">{ownerLabel(a)}</ToggleGroupItem>)}
                </ToggleGroup>
              ) : null}
            </div>
            <div>
              <span className="mb-1.5 block font-semibold">วันที่</span>
              {/* มือถือ: วางเรียงลงมา ไม่งั้นวันที่ถูกตัดเหลือ "จันทร์ 19 ..." */}
              <div className="grid min-w-0 grid-cols-1 gap-1.5 sm:flex sm:items-center sm:gap-2">
                <DatePicker value={from} min={first} onChange={(v) => { if (v) { setFrom(v < first ? first : v > last ? last : v); if (v > to) setTo(v > last ? last : v); } }} aria-label="ตั้งแต่วันที่" className="flex-1" />
                <span className="text-muted-foreground">ถึง</span>
                <DatePicker value={to} min={from} onChange={(v) => { if (v) setTo(v > last ? last : v); }} aria-label="ถึงวันที่" className="flex-1" />
              </div>
              <ToggleGroup
                type="multiple"
                variant="outline"
                size="sm"
                value={[...weekdays].map(String)}
                onValueChange={(v) => setWeekdays(new Set(v.map(Number)))}
                aria-label="เฉพาะวัน"
                className="mt-2 flex-wrap"
              >
                {WEEKDAYS.map((w, i) => (
                  <ToggleGroupItem key={w} value={String(i)} className="min-w-10 rounded-full! text-xs font-semibold">{w}</ToggleGroupItem>
                ))}
              </ToggleGroup>
              <p className="mt-1 text-xs text-muted-foreground">{dates.length} วัน</p>
            </div>
            <div>
              <Label htmlFor={ids.campaign} className="mb-1.5 font-semibold">Campaign (ไม่บังคับ)</Label>
              <Input id={ids.campaign} list="plan-campaigns" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="เช่น Pay Day" />
              {campaigns.length ? (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {campaigns.slice(0, 6).map((c) => (
                    <Button key={c} size="xs" variant={c === campaign ? "selected" : "outline"} onClick={() => setCampaign(c === campaign ? "" : c)}>{c}</Button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="min-w-0">
            <span className="mb-1.5 block font-semibold">ช่วงเวลา ({valid.length})</span>
            <div className="space-y-2">
              {times.map((t, i) => (
                <div key={i} className="flex items-center gap-2">
                  <TimePicker value={t.start} onChange={(v) => setTime(i, "start", v)} aria-label={`เวลาเริ่ม ช่วงที่ ${i + 1}`} className="flex-1" />
                  <span className="text-muted-foreground">–</span>
                  <TimePicker value={t.end} onChange={(v) => setTime(i, "end", v)} aria-label={`เวลาจบ ช่วงที่ ${i + 1}`} className="flex-1" />
                  <IconButton label="ลบช่วงเวลานี้" variant="ghost" className="text-muted-foreground" onClick={() => setTimes(times.filter((_, j) => j !== i))}>
                    <XIcon />
                  </IconButton>
                </div>
              ))}
            </div>
            <Button variant="link" onClick={addTime} className="mt-1 h-auto px-0 font-semibold"><PlusIcon />เพิ่มช่วงเวลา (ต่อจากช่วงสุดท้าย)</Button>
            <div className="mt-2 rounded-lg border border-dashed p-2">
              <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">หรือแบ่งช่วงต่อกันอัตโนมัติ</span>
              <div className="flex flex-wrap items-center gap-2">
                <TimePicker value={span.start} onChange={(v) => setSpan({ ...span, start: v })} aria-label="แบ่งช่วง: ตั้งแต่" className="w-28" />
                <span className="text-muted-foreground">ถึง</span>
                <TimePicker value={span.end} onChange={(v) => setSpan({ ...span, end: v })} aria-label="แบ่งช่วง: ถึง" className="w-28" />
                <span className="text-muted-foreground">ช่วงละ</span>
                <Input inputMode="decimal" value={span.hours} onChange={(e) => setSpan({ ...span, hours: e.target.value })} aria-label="ช่วงละกี่ชั่วโมง" className="w-14" />
                <span className="text-muted-foreground">ชม.</span>
                <Button variant="outline" size="sm" onClick={fillSpan}>แบ่ง</Button>
              </div>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">เวลาจบก่อนเวลาเริ่ม = ข้ามเที่ยงคืน เช่น 23:30–01:30</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-3">
          <span className="mr-auto text-xs text-muted-foreground">
            {total ? `${dates.length} วัน × ${valid.length} ช่วง = ${total} slot (slot ที่มีอยู่แล้วจะถูกข้าม)` : "เลือกวันและช่วงเวลา"}
          </span>
          <Button
            disabled={!platform.trim() || !total}
            onClick={() => onAdd(dates.flatMap((d) => valid.map((t) => ({
              date: d, platform: platform.trim(), start: t.start, end: t.end, campaign: campaign.trim(), agency,
            }))))}
          >
            <PlusIcon />เพิ่มลงร่าง
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

// ---------- สรุปชั่วโมงตามช่วงวัน ----------

/** ช่วงละ 7 วันของเดือน: 1–7 / 8–14 / 15–21 / 22–28 / 29–สิ้นเดือน */
function weekBlocks(month: string) {
  const days = daysOf(month);
  const out: { from: string; to: string }[] = [];
  for (let i = 0; i < days.length; i += 7) out.push({ from: days[i], to: days[Math.min(i + 6, days.length - 1)] });
  return out;
}

/**
 * สรุปชั่วโมงของช่วงวันที่เลือก (ทุกช่องรวมกัน + แยกช่อง) รวมทั้งที่ลงชีตแล้วและร่างที่ยังไม่บันทึก
 *   ค่าเริ่มต้น = ช่วง 7 วันที่มีวันนี้ (เช่น วันที่ 9 = 8–14) ถ้าไม่ใช่เดือนนี้ = 1–7
 */
function RangeSummary({ month, items, tagIndex }: { month: string; items: Item[]; tagIndex: (p: string) => number }) {
  const blocks = weekBlocks(month);
  const [range, setRange] = useState(() => {
    const today = todayKey();
    return blocks.find((b) => today >= b.from && today <= b.to) ?? blocks[0];
  });
  const whole = { from: blocks[0].from, to: blocks[blocks.length - 1].to };
  const inRange = items.filter((x) => !x.deleting && !x.existing?.mc?.cancelled && x.date >= range.from && x.date <= range.to);
  const hoursOf = (list: Item[]) => list.reduce((h, x) => h + lenOf(x) / 60, 0);
  const hasMc = (x: Item) => !!(x.existing?.mc?.name || x.assign);

  // แยกช่อง: ของเราแยกตามแพลตฟอร์ม / Agency แยกเป็นอีกแถว (Agency หาคนไลฟ์เอง ไม่นับช่อง Mc)
  const groups = new Map<string, { label: string; platform: string; agency: string | null; list: Item[] }>();
  for (const x of inRange) {
    const k = `${x.platform}|${x.agency ?? ""}`;
    const g = groups.get(k) ?? {
      label: x.agency ? `${platformLabel(x.platform)} › ${ownerLabel(x.agency)}` : platformLabel(x.platform), platform: x.platform, agency: x.agency, list: [],
    };
    g.list.push(x);
    groups.set(k, g);
  }
  const rows = [...groups.values()].sort((a, b) => Number(!!a.agency) - Number(!!b.agency) || a.platform.localeCompare(b.platform));
  const ours = inRange.filter((x) => !x.agency);
  const dayCount = daysOf(month).filter((d) => d >= range.from && d <= range.to).length;
  const total = hoursOf(inRange);
  const sameRange = (r: { from: string; to: string }) => r.from === range.from && r.to === range.to;

  return (
    <Card className="mb-3 shadow-card">
      <CardContent className="space-y-3 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="flex items-center gap-1.5 text-base"><ClockIcon className="size-4 text-primary" />สรุปชั่วโมงตามช่วงวัน</strong>
          <DateRangePicker value={range} onChange={setRange} defaultMonth={month} aria-label="ช่วงวันที่สรุป" className="w-auto min-w-56" />
        </div>
        <div className="flex flex-wrap gap-1.5">
          {blocks.map((b) => (
            <Button key={b.from} size="xs" variant={sameRange(b) ? "selected" : "outline"} className="rounded-full" onClick={() => setRange(b)}>
              {Number(b.from.slice(8))}–{Number(b.to.slice(8))}
            </Button>
          ))}
          <Button size="xs" variant={sameRange(whole) ? "selected" : "outline"} className="rounded-full" onClick={() => setRange(whole)}>ทั้งเดือน</Button>
        </div>

        <div className="grid grid-cols-3 gap-2 text-center">
          {([
            [`${num(Math.round(total * 100) / 100)} ชม.`, `รวมทุกช่อง (${inRange.length} slot)`],
            [dayCount ? `${num(Math.round((total / dayCount) * 10) / 10)} ชม.` : "–", `เฉลี่ยต่อวัน (${dayCount} วัน)`],
            [`${num(hoursOf(ours.filter((x) => !hasMc(x))))} ชม.`, `ของเราที่ยังไม่มี Mc (${ours.filter((x) => !hasMc(x)).length} slot)`],
          ] as const).map(([v, l]) => (
            <div key={l} className="rounded-lg bg-secondary px-2 py-2">
              <span className="block text-lg font-bold text-primary tabular-nums">{v}</span>
              <span className="text-xs text-muted-foreground">{l}</span>
            </div>
          ))}
        </div>

        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b">
                  <th className="py-1.5 pr-2 text-left font-semibold">ช่อง</th>
                  {["slot", "ชม. รวม", "ลงชีตแล้ว", "ร่างใหม่", "มี Mc", "ยังไม่มี Mc"].map((h) => <th key={h} className="py-1.5 pl-2 text-right font-semibold">{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {rows.map((g) => {
                  const saved = g.list.filter((x) => x.existing || x.agencyId), fresh = g.list.filter((x) => !x.existing && !x.agencyId);
                  return (
                    <tr key={g.label} className="border-b last:border-0">
                      <td className="py-1.5 pr-2">
                        {g.agency ? <Badge className="bg-foreground text-[11px] font-semibold text-background">{g.label}</Badge> : <PlatformBadge name={g.platform} index={tagIndex(g.platform)} />}
                      </td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{g.list.length}</td>
                      <td className="py-1.5 pl-2 text-right font-semibold tabular-nums">{num(hoursOf(g.list))}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{num(hoursOf(saved))}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{fresh.length ? <span className="text-primary">+{num(hoursOf(fresh))}</span> : "–"}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">{g.agency ? "–" : num(hoursOf(g.list.filter(hasMc)))}</td>
                      <td className="py-1.5 pl-2 text-right tabular-nums">
                        {g.agency ? "–" : (() => {
                          const h = hoursOf(g.list.filter((x) => !hasMc(x)));
                          return h ? <span className="font-semibold text-warning-foreground">{num(h)}</span> : <span className="text-success">0</span>;
                        })()}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="font-bold">
                  <td className="py-1.5 pr-2">รวม</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{inRange.length}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{num(total)}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{num(hoursOf(inRange.filter((x) => x.existing || x.agencyId)))}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{(() => { const h = hoursOf(inRange.filter((x) => !x.existing && !x.agencyId)); return h ? `+${num(h)}` : "–"; })()}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{num(hoursOf(ours.filter(hasMc)))}</td>
                  <td className="py-1.5 pl-2 text-right tabular-nums">{num(hoursOf(ours.filter((x) => !hasMc(x))))}</td>
                </tr>
              </tfoot>
            </table>
            <p className="mt-1 text-[11px] text-muted-foreground">
              นับทั้ง slot ที่ลงชีตแล้วและร่างที่ยังไม่บันทึก (ไม่นับ slot ที่จะลบ / แคน) · slot หลังเที่ยงคืนนับเป็นวันไลฟ์เดิม · Agency หาคนไลฟ์เอง ไม่นับช่อง Mc
            </p>
          </div>
        ) : <p className="text-muted-foreground">ช่วงนี้ยังไม่มี slot</p>}
      </CardContent>
    </Card>
  );
}

// ---------- Campaign ตามช่วงวัน ----------

function CampaignPanel({ month, mode, items, platforms, ranges, choices, onApply, onRemove }: {
  month: string;
  /** แท็บ Shopee = ใช้กับแพลน Shopee ทุกกลุ่ม (ไม่มีตัวเลือกแพลตฟอร์ม) */
  mode: Mode;
  items: Item[];
  platforms: string[];
  ranges: CampaignRange[];
  /** ชื่อมาตรฐานของเดือนนี้ + ที่ใช้บ่อย */
  choices: string[];
  onApply: (r: CampaignRange) => void;
  onRemove: (r: CampaignRange) => void;
}) {
  const id = useId();
  const days = daysOf(month);
  const [range, setRange] = useState(() => {
    const today = todayKey();
    const from = today >= days[0] && today <= days[days.length - 1] ? today : days[0];
    return { from, to: from };
  });
  const [picked, setPlatform] = useState(ALL);
  const platform = mode === "shopee" ? ALL : picked;
  const [campaign, setCampaign] = useState("");
  const targets = items.filter((x) => x.date >= range.from && x.date <= range.to && (platform === ALL || x.platform === platform));

  return (
    <Card className="my-3 shadow-card">
      <CardContent className="space-y-3 text-sm">
        <strong className="flex items-center gap-1.5 text-base">
          <TagIcon className="size-4 text-primary" />ตั้ง Campaign ตามช่วงวัน{mode === "shopee" ? " · Shopee" : ""}
        </strong>
        <div className="flex flex-wrap items-center gap-2">
          <DateRangePicker value={range} onChange={setRange} defaultMonth={month} aria-label="ช่วงวันของ Campaign" className="w-auto min-w-56" />
          {mode === "shopee" ? null : (
            <Select value={picked} onValueChange={setPlatform}>
              <SelectTrigger aria-label="แพลตฟอร์ม" className="w-auto min-w-36"><SelectValue /></SelectTrigger>
              <SelectContent position="popper">
                <SelectItem value={ALL}>ทุกแพลตฟอร์ม</SelectItem>
                {platforms.map((p) => <SelectItem key={p} value={p}>{platformLabel(p)}</SelectItem>)}
              </SelectContent>
            </Select>
          )}
          <Input
            id={id}
            list="plan-campaigns"
            value={campaign}
            onChange={(e) => setCampaign(e.target.value)}
            placeholder="ชื่อ Campaign เช่น Pay Day (ว่าง = ล้าง)"
            aria-label="ชื่อ Campaign"
            className="w-48 flex-1"
          />
          <Button onClick={() => onApply({ ...range, platform, campaign: campaign.trim() })}>
            ตั้ง Campaign{targets.length ? ` (${targets.length} slot)` : ""}
          </Button>
        </div>
        {/* ชื่อมาตรฐานกดเลือกได้เลย (พิมพ์เองได้ ระบบแปลงเป็นชื่อมาตรฐาน เช่น payday -> Pay Day) */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">เลือกชื่อ:</span>
          {choices.slice(0, 8).map((c) => (
            <Button key={c} size="xs" variant={c === canonicalCampaign(campaign) ? "selected" : "outline"} onClick={() => setCampaign(c === canonicalCampaign(campaign) ? "" : c)}>{c}</Button>
          ))}
        </div>
        {ranges.length ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">ช่วงที่ตั้งไว้:</span>
            {ranges.map((r, i) => (
              <Badge key={i} variant="secondary" className="gap-1 pr-1 text-xs">
                {r.campaign} · {fmtRange(r)}{r.platform !== ALL ? ` · ${platformLabel(r.platform)}` : ""}
                <button type="button" aria-label={`เลิกใช้ช่วง ${r.campaign}`} onClick={() => onRemove(r)} className="rounded-full p-0.5 hover:bg-foreground/10">
                  <XIcon className="size-3" />
                </button>
              </Badge>
            ))}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          {mode === "shopee"
            ? "กดวันแรกแล้วกดวันสุดท้ายในปฏิทิน ใส่ชื่อ Campaign แล้วกดตั้ง — ใช้กับแพลน Shopee ทุกกลุ่ม (In house / Infinite / MCN / Vis) ที่บันทึกแล้วและร่างใหม่ และช่องที่ติ๊กเพิ่มทีหลังในช่วงนี้จะได้ Campaign นี้อัตโนมัติ"
            : "กดวันแรกแล้วกดวันสุดท้ายในปฏิทิน ใส่ชื่อ Campaign แล้วกดตั้ง — ใช้กับ slot ที่มีในชีตแล้วและร่างใหม่ และ slot ที่ติ๊กเพิ่มทีหลังในช่วงนี้จะได้ Campaign นี้อัตโนมัติ"}
        </p>
      </CardContent>
    </Card>
  );
}

// ---------- แก้รายวัน ----------

function DayDialog({ date, items, platforms, tagIndex, readOnly, onAdd, onRemoveNew, onToggleDelete, canRemove, onCampaign, onMove, onClose }: {
  date: string;
  items: Item[];
  platforms: string[];
  tagIndex: (p: string) => number;
  readOnly: boolean; // ดูได้อย่างเดียว: เห็นรายการ + Campaign แต่แก้ / เพิ่ม / ลบไม่ได้
  onAdd: (s: NewSlot) => { added: number; skipped: number; clashed: number; full: number };
  onRemoveNew: (key: string) => void;
  onToggleDelete: (key: string) => void;
  /** slot เดิมนี้เอาออกได้ไหม (ว่าง / มีคนจองแต่มีสิทธิ์เอาคนออก) */
  canRemove: (ex: Existing) => boolean;
  onCampaign: (keys: string[], campaign: string) => void;
  onMove: (n: number) => void;
  onClose: () => void;
}) {
  const toast = useToast();
  const ids = { platform: useId(), campaign: useId(), dayCampaign: useId() };
  const lastItem = items.filter((x) => !x.deleting).at(-1);
  const [platform, setPlatform] = useState(lastItem?.platform ?? platforms[0] ?? "");
  const [start, setStart] = useState(lastItem?.end ?? "09:30");
  const [end, setEnd] = useState(lastItem ? fmtMin(toMin(lastItem.end) + (lenOf(lastItem) || 120)) : "11:30");
  const dayCamp = [...new Set(items.filter((x) => !x.deleting).map((x) => x.campaign))];
  const [campaign, setCampaign] = useState(dayCamp.length === 1 ? dayCamp[0] : "");
  const [allCampaign, setAllCampaign] = useState(dayCamp.length === 1 ? dayCamp[0] : "");
  const editable = items.filter((x) => !x.deleting && (!x.existing || x.existing.mc));
  const groups = [...new Set([...platforms.filter((p) => items.some((x) => x.platform === p)), ...items.map((x) => x.platform)])];

  function add() {
    if (!platform.trim() || !start || !end || start === end) return;
    // กล่องนี้เป็นของแท็บ TikTok (ลงชีต Deal Mc) · Shopee แพลนที่แท็บ Shopee
    if (modeOf(platform) === "shopee") {
      toast("Shopee แพลนที่แท็บ Shopee — กล่องนี้เพิ่มได้เฉพาะช่อง TikTok", "error");
      return;
    }
    const res = onAdd({ date, platform: platform.trim(), start, end, campaign: campaign.trim() });
    if (!res.added) {
      if (res.full) return; // ห้องสตูเต็ม: เด้งกล่องเตือนให้แล้ว
      toast(res.clashed ? "เวลาทับกับ slot อื่นในบัญชีเดียวกัน (เช่น Agency TDH) — ไลฟ์ต่อกันได้ แต่ทับกันไม่ได้" : "มี slot นี้อยู่แล้ว", "error");
      return;
    }
    const len = lenOf({ start, end }) || 120;
    setStart(end);
    setEnd(fmtMin(toMin(end) + len));
  }

  return (
    <AppDialog
      open onClose={onClose} title={fmtDayLong.format(parseKey(date))} className="sm:max-w-xl"
      description={readOnly ? "ดูได้อย่างเดียว" : 'แก้ในร่าง ยังไม่ลงชีตจนกว่าจะกด "บันทึกลงชีต"'}
    >
      <DialogBody className="space-y-4 text-sm">
        {!items.length ? <p className="text-muted-foreground">วันนี้ยังไม่มี slot</p> : groups.map((p) => (
          <section key={p}>
            <PlatformBadge name={p} index={tagIndex(p)} className="mb-1.5" />
            <div className="divide-y rounded-lg border">
              {items.filter((x) => x.platform === p).map((x) => {
                const ex = x.existing;
                const locked = !!ex && !canRemove(ex);
                const booked = !!ex && !canDelete(ex);
                return (
                  <div key={x.key} className={cn("flex flex-wrap items-center gap-2 px-2 py-1.5", x.deleting && "bg-destructive/5", x.overlap && "bg-warning")}>
                    <span className={cn(chipClass(x), "text-sm")}>{x.start}–{x.end}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {!ex ? `ร่างใหม่${x.agency ? ` · ${ownerLabel(x.agency)}` : ""}`
                        : `${mcText(x)} · Admin ${ex.admin?.name || "ว่าง"}${ex.mc?.cancelled ? " · แคน" : ""}${x.deleting ? " · จะลบ" : ""}`}
                    </span>
                    {readOnly ? (
                      x.campaign ? <Badge variant="outline" className="font-medium">{x.campaign}</Badge> : null
                    ) : !x.deleting && (!ex || ex.mc) ? (
                      <Input
                        list="plan-campaigns"
                        value={x.campaign}
                        onChange={(e) => onCampaign([x.key], e.target.value)}
                        placeholder="Campaign"
                        aria-label={`Campaign ${x.start}–${x.end}`}
                        className={cn("h-8 w-36", x.campaignChanged && "border-primary")}
                      />
                    ) : null}
                    {readOnly ? null : !ex ? (
                      <IconButton label="เอาออกจากร่าง" variant="ghost" className="text-muted-foreground" onClick={() => onRemoveNew(x.key)}><XIcon /></IconButton>
                    ) : x.deleting ? (
                      <IconButton label="ยกเลิกการลบ" variant="ghost" onClick={() => onToggleDelete(x.key)}><Undo2Icon /></IconButton>
                    ) : (
                      <IconButton
                        label={locked ? "มีคนจองแล้ว ลบไม่ได้ (วันที่ผ่านไปแล้ว หรือไม่มีสิทธิ์จัดการคนฝั่งนี้)"
                          : booked ? "ลบ slot นี้ + เอาคนที่จองออก (ตอนบันทึก)" : "ลบ slot นี้ (ตอนบันทึก)"}
                        variant="ghost"
                        disabled={locked}
                        className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        onClick={() => onToggleDelete(x.key)}
                      >
                        <Trash2Icon />
                      </IconButton>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        ))}

        {readOnly ? null : editable.length > 1 ? (
          <div className="flex items-center gap-2">
            <Input id={ids.dayCampaign} list="plan-campaigns" value={allCampaign} onChange={(e) => setAllCampaign(e.target.value)} placeholder="Campaign ทั้งวัน" aria-label="Campaign ทั้งวัน" />
            <Button variant="outline" className="shrink-0" onClick={() => onCampaign(editable.map((x) => x.key), allCampaign.trim())}>
              ใช้กับทั้งวัน ({editable.length})
            </Button>
          </div>
        ) : null}

        <div className={readOnly ? "hidden" : "rounded-lg border border-dashed p-3"}>
          <span className="mb-2 block font-semibold">เพิ่ม slot</span>
          <div className="grid gap-2 sm:grid-cols-2">
            <Input
              id={ids.platform}
              list="plan-platforms"
              value={platformLabel(platform)}
              onChange={(e) => setPlatform(platformRaw(e.target.value))}
              placeholder="แพลตฟอร์ม"
              aria-label="แพลตฟอร์ม"
            />
            <Input id={ids.campaign} list="plan-campaigns" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="Campaign (ไม่บังคับ)" aria-label="Campaign" />
            <div className="flex items-center gap-2 sm:col-span-2">
              <TimePicker value={start} onChange={setStart} aria-label="เวลาเริ่ม" className="flex-1" />
              <span className="text-muted-foreground">–</span>
              <TimePicker value={end} onChange={setEnd} aria-label="เวลาจบ" className="flex-1" />
              <Button disabled={!platform.trim() || !start || !end || start === end} onClick={add}><PlusIcon />เพิ่ม</Button>
            </div>
          </div>
        </div>
      </DialogBody>
      <DialogActions>
        <IconButton label="วันก่อนหน้า" variant="outline" className="mr-auto" onClick={() => onMove(-1)}><ChevronLeftIcon /></IconButton>
        <IconButton label="วันถัดไป" variant="outline" onClick={() => onMove(1)}><ChevronRightIcon /></IconButton>
        <Button size="lg" onClick={onClose}>เสร็จ</Button>
      </DialogActions>
    </AppDialog>
  );
}
