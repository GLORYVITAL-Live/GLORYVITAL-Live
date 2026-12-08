"use client";

import { useEffect, useState } from "react";
import { ChevronDownIcon, GraduationCapIcon, PlusIcon, XIcon } from "lucide-react";
import { DatePicker, MonthPicker } from "@/components/date-picker";
import { McQuotaPanel } from "@/components/McQuotaPanel";
import { PersonPicker } from "@/components/SlotManager";
import { IconButton, Notice, api, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { PAGE_KEY, writeLocal } from "@/lib/hooks";
import type { OwnerScope } from "@/lib/types";
import { cn } from "@/lib/utils";
import {
  bookRange, cleanPeriod, cleanWindow, rangeText, windowPresets, type BookWindow, type Period, type WindowMode as Mode,
} from "@/lib/window";

type Person = { id: number; name: string };
/** ฝั่งที่มีช่วงเปิดจองของตัวเอง: Mc (คิว TikTok) / Admin เสริม / Mc Shopee (คิว Shopee) */
type Side = "mc" | "admin" | "shopee";
/** กลุ่มคิว: TikTok (Mc + Admin เสริม) / Shopee (Mc Shopee) — เดือนสุดท้ายที่เปิดจองแยกกัน (ผู้ใช้ขอ 2026-12-08) */
type Group = "tiktok" | "shopee";
type Data = {
  today: string;
  /** เดือนสุดท้ายที่เปิดจองของแต่ละกลุ่ม · can = ตั้งได้ */
  cutoff: Record<Group, { month: string; date: string | null; can: boolean }>;
  /** false = ยังไม่ได้รัน SQL แยกเดือนของ Shopee (Shopee ใช้เดือนเดียวกับ TikTok) */
  cutoffSplit: boolean;
  mc?: BookWindow | null;
  admin?: BookWindow | null;
  shopee?: BookWindow | null;
  /** โควต้าต่อวันของคิว Shopee (ไม่มี = ไม่เห็นฝั่ง Mc · ready = รัน SQL แล้ว) */
  shopeeLimits?: { slots: number; hours: number; ready: boolean };
  people: { mc: Person[]; admin: Person[]; shopee?: Person[] };
  /** ข้อจำกัดการจองอื่นที่เปิดอยู่ · quota null = ไม่เห็นฝั่ง Mc */
  gates?: { quota: boolean | null; training: boolean };
};
/** ค่าที่กำลังแก้ในฟอร์ม (วันที่ว่าง = "") */
type Draft = { mode: Mode; from: string; to: string };

const LABEL = { mc: "Mc", admin: "Admin เสริม", shopee: "Mc Shopee" } as const;
/** สิทธิ์ฝั่งที่ใช้กับช่วงเปิดจองนี้ (คิว Shopee = ฝั่ง Mc) */
const scopeOf = (s: Side) => (s === "admin" ? "admin" : "mc");
const groupOf = (s: Side): Group => (s === "shopee" ? "shopee" : "tiktok");
const GROUP_TEXT: Record<Group, string> = { tiktok: "TikTok (Mc + Admin เสริม)", shopee: "Shopee (Mc Shopee)" };

const monthLabel = (m: string) => {
  const [y, mon] = m.split("-").map(Number);
  return new Intl.DateTimeFormat("th-TH-u-ca-gregory", { month: "long", year: "numeric", timeZone: "UTC" })
    .format(new Date(Date.UTC(y, mon - 1, 1)));
};

const toDraft = (p: Period | null | undefined): Draft => ({ mode: p?.mode ?? "off", from: p?.from ?? "", to: p?.to ?? "" });

/** ข้อความผิดของช่วงที่กรอก ("" = ใช้ได้) */
const invalidOf = (d: Draft) =>
  d.mode !== "range" ? "" : !d.from && !d.to ? "ใส่วันที่อย่างน้อยหนึ่งช่อง" : d.from && d.to && d.from > d.to ? "วันเริ่มต้องไม่เกินวันสุดท้าย" : "";

/** "จองได้ 2 – 15 ต.ค. 2026" / "ปิดจอง" (ใช้เดือนสุดท้ายที่เปิดจองของกลุ่มของฝั่งนั้น) */
function effectText(p: Period | null, d: Data, side: Side) {
  const r = bookRange(p, d.today, d.cutoff[groupOf(side)].date);
  return r.empty ? "ปิดจอง" : `จองได้ ${rangeText(r)}`;
}

/** สรุปบรรทัดเดียวของฝั่งนั้น (แสดงบนหัวข้อ "ช่วงเปิดจอง") */
function summaryText(w: BookWindow | null, d: Data, side: Side) {
  const general = effectText(w, d, side);
  return w?.only.length ? `${general} · จองก่อน ${w.only.length} คน: ${effectText(w.early, d, side)}` : general;
}

/**
 * หน้าเจ้าของ > ตาราง slot: ตั้งช่วงที่ Mc / Admin เสริม จองได้ (เฉพาะฝั่งที่มีสิทธิ์ · ฝั่งที่ดูได้อย่างเดียว = เห็นแค่สรุป)
 *   + ข้อจำกัดการจองอื่นไว้ที่เดียวกัน: สิทธิ์จอง Mc ต่อเดือน (กดเปิดแผงตั้งค่า) · บังคับดูคลิปเทรนนิ่ง (ตั้งที่หน้าเทรนนิ่ง)
 */
export function BookingWindowEditor({ scope, edit }: { scope: OwnerScope; edit: OwnerScope }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    api<Data>("/api/owner/booking-window")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [tick]);

  if (!data) {
    return error
      ? <Notice variant="warning" className="my-3">โหลดช่วงเปิดจองไม่สำเร็จ: {error}</Notice>
      : <Skeleton className="my-3 h-11 rounded-xl" />;
  }
  // ฝั่งที่เซิร์ฟเวอร์ส่งมา = ตามสิทธิ์ + แพลตฟอร์มที่ดูแล (ไม่เห็น = ไม่มีค่าในคำตอบ)
  const roles = (["mc", "shopee", "admin"] as const).filter((r) => scope[scopeOf(r)] && data[r] !== undefined);
  const editable = roles.filter((r) => edit[scopeOf(r)]);
  const groups = (["tiktok", "shopee"] as const).filter((g) => roles.some((r) => groupOf(r) === g));
  const reload = () => setTick((n) => n + 1);
  const summary = roles.map((r) => `${LABEL[r]}: ${summaryText(data[r] ?? null, data, r)}`).join(" | ");

  const gates = <BookingGates gates={data.gates} onChanged={reload} />;
  // ดูได้อย่างเดียวทุกฝั่ง: แสดงสรุปบรรทัดเดียว ไม่มีที่ตั้งค่า
  if (!editable.length) {
    return (
      <>
        <div className="my-3 rounded-xl border bg-card px-3 py-2.5 text-sm">
          <strong>ช่วงเปิดจอง</strong>
          <span className="text-muted-foreground"> — {summary}</span>
        </div>
        {gates}
      </>
    );
  }

  return (
    <>
      <Collapsible className="group/window my-3 rounded-xl border bg-card">
        <CollapsibleTrigger className="flex w-full cursor-pointer items-start gap-2 rounded-xl px-3 py-2.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          <ChevronDownIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/window:rotate-180" />
          <span>
            <strong>ช่วงเปิดจอง</strong>
            <span className="text-muted-foreground"> — {summary}</span>
          </span>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-4 border-t p-3">
          {editable.map((r) => <RoleWindow key={`${r}${JSON.stringify(data[r] ?? null)}`} role={r} data={data} onSaved={reload} />)}
          {roles.filter((r) => !edit[scopeOf(r)]).map((r) => (
            <p key={r} className="text-sm text-muted-foreground">{LABEL[r]}: {summaryText(data[r] ?? null, data, r)} (ดูได้อย่างเดียว)</p>
          ))}
          {groups.map((g) => <CutoffMonth key={`${g}${data.cutoff[g].month}`} group={g} data={data} onSaved={reload} />)}
        </CollapsibleContent>
      </Collapsible>
      {gates}
    </>
  );
}

/** ข้อจำกัดการจองอื่น (ใต้ช่วงเปิดจอง): สิทธิ์จอง Mc ต่อเดือนตามแร็งค์ (แผงตั้งค่าโหลดเมื่อกดเปิด) + บังคับดูคลิปเทรนนิ่ง */
function BookingGates({ gates, onChanged }: { gates: Data["gates"]; onChanged: () => void }) {
  if (!gates) return null;
  return (
    <>
      {gates.quota !== null ? (
        <Collapsible className="group/quota my-2 rounded-xl border bg-card">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-start gap-2 rounded-xl px-3 py-2.5 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <ChevronDownIcon className="mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/quota:rotate-180" />
            <span>
              <strong>สิทธิ์จอง Mc ต่อเดือน</strong>
              <span className="text-muted-foreground"> — {gates.quota ? "เปิดใช้อยู่ (จำกัดตามแร็งค์ผลงานเดือนก่อน)" : "ปิดอยู่ (จองได้ไม่จำกัดต่อเดือน)"}</span>
            </span>
          </CollapsibleTrigger>
          <CollapsibleContent className="border-t px-3 pb-3"><McQuotaPanel onChanged={onChanged} /></CollapsibleContent>
        </Collapsible>
      ) : null}
      <div className="my-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-xl border bg-card px-3 py-2 text-sm">
        <GraduationCapIcon className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-48 flex-1">
          <strong>บังคับดูคลิปเทรนนิ่งก่อนจอง</strong>
          <span className="text-muted-foreground"> — {gates.training ? "เปิดใช้อยู่" : "ปิดอยู่"} · เลือกคลิป / เปิดปิดที่หน้าเทรนนิ่ง</span>
        </span>
        <Button size="sm" variant="outline" className="pointer-coarse:min-h-9" onClick={() => { writeLocal(PAGE_KEY, "training"); window.scrollTo({ top: 0 }); }}>
          ไปหน้าเทรนนิ่ง
        </Button>
      </div>
    </>
  );
}

function RoleWindow({ role, data, onSaved }: { role: Side; data: Data; onSaved: () => void }) {
  const toast = useToast();
  const saved = data[role] ?? null;
  const people = data.people[role] ?? [];
  const [general, setGeneral] = useState<Draft>(toDraft(saved));
  const [early, setEarly] = useState<Draft>(toDraft(saved?.early));
  // รายชื่อจองก่อน: หนึ่งแถว = หนึ่งคน (null = แถวที่กด + แล้วยังไม่ได้เลือกชื่อ)
  const [rows, setRows] = useState<(number | null)[]>(saved?.only ?? []);
  const [saving, setSaving] = useState(false);

  const only = rows.filter((id): id is number => id !== null);
  const w = cleanWindow({ ...general, only, early });
  const invalid = invalidOf(general) || (only.length ? invalidOf(early) : "");
  const changed = JSON.stringify(w) !== JSON.stringify(saved);
  const label = (p: Person) => (role === "admin" ? p.name : `Mc ${p.name}`);
  const nameOf = (id: number) => {
    const p = people.find((x) => x.id === id);
    return p ? label(p) : "(ถูกลบแล้ว)";
  };
  const generalP = cleanPeriod(general);
  const earlyP = cleanPeriod(early);
  const cut = data.cutoff[groupOf(role)];
  const overCutoff = !!cut.date && [generalP, ...(only.length ? [earlyP] : [])]
    .some((p) => p.mode === "range" && !!p.to && p.to > cut.date!);
  const reset = () => {
    setGeneral(toDraft(saved));
    setEarly(toDraft(saved?.early));
    setRows(saved?.only ?? []);
  };

  async function save() {
    setSaving(true);
    try {
      const res = await api<{ message: string }>("/api/owner/booking-window", { role, window: { ...general, only, early } }, "PUT");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  const generalEmpty = bookRange(generalP, data.today, cut.date).empty;
  return (
    <section className="rounded-xl border p-3">
      <h3 className="font-bold">{LABEL[role]}</h3>
      <p className="mb-2 text-xs text-muted-foreground">
        {role === "shopee" ? "หน้าจองคิว Shopee (แท็บ ลงตาราง MC Shopee) — Mc ทีม Shopee / TikTok + Shopee"
          : role === "mc" ? "หน้าจองคิว TikTok (แท็บ ลงตาราง Deal Mc)" : "รับคิว Admin เสริม (แท็บ ลงตาราง Admin เสริม)"}
      </p>
      {role === "shopee" && data.shopeeLimits ? <ShopeeLimits key={JSON.stringify(data.shopeeLimits)} limits={data.shopeeLimits} onSaved={onSaved} /> : null}

      <div className="text-sm font-semibold">ช่วงของ {LABEL[role]} ทั่วไป</div>
      <PeriodPicker
        label={`ช่วงเปิดจอง ${LABEL[role]} ทั่วไป`}
        value={general}
        onChange={setGeneral}
        today={data.today}
        disabled={saving}
        withClosed
      />

      <div className="mt-4 text-sm font-semibold">ให้บางคนจองก่อน (ใช้ช่วงของตัวเอง)</div>
      <p className="text-xs text-muted-foreground">
        คนในรายชื่อใช้ &quot;ช่วงของคนที่จองก่อน&quot; คนอื่นใช้ช่วงทั่วไปด้านบน · หน้าจองของแต่ละคนแสดงแค่ช่วงวันของตัวเอง ไม่บอกว่ามีรายชื่อจองก่อน
      </p>
      <div className="mt-1.5 space-y-1.5">
        {rows.map((id, i) => (
          <div key={i} className="flex items-center gap-2">
            <span className="w-5 shrink-0 text-right text-xs text-muted-foreground">{i + 1}.</span>
            <PersonPicker
              label={`${LABEL[role]} ที่จองก่อน`}
              value={id}
              // ตัดคนที่อยู่แถวอื่นแล้วออก กันเลือกซ้ำ
              options={people.filter((p) => p.id === id || !rows.includes(p.id)).map((p) => ({ id: p.id, text: label(p) }))}
              disabled={saving}
              emptyText={`— พิมพ์หรือเลือกชื่อ ${LABEL[role]} —`}
              hideEmpty
              onChange={(next) => setRows(rows.map((x, j) => (j === i ? next : x)))}
            />
            <IconButton
              label={`ลบแถวที่ ${i + 1}`}
              disabled={saving}
              onClick={() => setRows(rows.filter((_, j) => j !== i))}
              className="rounded-lg text-muted-foreground"
            >
              <XIcon />
            </IconButton>
          </div>
        ))}
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="outline"
            size="lg"
            disabled={saving || rows.includes(null) || only.length >= people.length}
            onClick={() => setRows([...rows, null])}
            className="border-dashed font-semibold text-muted-foreground"
          >
            <PlusIcon />เพิ่ม {LABEL[role]}{rows.length ? " อีกคน" : ""}
          </Button>
          {rows.length ? (
            <Button variant="link" size="sm" disabled={saving} onClick={() => setRows([])} className="px-0 text-muted-foreground">
              ล้างรายชื่อ (ทุกคนใช้ช่วงทั่วไป)
            </Button>
          ) : null}
        </div>
      </div>

      {only.length ? (
        <div className="mt-3 rounded-lg bg-muted p-2.5">
          <div className="text-sm font-semibold">ช่วงของคนที่จองก่อน</div>
          <PeriodPicker
            label={`ช่วงเปิดจอง ${LABEL[role]} ที่จองก่อน`}
            value={early}
            onChange={setEarly}
            today={data.today}
            disabled={saving}
          />
        </div>
      ) : null}

      <div className={cn("mt-3 rounded-lg px-3 py-2 text-sm", invalid ? "border border-warning-border bg-warning text-warning-foreground" : "bg-secondary text-secondary-foreground")}>
        {invalid ? invalid : (
          <ul className="space-y-0.5">
            <li>
              {only.length ? `${LABEL[role]} ทั่วไป` : `${LABEL[role]} ทุกคน`}: <strong>{effectText(generalP, data, role)}</strong>
              {generalEmpty ? " (ไม่เห็น slot เลย)" : ""}
            </li>
            {only.length ? (
              <li>{only.map(nameOf).join(", ")}: <strong>{effectText(earlyP, data, role)}</strong></li>
            ) : null}
          </ul>
        )}
        {overCutoff && !invalid ? (
          <span className="mt-1 block text-xs">
            เปิดเกินเดือนสุดท้ายที่เปิดจองของ {groupOf(role) === "shopee" ? "Shopee" : "TikTok"} ({monthLabel(cut.month)}) — ใช้ได้ตามวันที่ตั้ง เพราะใส่วันสุดท้ายเอง
          </span>
        ) : null}
      </div>

      <div className="mt-2 flex justify-end gap-2">
        <Button variant="outline" size="lg" disabled={saving || !changed} onClick={reset}>ยกเลิกที่แก้</Button>
        <Button size="lg" disabled={saving || !changed || !!invalid} onClick={save}>
          {saving ? "กำลังบันทึก..." : "บันทึก"}
        </Button>
      </div>
    </section>
  );
}

/** โควต้าต่อวันของคิว Shopee (นับเฉพาะคิว Shopee ของคนนั้น แยกจากคิว TikTok · ฐานข้อมูลตรวจซ้ำตอนจอง) */
function ShopeeLimits({ limits, onSaved }: { limits: NonNullable<Data["shopeeLimits"]>; onSaved: () => void }) {
  const toast = useToast();
  const [slots, setSlots] = useState(String(limits.slots));
  const [hours, setHours] = useState(String(limits.hours));
  const [saving, setSaving] = useState(false);
  const changed = Number(slots) !== limits.slots || Number(hours) !== limits.hours;

  async function save() {
    setSaving(true);
    try {
      const res = await api<{ message: string }>("/api/owner/booking-window", { shopeeLimits: { slots: Number(slots), hours: Number(hours) } }, "PUT");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mb-3 rounded-lg bg-muted p-2.5">
      <div className="text-sm font-semibold">จองได้ต่อวัน (นับเฉพาะคิว Shopee)</div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm">
        <Input
          type="number" inputMode="numeric" min={1} max={10} value={slots} disabled={saving || !limits.ready}
          onChange={(e) => setSlots(e.target.value)} className="w-20 bg-card" aria-label="จำนวน slot ต่อวัน (คิว Shopee)"
        />
        <span>slot ·</span>
        <Input
          type="number" inputMode="decimal" min={0.5} max={24} step={0.5} value={hours} disabled={saving || !limits.ready}
          onChange={(e) => setHours(e.target.value)} className="w-20 bg-card" aria-label="ชั่วโมงต่อวัน (คิว Shopee)"
        />
        <span>ชม. ต่อวัน</span>
        <Button size="lg" className="ml-auto" disabled={saving || !changed || !limits.ready} onClick={save}>
          {saving ? "กำลังบันทึก..." : "บันทึก"}
        </Button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        {limits.ready
          ? "slot Shopee ยาวไม่เท่ากัน (22:00–02:00 = 4 ชม.) ตั้งชั่วโมงให้พอกับช่วงที่ยาวที่สุด · เวลาทับกับคิว TikTok ยังจองไม่ได้"
          : "ต้องรัน SQL 20261114000000_shopee_slots ใน Supabase ก่อน"}
      </p>
    </div>
  );
}

/** เลือกช่วง: ไม่จำกัด / สัปดาห์นี้ / กำหนดช่วงวัน (/ ปิดจอง) */
function PeriodPicker({ label, value, onChange, today, disabled, withClosed = false }: {
  label: string;
  value: Draft;
  onChange: (d: Draft) => void;
  today: string;
  disabled: boolean;
  withClosed?: boolean;
}) {
  const modes: [Mode, string][] = [
    ["off", "ไม่จำกัด"], ["week", "สัปดาห์นี้"], ["range", "กำหนดช่วงวัน"],
    ...(withClosed ? [["closed", "ปิดจอง"] as [Mode, string]] : []),
  ];
  const set = (patch: Partial<Draft>) => onChange({ ...value, ...patch });
  return (
    <>
      <ToggleGroup
        type="single"
        spacing={1}
        value={value.mode}
        onValueChange={(v) => { if (v) set({ mode: v as Mode }); }}
        disabled={disabled}
        aria-label={label}
        className="mt-1 w-full rounded-full border bg-card p-1"
      >
        {modes.map(([id, text]) => (
          <ToggleGroupItem
            key={id}
            value={id}
            className="flex-1 rounded-full! px-1.5 text-[13px] font-semibold text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!"
          >
            {text}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <p className="mt-1.5 text-xs text-muted-foreground">
        {value.mode === "off" ? "จองได้ตั้งแต่วันนี้ ถึงสิ้นเดือนสุดท้ายที่เปิดจอง (ด้านล่าง)"
          : value.mode === "week" ? "จองได้เฉพาะสัปดาห์ปัจจุบัน (จันทร์–อาทิตย์) ทุกวันจันทร์ระบบเปิดสัปดาห์ใหม่ให้เอง"
            : value.mode === "closed" ? "ไม่เห็น slot และจองไม่ได้ (หน้าจองขึ้นว่า \"ตอนนี้ยังไม่เปิดจอง\")"
              : "จองได้เฉพาะวันในช่วงนี้ ไม่ใส่วันเริ่ม = ตั้งแต่วันนี้ / ไม่ใส่วันสุดท้าย = ถึงสิ้นเดือนที่เปิดจอง (ใส่วันสุดท้ายเอง = ใช้วันนั้น เกินเดือนที่เปิดจองได้)"}
      </p>
      {value.mode === "range" ? (
        <>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {windowPresets(today).map((p) => {
              const on = value.from === p.from && value.to === p.to;
              return (
                <Button
                  key={p.label}
                  variant={on ? "secondary" : "outline"}
                  size="sm"
                  aria-pressed={on}
                  disabled={disabled}
                  onClick={() => set({ from: p.from, to: p.to })}
                  className={cn("rounded-full text-xs font-semibold", on ? "border-primary/40" : "text-muted-foreground")}
                >
                  {p.label}
                </Button>
              );
            })}
          </div>
          <div className="mt-2 grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            <DatePicker
              value={value.from}
              disabled={disabled}
              clearable
              placeholder="ตั้งแต่วันนี้"
              onChange={(v) => set({ from: v })}
              aria-label={`${label}: ตั้งแต่วันที่`}
            />
            <span className="text-sm text-muted-foreground">ถึง</span>
            <DatePicker
              value={value.to}
              min={value.from || undefined}
              disabled={disabled}
              clearable
              placeholder="ถึงสิ้นเดือนที่เปิดจอง"
              onChange={(v) => set({ to: v })}
              aria-label={`${label}: ถึงวันที่`}
            />
          </div>
        </>
      ) : null}
    </>
  );
}

/** เดือนสุดท้ายที่เปิดจองของกลุ่มเดียว (TikTok = Mc + Admin เสริม / Shopee = Mc Shopee) */
function CutoffMonth({ group, data, onSaved }: { group: Group; data: Data; onSaved: () => void }) {
  const toast = useToast();
  const cut = data.cutoff[group];
  const [month, setMonth] = useState(cut.month);
  const [saving, setSaving] = useState(false);
  // ยังไม่ได้รัน SQL แยกเดือน: Shopee ใช้เดือนของ TikTok ตั้งแยกยังไม่ได้
  const waiting = group === "shopee" && !data.cutoffSplit;

  async function save() {
    setSaving(true);
    try {
      const res = await api<{ message: string }>("/api/owner/booking-window", { cutoffMonth: month, group }, "PUT");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="border-t pt-3">
      <h3 className="text-sm font-bold">เดือนสุดท้ายที่เปิดจอง — {GROUP_TEXT[group]}</h3>
      <p className="mb-2 text-xs text-muted-foreground">
        จองได้ถึงสิ้นเดือนนี้ สำหรับช่วงที่เป็น &quot;ไม่จำกัด&quot; / &quot;สัปดาห์นี้&quot; / ไม่ได้ใส่วันสุดท้าย
        (ช่วงที่ใส่วันสุดท้ายเองใช้วันที่ตั้งไว้ได้เลย) · ตั้งแยกจาก{group === "shopee" ? " TikTok" : " Shopee"} · ตอนนี้: <strong>{cut.month ? `ถึงสิ้นเดือน ${monthLabel(cut.month)}` : "ไม่จำกัด"}</strong>
      </p>
      {waiting ? (
        <p className="text-xs text-muted-foreground">ตอนนี้ Shopee ใช้เดือนเดียวกับ TikTok — ต้องรัน SQL 20261209000000_platform_split ใน Supabase ก่อนจึงตั้งแยกได้</p>
      ) : cut.can ? (
        <div className="flex flex-wrap items-center gap-2">
          <MonthPicker value={month} disabled={saving} onChange={setMonth} placeholder="ไม่จำกัด" className="w-48" aria-label={`เดือนสุดท้ายที่เปิดจอง ${group === "shopee" ? "Shopee" : "TikTok"}`} />
          {month ? (
            <Button variant="link" className="px-0 text-muted-foreground" disabled={saving} onClick={() => setMonth("")}>ไม่จำกัด</Button>
          ) : null}
          <Button size="lg" className="ml-auto" disabled={saving || month === cut.month} onClick={save}>
            {saving ? "กำลังบันทึก..." : "บันทึก"}
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">
          {group === "shopee" ? "แก้ได้เฉพาะเจ้าของที่จัดการ Mc ได้" : "แก้ได้เฉพาะเจ้าของที่จัดการได้ทั้ง Mc และ Admin"}
        </p>
      )}
    </section>
  );
}
