"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { AlertTriangleIcon, CalendarIcon, ChevronDownIcon, Trash2Icon, UploadIcon } from "lucide-react";
import { th } from "react-day-picker/locale";
import { fmtMetric, readXlsx } from "@/lib/live-stats";
import {
  alignByClock, colAt, compareDay, dayMinute, groupBySlot, parseTrend, sameTimeLive, slotOf, trendCol, trendEnd, trendOrder, trendSpans,
  type CompareKind, type TrendCol, type TrendKind, type TrendRow, type TrendSlot,
} from "@/lib/live-trend";
import { platformLabel, slotPlatformOf } from "@/lib/platform";
import type { TrendAccess } from "@/lib/trend-access";
import type { ExportBook, Cell, NumFmt } from "@/lib/export";
import { useLocal, writeLocal } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { BarChart, ChangeText, Legend, TipRow } from "@/components/LiveCharts";
import { ExportMenu } from "@/components/ExportMenu";
import { StatStrip } from "@/components/kpi";
import { STICKY_CELL, STICKY_HEAD } from "@/components/SortHead";
import { IconButton, LoadError, LoadingBlock, StateBox, api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Calendar, CalendarDayButton } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// Analytics > เจาะไลฟ์: ข้อมูลราย 30 นาทีของไลฟ์ TikTok (ไฟล์ ..._trend_stats.xlsx) — ผู้ใช้ขอ 2026-12-09 (ช่องหลัก GLORY VITAL) · 2026-12-14 ทุกช่อง TikTok (ต้องใช้ GMV ของ Mc ช่องรองด้วย)
//   กราฟราย 30 นาที + แถบคิว Mc ใต้กราฟ · สรุปตามคิว (ยอดนี้ใช้เป็น GMV ของ Mc ในคิวนั้น ไม่ต้องกรอก) · รวมต่อคน · ตารางทุกคอลัมน์ในไฟล์ · ส่งออก Excel

/** exported = มีไลฟ์นี้ในไฟล์ Export แล้ว (ยังไม่มี = ความยาว / GMV จากข้อมูลรายช่วง) */
type Life = { accountId: string; startedAt: string; accountName: string; durationSec: number | null; gmv: number | null; updatedAt?: string; exported: boolean };
/** ไลฟ์ในไฟล์ Export ที่ยังไม่มีไฟล์ราย 30 นาที (ผู้ใช้ขอ 2026-12-21: เตือน "ขาดไฟล์" ในปฏิทิน) */
type Missing = { accountId: string; accountName: string; startedAt: string; durationSec: number; gmv: number };
type Detail = {
  trend: { accountId: string; startedAt: string; roomId: string; columns: string[]; rows: TrendRow[]; sourceFile: string; uploadedBy: string; updatedAt: string };
  session: { accountName: string; durationSec: number; gmv: number; orders: number; views: number | null } | null;
  slots: TrendSlot[];
};

const PICK_KEY = "glory_live_trend_pick";
// ตัวกรองช่อง (ผู้ใช้ขอ 2026-12-14: เจาะไลฟ์มีทุกช่อง TikTok แล้ว dropdown รวมทุกช่องหายาก → กรองช่อง + ช่วงเวลา)
const CH_KEY = "glory_live_trend_channel";
// vs รายวัน: แบบเทียบ + ไลฟ์ที่เลือกเอง (จำไว้ในเครื่อง)
const CMP_KEY = "glory_live_trend_cmp";
const CMP_PICK_KEY = "glory_live_trend_cmp_pick";
type CmpMode = "none" | CompareKind | "pick";
const CMP_MODES: [CmpMode, string][] = [["none", "ไม่เทียบ"], ["dod", "วันก่อน (DoD)"], ["wow", "สัปดาห์ก่อน (WoW)"], ["mom", "วันเดียวกันเดือนก่อน"], ["pick", "เลือกเอง"]];
const CUR = "var(--viz-cur)";
const PREV = "var(--viz-prev)";
const keyOf = (x: { accountId: string; startedAt: string }) => `${x.accountId}|${x.startedAt}`;
/** ข้อมูลที่โหลดแล้ว: คนอื่นอัปโหลดทับ / ไฟล์ Export เข้ามาทีหลัง = key เปลี่ยน โหลดใหม่เอง (หลายคนช่วยกันอัปโหลด) */
const cacheKey = (l: Life) => `${keyOf(l)}|${l.updatedAt ?? ""}|${l.exported}`;
const detailCache = new Map<string, Detail>();

const bkkDay = new Intl.DateTimeFormat("th-TH-u-ca-gregory", { weekday: "short", day: "numeric", month: "short", year: "2-digit", timeZone: "Asia/Bangkok" });
const bkkTime = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
const bkkDate = new Intl.DateTimeFormat("th-TH-u-ca-gregory", { day: "numeric", month: "short", timeZone: "Asia/Bangkok" });
const bkkIsoDay = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Bangkok" });
const timeOf = (ms: number) => bkkTime.format(new Date(ms));
/** วันที่ (เวลาไทย) ที่ไลฟ์เริ่ม = กลุ่มของตัวกรองวัน */
const dayOf = (iso: string) => bkkIsoDay.format(new Date(iso));
const hoursText = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return m ? `${h} ชม. ${m} นาที` : `${h} ชม.`;
};
/** ชื่อช่องของไลฟ์ (ชื่อปัจจุบันแบบที่ใช้ทั้งเว็บ เช่น GLORY LOVE) · บัญชีที่ไม่รู้จัก = ชื่อบัญชีในไฟล์ */
const channelOf = (l: Pick<Life, "accountId" | "accountName">) => {
  const p = slotPlatformOf("TikTok", l.accountId);
  return p ? platformLabel(p) : l.accountName;
};
/** ลำดับปุ่มช่อง: ช่องหลักก่อน · ช่องอื่นตามชื่อ */
const CHANNEL_ORDER = ["GLORY VITAL", "GLORY LOVE", "Cherry Glory"];
const channelRank = (name: string) => { const i = CHANNEL_ORDER.indexOf(name); return i < 0 ? CHANNEL_ORDER.length : i; };
/** ช่วงเวลาไลฟ์ "09:29–13:29" (ยังไม่รู้ความยาว = เวลาเริ่ม) */
const rangeText = (l: Pick<Life, "startedAt" | "durationSec">) => {
  const start = Date.parse(l.startedAt);
  return l.durationSec ? `${timeOf(start)}–${timeOf(start + l.durationSec * 1000)}` : timeOf(start);
};
const lifeLabel = (l: Pick<Life, "startedAt" | "accountId" | "accountName" | "durationSec">) =>
  `${bkkDay.format(new Date(l.startedAt))} ${rangeText(l)} · ${channelOf(l)}${l.durationSec ? ` · ${hoursText(l.durationSec)}` : ""}`;

/** ตัวเลขตามชนิดคอลัมน์ (อัตราในไฟล์เป็นทศนิยม 0.12 = 12%) */
function fmt(kind: TrendKind, v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "–";
  if (kind === "rate") return `${(v * 100).toFixed(Math.abs(v) < 0.01 ? 2 : 1)}%`;
  return fmtMetric(kind === "money" ? "baht" : "int", v);
}
const axisOf = (kind: TrendKind) => (v: number) => (kind === "rate" ? `${Math.round(v * 100)}%` : fmtMetric(kind === "money" ? "baht" : "int", v, true));
const xlsxFmt = (kind: TrendKind): NumFmt => (kind === "money" ? "money" : kind === "rate" ? "pct" : "int");
/** ชื่อคิวแบบสั้น: Mc · Admin (ผู้ใช้ขอ 2026-12-09: แนบชื่อ Admin ที่อยู่กับ Mc) */
const whoShort = (s: TrendSlot | null) => (s ? `${s.mc.replace(/^(Mc|Agency) /, "")}${s.admin ? ` · ${s.admin}` : ""}` : "ไม่มีคิว");
const whoLong = (s: TrendSlot | null) => (s ? `${s.mc}${s.admin ? ` · ${s.admin}` : ""}` : "ไม่มีคิวในเว็บ");

// ปฏิทินเลือกวัน (ผู้ใช้ขอ 2026-12-09 แทน dropdown): กดได้เฉพาะวันที่มีข้อมูล · ใต้เลขวัน = จำนวนไลฟ์
//   วันที่มีไลฟ์ในไฟล์ Export แต่ยังไม่มีไฟล์ราย 30 นาที = สีส้ม "ขาด N" กดดูได้ว่าไลฟ์ไหน (ผู้ใช้ขอ 2026-12-21)
const pad2 = (n: number) => String(n).padStart(2, "0");
const keyToDate = (k: string) => { const [y, m, d] = k.split("-").map(Number); return new Date(y, m - 1, d); };
const dateToKey = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
type DayInfo = { files: Map<string, number>; miss: Map<string, number> };
const NO_MISS = new Map<string, number>();
const DayCounts = createContext<DayInfo>({ files: new Map(), miss: NO_MISS });
/** สีเตือนขาดไฟล์ (วันในปฏิทิน / ปุ่มช่วงเวลา / แถบบนสุด) */
const WARN = "border-warning-border bg-warning text-warning-foreground";

function TrendDayButton({ children, className, ...props }: ComponentProps<typeof CalendarDayButton>) {
  const { files, miss } = useContext(DayCounts);
  const k = dateToKey(props.day.date);
  const n = files.get(k), m = miss.get(k);
  return (
    <CalendarDayButton
      {...props} title={m ? `ขาดไฟล์ ${m} ไลฟ์${n ? ` · มีไฟล์แล้ว ${n} ไลฟ์` : ""}` : undefined}
      className={cn(className, m && !props.modifiers.selected && `border ${WARN} hover:bg-warning hover:text-warning-foreground hover:brightness-95`)}
    >
      {children}
      {m ? <span className="text-[10px] font-semibold">ขาด {m}</span> : n ? <span className="text-[10px]">{n} ไลฟ์</span> : null}
    </CalendarDayButton>
  );
}

function DayPick({ counts, miss = NO_MISS, value, onPick, label = "วันที่" }: {
  counts: Map<string, number>; miss?: Map<string, number>; value: string; onPick: (day: string) => void; label?: string;
}) {
  const [open, setOpen] = useState(false);
  const keys = [...new Set([...counts.keys(), ...miss.keys()])].sort();
  const n = counts.get(value) ?? 0, m = miss.get(value) ?? 0;
  const text = !value ? "เลือกวัน" : `${bkkDay.format(keyToDate(value))} · ${n || !m ? `${n} ไลฟ์` : ""}${n && m ? " · " : ""}${m ? `ขาด ${m}` : ""}`;
  const info = useMemo(() => ({ files: counts, miss }), [counts, miss]);
  return (
    <DayCounts.Provider value={info}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button variant="outline" aria-label={`${label}: ${text}`} className="w-full min-w-0 justify-between rounded-full bg-card font-normal sm:w-auto sm:min-w-60">
            <span className="flex min-w-0 items-center gap-2">
              <CalendarIcon className="text-muted-foreground" /><span className="truncate">{text}</span>
              {miss.size ? <span className="size-2 shrink-0 rounded-full bg-warning-foreground" title="มีวันที่ขาดไฟล์" aria-hidden /> : null}
            </span>
            <ChevronDownIcon className="text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto overflow-hidden p-0">
          <Calendar
            mode="single" required locale={th} className="[--cell-size:--spacing(10)]"
            selected={value ? keyToDate(value) : undefined} defaultMonth={value ? keyToDate(value) : undefined}
            startMonth={keys.length ? keyToDate(keys[0]) : undefined} endMonth={keys.length ? keyToDate(keys.at(-1)!) : undefined}
            disabled={(d) => !counts.has(dateToKey(d)) && !miss.has(dateToKey(d))}
            components={{ DayButton: TrendDayButton }}
            onSelect={(d) => { onPick(dateToKey(d)); setOpen(false); }}
          />
          <p className="max-w-80 border-t px-3 py-2 text-xs text-muted-foreground">
            {miss.size ? <><span className={cn("rounded border px-1 font-semibold", WARN)}>ขาด N</span> = มีไลฟ์ในไฟล์ Export แต่ยังไม่อัปโหลดไฟล์ trend_stats · </> : null}
            กดได้เฉพาะวันที่มีไฟล์{miss.size ? " / ขาดไฟล์" : "แล้ว"} · ใต้วันที่ = จำนวนไลฟ์
          </p>
        </PopoverContent>
      </Popover>
    </DayCounts.Provider>
  );
}

/** หัวข้อตัวกรองเล็ก ๆ หน้ากลุ่มปุ่ม */
const FilterLabel = ({ children }: { children: ReactNode }) => <span className="text-sm font-semibold text-muted-foreground">{children}</span>;

/** ปุ่มตัวกรองแบบเม็ดยา (เลือกได้ทีละอัน) แบบเดียวกับปุ่ม "เทียบกับ" */
function Pill({ on, warn = false, onClick, children }: { on: boolean; warn?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Button
      size="sm" variant="outline" aria-pressed={on} onClick={onClick}
      className={cn(
        "rounded-full", warn && !on && `${WARN} hover:bg-warning hover:text-warning-foreground hover:brightness-95`,
        on && "border-transparent bg-tint text-tint-foreground hover:bg-tint hover:text-tint-foreground",
      )}
    >
      {children}
    </Button>
  );
}

export function LiveTrend({ access }: { access: TrendAccess }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [lives, setLives] = useState<Life[] | null>(null);
  const [missing, setMissing] = useState<Missing[]>([]);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const saved = useLocal(PICK_KEY);

  useEffect(() => {
    let alive = true;
    api<{ lives: Life[]; missing?: Missing[] }>("/api/live-stats/trend")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setLives(res.lives); setMissing(res.missing ?? []); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [attempt]);

  // ตัวกรอง ช่อง → วัน → ช่วงเวลา (ผู้ใช้ขอ 2026-12-09 วัน → ไลฟ์ · 2026-12-14 แยกช่อง) · ใหม่สุดก่อน · ไลฟ์ข้ามเที่ยงคืนนับวันที่เริ่ม
  const sorted = useMemo(() => [...(lives ?? [])].sort((x, y) => Date.parse(y.startedAt) - Date.parse(x.startedAt)), [lives]);
  // n = ไลฟ์ที่มีไฟล์ · miss = ไลฟ์ที่ขาดไฟล์ (ช่องที่ยังไม่มีไฟล์เลยแต่ขาดไฟล์ก็ขึ้นปุ่มด้วย)
  const channels = useMemo(() => {
    const m = new Map<string, { n: number; miss: number }>();
    const add = (name: string, k: "n" | "miss") => { const c = m.get(name) ?? { n: 0, miss: 0 }; c[k]++; m.set(name, c); };
    for (const l of sorted) add(channelOf(l), "n");
    for (const x of missing) add(channelOf(x), "miss");
    return [...m.entries()].map(([name, c]) => ({ name, ...c })).sort((a, b) => channelRank(a.name) - channelRank(b.name) || a.name.localeCompare(b.name));
  }, [sorted, missing]);
  const savedCh = useLocal(CH_KEY);
  const savedLife = sorted.find((l) => keyOf(l) === saved);
  const savedMiss = missing.find((x) => keyOf(x) === saved);
  const channel = channels.find((c) => c.name === savedCh)?.name
    ?? (savedLife ? channelOf(savedLife) : savedMiss ? channelOf(savedMiss) : channels[0]?.name ?? "");
  const mine = useMemo(() => sorted.filter((l) => channelOf(l) === channel), [sorted, channel]);
  /** ไลฟ์ที่ขาดไฟล์ของช่องนี้ (เก่า → ใหม่) */
  const mineMiss = useMemo(() => missing.filter((x) => channelOf(x) === channel).sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)), [missing, channel]);
  // เลือกไลฟ์ที่ขาดไฟล์ = ไม่มีกราฟ แสดงกล่อง "ยังไม่มีไฟล์" แทน
  const pickMiss = mineMiss.find((x) => keyOf(x) === saved) ?? null;
  const pick = pickMiss ? null : mine.find((l) => keyOf(l) === saved) ?? mine[0] ?? null;
  const days = useMemo(() => {
    const m = new Map<string, Life[]>();
    for (const l of mine) m.set(dayOf(l.startedAt), [...(m.get(dayOf(l.startedAt)) ?? []), l]);
    return [...m.entries()].map(([day, list]) => ({ day, list: list.reverse() }));
  }, [mine]);
  const dayCounts = useMemo(() => new Map(days.map((x) => [x.day, x.list.length])), [days]);
  const missDays = useMemo(() => {
    const m = new Map<string, Missing[]>();
    for (const x of mineMiss) m.set(dayOf(x.startedAt), [...(m.get(dayOf(x.startedAt)) ?? []), x]);
    return m;
  }, [mineMiss]);
  const missCounts = useMemo(() => new Map([...missDays].map(([day, list]) => [day, list.length])), [missDays]);
  const pickDay = pickMiss ? dayOf(pickMiss.startedAt) : pick ? dayOf(pick.startedAt) : "";
  const sessions = days.find((x) => x.day === pickDay)?.list ?? [];
  // ปุ่มช่วงเวลาของวันนั้น: ไลฟ์ที่มีไฟล์ + ไลฟ์ที่ขาดไฟล์ (สีส้ม) เรียงตามเวลา
  type TimePill = { key: string; at: number } & ({ kind: "file"; life: Life } | { kind: "miss"; miss: Missing });
  const timePills: TimePill[] = [
    ...sessions.map((l): TimePill => ({ kind: "file", key: keyOf(l), at: Date.parse(l.startedAt), life: l })),
    ...(missDays.get(pickDay) ?? []).map((x): TimePill => ({ kind: "miss", key: keyOf(x), at: Date.parse(x.startedAt), miss: x })),
  ].sort((a, b) => a.at - b.at);

  /** เปลี่ยนช่อง: วันเดิมถ้าช่องนั้นมีไลฟ์ (ไลฟ์แรกของวัน) ไม่มี = ไลฟ์ล่าสุดของช่องนั้น · ยังไม่มีไฟล์เลย = ไลฟ์ที่ขาดไฟล์ */
  function pickChannel(name: string) {
    const list = sorted.filter((l) => channelOf(l) === name);
    const sameDay = list.filter((l) => dayOf(l.startedAt) === pickDay);
    const miss = missing.filter((x) => channelOf(x) === name);
    const next = sameDay.at(-1) ?? miss.find((x) => dayOf(x.startedAt) === pickDay) ?? list[0] ?? miss[0];
    writeLocal(CH_KEY, name);
    if (next) writeLocal(PICK_KEY, keyOf(next));
  }

  // vs รายวัน (ผู้ใช้ขอ 2026-12-09 เหมือนเทียบวันของ Analytics) · ค่าเริ่ม = วันก่อน · เทียบช่วงเวลาเดียวกันของวัน
  const savedMode = useLocal(CMP_KEY) as CmpMode | null;
  const cmpMode: CmpMode = savedMode && CMP_MODES.some(([id]) => id === savedMode) ? savedMode : "dod";
  const cmpSaved = useLocal(CMP_PICK_KEY);
  // เทียบกับไลฟ์ช่องเดียวกันเท่านั้น
  const presetOf = (k: CompareKind) => (pick ? sameTimeLive(mine, pick, compareDay(pickDay, k)) : null);
  const cmpLife = !pick || cmpMode === "none" ? null
    : cmpMode === "pick" ? mine.find((l) => keyOf(l) === cmpSaved && l !== pick) ?? null
      : presetOf(cmpMode);
  const cmpDay = cmpLife ? dayOf(cmpLife.startedAt) : "";
  const cmpSessions = (days.find((x) => x.day === cmpDay)?.list ?? []).filter((l) => l !== pick);
  // ชื่อสั้นในกราฟ / ตาราง: วันที่ · วันเดียวกัน (คนละไลฟ์) = ใส่เวลาเริ่มด้วย
  const shortName = (l: Life, other: Life | null) =>
    `${bkkDate.format(new Date(l.startedAt))}${other && dayOf(other.startedAt) === dayOf(l.startedAt) ? ` ${timeOf(Date.parse(l.startedAt))}` : ""}`;

  async function upload(list: FileList | null) {
    const files = Array.from(list ?? []);
    if (!files.length) return;
    setBusy(true);
    let last: Life | null = null, done = 0;
    for (const f of files) {
      try {
        const parsed = parseTrend(f.name, readXlsx(new Uint8Array(await f.arrayBuffer())));
        if ("error" in parsed) { toast(`${f.name}: ${parsed.error}`, "error"); continue; }
        const res = await api<{ live: Life; replaced: boolean; rows: number; gmvSlots?: number }>("/api/live-stats/trend", { fileName: f.name, ...parsed });
        if (!res.ok) { toast(`${f.name}: ${res.message}`, "error"); continue; }
        done++;
        last = res.live;
        toast(`บันทึก ${res.rows} ช่วงแล้ว → ไลฟ์ ${lifeLabel(res.live)}${res.replaced ? " (แทนที่ของเดิม)" : ""}${res.gmvSlots ? ` · GMV ของ Mc ขึ้นให้แล้ว ${res.gmvSlots} คิว` : ""}`);
      } catch (err) {
        toast(`${f.name}: ${(err as Error).message}`, "error");
      }
    }
    setBusy(false);
    if (fileRef.current) fileRef.current.value = "";
    // ไปที่ไลฟ์ล่าสุดที่อัปโหลด (เปลี่ยนช่องตามด้วย)
    if (last) { writeLocal(CH_KEY, channelOf(last)); writeLocal(PICK_KEY, keyOf(last)); }
    if (done) setAttempt((n) => n + 1);
  }

  async function remove() {
    if (!pick) return;
    const yes = await confirm({
      title: "ลบข้อมูลราย 30 นาทีของไลฟ์นี้?", destructive: true, confirmText: "ลบ",
      description: `${lifeLabel(pick)} — ลบเฉพาะข้อมูลรายช่วง ยอดไลฟ์ในไฟล์ Export ยังอยู่ · GMV ของ Mc ที่ดึงจากไฟล์นี้จะหายไปด้วย (คิวที่เคยกรอกไว้กลับไปใช้ยอดที่กรอก) · อัปโหลดไฟล์ใหม่ได้ทุกเมื่อ`,
    });
    if (!yes) return;
    const res = await api<{ deleted: number }>("/api/live-stats/trend", { account: pick.accountId, started: pick.startedAt }, "DELETE");
    if (!res.ok) { toast(res.message ?? "ลบไม่สำเร็จ", "error"); return; }
    toast("ลบแล้ว");
    setAttempt((n) => n + 1);
  }

  const uploadButton = !access.upload ? null : (
    <>
      <input
        ref={fileRef} type="file" multiple className="hidden" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => upload(e.target.files)}
      />
      <Button data-tour="trend-upload" variant="outline" className="rounded-full" disabled={busy} onClick={() => fileRef.current?.click()}>
        <UploadIcon />{busy ? "กำลังอัปโหลด…" : "อัปโหลดไฟล์ trend_stats"}
      </Button>
    </>
  );

  if (error) return <LoadError title="โหลดข้อมูลราย 30 นาทีไม่สำเร็จ" message={error} onRetry={() => setAttempt((n) => n + 1)} />;
  if (!lives) return <LoadingBlock />;
  if (!lives.length && !missing.length) {
    return (
      <StateBox title="ยังไม่มีข้อมูลราย 30 นาที" action={uploadButton}>
        ดาวน์โหลดไฟล์ข้อมูลรายช่วงของไลฟ์จาก TikTok (ชื่อไฟล์ลงท้าย _trend_stats.xlsx) แล้วอัปโหลดที่นี่ เลือกได้หลายไฟล์
        · อย่าเปลี่ยนชื่อไฟล์ ระบบรู้ว่าเป็นไลฟ์ไหนจากชื่อไฟล์
      </StateBox>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <FilterLabel>ช่อง</FilterLabel>
        <div role="group" aria-label="ช่อง" data-tour="trend-channel" className="flex flex-wrap gap-1.5">
          {channels.map((c) => (
            <Pill key={c.name} on={c.name === channel} onClick={() => pickChannel(c.name)}>
              {c.name}<span className="font-normal text-muted-foreground tabular-nums">{c.n}</span>
              {c.miss ? <span className={cn("rounded-full border px-1.5 text-[11px] font-semibold tabular-nums", WARN)}>ขาด {c.miss}</span> : null}
            </Pill>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2">
          {uploadButton}
          {!access.remove || !pick ? null : <IconButton label="ลบข้อมูลราย 30 นาทีของไลฟ์นี้" onClick={remove}><Trash2Icon /></IconButton>}
        </div>
      </div>
      {/* ขาดไฟล์ของช่องนี้ (ปฏิทินอยู่ในป๊อปอัป ต้องเห็นได้โดยไม่ต้องเปิด) · กดไปดูไลฟ์นั้น */}
      {mineMiss.length ? (
        <div role="status" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border px-3 py-2 text-sm", WARN)}>
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <AlertTriangleIcon className="size-4" aria-hidden />{channel} ขาดไฟล์ {mineMiss.length} ไลฟ์
          </span>
          {mineMiss.slice(-6).map((x) => (
            <button
              key={keyOf(x)} type="button" onClick={() => writeLocal(PICK_KEY, keyOf(x))}
              className="rounded tabular-nums underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-ring"
            >
              {bkkDate.format(new Date(x.startedAt))} {rangeText(x)}
            </button>
          ))}
          {mineMiss.length > 6 ? <span>และอีก {mineMiss.length - 6} ไลฟ์ (ดูในปฏิทิน)</span> : null}
        </div>
      ) : null}
      <div data-tour="trend-day" className="flex flex-wrap items-center gap-2">
        <DayPick
          counts={dayCounts} miss={missCounts} value={pickDay}
          onPick={(v) => {
            const first = days.find((x) => x.day === v)?.list[0] ?? missDays.get(v)?.[0];
            if (first) writeLocal(PICK_KEY, keyOf(first));
          }}
        />
        <FilterLabel>ช่วงเวลา</FilterLabel>
        <div role="group" aria-label="ช่วงเวลา" className="flex flex-wrap gap-1.5">
          {timePills.map((p) => p.kind === "file" ? (
            <Pill key={p.key} on={p.life === pick} onClick={() => writeLocal(PICK_KEY, p.key)}>
              <span className="tabular-nums">{rangeText(p.life)}</span>
              {p.life.gmv !== null ? <span className="font-normal text-muted-foreground tabular-nums">{fmtMetric("baht", p.life.gmv, true)}</span> : null}
            </Pill>
          ) : (
            <Pill key={p.key} warn on={p.miss === pickMiss} onClick={() => writeLocal(PICK_KEY, p.key)}>
              <AlertTriangleIcon aria-hidden /><span className="tabular-nums">{rangeText(p.miss)}</span>
              <span className="font-normal">ขาดไฟล์</span>
            </Pill>
          ))}
        </div>
      </div>

      {/* vs: ปุ่มลัดแบบเดียวกับเทียบวันของ Analytics + เลือกเองจากปฏิทิน */}
      {pick ? <section className="rounded-2xl border bg-card p-3" aria-label="เทียบกับไลฟ์อื่น" data-tour="trend-compare">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
            <span className="size-2.5 rounded-[3px] bg-viz-prev" aria-hidden />เทียบกับ
          </span>
          {CMP_MODES.map(([id, text]) => {
            const on = cmpMode === id;
            const day = id !== "none" && id !== "pick" && pickDay ? compareDay(pickDay, id) : "";
            return (
              <Button
                key={id} size="sm" variant="outline" aria-pressed={on} onClick={() => writeLocal(CMP_KEY, id)}
                className={cn("rounded-full", on && "border-transparent bg-tint text-tint-foreground hover:bg-tint hover:text-tint-foreground")}
              >
                {text}{day ? <span className="font-normal text-muted-foreground">{bkkDate.format(keyToDate(day))}</span> : null}
              </Button>
            );
          })}
        </div>
        {cmpMode === "pick" ? (
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <DayPick
              label="วันที่เทียบ" counts={dayCounts} value={cmpDay}
              onPick={(v) => { const l = pick ? sameTimeLive(sorted, pick, v) : null; if (l) writeLocal(CMP_PICK_KEY, keyOf(l)); }}
            />
            {cmpSessions.length > 1 ? (
              <Select value={cmpLife ? keyOf(cmpLife) : ""} onValueChange={(v) => writeLocal(CMP_PICK_KEY, v)}>
                <SelectTrigger className="w-full min-w-0 rounded-full bg-card sm:w-auto sm:min-w-72" aria-label="ไลฟ์ที่เทียบ"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {cmpSessions.map((l) => (
                    <SelectItem key={keyOf(l)} value={keyOf(l)}>
                      {rangeText(l)}{l.durationSec ? ` · ${hoursText(l.durationSec)}` : ""}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : null}
          </div>
        ) : null}
        <p className="mt-2 text-xs text-muted-foreground">
          {cmpMode === "none" ? "ดูไลฟ์เดียว ไม่เทียบ"
            : cmpLife ? <>เทียบกับ <span className="font-medium text-foreground">{lifeLabel(cmpLife)}</span> · นับเฉพาะช่วงเวลาเดียวกันของวัน</>
              : cmpMode === "pick" ? "เลือกวันที่จะเทียบในปฏิทิน (กดได้เฉพาะวันที่อัปโหลดไฟล์แล้ว)"
                : "ไม่มีข้อมูลราย 30 นาทีของช่องนี้ในวันนั้น — อัปโหลดไฟล์ของวันนั้น หรือกด \"เลือกเอง\""}
        </p>
      </section> : null}

      {pick ? (
        <TrendView
          key={`${keyOf(pick)}|${attempt}`} life={pick} cmp={cmpLife}
          names={[shortName(pick, cmpLife), cmpLife ? shortName(cmpLife, pick) : ""]}
        />
      ) : pickMiss ? (
        <MissingView key={keyOf(pickMiss)} life={pickMiss} busy={busy} onUpload={access.upload ? () => fileRef.current?.click() : null} />
      ) : null}
    </div>
  );
}

/** ไลฟ์ที่ยังไม่มีไฟล์ราย 30 นาที: ไลฟ์ไหน · ยอดในไฟล์ Export · คิว Mc / Admin (ให้รู้ว่าไลฟ์ของใคร) · ปุ่มอัปโหลด */
function MissingView({ life, busy, onUpload }: { life: Missing; busy: boolean; onUpload: (() => void) | null }) {
  const [state, setState] = useState<{ slots?: TrendSlot[]; error?: string }>({});
  useEffect(() => {
    let alive = true;
    api<{ slots: TrendSlot[] }>(`/api/live-stats/trend?account=${encodeURIComponent(life.accountId)}&started=${encodeURIComponent(life.startedAt)}&slots=1`)
      .then((res) => { if (alive) setState(res.ok ? { slots: res.slots } : { error: res.message }); })
      .catch((err) => { if (alive) setState({ error: (err as Error).message }); });
    return () => { alive = false; };
  }, [life.accountId, life.startedAt]);
  return (
    <section className={cn("space-y-3 rounded-2xl border p-4", WARN)} aria-label="ไลฟ์ที่ยังไม่มีไฟล์">
      <div className="flex items-start gap-2">
        <AlertTriangleIcon className="mt-0.5 size-5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <h3 className="font-semibold">ยังไม่มีไฟล์ราย 30 นาทีของไลฟ์นี้</h3>
          <p className="text-sm">{lifeLabel(life)} · GMV ในไฟล์ Export <span className="font-semibold tabular-nums">{fmtMetric("baht", life.gmv)}</span></p>
        </div>
      </div>
      <div className="text-sm">
        <p className="font-medium">คิวในไลฟ์นี้</p>
        {state.slots ? (
          state.slots.length ? (
            <ul className="mt-1 space-y-0.5">
              {state.slots.map((s) => <li key={`${s.start}|${s.mc}`} className="tabular-nums">{s.label} · {whoLong(s)}</li>)}
            </ul>
          ) : <p className="mt-1">ไม่มีคิวในเว็บ</p>
        ) : state.error ? <p className="mt-1">โหลดคิวไม่สำเร็จ: {state.error}</p> : <p className="mt-1">กำลังโหลด…</p>}
      </div>
      <p className="text-sm">โหลดไฟล์ที่ชื่อลงท้าย _trend_stats.xlsx ของไลฟ์นี้จาก TikTok แล้วอัปโหลด · GMV ของ Mc ในคิวเหล่านี้จะขึ้นเอง ไม่ต้องกรอก</p>
      {onUpload ? (
        <Button variant="outline" className="rounded-full bg-card text-foreground" disabled={busy} onClick={onUpload}>
          <UploadIcon />{busy ? "กำลังอัปโหลด…" : "อัปโหลดไฟล์ trend_stats"}
        </Button>
      ) : null}
    </section>
  );
}

/** ข้อมูลราย 30 นาทีของไลฟ์ (null = ไม่โหลด เช่น ไม่ได้เทียบ) · ผลของไลฟ์ก่อนหน้าไม่ถูกใช้กับไลฟ์ใหม่ (ผูกกับ key) */
function useDetail(life: Life | null) {
  const key = life ? cacheKey(life) : "";
  const account = life?.accountId ?? "", started = life?.startedAt ?? "";
  const [state, setState] = useState<{ key: string; data?: Detail; error?: string }>({ key: "" });
  const [attempt, setAttempt] = useState(0);
  const cached = key ? detailCache.get(key) : undefined;
  useEffect(() => {
    if (!key || cached) return;
    let alive = true;
    api<Detail>(`/api/live-stats/trend?account=${encodeURIComponent(account)}&started=${encodeURIComponent(started)}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        const d = { trend: res.trend, session: res.session, slots: res.slots };
        detailCache.set(key, d);
        if (alive) setState({ key, data: d });
      })
      .catch((err) => { if (alive) setState({ key, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [key, cached, account, started, attempt]);
  const mine = state.key === key ? state : { key };
  return { data: cached ?? mine.data, error: mine.error, retry: () => { setState({ key: "" }); setAttempt((n) => n + 1); } };
}

/** ไลฟ์ที่เทียบ (โหลดแล้ว) + ชื่อสั้นในกราฟ / ตาราง */
type Cmp = { d: Detail; name: string; life: Life };

function TrendView({ life, cmp, names }: { life: Life; cmp: Life | null; names: [string, string] }) {
  const { data, error, retry } = useDetail(life);
  const other = useDetail(cmp);
  if (error) return <LoadError title="โหลดข้อมูลไลฟ์นี้ไม่สำเร็จ" message={error} onRetry={retry} />;
  if (!data) return <LoadingBlock />;
  return (
    <>
      {cmp && other.error ? <LoadError title="โหลดไลฟ์ที่เทียบไม่สำเร็จ" message={other.error} onRetry={other.retry} /> : null}
      <TrendBody
        d={data} accountName={channelOf(life)} mainName={names[0]}
        c={cmp && other.data ? { d: other.data, name: names[1], life: cmp } : null} cmpLoading={!!cmp && !other.data && !other.error}
      />
    </>
  );
}

function TrendBody({ d, accountName, mainName, c, cmpLoading }: { d: Detail; accountName: string; mainName: string; c: Cmp | null; cmpLoading: boolean }) {
  const { columns } = d.trend;
  const all = d.trend.rows;
  const startMs = Date.parse(d.trend.startedAt);
  // ยังไม่มีในไฟล์ Export = เวลาจบโดยประมาณจากข้อมูลรายช่วง
  const endMs = useMemo(() => (d.session ? startMs + d.session.durationSec * 1000 : trendEnd(d.trend.startedAt, columns, all)), [d, startMs, columns, all]);
  const allSpans = useMemo(() => trendSpans(d.trend.startedAt, all.map((r) => r.t), endMs), [d.trend.startedAt, all, endMs]);
  const allWho = useMemo(() => allSpans.map((s) => { const i = slotOf(d.slots, s); return i >= 0 ? d.slots[i] : null; }), [allSpans, d.slots]);
  // คิวทั้งไลฟ์ = ปุ่มลัดของตัวกรองเวลา (index แถวใน all)
  const queues = useMemo(() => groupBySlot(columns, all, allSpans, d.slots).filter((g) => g.slot), [columns, all, allSpans, d.slots]);
  const cols = useMemo(() => columns.map(trendCol), [columns]);
  const order = useMemo(() => trendOrder(columns), [columns]);
  const gi = Math.max(0, colAt(columns, "Attributed GMV"));

  // ตัวกรองช่วงเวลา (ผู้ใช้ขอ 2026-12-09) = แถวแรก–แถวสุดท้ายที่ดู (รวมปลาย) · ทุกส่วนด้านล่างคิดเฉพาะช่วงนี้
  const lastRow = all.length - 1;
  const [[ra, rb], setRange] = useState<[number, number]>([0, lastRow]);
  const whole = ra === 0 && rb === lastRow;
  const rows = useMemo(() => all.slice(ra, rb + 1), [all, ra, rb]);
  const spans = useMemo(() => allSpans.slice(ra, rb + 1), [allSpans, ra, rb]);
  const who = useMemo(() => allWho.slice(ra, rb + 1), [allWho, ra, rb]);
  const groups = useMemo(() => groupBySlot(columns, rows, spans, d.slots), [columns, rows, spans, d.slots]);
  const gmvAll = useMemo(() => all.reduce((s, r) => s + (r.v[gi] ?? 0), 0), [all, gi]);

  const at = (key: string) => colAt(columns, key);
  const sumOf = (i: number) => (i < 0 ? null : rows.reduce((a, r) => a + (r.v[i] ?? 0), 0));
  const peakOf = (i: number) => (i < 0 ? null : Math.max(...rows.map((r) => r.v[i] ?? 0)));
  const gmv = sumOf(gi) ?? 0;
  const endAt = endMs;
  const liveSec = whole ? (endAt - startMs) / 1000 : (spans.at(-1)!.end - spans[0].start) / 1000;
  // เวลาที่อยู่คนละวันกับวันเริ่มไลฟ์ (ไลฟ์ข้ามเที่ยงคืน / 24 ชม.) = ใส่วันที่ด้วย ไม่งั้นอ่านเป็น "07:29–07:29"
  const clock = (ms: number) => (bkkDate.format(new Date(ms)) === bkkDate.format(new Date(startMs)) ? timeOf(ms) : `${bkkDate.format(new Date(ms))} ${timeOf(ms)}`);
  const endText = clock(endAt);
  const rangeText = `${clock(spans[0].start)} – ${clock(spans.at(-1)!.end)}`;
  const best = rows.reduce((b, r, i) => ((r.v[gi] ?? 0) > (rows[b].v[gi] ?? 0) ? i : b), 0);
  const spanText = (i: number) => `${timeOf(spans[i].start)}–${timeOf(spans[i].end)}`;

  const [metric, setMetric] = useState(gi);
  const mc = cols[metric] ?? cols[gi];
  const values = rows.map((r) => r.v[metric] ?? null);
  const avg = mc.sum ? values.reduce<number>((a, v) => a + (v ?? 0), 0) / Math.max(1, rows.length) : null;

  // ---------- vs: ไลฟ์ที่เทียบ ตัดเฉพาะช่วงเวลาเดียวกันของวัน แล้ววางเข้าช่วง 30 นาทีของไลฟ์นี้ ----------
  const cmp = useMemo(() => {
    if (!c) return null;
    const ct = c.d.trend;
    const cStart = Date.parse(ct.startedAt);
    const cSpans = trendSpans(ct.startedAt, ct.rows.map((r) => r.t), c.d.session ? cStart + c.d.session.durationSec * 1000 : trendEnd(ct.startedAt, ct.columns, ct.rows));
    const idx = alignByClock(
      spans.map((s) => dayMinute(d.trend.startedAt, s.start)), dayMinute(d.trend.startedAt, spans.at(-1)!.end),
      cSpans.map((s) => dayMinute(ct.startedAt, s.start)),
    );
    const keep = idx.flatMap((v, i) => (v >= 0 ? [i] : []));
    const rowsC = keep.map((i) => ct.rows[i]);
    const spansC = keep.map((i) => cSpans[i]);
    // คอลัมน์ของไลฟ์นี้ j → คอลัมน์ในไฟล์ของไลฟ์ที่เทียบ (จับด้วยชื่อ)
    const map = columns.map((k) => colAt(ct.columns, k));
    const val = (r: TrendRow, j: number) => (j < 0 || map[j] < 0 ? null : r.v[map[j]] ?? null);
    /** ค่าต่อช่วงของไลฟ์นี้ (คอลัมน์ j) · บวกได้ = รวม · บวกไม่ได้ = เฉลี่ย · ไม่มีแถว = null */
    const bucket = (j: number) => spans.map((_, i) => {
      const vs = keep.filter((k) => idx[k] === i).map((k) => val(ct.rows[k], j)).filter((v): v is number => v !== null);
      if (!vs.length) return null;
      const s = vs.reduce((a, v) => a + v, 0);
      return cols[j].sum ? s : s / vs.length;
    });
    const sum = (j: number) => (j < 0 || !rowsC.length ? null : rowsC.reduce((a, r) => a + (val(r, j) ?? 0), 0));
    const peak = (j: number) => (j < 0 || !rowsC.length ? null : Math.max(...rowsC.map((r) => val(r, j) ?? 0)));
    const cgi = colAt(ct.columns, "Attributed GMV");
    const byLabel = new Map(groupBySlot(ct.columns, rowsC, spansC, c.d.slots)
      .filter((g) => g.slot).map((g) => [g.slot!.label, { gmv: cgi >= 0 ? g.sums[cgi] : null, slot: g.slot! }]));
    // คิวของไลฟ์ที่เทียบในแต่ละช่วง (กล่องตัวเลขของกราฟ)
    const whoAt = spans.map((_, i) => {
      const k = keep.find((x) => idx[x] === i);
      if (k === undefined) return null;
      const s = slotOf(c.d.slots, cSpans[k]);
      return s >= 0 ? c.d.slots[s] : null;
    });
    return { name: c.name, rows: rowsC.length, bucket, sum, peak, byLabel, whoAt, sec: spansC.reduce((a, s) => a + (s.end - s.start) / 1000, 0) };
  }, [c, spans, columns, cols, d.trend.startedAt]);
  const cGmv = cmp?.sum(gi) ?? null;
  /** ใต้ตัวเลข: % เทียบ (ถ้าเทียบ) + ข้อความเดิม */
  const vs = (cur: number | null, prev: number | null, extra?: ReactNode) => (
    <span className="flex flex-col items-start gap-0.5">
      {cmp ? <ChangeText cur={cur} prev={cmp.rows ? prev : null} suffix={`vs ${cmp.name}`} /> : null}
      {extra ? <span className="text-xs text-muted-foreground">{extra}</span> : null}
    </span>
  );
  const perHour = liveSec > 0 ? gmv / (liveSec / 3600) : null;
  const cPerHour = cmp && cmp.sec > 0 && cGmv !== null ? cGmv / (cmp.sec / 3600) : null;
  const bestBucket = cmp ? Math.max(0, ...cmp.bucket(gi).map((v) => v ?? 0)) : null;

  const cells = [
    {
      key: "gmv", label: whole ? "GMV (รวมราย 30 นาที)" : "GMV ช่วงที่เลือก", value: fmtMetric("baht", gmv),
      sub: vs(gmv, cGmv, !whole
        ? `${gmvAll ? `${((gmv / gmvAll) * 100).toFixed(1)}% ของ` : ""}ทั้งไลฟ์ ${fmtMetric("baht", gmvAll)}`
        : d.session ? `ไฟล์ Export ทั้งไลฟ์ ${fmtMetric("baht", d.session.gmv)}` : null),
    },
    { key: "orders", label: "ออเดอร์", value: fmt("int", sumOf(at("Attributed orders"))), sub: vs(sumOf(at("Attributed orders")), cmp?.sum(at("Attributed orders")) ?? null) },
    { key: "views", label: "ยอดเข้าชม (Views)", value: fmt("int", sumOf(at("Views"))), sub: vs(sumOf(at("Views")), cmp?.sum(at("Views")) ?? null) },
    { key: "perHour", label: "GMV / ชม.", value: fmtMetric("baht", perHour), sub: vs(perHour, cPerHour, hoursText(liveSec)) },
    {
      key: "best", label: "30 นาทีที่ขายดีสุด", value: fmtMetric("baht", rows[best].v[gi]),
      sub: vs(rows[best].v[gi], bestBucket, `${spanText(best)} · ${whoShort(who[best])}`),
    },
    { key: "viewers", label: "Viewers สูงสุดในช่วง", value: fmt("int", peakOf(at("Viewers"))), sub: vs(peakOf(at("Viewers")), cmp?.peak(at("Viewers")) ?? null) },
  ];

  // รวมต่อคน (คิวของเราเท่านั้นที่มี Mc · แพลนกลุ่มภายนอก = ชื่อกลุ่ม)
  const people = useMemo(() => {
    const m = new Map<string, { name: string; admins: Set<string>; gmv: number; minutes: number; orders: number; slots: number }>();
    const oi = colAt(columns, "Attributed orders");
    for (const g of groups) {
      if (!g.slot) continue;
      const p = m.get(g.slot.mc) ?? { name: g.slot.mc, admins: new Set<string>(), gmv: 0, minutes: 0, orders: 0, slots: 0 };
      if (g.slot.admin) p.admins.add(g.slot.admin);
      p.gmv += g.sums[gi] ?? 0;
      p.minutes += g.minutes;
      p.orders += oi >= 0 ? g.sums[oi] ?? 0 : 0;
      p.slots++;
      m.set(g.slot.mc, p);
    }
    return [...m.values()].sort((a, b) => b.gmv / Math.max(1, b.minutes) - a.gmv / Math.max(1, a.minutes));
  }, [groups, columns, gi]);

  const build = (): ExportBook => {
    const cell = (c: TrendCol, v: number | null): Cell => ({ v, f: xlsxFmt(c.kind) });
    // เทียบอยู่ = เพิ่มคอลัมน์ GMV (และคิว) ของไลฟ์ที่เทียบ ช่วงเวลาเดียวกันของวัน
    const cBucket = cmp ? cmp.bucket(gi) : [];
    const detail: Cell[][] = [
      ["เริ่ม", "จบ", "คิว", "Admin", ...(cmp ? [`GMV ${cmp.name}`, `คิว ${cmp.name}`] : []), ...order.map((i) => cols[i].label)],
      ...rows.map((r, i) => [
        timeOf(spans[i].start), timeOf(spans[i].end), who[i]?.mc ?? "ไม่มีคิว", who[i]?.admin ?? "",
        ...(cmp ? [{ v: cBucket[i], f: "money" as const }, cmp.whoAt[i] ? whoLong(cmp.whoAt[i]) : ""] : []),
        ...order.map((j) => cell(cols[j], r.v[j])),
      ]),
      ["รวม", "", "", "", ...(cmp ? [{ v: cGmv, f: "money" as const }, ""] : []), ...order.map((j) => (cols[j].sum ? cell(cols[j], sumOf(j)) : ""))],
    ];
    const sumCols = order.filter((j) => cols[j].sum);
    const bySlot: Cell[][] = [
      ["คิว", "Mc / กลุ่ม", "Admin", "นาที", "GMV/ชม.", "GMV ที่บันทึกในคิว", ...(cmp ? [`GMV ${cmp.name}`, `Mc / Admin ${cmp.name}`] : []), ...sumCols.map((j) => cols[j].label)],
      ...groups.map((g) => {
        const o = cmp && g.slot ? cmp.byLabel.get(g.slot.label) : undefined;
        return [
          g.slot ? g.slot.label : `${timeOf(spans[g.rows[0]].start)}–${timeOf(spans[g.rows.at(-1)!].end)}`,
          g.slot?.mc ?? "ไม่มีคิว", g.slot?.admin ?? "", Math.round(g.minutes),
          { v: g.minutes ? (g.sums[gi] ?? 0) / (g.minutes / 60) : null, f: "money" as const }, { v: g.slot?.gmv ?? null, f: "money" as const },
          ...(cmp ? [{ v: o?.gmv ?? null, f: "money" as const }, o ? whoLong(o.slot) : ""] : []),
          ...sumCols.map((j) => cell(cols[j], g.sums[j])),
        ];
      }),
    ];
    const day = bkkDay.format(new Date(d.trend.startedAt));
    return { title: `เจาะไลฟ์ ${accountName} ${day} ${timeOf(startMs)}${whole ? "" : ` (ช่วง ${timeOf(spans[0].start)}-${timeOf(spans.at(-1)!.end)})`}`, sheets: [{ name: "ราย 30 นาที", rows: detail }, { name: "สรุปตามคิว", rows: bySlot }] };
  };

  const gmvMax = Math.max(1, ...rows.map((r) => r.v[gi] ?? 0));
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-lg font-bold">{accountName} · {bkkDay.format(new Date(d.trend.startedAt))} {timeOf(startMs)} – {endText}</h2>
          <p className="text-xs text-muted-foreground">
            {all.length} ช่วง (ละ 30 นาที){whole ? "" : <> · <span className="font-medium text-foreground">ดูช่วง {rangeText}</span></>} · ไฟล์ {d.trend.sourceFile || "-"}{d.trend.uploadedBy ? ` · อัปโหลดโดย ${d.trend.uploadedBy}` : ""}
            {d.session ? "" : " · ยังไม่มีไลฟ์นี้ในไฟล์ Export (เวลาจบโดยประมาณ อัปเดตเองเมื่อมีไฟล์ Export)"}
          </p>
        </div>
        <ExportMenu label="ส่งออก" build={build} size="default" className="rounded-full" />
      </div>

      {/* ตัวกรองช่วงเวลา: ตั้งแต่ – ถึง (ราย 30 นาที) + ปุ่มลัดทั้งไลฟ์ / รายคิว */}
      <section className="rounded-2xl border bg-card p-3" aria-label="ช่วงเวลาที่ดู" data-tour="trend-range">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">ช่วงเวลา</span>
          <Select value={String(ra)} onValueChange={(v) => { const i = Number(v); setRange([i, Math.max(i, rb)]); }}>
            <SelectTrigger size="sm" className="w-32 rounded-full" aria-label="ตั้งแต่"><SelectValue /></SelectTrigger>
            <SelectContent>
              {allSpans.map((s, i) => <SelectItem key={i} value={String(i)}>{clock(s.start)}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-muted-foreground">ถึง</span>
          <Select value={String(rb)} onValueChange={(v) => { const i = Number(v); setRange([Math.min(ra, i), i]); }}>
            <SelectTrigger size="sm" className="w-32 rounded-full" aria-label="ถึง"><SelectValue /></SelectTrigger>
            <SelectContent>
              {allSpans.map((s, i) => <SelectItem key={i} value={String(i)}>{clock(s.end)}</SelectItem>)}
            </SelectContent>
          </Select>
          <span className="text-xs text-muted-foreground">{rows.length} ช่วง · {hoursText(liveSec)}</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {[{ key: "all", label: "ทั้งไลฟ์", a: 0, b: lastRow }, ...queues.map((q, i) => ({
            key: `q${i}`, label: `${q.slot!.label} ${whoShort(q.slot)}`, a: q.rows[0], b: q.rows.at(-1)!,
          }))].map((c) => {
            const on = ra === c.a && rb === c.b;
            return (
              <button
                key={c.key} type="button" aria-pressed={on} onClick={() => setRange([c.a, c.b])}
                className={cn("shrink-0 rounded-full border px-2.5 py-1 text-xs whitespace-nowrap tabular-nums transition-colors",
                  on ? "border-transparent bg-primary text-primary-foreground" : "hover:bg-accent")}
              >
                {c.label}
              </button>
            );
          })}
        </div>
      </section>

      <StatStrip
        cells={cells}
        head={cmp ? <>เทียบกับ {cmp.name} ช่วงเวลาเดียวกันของวัน · ไลฟ์ที่เทียบมีข้อมูล {hoursText(cmp.sec)} จาก {hoursText(liveSec)}{cmp.sec < liveSec * 0.9 ? " (ไลฟ์สั้นกว่า ตัวเลขรวมจึงต่างมาก ดู GMV / ชม. ประกอบ)" : ""}</> : undefined}
      />

      <section className="rounded-2xl border bg-card p-3 sm:p-4">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">ราย 30 นาที · {mc.label}</h3>
          <Select value={String(metric)} onValueChange={(v) => setMetric(Number(v))}>
            <SelectTrigger size="sm" className="w-48 rounded-full" aria-label="ตัวชี้วัดในกราฟ"><SelectValue /></SelectTrigger>
            <SelectContent>
              {order.map((i) => <SelectItem key={i} value={String(i)}>{cols[i].label}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <BarChart
          label={`${mc.label} ราย 30 นาที`} categories={rows.map((r) => r.t)} compare={!!cmp} height={240}
          tooltipTitles={rows.map((_, i) => spanText(i))}
          series={cmp
            ? [{ name: mainName, color: CUR, values }, { name: cmp.name, color: PREV, values: cmp.bucket(metric) }]
            : [{ name: mc.label, color: CUR, values }]}
          format={(v) => fmt(mc.kind, v)} formatAxis={axisOf(mc.kind)}
          avg={avg && !cmp ? { value: avg, label: `เฉลี่ย ${fmt(mc.kind, avg)}` } : null}
          extra={(i) => (
            <>
              <TipRow label={cmp ? `คิว ${mainName}` : "คิว"}>{whoLong(who[i])}</TipRow>
              {cmp ? <TipRow label={`คิว ${cmp.name}`}>{cmp.whoAt[i] ? whoLong(cmp.whoAt[i]) : "–"}</TipRow> : null}
            </>
          )}
        />
        {/* แถบคิวใต้กราฟ: ตรงกับแท่ง (กราฟเว้นซ้าย 52px ขวา 8px) */}
        <div className="mt-1 ml-[52px] mr-2 flex gap-0.5" aria-label="คิว Mc ในแต่ละช่วง">
          {groups.map((g, i) => (
            <div
              key={i} title={`${g.slot ? g.slot.label : "ไม่มีคิว"} · ${whoLong(g.slot)}`} style={{ flexGrow: g.rows.length, flexBasis: 0 }}
              className={cn("min-w-0 truncate rounded-md px-1 py-0.5 text-center text-[11px]",
                !g.slot ? "border border-dashed text-muted-foreground" : g.slot.ours ? "bg-tint text-tint-foreground" : "bg-muted text-muted-foreground")}
            >
              {whoShort(g.slot)}
            </div>
          ))}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          แถบใต้กราฟ = คิวในเว็บ (สีชมพู = คิวทีมเรา · สีเทา = แพลนกลุ่มภายนอก) · ไฟล์ตัดช่วงที่ :29 / :59 จึงนับช่วงตามเวลากลางช่วง
        </p>
        {cmp ? <div className="mt-2"><Legend series={[{ name: mainName, color: CUR }, { name: `${cmp.name} (เวลาเดียวกันของวัน)`, color: PREV }]} /></div> : null}
        {cmpLoading ? <p className="mt-2 text-xs text-muted-foreground">กำลังโหลดไลฟ์ที่เทียบ…</p> : null}
      </section>

      <section className="rounded-2xl border bg-card p-3 sm:p-4">
        <h3 className="text-sm font-semibold">สรุปตามคิว</h3>
        <p className="mb-2 text-xs text-muted-foreground">GMV ของแต่ละคิวใช้เป็นยอดขายของ Mc ให้เลย ไม่ต้องกรอกในหน้าหลักฐานไลฟ์ · GMV/ชม. สูงสุดเป็นตัวหนา</p>
        <div className="overflow-x-auto">
          <Table className="text-sm">
            <TableHeader>
              <TableRow>
                <TableHead className={STICKY_HEAD}>คิว</TableHead>
                <TableHead>Mc / Admin</TableHead>
                <TableHead className="text-right">GMV</TableHead>
                {cmp ? <TableHead className="text-right whitespace-nowrap">vs {cmp.name}</TableHead> : null}
                <TableHead className="text-right">% ของไลฟ์</TableHead>
                <TableHead className="text-right">GMV / ชม.</TableHead>
                <TableHead className="text-right">ยอดในคิว Mc</TableHead>
                <TableHead className="text-right">ออเดอร์</TableHead>
                <TableHead className="text-right">Views</TableHead>
                <TableHead className="text-right">คลิกสินค้า</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(() => {
                const rate = (g: (typeof groups)[number]) => (g.minutes ? (g.sums[gi] ?? 0) / (g.minutes / 60) : 0);
                const top = Math.max(...groups.filter((g) => g.slot).map(rate));
                const sumAt = (g: (typeof groups)[number], key: string) => { const i = at(key); return i < 0 ? null : g.sums[i]; };
                return groups.map((g, i) => {
                  const v = g.sums[gi] ?? 0;
                  const diff = g.slot?.gmv !== null && g.slot?.gmv !== undefined && v ? (g.slot.gmv - v) / v : null;
                  return (
                    <TableRow key={i}>
                      <TableCell className={cn(STICKY_CELL, "tabular-nums whitespace-nowrap")}>
                        {g.slot ? g.slot.label : `${timeOf(spans[g.rows[0]].start)}–${timeOf(spans[g.rows.at(-1)!].end)}`}
                      </TableCell>
                      <TableCell className="whitespace-nowrap">
                        {g.slot ? <>{g.slot.mc}{g.slot.admin ? <span className="text-muted-foreground"> · {g.slot.admin}</span> : null}</> : <span className="text-muted-foreground">ไม่มีคิวในเว็บ</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmtMetric("baht", v)}</TableCell>
                      {cmp ? (
                        // คิวเวลาเดียวกันของไลฟ์ที่เทียบ: GMV + % เปลี่ยน + Mc · Admin ของวันนั้น
                        <TableCell className="text-right tabular-nums whitespace-nowrap">
                          {(() => {
                            const o = g.slot ? cmp.byLabel.get(g.slot.label) : undefined;
                            if (!o || o.gmv === null) return <span className="text-muted-foreground">–</span>;
                            return (
                              <>
                                {fmtMetric("baht", o.gmv)} <ChangeText cur={v} prev={o.gmv} />
                                <span className="block text-xs text-muted-foreground">{whoShort(o.slot)}</span>
                              </>
                            );
                          })()}
                        </TableCell>
                      ) : null}
                      <TableCell className="text-right tabular-nums text-muted-foreground">{gmvAll ? `${((v / gmvAll) * 100).toFixed(1)}%` : "–"}</TableCell>
                      <TableCell className={cn("text-right tabular-nums", g.slot && rate(g) === top && "font-bold")}>{fmtMetric("baht", rate(g))}</TableCell>
                      <TableCell className="text-right tabular-nums whitespace-nowrap">
                        {g.slot?.gmvSource === "trend" ? <>{fmtMetric("baht", g.slot.gmv)}<span className="ml-1 text-success" title="ดึงจากไฟล์นี้ให้แล้ว ไม่ต้องกรอก">✓</span></> : g.slot?.gmv !== null && g.slot?.gmv !== undefined ? (
                          <>
                            <span className="mr-1 text-xs text-muted-foreground">{g.slot.gmvSource === "manual" ? "แก้เอง" : "กรอกเอง"}</span>
                            {fmtMetric("baht", g.slot.gmv)}
                            {diff !== null ? <span className={cn("ml-1 text-xs", Math.abs(diff) > 0.1 ? "text-warning-foreground" : "text-muted-foreground")}>{diff > 0 ? "+" : ""}{(diff * 100).toFixed(0)}%</span> : null}
                          </>
                        ) : <span className="text-muted-foreground">–</span>}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{fmt("int", sumAt(g, "Attributed orders"))}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt("int", sumAt(g, "Views"))}</TableCell>
                      <TableCell className="text-right tabular-nums">{fmt("int", sumAt(g, "Product Clicks"))}</TableCell>
                    </TableRow>
                  );
                });
              })()}
            </TableBody>
          </Table>
        </div>
        {people.length > 1 ? (
          <div className="mt-3">
            <h4 className="text-xs font-semibold text-muted-foreground">รวมต่อคน · เรียงตาม GMV / ชม.</h4>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {people.map((p) => (
                <li key={p.name} className="rounded-lg border px-2 py-1 text-xs tabular-nums">
                  <span className="font-semibold">{p.name}</span>
                  {p.admins.size ? <span className="text-muted-foreground"> กับ {[...p.admins].join(", ")}</span> : null}
                  <span className="text-muted-foreground"> · {(p.minutes / 60).toLocaleString("th-TH", { maximumFractionDigits: 1 })} ชม. · </span>
                  {fmtMetric("baht", p.gmv)}
                  <span className="text-muted-foreground"> · {fmtMetric("baht", p.minutes ? p.gmv / (p.minutes / 60) : null)}/ชม.</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section className="rounded-2xl border bg-card p-3 sm:p-4">
        <h3 className="text-sm font-semibold">ข้อมูลทุกคอลัมน์ ราย 30 นาที</h3>
        <p className="mb-2 text-xs text-muted-foreground">ตามไฟล์ของ TikTok ทุกคอลัมน์ · แถวรวมเฉพาะค่าที่บวกกันได้ (อัตรา / ค่าเฉลี่ยรวมไม่ได้) · เลื่อนซ้าย-ขวาได้</p>
        <div className="max-h-[70vh] overflow-auto rounded-lg border">
          <Table className="text-xs">
            <TableHeader className="sticky top-0 z-30 bg-secondary">
              <TableRow>
                <TableHead className={cn(STICKY_HEAD, "z-40")}>ช่วงเวลา</TableHead>
                <TableHead>คิว</TableHead>
                {order.map((i) => <TableHead key={i} className="text-right whitespace-nowrap" title={columns[i]}>{cols[i].label}</TableHead>)}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r, ri) => (
                <TableRow key={ri} className={cn(ri === best && "bg-tint/40")}>
                  <TableCell className={cn(STICKY_CELL, "tabular-nums whitespace-nowrap font-medium")}>{spanText(ri)}</TableCell>
                  <TableCell className="whitespace-nowrap text-muted-foreground">{whoShort(who[ri])}</TableCell>
                  {order.map((i) => (
                    <TableCell key={i} className="text-right tabular-nums whitespace-nowrap">
                      {i === gi ? (
                        // GMV: แถบยาวตามยอด อ่านช่วงขายดีได้จากตาราง
                        <span className="relative inline-block min-w-20 pr-0.5">
                          <span aria-hidden className="absolute inset-y-0 right-0 rounded-sm bg-viz-cur/15" style={{ width: `${((r.v[i] ?? 0) / gmvMax) * 100}%` }} />
                          <span className="relative">{fmt(cols[i].kind, r.v[i])}</span>
                        </span>
                      ) : fmt(cols[i].kind, r.v[i])}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableCell className={cn(STICKY_CELL, "bg-secondary font-semibold")}>รวม</TableCell>
                <TableCell />
                {order.map((i) => <TableCell key={i} className="text-right tabular-nums font-semibold whitespace-nowrap">{cols[i].sum ? fmt(cols[i].kind, sumOf(i)) : ""}</TableCell>)}
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      </section>
    </div>
  );
}
