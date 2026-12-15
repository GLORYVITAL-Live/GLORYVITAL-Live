"use client";

import { useEffect, useMemo, useState } from "react";
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { fmtDayLong, fmtDayMonth, fmtDayShort, monthKey, monthLabel, parseKey, relLabel, todayKey } from "@/lib/format";
import { useLocal, writeLocal } from "@/lib/hooks";
import {
  AppDialog, DayBadge, DialogActions, DialogBody, IconButton, LoadError, LoadingBlock, Notice, PlatformBadge, StateBox, api,
  useConfirm, useToast,
} from "@/components/shared";
import { DatePicker } from "@/components/date-picker";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { computeGmv, fmtGmv, type GmvSlot } from "@/lib/gmv";
import { shrinkImage } from "@/lib/image";
import { isShopeePlatform, isTrendPlatform } from "@/lib/platform";
import { mergeGaps, mergeNeighbor, mergePick, mergeTimes } from "@/lib/proof-merge";
import { cn } from "@/lib/utils";
import type { ProofInfo, ProofSlot, SlotGmv } from "@/lib/types";

/** canEdit = แนบ / กรอก GMV ได้ · editable = slot ที่แก้ได้ (null = ทุก slot / [] = ดูได้อย่างเดียว) */
type DayData = { date: string; all: boolean; canEdit?: boolean; editable?: number[] | null; slots: ProofSlot[] };
/** gmvMissing = slot ที่จบแล้วแต่ยังไม่ได้กรอก GMV (Facebook Live) · trendMissing = slot TikTok ที่รอไฟล์เจาะไลฟ์ (เซิร์ฟเวอร์รุ่นเก่าไม่ส่ง) */
type MonthDay = { date: string; total: number; done: number; gmvMissing?: number; trendMissing?: number };

const addDays = (k: string, n: number) => new Date(parseKey(k).getTime() + n * 86400_000).toISOString().slice(0, 10);
const hms = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
const proofTime = (p: { startedAt: string; endedAt: string }) => `${hms.format(new Date(p.startedAt))}–${hms.format(new Date(p.endedAt))}`;
/** เวลา (ms) -> ค่าในช่อง datetime-local แบบเวลาไทย "YYYY-MM-DDTHH:mm:ss" */
const toInput = (ms: number) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 19);
const fromInput = (v: string) => Date.parse(`${v.length === 16 ? `${v}:00` : v}+07:00`);
const hm = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });

// ---------- ยอด GMV ----------
// TikTok ดึงจากไฟล์เจาะไลฟ์ ไม่ต้องกรอก (ผู้ใช้ขอ 2026-12-10) · Shopee / Facebook Live กรอกเองตามเดิม
//   ยังไม่มีไฟล์ของไลฟ์นั้น = "รอไฟล์เจาะไลฟ์" ไม่มีปุ่มกรอกเอง (ผู้ใช้ขอ 2026-12-14) · Owner แก้ได้เฉพาะคิวที่มียอดแล้ว

type GmvDraft = { input: string; auto: boolean };
/**
 * ติ๊ก "หักยอดสะสม" ไว้ให้ตั้งแต่แรกไหม: TikTok ไลฟ์ยาวต่อกันหลาย slot (แดชบอร์ด = ยอดสะสม) = ติ๊ก
 *   Shopee เริ่มไลฟ์ใหม่ทุกคิว แดชบอร์ด = ยอดของคิวนั้นเลย = ไม่ติ๊ก (ผู้ใช้ขอ 2026-11-16: ยอดในไฟล์เบิก = ยอดที่กรอกจากแดชบอร์ด Shopee)
 *   ไลฟ์ต่อจากคิวก่อนหน้าจริง Admin ติ๊กเองได้
 */
const autoDefault = (s: ProofSlot) => !isShopeePlatform(s.platform);
const gmvSlot = (s: ProofSlot): GmvSlot => ({
  id: s.mcSlotId, platform: s.platform, startMs: s.startMs, endMs: s.endMs, gmv: null, who: s.mcName || null,
});
/** slot b ต่อจาก a เลย (แพลตฟอร์มเดียวกัน) และเป็น Mc คนเดียวกัน = ไลฟ์ต่อเนื่องไม่สลับคน */
const sameLive = (a: ProofSlot, b: ProofSlot) => a.platform === b.platform && a.endMs === b.startMs && !!a.mcName && a.mcName === b.mcName;

/** แบ่ง slot (เรียงตามเวลา) เป็นช่วงที่ Mc คนเดียวไลฟ์ต่อกัน */
function liveBlocks(slots: ProofSlot[]) {
  const out: ProofSlot[][] = [];
  for (const s of slots) {
    const last = out[out.length - 1];
    if (last && sameLive(last[last.length - 1], s)) last.push(s);
    else out.push([s]);
  }
  return out;
}

/**
 * คิด GMV ของ slot ที่กำลังกรอก (ตัวอย่างบนหน้าจอ ฝั่ง server คิดซ้ำตอนบันทึก)
 *   ยอดสะสมก่อน slot แรกในชุดมาจาก server (gmvBefore) ส่วน slot ถัดไปในชุดใช้ยอดที่กำลังกรอกของ slot ก่อนหน้า
 */
function previewGmv(slots: ProofSlot[], drafts: Record<number, GmvDraft>) {
  const known: GmvSlot[] = slots
    .filter((s) => s.gmvBefore)
    .map((s) => ({ id: -s.mcSlotId, platform: s.platform, startMs: s.gmvBefore!.fromMs, endMs: s.startMs, gmv: s.gmvBefore!.amount }));
  const res = computeGmv(slots.map((s) => ({ slot: gmvSlot(s), ...(drafts[s.mcSlotId] ?? { input: "", auto: autoDefault(s) }) })), known);
  return new Map(res.map((r) => [r.id, r]));
}

/** ตัวเลขในข้อความที่พิมพ์ไว้ ใส่จุลภาคให้เหมือนกันทั้งหมด: "123506 - 60540" -> "123,506 - 60,540" */
const fmtTyped = (t: string) =>
  t.replace(/บาท|฿/gi, "").trim().replace(/\d[\d,]*(\.\d+)?/g, (m) => fmtGmv(Number(m.replace(/,/g, ""))));

/** ยอด GMV ที่บันทึกไว้: "82,058 (205,564 − 123,506)" (minus 0 = ติ๊กหักยอดไว้แต่ไม่มียอดก่อนหน้า ไม่ต้องแสดง) */
function gmvText(g: SlotGmv) {
  if (g.source === "trend") return fmtGmv(g.value);
  const typed = g.input && g.input !== String(g.value) ? fmtTyped(g.input) : "";
  const detail = g.minus ? `${typed || fmtGmv(g.value + g.minus)} − ${fmtGmv(g.minus)}` : typed;
  return `${fmtGmv(g.value)}${detail && detail !== fmtGmv(g.value) ? ` (${detail})` : ""}`;
}

/** ค่าเริ่มต้นในช่องกรอก: ค่าที่บันทึกไว้ (ไม่มี = ว่าง · ติ๊กหักยอดไว้เฉพาะ TikTok) · ยอดจากไฟล์เจาะไลฟ์ = ยอดของคิวนั้นเลย ไม่หัก */
const draftOf = (s: ProofSlot): GmvDraft => (s.gmv?.source === "trend" ? { input: String(s.gmv.value), auto: false } : s.gmv
  ? { input: s.gmv.input ?? String(s.gmv.value), auto: s.gmv.minus !== null }
  : { input: "", auto: autoDefault(s) });

/** ช่องกรอก GMV ของ slot หนึ่ง: บวก/ลบกันได้ + ติ๊กหักยอดสะสมของ slot ก่อนหน้า + แสดงผลลัพธ์ */
function GmvField({ slot, draft, result, before, disabled, onChange, showSlot, block }: {
  slot: ProofSlot;
  /** ช่วงที่ Mc คนเดียวไลฟ์ต่อกัน (กรอกยอดเดียวที่ slot สุดท้ายของช่วง) */
  block?: ProofSlot[];
  draft: GmvDraft;
  result: ReturnType<typeof computeGmv>[number] | undefined;
  /** ยอดสะสมก่อนหน้าที่จะหัก (คิดรวม slot ก่อนหน้าในชุดเดียวกันแล้ว) */
  before: { amount: number; fromMs: number; toMs: number } | null;
  disabled: boolean;
  onChange: (d: GmvDraft) => void;
  showSlot: boolean;
}) {
  const id = `gmv-${slot.mcSlotId}`;
  const value = draft.input.trim() ? result : undefined;
  return (
    <div className="rounded-lg border p-2.5">
      <Label htmlFor={id} className="mb-1.5 leading-snug">
        GMV
        {block && block.length > 1
          ? <span className="font-normal text-muted-foreground"> · {block[0].start}–{slot.end} {slot.mcName} (ไลฟ์ต่อเนื่อง {block.length} slot กรอกยอดรวมทั้งช่วง)</span>
          : showSlot ? <span className="font-normal text-muted-foreground"> · {slot.start}–{slot.end} {slot.mcName}</span> : null}
      </Label>
      <Input
        id={id}
        inputMode="decimal"
        value={draft.input}
        disabled={disabled}
        placeholder={before ? "ยอดสะสมตอนจบ slot นี้ เช่น 205564" : "เช่น 60540 หรือ 123506 - 60540"}
        onChange={(e) => onChange({ ...draft, input: e.target.value })}
        aria-invalid={!!value?.error}
      />
      {before ? (
        <Label className="mt-2 items-start leading-snug font-normal">
          <Checkbox checked={draft.auto} disabled={disabled} onCheckedChange={(v) => onChange({ ...draft, auto: v === true })} className="mt-0.5" />
          <span>
            หักยอดสะสม {hm.format(before.fromMs)}–{hm.format(before.toMs)}{" "}
            <strong className="tabular-nums">{fmtGmv(before.amount)}</strong> ให้อัตโนมัติ
            <span className="block text-xs text-muted-foreground">
              {isShopeePlatform(slot.platform)
                ? "Shopee เริ่มไลฟ์ใหม่ทุกคิว ยอดในแดชบอร์ด = ยอดของคิวนี้ ไม่ต้องติ๊ก · ติ๊กเฉพาะคิวที่ไลฟ์ต่อจากคิวก่อนหน้าโดยไม่ได้ปิดไลฟ์"
                : "ติ๊กไว้ = ตัวเลขนี้เป็นยอดสะสมจากแดชบอร์ด (ไลฟ์ต่อจาก slot ก่อนหน้า) · เอาติ๊กออกถ้าเป็นยอดของ slot นี้อย่างเดียว หรือเริ่มไลฟ์ใหม่"}
            </span>
          </span>
        </Label>
      ) : null}
      <p className={cn("mt-1.5 text-xs", value?.error ? "font-semibold text-destructive" : "text-muted-foreground")}>
        {!value ? "ไม่บังคับ · พิมพ์บวก/ลบกันได้ เช่น 123506 - 60540"
          : value.error ? value.error
            : <>GMV {block && block.length > 1 ? `${block[0].start}–${slot.end}` : "ของ slot นี้"} <strong className="text-foreground tabular-nums">{fmtGmv(value.gmv ?? 0)}</strong>
                {value.minus ? <span className="tabular-nums"> ({fmtGmv((value.gmv ?? 0) + value.minus)} − {fmtGmv(value.minus)})</span> : null}</>}
      </p>
      {value?.warning && !value.error ? (
        <p className="mt-1.5 rounded-md border border-warning-border bg-warning px-2 py-1.5 text-xs font-semibold text-warning-foreground">{value.warning}</p>
      ) : null}
    </div>
  );
}

/** ยอดสะสมก่อนหน้าที่ slot นี้จะหัก (slot ก่อนหน้าในชุด = ยอดที่กำลังกรอก) */
function beforeOf(
  slots: ProofSlot[], i: number, preview: Map<number, { gmv: number | null }>,
): { amount: number; fromMs: number; toMs: number } | null {
  const s = slots[i], prev = slots[i - 1];
  if (prev && prev.platform === s.platform && prev.endMs === s.startMs) {
    const g = preview.get(prev.mcSlotId)?.gmv;
    // slot ก่อนหน้าว่าง: คนเดียวกัน = ยอดรวมอยู่ใน slot นี้ ดูต่อไปข้างหน้า / คนละคน = ไม่มียอดให้หัก
    if (g === null || g === undefined) return sameLive(prev, s) ? beforeOf(slots, i - 1, preview) : null;
    const chain = beforeOf(slots, i - 1, preview);
    // ไม่มียอดก่อนหน้าอีก: ยอดของ prev รวม slot ว่างของ Mc คนเดียวกันที่ไลฟ์ต่อกันมาด้วย = เริ่มนับจาก slot แรกของช่วงนั้น
    let from = i - 1;
    while (!chain && from > 0 && sameLive(slots[from - 1], slots[from]) && preview.get(slots[from - 1].mcSlotId)?.gmv == null) from--;
    return { amount: (chain?.amount ?? 0) + g, fromMs: chain?.fromMs ?? slots[from].startMs, toMs: prev.endMs };
  }
  return s.gmvBefore;
}

const VIEW_KEY = "glory_proof_view";
const MC_KEY = "glory_proof_mc";
const TAB_CLS = "gap-1.5 rounded-full! px-3 text-[13px] font-semibold whitespace-nowrap text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!";

/**
 * หน้าหลักฐานไลฟ์ (ใช้ทำเบิก): แนบรูปแดชบอร์ด TikTok LIVE / Shopee Live + เวลาเริ่ม/จบจริง เข้า slot ของ Mc
 *   Admin เห็นเฉพาะ slot ที่ตัวเองเป็น Admin / Owner ฝั่ง Mc เห็นทุก slot
 *   onTrend = ไปหน้าเจาะไลฟ์ (อัปโหลดไฟล์ให้ GMV ของ TikTok ขึ้น) ไม่มีสิทธิ์ = ไม่มีปุ่ม
 *   มุมมอง "รายวัน" (เดิม) / "ราย Mc · Shopee" (2026-11-17: Admin Shopee ได้รูปแดชบอร์ดมาเป็นรายคน ไล่ทีละวันลำบาก)
 */
export function ProofPage({ onTrend }: { onTrend?: () => void }) {
  const [date, setDate] = useState(() => todayKey());
  const view = useLocal(VIEW_KEY) === "mc" ? "mc" : "day";
  return (
    <div className="pb-28">
      <ToggleGroup
        type="single" spacing={1} aria-label="มุมมอง" data-tour="proof-view" value={view}
        onValueChange={(v) => { if (v) writeLocal(VIEW_KEY, v); }}
        className="mb-2 rounded-full border bg-card p-1"
      >
        <ToggleGroupItem value="day" className={TAB_CLS}>รายวัน</ToggleGroupItem>
        <ToggleGroupItem value="mc" className={TAB_CLS}>ราย Mc · Shopee</ToggleGroupItem>
      </ToggleGroup>
      {view === "mc"
        ? <ShopeeMcView date={date} onOpenDay={(d) => { setDate(d); writeLocal(VIEW_KEY, "day"); }} />
        : <DayView date={date} onDate={setDate} onTrend={onTrend} />}
    </div>
  );
}

/** ลบหลักฐาน (ถามยืนยันก่อน) ใช้ทั้งมุมมองรายวัน / ราย Mc */
function useRemoveProof(onDone: () => void) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  async function remove(s: ProofSlot) {
    if (!s.proof) return;
    const ok = await confirm({
      title: `ลบหลักฐานไลฟ์ ${proofTime(s.proof)} ?`,
      description: "ถ้ารูปนี้ผูกกับหลาย slot จะหายจากทุก slot",
      confirmText: "ลบหลักฐาน",
      destructive: true,
    });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/proofs", { id: s.proof.id }, "DELETE");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onDone();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return { busy, remove };
}

/** การ์ด slot หนึ่ง: เวลา / Mc / Admin + สถานะหลักฐาน + GMV (ใช้ทั้งมุมมองรายวัน / ราย Mc) */
function SlotCard({ s, on, canEdit, editTrend = false, now, showAdmin, hideMc, busy, onToggle, onRemove, onGmv, onTrend, merge, tour }: {
  s: ProofSlot;
  on: boolean;
  /** slot ข้างเคียงมีหลักฐานแล้ว = ปุ่มรวบเข้ารูปเดียวกัน (label = เวลาของ slot นั้น) */
  merge?: { label: string; onClick: () => void };
  /** คำแนะนำการใช้เว็บชี้การ์ดนี้ (การ์ดเดียวของวัน): proof-slot = แนบได้ · proof-slot-view = ดูได้อย่างเดียว */
  tour?: string;
  canEdit: boolean;
  /** แก้ยอดที่มาจากไฟล์เจาะไลฟ์ได้ (Owner ที่จัดการได้ทุก slot) */
  editTrend?: boolean;
  now: number;
  showAdmin: boolean;
  hideMc?: boolean;
  busy: boolean;
  onToggle: () => void;
  onRemove: () => void;
  onGmv: () => void;
  onTrend?: () => void;
}) {
  const ended = s.endMs <= now, started = s.startMs <= now;
  // TikTok: ยอดมาจากไฟล์เจาะไลฟ์อย่างเดียว ไม่มีช่องกรอก (ผู้ใช้ขอ 2026-12-14) · Owner แก้ได้เฉพาะคิวที่มียอดแล้ว (ไฟล์ไม่ตรงจริง)
  const trend = isTrendPlatform(s.platform), waiting = trend && !s.gmv && !s.gmvCoveredBy;
  const canGmv = canEdit && (trend ? editTrend && !!s.gmv : (started || !!s.gmv) && (!s.gmv?.source || editTrend));
  const pickable = !s.salaried && canEdit && started;
  return (
    <div data-tour={tour} className={cn("flex items-start gap-3 rounded-xl border bg-card p-3 shadow-card", on && "border-primary ring-1 ring-primary")}>
      {!pickable ? <span aria-hidden className="mt-0.5 size-5 shrink-0" /> : (
        <Checkbox checked={on} onCheckedChange={onToggle} aria-label={`เลือก ${s.platform} ${s.date} ${s.start}–${s.end}`} className="mt-0.5 size-5" />
      )}
      <div className="min-w-0 flex-1 text-sm">
        <button type="button" onClick={onToggle} disabled={!pickable} className="text-left disabled:cursor-default">
          <span className="font-bold tabular-nums">{s.start}–{s.end}</span>
          {hideMc ? null : <span className="ml-2">{s.mcName || "—"}</span>}
          {showAdmin && s.adminName ? <span className="ml-2 text-muted-foreground">Admin {s.adminName}</span> : null}
        </button>
        {s.proof ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <a
              href={`/api/proofs/image?id=${s.proof.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-semibold text-success underline"
            >
              <CheckIcon className="size-3.5" />ไลฟ์จริง {proofTime(s.proof)} (ดูรูป)
            </a>
            {s.proof.driveUrl ? (
              <a href={s.proof.driveUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline">
                Google Drive
              </a>
            ) : null}
            <span className="text-muted-foreground">แนบโดย {s.proof.by}</span>
            {s.proof.canDelete ? (
              // ปุ่มลบอยู่ชิดขวา ห่างจากปุ่ม "แก้ GMV" กันกดพลาดบนจอสัมผัส
              <Button variant="ghost" size="sm" disabled={busy} onClick={onRemove} className="ml-auto text-destructive pointer-coarse:min-h-9">
                ลบหลักฐาน
              </Button>
            ) : null}
          </div>
        ) : s.salaried ? <div className="mt-1 text-xs text-muted-foreground">Mc ประจำ ไม่ต้องแนบหลักฐาน</div>
          : !started ? <div className="mt-1 text-xs text-muted-foreground">ยังไม่ถึงเวลาไลฟ์ (แนบหลักฐานได้หลังเริ่มไลฟ์)</div>
            : !ended ? <div className="mt-1 text-xs text-muted-foreground">กำลังไลฟ์ · แนบหลักฐานได้เมื่อจบไลฟ์</div>
              : (
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                  <span className="font-semibold text-destructive">ยังไม่มีหลักฐาน</span>
                  {merge ? (
                    <Button variant="outline" size="sm" disabled={busy} onClick={merge.onClick} className="bg-card pointer-coarse:min-h-9">
                      รวบเข้าหลักฐาน {merge.label}
                    </Button>
                  ) : null}
                </div>
              )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs pointer-coarse:mt-2">
          {s.gmv ? (
            <span className="font-semibold tabular-nums">
              GMV {gmvText(s.gmv)}
              {s.gmv.source ? (
                <span className="ml-1.5 font-normal text-muted-foreground">{s.gmv.source === "trend" ? "จากไฟล์เจาะไลฟ์" : "แก้เอง ไม่ได้ใช้ยอดจากไฟล์เจาะไลฟ์"}</span>
              ) : null}
            </span>
          ) : waiting && ended ? (
            <>
              <span className="font-semibold text-warning-foreground">GMV รอไฟล์เจาะไลฟ์</span>
              {onTrend ? (
                <Button variant="link" size="sm" onClick={onTrend} className="h-auto p-0 text-xs pointer-coarse:min-h-9">อัปโหลดไฟล์</Button>
              ) : null}
            </>
          ) : waiting ? (
            <span className="text-muted-foreground">GMV ขึ้นเองเมื่ออัปโหลดไฟล์เจาะไลฟ์</span>
          ) : s.gmvCoveredBy ? (
            <span className="font-semibold text-success">✓ GMV รวมอยู่ในช่วง {s.gmvCoveredBy} (ไลฟ์ต่อเนื่อง {s.mcName})</span>
          ) : ended ? <span className="font-semibold text-warning-foreground">ยังไม่ได้กรอก GMV</span>
            : <span className="text-muted-foreground">ยังไม่ได้กรอก GMV</span>}
          {canGmv ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={onGmv} className="bg-card pointer-coarse:min-h-9">
              {s.gmv ? "แก้ GMV" : s.gmvCoveredBy ? "กรอกแยก" : "กรอก GMV"}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** มุมมองรายวัน (เดิม): เลือกวัน -> slot ทุกช่องของวันนั้น · ไลฟ์ครั้งเดียวคลุมหลาย slot = ติ๊กหลาย slot แล้วแนบรูปเดียว */
function DayView({ date, onDate, onTrend }: { date: string; onDate: (d: string) => void; onTrend?: () => void }) {
  const toast = useToast();
  const [data, setData] = useState<DayData | null>(null);
  const [failed, setFailed] = useState<{ date: string; message: string } | null>(null);
  const [month, setMonth] = useState<{ key: string; days: MonthDay[] } | null>(null);
  const [tick, setTick] = useState(0);
  const [selected, setSelected] = useState<number[]>([]);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [onlyNoGmv, setOnlyNoGmv] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [gmvSlot, setGmvSlot] = useState<ProofSlot | null>(null);
  // เวลาตอนโหลดข้อมูลล่าสุด: slot ที่ยังไม่จบไม่นับว่าขาด / ยังไม่เริ่มแนบหลักฐานไม่ได้
  const [now, setNow] = useState(() => Date.now());
  const reload = () => setTick((n) => n + 1);
  const { busy, remove } = useRemoveProof(reload);
  const monthOf = date.slice(0, 7);

  useEffect(() => {
    let alive = true;
    api<DayData>(`/api/proofs?date=${date}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setFailed(null); setNow(Date.now()); }
      })
      .catch((err) => { if (alive) setFailed({ date, message: (err as Error).message }); });
    return () => { alive = false; };
  }, [date, tick]);

  useEffect(() => {
    let alive = true;
    api<{ days: MonthDay[] }>(`/api/proofs?month=${monthOf}`)
      .then((res) => { if (alive && res.ok) setMonth({ key: monthOf, days: res.days }); })
      .catch(() => {});
    return () => { alive = false; };
  }, [monthOf, tick]);

  const day = data?.date === date ? data : null;
  const error = failed?.date === date ? failed.message : "";
  // แก้ slot นี้ได้หรือไม่ (เซิร์ฟเวอร์รุ่นเก่าไม่ส่ง editable = แก้ได้ทุก slot ที่เห็น)
  const canEditSlot = (s: ProofSlot) => day?.canEdit !== false && (day?.editable == null || day.editable.includes(s.mcSlotId));
  const viewOnly = day?.canEdit === false;
  // แนบได้ แต่วันที่เลือกไม่มี slot ของตัวเอง (เดิมขึ้นว่า "ดูได้อย่างเดียว" เข้าใจผิดว่าไม่มีสิทธิ์)
  const noneMine = !!day && !viewOnly && day.editable != null && !day.editable.length;
  const missingDays = month?.key === monthOf ? month.days.filter((d) => d.done < d.total) : [];
  const noGmvDays = month?.key === monthOf ? month.days.filter((d) => (d.gmvMissing ?? 0) > 0) : [];
  const noFileDays = month?.key === monthOf ? month.days.filter((d) => (d.trendMissing ?? 0) > 0) : [];
  const ended = (s: ProofSlot) => s.endMs <= now;
  const started = (s: ProofSlot) => s.startMs <= now;
  const noGmv = (s: ProofSlot) => ended(s) && !s.gmv && !s.gmvCoveredBy;
  // Mc ประจำ ไม่ต้องแนบหลักฐาน: ไม่นับในจำนวน "มีหลักฐาน" และไม่อยู่ใน "เฉพาะที่ยังไม่มีหลักฐาน"
  // slot ที่ยังไลฟ์ไม่จบ ยังไม่นับว่าขาด (เดิมนับ ทำให้ขึ้น "มีหลักฐาน 0/9" ทั้งที่ยังไม่ถึงเวลา)
  const need = day ? day.slots.filter((s) => !s.salaried && ended(s)) : [];
  const shown = day
    ? day.slots.filter((s) => (!onlyMissing || (!s.salaried && !s.proof && ended(s))) && (!onlyNoGmv || noGmv(s)))
    : [];
  const picked = day ? day.slots.filter((s) => selected.includes(s.mcSlotId)) : [];
  const done = need.filter((s) => s.proof).length;
  // รวบเข้าหลักฐานเดิม (ลืมติ๊กรวมตอนแนบ): ต้องแก้ได้ทุก slot ที่ผูกรูปนั้นอยู่
  const [mergePlan, setMergePlan] = useState<MergePlan | null>(null);
  const planFor = (proofId: number, adding: ProofSlot[]): MergePlan | null => {
    const existing = day ? day.slots.filter((s) => s.proof?.id === proofId) : [];
    return existing.length && existing.every(canEditSlot) ? { proof: existing[0].proof!, existing, adding } : null;
  };
  const pickMerge = mergePick(picked);
  const barMerge = pickMerge ? planFor(pickMerge.proofId, pickMerge.adding) : null;
  const cardMerge = (s: ProofSlot) => {
    const n = day && canEditSlot(s) && ended(s) ? mergeNeighbor(s, day.slots) : null;
    const plan = n?.proof ? planFor(n.proof.id, [s]) : null;
    return n && plan ? { label: `${n.start}–${n.end}`, onClick: () => setMergePlan(plan) } : undefined;
  };

  const platforms = useMemo(() => [...new Set((day?.slots ?? []).map((s) => s.platform))], [day]);
  const groups = platforms
    .map((p) => ({ platform: p, slots: shown.filter((s) => s.platform === p) }))
    .filter((g) => g.slots.length);
  // คำแนะนำการใช้เว็บชี้ slot ที่ติ๊กแนบได้ก่อน · แนบไม่ได้เลย (ดูอย่างเดียว) = slot ที่มีรูปให้ดู
  const canAttach = (s: ProofSlot) => canEditSlot(s) && !s.salaried;
  const cards = groups.flatMap((g) => g.slots);
  const tourSlot = cards.find((s) => canAttach(s) && started(s)) ?? cards.find(canAttach) ?? cards.find((s) => s.proof) ?? cards[0];

  function goTo(next: string) {
    onDate(next);
    setSelected([]);
  }

  function toggle(s: ProofSlot) {
    if (s.salaried || !canEditSlot(s)) return; // Mc ประจำ ไม่ต้องแนบหลักฐาน / ดูได้อย่างเดียว
    if (selected.includes(s.mcSlotId)) return setSelected(selected.filter((x) => x !== s.mcSlotId));
    if (!started(s)) return toast("slot นี้ยังไม่ถึงเวลาไลฟ์ แนบหลักฐานได้หลังเริ่มไลฟ์");
    // ไลฟ์ 1 ครั้ง = 1 แพลตฟอร์ม เลือกคนละแพลตฟอร์ม = เริ่มเลือกใหม่
    if (picked.length && picked[0].platform !== s.platform) {
      toast(`เลือกได้ทีละแพลตฟอร์ม เริ่มเลือกใหม่ที่ ${s.platform}`);
      return setSelected([s.mcSlotId]);
    }
    setSelected([...selected, s.mcSlotId]);
  }

  return (
    <>
      <Notice>
        {viewOnly ? "หลักฐานไลฟ์ของแต่ละ slot — บัญชีนี้ดูได้อย่างเดียว (เปิดดูรูป / ยอด GMV ได้ แต่แนบ / ลบ / กรอก GMV ไม่ได้)"
          : noneMine ? `${date === todayKey() ? "วันนี้" : "วันที่เลือก"}ไม่มี slot ของคุณ · แนบหลักฐานได้ในวันที่คุณเป็น Admin (เลือกวันด้านล่าง)`
          : "แนบรูปแดชบอร์ด TikTok LIVE / Shopee Live (หน้าที่มีวันที่และเวลาเริ่ม–จบไลฟ์) เป็นหลักฐานทำเบิก · ไลฟ์ครั้งเดียวคลุมหลาย slot ให้ติ๊กทุก slot แล้วแนบรูปเดียว · GMV ของ TikTok ไม่ต้องกรอก ระบบดึงจากไฟล์เจาะไลฟ์ (Shopee / Facebook Live ยังต้องกรอก)"}
        {day && !day.all && !noneMine ? " · เห็นเฉพาะ slot ที่คุณเป็น Admin" : ""}
        {day?.all && !viewOnly && !noneMine && day.editable ? " · แก้ได้เฉพาะ slot ที่คุณเป็น Admin" : ""}
      </Notice>

      {day?.all ? <DriveBox tick={tick} canRun={day.editable == null && day.canEdit !== false} /> : null}

      <div data-tour="proof-date" className="my-2 flex flex-wrap items-center gap-2">
        <IconButton label="วันก่อนหน้า" onClick={() => goTo(addDays(date, -1))}><ChevronLeftIcon /></IconButton>
        <DatePicker value={date} onChange={(v) => v && goTo(v)} aria-label="เลือกวันที่" className="w-auto rounded-full" />
        <IconButton label="วันถัดไป" onClick={() => goTo(addDays(date, 1))}><ChevronRightIcon /></IconButton>
        <Button variant="outline" size="lg" className="rounded-full bg-card" onClick={() => goTo(todayKey())}>วันนี้</Button>
      </div>

      {month?.key === monthOf ? (
        <div data-tour={missingDays.length ? "proof-missing" : undefined} className="my-2 flex flex-wrap items-center gap-1.5 text-xs">
          {missingDays.length ? (
            <>
              <span className="font-semibold text-destructive">ยังขาดหลักฐานเดือนนี้:</span>
              {missingDays.map((d) => (
                <Button
                  key={d.date}
                  variant="outline"
                  size="xs"
                  onClick={() => goTo(d.date)}
                  className={cn("rounded-full bg-card font-semibold", d.date === date && "border-primary bg-secondary text-primary")}
                >
                  {fmtDayMonth.format(parseKey(d.date))} · ขาด {d.total - d.done}
                </Button>
              ))}
            </>
          ) : month.days.some((d) => d.total) ? <span className="font-semibold text-success">เดือนนี้แนบหลักฐานครบทุก slot แล้ว ✓</span> : null}
        </div>
      ) : null}
      {noFileDays.length ? (
        <div data-tour="proof-missing" className="my-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-warning-foreground">TikTok รอไฟล์เจาะไลฟ์:</span>
          {noFileDays.map((d) => (
            <Button
              key={d.date}
              variant="outline"
              size="xs"
              onClick={() => { goTo(d.date); setOnlyNoGmv(true); }}
              className={cn("rounded-full bg-card font-semibold", d.date === date && onlyNoGmv && "border-primary bg-secondary text-primary")}
            >
              {fmtDayMonth.format(parseKey(d.date))} · {d.trendMissing} slot
            </Button>
          ))}
          {onTrend ? <Button variant="link" size="xs" onClick={onTrend} className="h-auto px-1 font-semibold">อัปโหลดไฟล์เจาะไลฟ์</Button> : null}
        </div>
      ) : null}
      {noGmvDays.length ? (
        <div data-tour="proof-missing" className="my-2 flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-semibold text-warning-foreground">ยังไม่ได้กรอก GMV:</span>
          {noGmvDays.map((d) => (
            <Button
              key={d.date}
              variant="outline"
              size="xs"
              onClick={() => { goTo(d.date); setOnlyNoGmv(true); }}
              className={cn("rounded-full bg-card font-semibold", d.date === date && onlyNoGmv && "border-primary bg-secondary text-primary")}
            >
              {fmtDayMonth.format(parseKey(d.date))} · {d.gmvMissing} slot
            </Button>
          ))}
        </div>
      ) : null}

      <h2 className="mt-3 flex flex-wrap items-center gap-2 font-bold">
        {fmtDayLong.format(parseKey(date))}
        <DayBadge label={relLabel(date)} />
        {day?.slots.length ? (
          <span className={cn("ml-auto text-xs font-medium", done === need.length ? "text-success" : "text-muted-foreground")}>
            {need.length ? `มีหลักฐาน ${done}/${need.length} slot ที่จบแล้ว` : "ยังไม่มี slot ที่ไลฟ์จบ"}
          </span>
        ) : null}
      </h2>
      {/* แท็บกรองพร้อมจำนวน (แบบคลิปตัวอย่าง 2026-11-12 แทนช่องติ๊ก 2 ช่อง) — เลือกได้ทีละแบบ */}
      {day?.slots.length ? (
        <ToggleGroup
          type="single" spacing={1} aria-label="กรอง slot" data-tour="proof-filter"
          value={onlyMissing ? "missing" : onlyNoGmv ? "nogmv" : "all"}
          onValueChange={(v) => { if (!v) return; setOnlyMissing(v === "missing"); setOnlyNoGmv(v === "nogmv"); }}
          className="no-scrollbar mt-2 max-w-full overflow-x-auto rounded-full border bg-card p-1"
        >
          {([
            ["all", "ทั้งหมด", day.slots.length],
            ["missing", "ยังไม่มีหลักฐาน", day.slots.filter((s) => !s.salaried && !s.proof && ended(s)).length],
            ["nogmv", "ยังไม่มี GMV", day.slots.filter(noGmv).length],
          ] as const).map(([id, text, n]) => (
            <ToggleGroupItem
              key={id} value={id}
              className="gap-1.5 rounded-full! px-3 text-[13px] font-semibold whitespace-nowrap text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!"
            >
              {text}
              <span className={cn("rounded-full px-1.5 text-[11px] leading-[18px] tabular-nums", id !== "all" && n ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{n}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      ) : null}

      {error && !day ? (
        <LoadError title="โหลดข้อมูลไม่สำเร็จ" message={error} onRetry={reload} />
      ) : !day ? (
        <LoadingBlock />
      ) : !day.slots.length ? (
        <StateBox title="วันนี้ไม่มี slot ให้แนบหลักฐาน">
          {day.all ? "ไม่มี slot ที่มี Mc ไลฟ์ในวันนี้" : "วันนี้คุณไม่ได้เป็น Admin ใน slot ไหน"}
        </StateBox>
      ) : !groups.length ? (
        <StateBox
          title={onlyMissing && onlyNoGmv ? "ไม่มี slot ที่ขาดทั้งหลักฐานและ GMV ✓" : onlyNoGmv ? "GMV ครบทุก slot ที่จบแล้ว ✓" : "แนบหลักฐานครบทุก slot ที่จบแล้ว ✓"}
        />
      ) : (
        <div className="mt-3 space-y-4">
          {groups.map((g) => (
            <section key={g.platform}>
              <div className="mb-1.5"><PlatformBadge name={g.platform} index={platforms.indexOf(g.platform)} /></div>
              <div className="space-y-1.5">
                {g.slots.map((s) => (
                  <SlotCard
                    key={s.mcSlotId}
                    tour={s === tourSlot ? (canAttach(s) ? "proof-slot" : "proof-slot-view") : undefined}
                    s={s}
                    on={selected.includes(s.mcSlotId)}
                    canEdit={canEditSlot(s)}
                    editTrend={day.canEdit !== false && day.editable == null}
                    onTrend={onTrend}
                    now={now}
                    showAdmin={day.all}
                    busy={busy}
                    onToggle={() => toggle(s)}
                    onRemove={() => remove(s)}
                    onGmv={() => setGmvSlot(s)}
                    merge={cardMerge(s)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {picked.length ? (
        <div className="slot-bar-open app-bar fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur">
          {/* ติ๊กรวม slot ที่มีหลักฐานแล้ว + slot ที่ยังไม่มี = รวบเข้ารูปเดิมได้ (มือถือ: ปุ่มลงบรรทัดใหม่) */}
          <div className={cn("mx-auto flex max-w-[760px] items-center gap-2", barMerge && "flex-wrap sm:flex-nowrap")}>
            <div className={cn("min-w-0 flex-1 text-sm", barMerge && "basis-full sm:basis-0")}>
              <strong>เลือก {picked.length} slot</strong>
              <span className="block truncate text-xs text-muted-foreground">
                {picked[0].platform} · {picked.map((s) => `${s.start}–${s.end}`).join(", ")}
              </span>
            </div>
            <Button variant="outline" size="lg" onClick={() => setSelected([])}>ล้าง</Button>
            {barMerge ? (
              <>
                <Button variant="outline" size="lg" className="ml-auto sm:ml-0" onClick={() => setUploadOpen(true)}>แนบรูปใหม่</Button>
                <Button size="lg" onClick={() => setMergePlan(barMerge)}>รวบเข้าหลักฐานเดิม</Button>
              </>
            ) : <Button size="lg" onClick={() => setUploadOpen(true)}>แนบหลักฐาน</Button>}
          </div>
        </div>
      ) : null}

      {mergePlan ? (
        <MergeDialog
          plan={mergePlan}
          onClose={(saved) => {
            setMergePlan(null);
            if (saved) { setSelected([]); reload(); }
          }}
        />
      ) : null}

      {gmvSlot ? (
        <GmvDialog
          slot={gmvSlot}
          onClose={(saved) => {
            setGmvSlot(null);
            if (saved) reload();
          }}
        />
      ) : null}

      {uploadOpen && picked.length ? (
        <UploadDialog
          slots={[...picked].sort((a, b) => a.startMs - b.startMs)}
          onClose={(saved) => {
            setUploadOpen(false);
            if (saved) { setSelected([]); reload(); }
          }}
        />
      ) : null}
    </>
  );
}

type McData = { month: string; all: boolean; canEdit?: boolean; editable?: number[] | null; slots: ProofSlot[] };
type McFilter = "all" | "missing" | "nogmv";

/**
 * มุมมองราย Mc (Shopee เท่านั้น): เลือกเดือน + Mc -> คิว Shopee ทั้งเดือนของคนนั้นในหน้าเดียว (ไม่ต้องไล่ทีละวัน)
 *   แนบหลักฐานทีละคิวต่อเนื่อง (ProofQueue) รูปเดียวใช้ต่อหลายคิวได้ · กรอก GMV ที่ขาดทีเดียวหลายคิว (GmvBatchDialog)
 */
function ShopeeMcView({ date, onOpenDay }: { date: string; onOpenDay: (d: string) => void }) {
  const [month, setMonth] = useState(() => date.slice(0, 7));
  const [data, setData] = useState<McData | null>(null);
  const [failed, setFailed] = useState<{ month: string; message: string } | null>(null);
  const [tick, setTick] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [filter, setFilter] = useState<McFilter>("all");
  const [selected, setSelected] = useState<number[]>([]);
  const [queue, setQueue] = useState<ProofSlot[] | null>(null);
  const [gmvSlot, setGmvSlot] = useState<ProofSlot | null>(null);
  const [gmvBatch, setGmvBatch] = useState<ProofSlot[] | null>(null);
  const reload = () => setTick((n) => n + 1);
  const { busy, remove } = useRemoveProof(reload);
  const stored = useLocal(MC_KEY);

  useEffect(() => {
    let alive = true;
    api<McData>(`/api/proofs?month=${month}&app=shopee`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setFailed(null); setNow(Date.now()); }
      })
      .catch((err) => { if (alive) setFailed({ month, message: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, tick]);

  const cur = data?.month === month ? data : null;
  const error = failed?.month === month ? failed.message : "";
  const canEditSlot = (s: ProofSlot) => cur?.canEdit !== false && (cur?.editable == null || cur.editable.includes(s.mcSlotId));
  const ended = (s: ProofSlot) => s.endMs <= now;
  const needProof = (s: ProofSlot) => !s.salaried && ended(s) && !s.proof;
  const noGmv = (s: ProofSlot) => ended(s) && !s.gmv && !s.gmvCoveredBy;

  // รายชื่อ Mc ที่มีคิว Shopee เดือนนี้ + จำนวนคิวที่ยังค้าง (ขาดหลักฐาน หรือยังไม่กรอก GMV)
  const people = (() => {
    const m = new Map<string, { name: string; total: number; todo: number }>();
    for (const s of cur?.slots ?? []) {
      if (!s.mcName) continue;
      const p = m.get(s.mcName) ?? { name: s.mcName, total: 0, todo: 0 };
      p.total++;
      if (needProof(s) || noGmv(s)) p.todo++;
      m.set(s.mcName, p);
    }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, "th"));
  })();
  const mc = people.find((p) => p.name === stored)?.name ?? people[0]?.name ?? "";
  const mine = (cur?.slots ?? []).filter((s) => s.mcName === mc);
  const shown = mine.filter((s) => filter === "all" || (filter === "missing" ? needProof(s) : noGmv(s)));
  const days = [...new Set(shown.map((s) => s.date))].map((d) => ({ date: d, slots: shown.filter((s) => s.date === d) }));
  const picked = mine.filter((s) => selected.includes(s.mcSlotId)).sort((a, b) => a.startMs - b.startMs);
  const todoProof = mine.filter((s) => needProof(s) && canEditSlot(s));
  const todoGmv = mine.filter((s) => noGmv(s) && canEditSlot(s));
  const needAll = mine.filter((s) => !s.salaried && ended(s));
  const endedAll = mine.filter(ended);

  function pickMc(name: string) {
    writeLocal(MC_KEY, name);
    setSelected([]);
    setFilter("all");
  }
  function goMonth(next: string) {
    setMonth(next);
    setSelected([]);
  }
  function toggle(s: ProofSlot) {
    setSelected(selected.includes(s.mcSlotId) ? selected.filter((x) => x !== s.mcSlotId) : [...selected, s.mcSlotId]);
  }

  return (
    <>
      <Notice>
        เลือก Mc แล้วเห็นคิว Shopee ทั้งเดือนของคนนั้นในหน้าเดียว ไม่ต้องเปลี่ยนวันทีละวัน
        · กด &quot;แนบหลักฐานที่ขาด&quot; แล้วระบบจะพาไปทีละคิว ถ้ารูปแดชบอร์ดรูปเดียวมีหลายไลฟ์ ใช้รูปเดิมต่อได้เลย
      </Notice>

      <div className="my-2 flex flex-wrap items-center gap-2">
        <IconButton label="เดือนก่อนหน้า" onClick={() => goMonth(monthKey(-1, month))}><ChevronLeftIcon /></IconButton>
        <span className="min-w-36 text-center font-bold">{monthLabel(month)}</span>
        <IconButton label="เดือนถัดไป" onClick={() => goMonth(monthKey(1, month))}><ChevronRightIcon /></IconButton>
        {month !== monthKey() ? (
          <Button variant="outline" size="lg" className="rounded-full bg-card" onClick={() => goMonth(monthKey())}>เดือนนี้</Button>
        ) : null}
      </div>

      {error && !cur ? (
        <LoadError title="โหลดข้อมูลไม่สำเร็จ" message={error} onRetry={reload} />
      ) : !cur ? (
        <LoadingBlock />
      ) : !people.length ? (
        <StateBox title="เดือนนี้ไม่มีคิว Shopee">
          {cur.all ? "ยังไม่มีคิว Shopee ที่มี Mc ไลฟ์ในเดือนนี้" : "เดือนนี้คุณไม่ได้เป็น Admin ในคิว Shopee ไหน"}
        </StateBox>
      ) : (
        <>
          <div className="my-2 flex flex-wrap gap-1.5" role="group" aria-label="เลือก Mc">
            {people.map((p) => (
              <Button
                key={p.name}
                variant="outline"
                size="sm"
                aria-pressed={p.name === mc}
                onClick={() => pickMc(p.name)}
                className={cn("gap-1.5 rounded-full bg-card font-semibold", p.name === mc && "border-primary bg-secondary text-primary")}
              >
                {p.name.replace(/^Mc\s*/, "")}
                {p.todo ? (
                  <span className="rounded-full bg-destructive px-1.5 text-[11px] leading-[18px] text-white tabular-nums" title={`ค้าง ${p.todo} คิว`}>{p.todo}</span>
                ) : <CheckIcon className="size-3.5 text-success" aria-label="ครบแล้ว" />}
              </Button>
            ))}
          </div>

          <h2 className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-1 font-bold">
            {mc}
            <span className="text-xs font-medium text-muted-foreground">
              {mine.length} คิว · มีหลักฐาน {needAll.filter((s) => s.proof).length}/{needAll.length}
              {" "}· กรอก GMV {endedAll.filter((s) => !noGmv(s)).length}/{endedAll.length} (นับคิวที่จบแล้ว)
            </span>
          </h2>

          {todoProof.length || todoGmv.length ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {todoProof.length ? (
                <Button size="lg" onClick={() => setQueue(todoProof)}>แนบหลักฐานที่ขาด ทีละคิว ({todoProof.length})</Button>
              ) : null}
              {todoGmv.length ? (
                <Button variant="outline" size="lg" className="bg-card" onClick={() => setGmvBatch(todoGmv)}>กรอก GMV ที่ขาด ({todoGmv.length})</Button>
              ) : null}
            </div>
          ) : null}

          <ToggleGroup
            type="single" spacing={1} aria-label="กรอง คิว" value={filter}
            onValueChange={(v) => { if (v) setFilter(v as McFilter); }}
            className="no-scrollbar mt-3 max-w-full overflow-x-auto rounded-full border bg-card p-1"
          >
            {([
              ["all", "ทั้งหมด", mine.length],
              ["missing", "ยังไม่มีหลักฐาน", mine.filter(needProof).length],
              ["nogmv", "ยังไม่กรอก GMV", mine.filter(noGmv).length],
            ] as const).map(([id, text, n]) => (
              <ToggleGroupItem key={id} value={id} className={TAB_CLS}>
                {text}
                <span className={cn("rounded-full px-1.5 text-[11px] leading-[18px] tabular-nums", id !== "all" && n ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground")}>{n}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>

          {!days.length ? (
            <StateBox title={filter === "nogmv" ? "กรอก GMV ครบทุกคิวที่จบแล้ว ✓" : "แนบหลักฐานครบทุกคิวที่จบแล้ว ✓"} />
          ) : (
            <div className="mt-3 space-y-4">
              {days.map((d) => (
                <section key={d.date}>
                  <h3 className="mb-1.5 flex items-center gap-2 text-sm font-bold">
                    {fmtDayLong.format(parseKey(d.date))}
                    <DayBadge label={relLabel(d.date)} />
                    <Button variant="link" size="xs" className="ml-auto h-auto px-0" onClick={() => onOpenDay(d.date)}>ดูทั้งวัน</Button>
                  </h3>
                  <div className="space-y-1.5">
                    {d.slots.map((s) => (
                      <SlotCard
                        key={s.mcSlotId}
                        s={s}
                        on={selected.includes(s.mcSlotId)}
                        canEdit={canEditSlot(s)}
                        now={now}
                        showAdmin={cur.all}
                        hideMc
                        busy={busy}
                        onToggle={() => toggle(s)}
                        onRemove={() => remove(s)}
                        onGmv={() => setGmvSlot(s)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      {picked.length ? (
        <div className="slot-bar-open app-bar fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 px-4 pt-3 pb-[calc(12px+env(safe-area-inset-bottom))] backdrop-blur">
          <div className="mx-auto flex max-w-[760px] items-center gap-2">
            <div className="min-w-0 flex-1 text-sm">
              <strong>เลือก {picked.length} คิว</strong>
              <span className="block truncate text-xs text-muted-foreground">
                {picked.map((s) => `${fmtDayMonth.format(parseKey(s.date))} ${s.start}`).join(", ")}
              </span>
            </div>
            <Button variant="outline" size="lg" onClick={() => setSelected([])}>ล้าง</Button>
            <Button size="lg" onClick={() => setQueue(picked)}>แนบทีละคิว</Button>
          </div>
        </div>
      ) : null}

      {gmvSlot ? (
        <GmvDialog
          slot={gmvSlot}
          onClose={(saved) => {
            setGmvSlot(null);
            if (saved) reload();
          }}
        />
      ) : null}

      {gmvBatch ? (
        <GmvBatchDialog
          slots={gmvBatch}
          onClose={(saved) => {
            setGmvBatch(null);
            if (saved) reload();
          }}
        />
      ) : null}

      {queue?.length ? (
        <ProofQueue
          slots={queue}
          onClose={(saved) => {
            setQueue(null);
            setSelected([]);
            if (saved) reload();
          }}
        />
      ) : null}
    </>
  );
}

type Img = { blob: Blob; url: string };
/** โหมดทีละคิว: คิวที่ n จาก total · image = รูปของคิวก่อนหน้า (ใช้ต่อได้ ถ้ารูปแดชบอร์ดรูปเดียวมีหลายไลฟ์) */
type QueueStep = { n: number; total: number; image: Img | null; onNext: (image: Img) => void; onSkip: () => void };

/** แนบหลักฐานทีละคิว (มุมมองราย Mc): บันทึกแล้วไปคิวถัดไปเอง · onClose(จำนวนคิวที่บันทึก) */
function ProofQueue({ slots, onClose }: { slots: ProofSlot[]; onClose: (saved: number) => void }) {
  const [i, setI] = useState(0);
  const [image, setImage] = useState<Img | null>(null);
  const [saved, setSaved] = useState(0);
  const s = slots[i];
  const last = i + 1 >= slots.length;
  return (
    <UploadDialog
      key={s.mcSlotId}
      slots={[s]}
      onClose={() => onClose(saved)}
      step={{
        n: i + 1,
        total: slots.length,
        image,
        onNext: (img) => {
          setImage(img);
          if (last) return onClose(saved + 1);
          setSaved(saved + 1);
          setI(i + 1);
        },
        onSkip: () => (last ? onClose(saved) : setI(i + 1)),
      }}
    />
  );
}

/** กรอก GMV หลายคิวในหน้าต่างเดียว (คิวที่ยังไม่กรอก) ส่งทีละ 12 คิวตามที่ server รับ */
function GmvBatchDialog({ slots, onClose }: { slots: ProofSlot[]; onClose: (saved: boolean) => void }) {
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<number, GmvDraft>>(() => Object.fromEntries(slots.map((s) => [s.mcSlotId, draftOf(s)])));
  const [busy, setBusy] = useState(false);
  const preview = previewGmv(slots, drafts);
  const filled = slots.filter((s) => drafts[s.mcSlotId].input.trim());
  const bad = filled.some((s) => preview.get(s.mcSlotId)?.error);

  async function save() {
    if (!filled.length || bad) return;
    setBusy(true);
    let n = 0;
    try {
      const warns: string[] = [];
      for (let i = 0; i < filled.length; i += 12) {
        const items = filled.slice(i, i + 12).map((s) => ({ id: s.mcSlotId, ...drafts[s.mcSlotId] }));
        const res = await api<{ message: string; warning?: string }>("/api/proofs", { items }, "PATCH");
        if (!res.ok) throw new Error(n ? `บันทึกไปแล้ว ${n} คิว แต่ที่เหลือไม่สำเร็จ: ${res.message}` : res.message);
        n += items.length;
        if (res.warning) warns.push(res.warning);
      }
      toast(`บันทึก GMV ${n} คิวแล้ว`);
      for (const w of warns) toast(w, "error");
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      if (n) onClose(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      onClose={() => onClose(false)}
      busy={busy}
      title={`กรอก GMV ${slots.length} คิว`}
      description={`${slots[0].platform} · ${slots[0].mcName} · กรอกยอดจากแดชบอร์ดของแต่ละคิว ช่องที่เว้นว่างไว้จะไม่บันทึก`}
    >
      <DialogBody className="space-y-2">
        {slots.map((s) => {
          const id = `gmv-batch-${s.mcSlotId}`;
          const d = drafts[s.mcSlotId];
          const r = d.input.trim() ? preview.get(s.mcSlotId) : undefined;
          return (
            <div key={s.mcSlotId} className="rounded-lg border p-2.5">
              <div className="flex items-center gap-2">
                <Label htmlFor={id} className="min-w-0 flex-1 leading-snug">
                  <span className="tabular-nums">{fmtDayShort.format(parseKey(s.date))} · {s.start}–{s.end}</span>
                  {s.proof ? (
                    <a href={`/api/proofs/image?id=${s.proof.id}`} target="_blank" rel="noopener noreferrer" className="ml-2 text-xs font-semibold text-success underline">
                      ดูรูป
                    </a>
                  ) : null}
                </Label>
                <Input
                  id={id}
                  inputMode="decimal"
                  value={d.input}
                  disabled={busy}
                  placeholder="เช่น 47295"
                  onChange={(e) => setDrafts({ ...drafts, [s.mcSlotId]: { ...d, input: e.target.value } })}
                  aria-invalid={!!r?.error}
                  className="w-36 shrink-0"
                />
              </div>
              {r ? (
                <p className={cn("mt-1 text-right text-xs", r.error ? "font-semibold text-destructive" : "text-muted-foreground")}>
                  {r.error || <>GMV <strong className="text-foreground tabular-nums">{fmtGmv(r.gmv ?? 0)}</strong></>}
                </p>
              ) : null}
            </div>
          );
        })}
      </DialogBody>
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>ยกเลิก</Button>
        <Button size="lg" disabled={busy || !filled.length || bad} onClick={save}>
          {busy ? "กำลังบันทึก..." : filled.length ? `บันทึก ${filled.length} คิว` : "กรอกอย่างน้อย 1 คิว"}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

type DriveInfo = { pending: number; error: string | null; folderUrl: string | null };

/** Owner: สถานะสำเนารูปใน Google Drive + ปุ่มอัปที่ค้าง + ลิงก์โฟลเดอร์ (ปี > เดือน > Mc) */
function DriveBox({ tick, canRun }: { tick: number; canRun: boolean }) {
  const toast = useToast();
  const [info, setInfo] = useState<DriveInfo | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api<DriveInfo>("/api/proofs/drive")
      .then((res) => { if (alive && res.ok) setInfo(res); })
      .catch(() => {});
    return () => { alive = false; };
  }, [tick]);

  async function run() {
    setBusy(true);
    try {
      // ทำทีละ 20 รูป จนหมด (สูงสุด 15 รอบ)
      for (let i = 0; i < 15; i++) {
        const res = await api<DriveInfo & { done: number; failed: number; remaining: number; busy?: boolean }>("/api/proofs/drive", {});
        if (!res.ok) throw new Error(res.message);
        setInfo(res);
        if (res.busy) { toast("ระบบกำลังอัปอยู่แล้ว รอสักครู่แล้วลองใหม่"); break; }
        if (res.failed && !res.done) throw new Error(res.error ?? "อัปไม่สำเร็จ");
        if (!res.pending || !res.done) break;
      }
      toast("ส่งรูปขึ้น Google Drive แล้ว");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  if (!info) return null;
  return (
    <div className="my-2 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border bg-card px-3 py-2 text-sm">
      <span className="font-semibold">Google Drive</span>
      {info.pending ? (
        <span className={info.error ? "text-destructive" : "text-muted-foreground"}>
          ยังไม่ได้อัป {info.pending} slot{info.error ? ` · ${info.error}` : ""}
        </span>
      ) : <span className="text-success">อัปครบแล้ว ✓</span>}
      <span className="ml-auto flex gap-2">
        {info.folderUrl ? (
          <Button variant="outline" size="sm" asChild>
            <a href={info.folderUrl} target="_blank" rel="noopener noreferrer">เปิดโฟลเดอร์</a>
          </Button>
        ) : null}
        {info.pending && canRun ? (
          <Button size="sm" disabled={busy} onClick={run}>{busy ? "กำลังอัป..." : "ส่งรูปขึ้น Google Drive"}</Button>
        ) : null}
      </span>
    </div>
  );
}

/** ตรวจเวลาเริ่ม–จบที่กรอก: invalid = บันทึกไม่ได้ · spanText = ไลฟ์ยาวเท่าไร · warn = เตือน (ไม่บล็อก) */
function checkLiveTime(start: string, end: string, slots: ProofSlot[], openedAt: number) {
  const startMs = fromInput(start), endMs = fromInput(end);
  const span = endMs - startMs;
  const invalid = !start || !end || Number.isNaN(span) ? "ใส่เวลาเริ่มและจบให้ครบ"
    : span <= 0 ? "เวลาจบต้องหลังเวลาเริ่ม" : span > 24 * 3600_000 ? "ช่วงเวลายาวเกิน 24 ชั่วโมง ตรวจวันที่อีกครั้ง" : "";
  const spanText = invalid ? "" : (() => {
    const s = Math.round(span / 1000);
    return `${Math.floor(s / 3600)} ชม. ${Math.floor((s % 3600) / 60)} นาที ${s % 60} วินาที`;
  })();
  // เตือน (ไม่บล็อก): เวลาในอนาคต / ไม่ทับเวลา slot ที่เลือกเลย = น่าจะกรอกวันที่หรือเลือก slot ผิด
  const warn = invalid ? ""
    : endMs > openedAt + 5 * 60_000 ? "เวลาจบไลฟ์ที่กรอกเป็นเวลาในอนาคต ตรวจเวลาอีกครั้ง"
      : !slots.some((s) => startMs < s.endMs && endMs > s.startMs) ? "เวลาเริ่ม–จบที่กรอกไม่ทับเวลา slot ที่เลือกเลย ตรวจวันที่ / เวลา หรือ slot ที่เลือกอีกครั้ง"
        : "";
  return { invalid, spanText, warn };
}

/** ช่องเวลาเริ่ม / จบไลฟ์จริง (ช่องสีเหลือง = ระบบเติมจากเวลา slot ยังไม่ได้แก้) ใช้ทั้งแนบหลักฐาน / รวบเข้าหลักฐานเดิม */
function LiveTimeFields({ start, end, touched, busy, invalid, spanText, warn, onStart, onEnd }: {
  start: string; end: string; touched: { start: boolean; end: boolean }; busy: boolean;
  invalid: string; spanText: string; warn: string;
  onStart: (v: string) => void; onEnd: (v: string) => void;
}) {
  const untouched = !touched.start || !touched.end;
  const prefillCls = "border-warning-border bg-warning/40";
  return (
    <>
      <div className="grid gap-2 sm:grid-cols-2">
        <div>
          <Label htmlFor="proof-start" className="mb-1.5">เริ่มไลฟ์จริง</Label>
          <Input
            id="proof-start" type="datetime-local" step={1} value={start} disabled={busy}
            className={cn(!touched.start && prefillCls)} onChange={(e) => onStart(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor="proof-end" className="mb-1.5">จบไลฟ์จริง</Label>
          <Input
            id="proof-end" type="datetime-local" step={1} value={end} disabled={busy}
            className={cn(!touched.end && prefillCls)} onChange={(e) => onEnd(e.target.value)}
          />
        </div>
      </div>
      <Notice variant={invalid || untouched ? "warning" : "info"}>
        {invalid || (
          <>
            ไลฟ์จริง <strong>{spanText}</strong>
            {untouched
              ? <> · <strong>ช่องสีเหลืองยังเป็นเวลาตาม slot ที่ระบบเติมไว้</strong> ตรวจ / แก้ให้ตรงกับเวลาเริ่ม–จบในแดชบอร์ด</>
              : " · ตรวจให้ตรงกับเวลาในรูป"}
          </>
        )}
      </Notice>
      {warn ? <Notice variant="warning" className="font-semibold">{warn}</Notice> : null}
    </>
  );
}

/** หลักฐานที่จะรวบ slot เข้าไป: existing = slot ของวันนี้ที่ผูกรูปนี้อยู่แล้ว · adding = slot ที่ยังไม่มีหลักฐาน */
type MergePlan = { proof: ProofInfo; existing: ProofSlot[]; adding: ProofSlot[] };

/**
 * รวบ slot ที่ยังไม่มีหลักฐานเข้าหลักฐานเดิม ไม่ต้องอัปรูปซ้ำ (ผู้ใช้ขอ 2026-12-14: ลืมติ๊กรวมตอนแนบ)
 *   เวลาเริ่ม–จบใช้คิด Mc มาสาย / ไลฟ์ชดเชย: ขอบที่ขยายตาม slot ใหม่เป็นสีเหลือง ให้ตรวจกับเวลาในรูป
 */
function MergeDialog({ plan, onClose }: { plan: MergePlan; onClose: (saved: boolean) => void }) {
  const toast = useToast();
  const { proof, existing, adding } = plan;
  const all = [...existing, ...adding].sort((a, b) => a.startMs - b.startMs);
  const [init] = useState(() => mergeTimes(proof, adding));
  const [start, setStart] = useState(() => toInput(init.start));
  const [end, setEnd] = useState(() => toInput(init.end));
  const [touched, setTouched] = useState({ start: !init.startFromSlot, end: !init.endFromSlot });
  const [busy, setBusy] = useState(false);
  const [imgFailed, setImgFailed] = useState(false);
  const [openedAt] = useState(() => Date.now());
  const { invalid, ...timeCheck } = checkLiveTime(start, end, all, openedAt);
  const gaps = mergeGaps(all);
  const times = (list: ProofSlot[]) => list.map((s) => `${s.start}–${s.end}`).join(", ");

  async function save() {
    if (invalid) return;
    setBusy(true);
    try {
      const res = await api<{ message: string; warning?: string }>(
        "/api/proofs", { proofId: proof.id, slotIds: adding.map((s) => s.mcSlotId), startedAt: start, endedAt: end }, "PUT",
      );
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      if (res.warning) toast(res.warning, "error");
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      onClose={() => onClose(false)}
      busy={busy}
      title="รวบเข้าหลักฐานเดิม"
      description={`${all[0].platform} · ${all.map((s) => `${s.start}–${s.end} ${s.mcName}`).join(" / ")}`}
    >
      <DialogBody className="space-y-3">
        <Notice>
          <strong>{times(adding)}</strong> จะใช้รูปเดียวกับ <strong>{times(existing)}</strong> (แนบโดย {proof.by}) ไม่ต้องอัปรูปใหม่
        </Notice>
        <a href={`/api/proofs/image?id=${proof.id}`} target="_blank" rel="noopener noreferrer" className="block">
          {imgFailed ? null : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/proofs/image?id=${proof.id}`} alt="รูปหลักฐานเดิม" onError={() => setImgFailed(true)}
              className="max-h-72 w-full rounded-lg border object-contain"
            />
          )}
          <span className="mt-1 block text-xs font-semibold text-primary underline">{imgFailed ? "เปิดดูรูปหลักฐานเดิม" : "เปิดรูปเต็ม"}</span>
        </a>
        <p className="text-xs text-muted-foreground">
          เวลาเริ่ม–จบด้านล่าง = ไลฟ์จริงทั้งช่วง ({times(all)}) ใช้คิด Mc มาสาย / ไลฟ์ชดเชย · ตรวจให้ตรงกับเวลาในรูป
        </p>
        <LiveTimeFields
          start={start} end={end} touched={touched} busy={busy} invalid={invalid} {...timeCheck}
          onStart={(v) => { setStart(v); setTouched((t) => ({ ...t, start: true })); }}
          onEnd={(v) => { setEnd(v); setTouched((t) => ({ ...t, end: true })); }}
        />
        {gaps.length ? (
          <Notice variant="warning" className="font-semibold">
            slot ไม่ต่อกัน (ว่าง {gaps.map((g) => `${hm.format(g.from)}–${hm.format(g.to)}`).join(", ")}) · ถ้าเป็นไลฟ์คนละครั้ง ให้แนบรูปแยกแทน
          </Notice>
        ) : null}
        {isTrendPlatform(all[0].platform) ? null : (
          <p className="text-xs text-muted-foreground">GMV ไม่เปลี่ยน · slot ที่รวบเข้ามา กด &quot;กรอก GMV&quot; บนการ์ดได้ตามเดิม</p>
        )}
      </DialogBody>
      {!busy && invalid ? <p className="text-right text-xs font-semibold text-destructive">แก้เวลา: {invalid}</p> : null}
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>ยกเลิก</Button>
        <Button size="lg" disabled={busy || !!invalid} onClick={save}>
          {busy ? "กำลังบันทึก..." : `รวบ ${adding.length} slot เข้าหลักฐานนี้`}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

function UploadDialog({ slots, onClose, step }: { slots: ProofSlot[]; onClose: (saved: boolean) => void; step?: QueueStep }) {
  const toast = useToast();
  // โหมดทีละคิว: เริ่มจากรูปของคิวก่อนหน้า (ยังใช้อยู่ใน ProofQueue ห้าม revoke)
  const [image, setImage] = useState<Img | null>(() => step?.image ?? null);
  const carried = !!step?.image && image === step.image;
  const shopee = isShopeePlatform(slots[0].platform);
  const [start, setStart] = useState(() => toInput(slots[0].startMs));
  const [end, setEnd] = useState(() => toInput(slots[slots.length - 1].endMs));
  // ยังไม่ได้แก้เวลา = ยังเป็นเวลาตาม slot ที่ระบบเติมไว้ (ไฮไลต์ให้ตรวจกับแดชบอร์ด)
  const [timeTouched, setTimeTouched] = useState({ start: false, end: false });
  const [busy, setBusy] = useState(false);
  const replacing = slots.filter((s) => s.proof).length;
  // GMV ต่อ slot: กรอกไว้แล้ว = เริ่มจากค่าเดิม
  const [gmv, setGmv] = useState<Record<number, GmvDraft>>(() => Object.fromEntries(slots.map((s) => [s.mcSlotId, draftOf(s)])));
  // Mc คนเดียวไลฟ์ต่อกันหลาย slot: กรอกยอดเดียวที่ slot สุดท้ายของช่วง (เคยกรอกแยกไว้ = เปิดแบบแยกให้)
  const blocks = liveBlocks(slots);
  const hasBlock = blocks.some((b) => b.length > 1);
  const [split, setSplit] = useState(() => blocks.some((b) => b.slice(0, -1).some((s) => s.gmv)));
  const lastOf = new Map(blocks.flatMap((b) => b.map((s) => [s.mcSlotId, b] as const)));
  const isHidden = (s: ProofSlot) => !split && lastOf.get(s.mcSlotId)!.at(-1) !== s;
  // slot ที่ซ่อนไว้ (ยอดรวมอยู่ใน slot สุดท้ายของช่วง) = ไม่มี GMV ของตัวเอง
  const drafts = Object.fromEntries(slots.map((s) => [s.mcSlotId, isHidden(s) ? { input: "", auto: autoDefault(s) } : gmv[s.mcSlotId]]));
  const preview = previewGmv(slots, drafts);
  // TikTok: GMV มาจากไฟล์เจาะไลฟ์ ไม่มีช่องกรอก (ยอดที่กรอกไว้แล้วไม่ถูกแตะ)
  const trend = isTrendPlatform(slots[0].platform);
  const gmvError = trend ? undefined : [...preview.values()].find((g) => g.error);

  async function takeFile(file: File | null | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return toast("กรุณาเลือกไฟล์รูป", "error");
    try {
      const blob = await shrinkImage(file);
      setImage((old) => {
        if (old && old !== step?.image) URL.revokeObjectURL(old.url);
        return { blob, url: URL.createObjectURL(blob) };
      });
    } catch (err) {
      toast((err as Error).message, "error");
    }
  }

  // วางรูปจากคลิปบอร์ดได้ (แคปหน้าจอแล้วกด Ctrl + V)
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const item = [...(e.clipboardData?.items ?? [])].find((x) => x.type.startsWith("image/"));
      if (item) { e.preventDefault(); takeFile(item.getAsFile()); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const [openedAt] = useState(() => Date.now());
  const { invalid, ...timeCheck } = checkLiveTime(start, end, slots, openedAt);

  async function save() {
    if (!image || invalid || gmvError) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("file", image.blob, "proof.jpg");
      fd.append("slotIds", JSON.stringify(slots.map((s) => s.mcSlotId)));
      fd.append("startedAt", start);
      fd.append("endedAt", end);
      if (!trend) fd.append("gmv", JSON.stringify(slots.map((s) => ({ id: s.mcSlotId, ...drafts[s.mcSlotId] }))));
      const res = await fetch("/api/proofs", { method: "POST", body: fd });
      const json = await res.json().catch(() => null) as { ok?: boolean; message?: string; warning?: string } | null;
      if (!json?.ok) throw new Error(json?.message ?? `อัปโหลดไม่สำเร็จ (HTTP ${res.status})`);
      toast(json.message ?? "แนบหลักฐานแล้ว");
      if (json.warning) toast(json.warning, "error");
      if (step) step.onNext(image);
      else onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      onClose={() => onClose(false)}
      busy={busy}
      title={step ? `แนบหลักฐานไลฟ์ · คิว ${step.n}/${step.total}` : "แนบหลักฐานไลฟ์"}
      description={`${step ? `${fmtDayLong.format(parseKey(slots[0].date))} · ` : ""}${slots[0].platform} · ${slots.map((s) => `${s.start}–${s.end} ${s.mcName}`).join(" / ")}`}
    >
      <DialogBody className="space-y-3">
        <div>
          <Label htmlFor="proof-file" className="mb-1.5">รูปแดชบอร์ด {shopee ? "Shopee Live" : "TikTok LIVE"}</Label>
          <Input id="proof-file" type="file" accept="image/*" disabled={busy} onChange={(e) => takeFile(e.target.files?.[0])} />
          <p className="mt-1 text-xs text-muted-foreground">
            เลือกไฟล์<span className="pointer-coarse:hidden"> หรือแคปหน้าจอแล้วกด Ctrl + V ที่หน้านี้</span> · ต้องเห็นวันที่และเวลาเริ่ม–จบไลฟ์ในรูป
          </p>
          {image ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={image.url} alt="ตัวอย่างรูปหลักฐาน" className="mt-2 max-h-72 w-full rounded-lg border object-contain" />
          ) : null}
          {carried ? (
            <Notice variant="warning" className="text-xs">
              ใช้รูปเดียวกับคิวก่อนหน้า (รูปแดชบอร์ดรูปเดียวมีหลายไลฟ์) · ถ้าคิวนี้อยู่ในรูปอื่น ให้เลือกไฟล์ใหม่<span className="pointer-coarse:hidden"> หรือกด Ctrl + V</span>
            </Notice>
          ) : null}
        </div>

        <LiveTimeFields
          start={start} end={end} touched={timeTouched} busy={busy} invalid={invalid} {...timeCheck}
          onStart={(v) => { setStart(v); setTimeTouched((t) => ({ ...t, start: true })); }}
          onEnd={(v) => { setEnd(v); setTimeTouched((t) => ({ ...t, end: true })); }}
        />
        {trend ? (
          <p className="text-xs text-muted-foreground">GMV ไม่ต้องกรอก ระบบดึงจากไฟล์เจาะไลฟ์ของไลฟ์นี้ให้ทุกคิว</p>
        ) : <div className="space-y-2">
          {slots.map((s, i) => isHidden(s) ? null : (
            <GmvField
              key={s.mcSlotId}
              slot={s}
              block={split ? undefined : lastOf.get(s.mcSlotId)}
              draft={gmv[s.mcSlotId]}
              result={preview.get(s.mcSlotId)}
              before={beforeOf(slots, i, preview)}
              disabled={busy}
              showSlot={slots.length > 1}
              onChange={(d) => setGmv({ ...gmv, [s.mcSlotId]: d })}
            />
          ))}
          {hasBlock ? (
            <Button variant="link" size="sm" disabled={busy} onClick={() => setSplit(!split)} className="h-auto px-0">
              {split ? "กรอกยอดเดียวต่อช่วงที่ Mc คนเดียวไลฟ์ต่อกัน" : "กรอกแยกทีละ slot"}
            </Button>
          ) : null}
        </div>}
        {replacing ? (
          <Notice variant="warning">มี {replacing} slot ที่แนบหลักฐานไว้แล้ว จะถูกแทนที่ด้วยรูปนี้</Notice>
        ) : null}
      </DialogBody>
      {/* ปุ่มบันทึกกดไม่ได้ = บอกเหตุผล (เดิมเป็นปุ่มเทาเฉยๆ) */}
      {!busy && (!image || invalid || gmvError) ? (
        <p className="text-right text-xs font-semibold text-destructive">
          {!image ? "เลือกรูปแดชบอร์ดก่อน จึงจะบันทึกได้" : invalid ? `แก้เวลา: ${invalid}` : "แก้ช่อง GMV ที่ขึ้นสีแดงก่อน"}
        </p>
      ) : null}
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>{step ? "หยุด" : "ยกเลิก"}</Button>
        {step ? <Button variant="outline" size="lg" disabled={busy} onClick={step.onSkip}>ข้ามคิวนี้</Button> : null}
        <Button size="lg" disabled={busy || !image || !!invalid || !!gmvError} onClick={save}>
          {busy ? "กำลังอัปโหลด..."
            : step ? (step.n < step.total ? "บันทึก แล้วไปคิวถัดไป" : "บันทึก (คิวสุดท้าย)")
              : `บันทึกให้ ${slots.length} slot`}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

/**
 * กรอก / แก้ยอด GMV ของ slot (ไม่ต้องอัปรูป ใช้ได้ทุก slot รวม Mc ประจำ)
 *   ยอดจากไฟล์เจาะไลฟ์ (source) = ยอดของคิวนั้นเลย ไม่มีติ๊กหักยอดสะสม · แก้แล้วไฟล์ไม่เขียนทับ · ล้างช่อง = กลับไปใช้ยอดจากไฟล์
 */
function GmvDialog({ slot: given, onClose }: { slot: ProofSlot; onClose: (saved: boolean) => void }) {
  const source = given.gmv?.source ?? null;
  const slot = source ? { ...given, gmvBefore: null } : given;
  const toast = useToast();
  const [draft, setDraft] = useState<GmvDraft>(() => draftOf(slot));
  const [busy, setBusy] = useState(false);
  const result = previewGmv([slot], { [slot.mcSlotId]: draft }).get(slot.mcSlotId);
  // ยอดจากไฟล์ กดบันทึกทั้งที่ไม่ได้แก้ = ไม่ต้องเปลี่ยนเป็น "แก้เอง"
  const unchanged = source === "trend" && result?.gmv === slot.gmv?.value;

  async function save() {
    if (result?.error || unchanged) return;
    setBusy(true);
    try {
      const res = await api<{ message: string; warning?: string }>("/api/proofs", { items: [{ id: slot.mcSlotId, ...draft }] }, "PATCH");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      if (res.warning) toast(res.warning, "error"); // slot ถัดไปติดลบหลังหัก = ต้องไปแก้
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      onClose={() => onClose(false)}
      busy={busy}
      title={slot.gmv ? "แก้ยอด GMV" : "กรอกยอด GMV"}
      description={`${slot.platform} · ${slot.start}–${slot.end} ${slot.mcName}`}
    >
      {slot.gmvCoveredBy && !slot.gmv ? (
        <Notice variant="warning" className="my-0 text-xs">
          ยอด GMV ของช่วง {slot.gmvCoveredBy} รวม slot นี้ไว้แล้ว (ไลฟ์ต่อเนื่อง {slot.mcName}) ไม่ต้องกรอกก็ได้
          · ถ้ากรอกแยก ให้แก้ GMV ของ {slot.gmvCoveredBy} เป็นยอดสะสมจากแดชบอร์ดแล้วติ๊ก &quot;หักยอดสะสม&quot; ด้วย ไม่งั้นยอดจะนับซ้ำ
        </Notice>
      ) : null}
      {source ? (
        <Notice variant={source === "trend" ? "info" : "warning"} className="my-0 text-xs">
          {source === "trend"
            ? <>ยอดนี้มาจากไฟล์เจาะไลฟ์{slot.gmv?.input ? <> (เดิมกรอกไว้ {fmtTyped(slot.gmv.input)})</> : null} · ถ้าแก้ ระบบจะใช้ตัวเลขที่แก้ ไม่ดึงจากไฟล์กับคิวนี้อีก</>
            : <>ยอดนี้แก้เอง ระบบไม่ได้ใช้ยอดจากไฟล์เจาะไลฟ์ · ลบตัวเลขออกให้ว่างแล้วบันทึก = กลับไปใช้ยอดจากไฟล์</>}
        </Notice>
      ) : isTrendPlatform(slot.platform) ? (
        <Notice className="my-0 text-xs">ยอดนี้กรอกไว้ก่อนมีไฟล์เจาะไลฟ์ · อัปโหลดไฟล์ของไลฟ์นี้แล้วระบบใช้ยอดจากไฟล์แทน</Notice>
      ) : null}
      <GmvField slot={slot} draft={draft} result={result} before={slot.gmvBefore} disabled={busy} showSlot={false} onChange={setDraft} />
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>ยกเลิก</Button>
        <Button size="lg" disabled={busy || !!result?.error || unchanged} onClick={save}>{busy ? "กำลังบันทึก..." : "บันทึก GMV"}</Button>
      </DialogActions>
    </AppDialog>
  );
}
