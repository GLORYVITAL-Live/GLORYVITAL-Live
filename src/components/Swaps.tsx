"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ArrowLeftRightIcon, TriangleAlertIcon } from "lucide-react";
import { fmtDayShort, parseKey } from "@/lib/format";
import { NOTE_MAX, type MySwaps, type OwnerSwap, type SwapView } from "@/lib/swaps";
import type { MyItem } from "@/lib/types";
import { AppDialog, DialogActions, api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";

/**
 * ขอให้คนอื่นไลฟ์แทน (คิว Mc · ผู้ใช้ขอ 2026-12-22 · src/lib/swaps-db.ts)
 *   SwapPanel = หน้าแรก / หน้าจองของ Mc: คิวที่ขอให้แทน + ที่รับไว้ + คำขอของฉัน
 *   SwapRequestDialog = กดขอจากรายละเอียดคิวในตารางของฉัน · OwnerSwapList = Owner อนุมัติในหน้าแรก
 *   ยังไม่ได้รัน SQL / ไม่มีคำขอ = ไม่แสดงอะไรเลย
 */

const whenText = (s: Pick<SwapView, "date" | "start" | "end" | "platform">) => `${fmtDayShort.format(parseKey(s.date))} ${s.start}–${s.end} ${s.platform}`;

/** คำขอของ Mc คนนี้ (on = เป็น Mc) · โหลดไม่ได้ = ไม่มีปุ่ม ไม่รบกวนส่วนอื่นของหน้า */
export function useMySwaps(on: boolean) {
  const [swaps, setSwaps] = useState<MySwaps | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    api<{ swaps: MySwaps }>("/api/swaps").then((r) => { if (alive && r.ok) setSwaps(r.swaps); }).catch(() => {});
    return () => { alive = false; };
  }, [on, tick]);
  return { swaps: on ? swaps : null, reload: () => setTick((n) => n + 1) };
}

/** ส่งคำสั่ง + บอกผล (busy = id ที่กำลังทำ) */
function useSwapAction(onDone: () => void) {
  const toast = useToast();
  const [busy, setBusy] = useState<number | null>(null);
  async function run(id: number, url: string, body: object) {
    setBusy(id);
    try {
      const r = await api(url, body);
      toast(r.message ?? (r.ok ? "เรียบร้อย" : "ทำรายการไม่สำเร็จ"), r.ok ? undefined : "error");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(null);
      // ไม่สำเร็จก็โหลดใหม่ (ส่วนใหญ่เพราะมีคนกดไปก่อน)
      onDone();
    }
  }
  return { busy, run };
}

export function SwapPanel() {
  const { swaps, reload } = useMySwaps(true);
  return swaps ? <SwapPanelView swaps={swaps} onChanged={reload} /> : null;
}

export function SwapPanelView({ swaps, onChanged }: { swaps: MySwaps; onChanged: () => void }) {
  const confirm = useConfirm();
  const { busy, run } = useSwapAction(onChanged);
  const { mine, offers, taken } = swaps;
  if (!swaps.ready || !(mine.length + offers.length + taken.length)) return null;

  async function claim(s: SwapView) {
    const go = await confirm({
      title: `รับไลฟ์แทน ${s.from}?`,
      description: `${whenText(s)} · Owner ต้องอนุมัติก่อน คิวถึงจะเป็นของคุณ`,
      confirmText: "รับไลฟ์แทน",
    });
    if (go) run(s.id, "/api/swaps", { action: "claim", id: s.id });
  }

  return (
    <section aria-label="ขอให้ไลฟ์แทน" className="my-3 rounded-xl border bg-card px-3 py-2.5">
      <h2 className="flex items-center gap-1.5 text-sm font-bold"><ArrowLeftRightIcon className="size-4 text-primary" aria-hidden />ขอให้ไลฟ์แทน</h2>
      <ul className="mt-1 divide-y">
        {taken.map((s) => (
          <Line key={s.id} s={s} text={<>คุณรับแทน {s.from} · <b className="font-semibold text-foreground">รอ Owner อนุมัติ</b></>}>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run(s.id, "/api/swaps", { action: "unclaim", id: s.id })}>{busy === s.id ? <Spinner /> : null}เลิกรับ</Button>
          </Line>
        ))}
        {mine.map((s) => (
          <Line key={s.id} s={s} text={s.to ? <>{s.to} รับแทนคุณ · <b className="font-semibold text-foreground">รอ Owner อนุมัติ</b></> : "คุณขอไว้ · รอคนกดรับ · คิวยังเป็นของคุณ"}>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => run(s.id, "/api/swaps", { action: "cancel", id: s.id })}>{busy === s.id ? <Spinner /> : null}เลิกขอ</Button>
          </Line>
        ))}
        {offers.map((s) => (
          <Line key={s.id} s={s} text={<>{s.from} ขอให้คนอื่นไลฟ์แทน{s.note ? ` · ${s.note}` : ""}</>}>
            {s.blocked ? <span className="max-w-28 shrink-0 text-right text-xs text-muted-foreground">{s.blocked}</span> : (
              <Button size="sm" disabled={busy !== null} onClick={() => claim(s)}>{busy === s.id ? <Spinner /> : null}รับแทน</Button>
            )}
          </Line>
        ))}
      </ul>
    </section>
  );
}

function Line({ s, text, children }: { s: SwapView; text: ReactNode; children: ReactNode }) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <span className="min-w-0 flex-1 leading-snug">
        <span className="font-semibold tabular-nums">{whenText(s)}</span>
        <span className="block text-xs break-words text-muted-foreground">{text}</span>
      </span>
      {children}
    </li>
  );
}

/** กดขอจากคิวของตัวเอง (เปลี่ยน item = mount ใหม่ด้วย key) */
export function SwapRequestDialog({ item, onClose }: { item: MyItem | null; onClose: (changed: boolean) => void }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit() {
    if (!item) return;
    setBusy(true);
    try {
      const r = await api("/api/swaps", { action: "request", slotId: item.id, note });
      toast(r.message ?? "ส่งคำขอไม่สำเร็จ", r.ok ? undefined : "error");
      onClose(r.ok);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  return (
    <AppDialog
      open={!!item} busy={busy} onClose={() => onClose(false)} title="ขอให้คนอื่นไลฟ์แทน"
      description="ระบบแจ้ง Mc ทีมเดียวกันให้กดรับ แล้ว Owner อนุมัติ ก่อนอนุมัติคิวนี้ยังเป็นของคุณ ถ้าไม่มีคนรับ คุณยังต้องไลฟ์เอง"
    >
      {item ? <p className="border-y py-2.5 font-semibold tabular-nums">{whenText(item)}</p> : null}
      <div className="space-y-1.5">
        <Label htmlFor="swap-note">เหตุผล (ไม่บังคับ · Mc คนอื่นและ Owner เห็น)</Label>
        <Textarea id="swap-note" value={note} maxLength={NOTE_MAX} rows={2} disabled={busy} onChange={(e) => setNote(e.target.value)} placeholder="เช่น ติดธุระช่วงบ่าย" />
      </div>
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>ไม่ขอ</Button>
        <Button size="lg" disabled={busy} onClick={submit}>{busy ? <><Spinner />กำลังส่ง...</> : "ส่งคำขอ"}</Button>
      </DialogActions>
    </AppDialog>
  );
}

/** Owner: คำขอที่ยังไม่จบ (รออนุมัติอยู่บน) · wrap = กรอบของหน้าแรก (ไม่มีคำขอ = ไม่แสดงทั้งกรอบ) */
export function OwnerSwaps({ attempt, wrap }: { attempt: number; wrap: (count: number, body: ReactNode) => ReactNode }) {
  const [data, setData] = useState<{ swaps: OwnerSwap[] | null; canEdit: boolean } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ swaps: OwnerSwap[] | null; canEdit: boolean }>("/api/owner/swaps").then((r) => { if (alive && r.ok) setData(r); }).catch(() => {});
    return () => { alive = false; };
  }, [attempt, tick]);
  if (!data?.swaps?.length) return null;
  return wrap(data.swaps.filter((s) => s.status === "claimed").length, <OwnerSwapList swaps={data.swaps} canEdit={data.canEdit} onChanged={() => setTick((n) => n + 1)} />);
}

export function OwnerSwapList({ swaps, canEdit, onChanged }: { swaps: OwnerSwap[]; canEdit: boolean; onChanged: () => void }) {
  const confirm = useConfirm();
  const { busy, run } = useSwapAction(onChanged);

  async function decide(s: OwnerSwap, approve: boolean) {
    const go = await confirm(approve ? {
      title: `ให้ ${s.to} ไลฟ์แทน ${s.from}?`,
      description: (
        <span className="block space-y-1">
          <span className="block">{whenText(s)}</span>
          {s.warnings.map((w) => <span key={w} className="block font-semibold text-destructive">• {w}</span>)}
          <span className="block">ระบบเปลี่ยนชื่อใน slot ปฏิทิน และชีตให้ แล้วแจ้งทั้งสองคน</span>
        </span>
      ),
      confirmText: "อนุมัติ",
    } : {
      title: "ไม่อนุมัติคำขอนี้?", description: `${whenText(s)} · คิวยังเป็นของ ${s.from} ระบบแจ้งให้ทราบ`, confirmText: "ไม่อนุมัติ", destructive: true,
    });
    if (go) run(s.id, "/api/owner/swaps", { id: s.id, approve });
  }

  return (
    <ul className="divide-y">
      {swaps.map((s) => (
        <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 text-sm">
          <span className="min-w-52 flex-1 leading-snug">
            <span className="font-semibold tabular-nums">{whenText(s)}</span>
            <span className={cn("block", s.status === "open" && "text-muted-foreground")}>
              {s.to ? <>{s.from} → <b className="font-semibold">{s.to}</b></> : <>{s.from} ขอไว้ · ยังไม่มีคนรับ</>}
            </span>
            {s.note ? <span className="block text-xs break-words text-muted-foreground">เหตุผล: {s.note}</span> : null}
            {s.warnings.map((w) => (
              <span key={w} className="mt-0.5 flex items-start gap-1 text-xs text-warning-foreground"><TriangleAlertIcon className="mt-0.5 size-3 shrink-0" aria-hidden />{w}</span>
            ))}
          </span>
          {canEdit ? (
            <span className="ml-auto flex shrink-0 gap-2">
              <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => decide(s, false)}>ไม่อนุมัติ</Button>
              {s.to ? <Button size="sm" disabled={busy !== null} onClick={() => decide(s, true)}>{busy === s.id ? <Spinner /> : null}อนุมัติ</Button> : null}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
