"use client";

import { useEffect, useState } from "react";
import { TriangleAlertIcon } from "lucide-react";
import { fmtDayShort, parseKey } from "@/lib/format";
import type { SuggestResult, Suggestion } from "@/lib/mc-suggest";
import { AppDialog, DialogActions, DialogBody, api } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/**
 * หน้าต่าง "แนะนำ Mc" ของ slot ว่าง (หน้าจัดการ slot · ผู้ใช้ขอ 2026-12-22)
 *   กดเลือก = ใส่ชื่อทางเดียวกับเลือกจากรายชื่อ (ตรวจเวลาทับ / โควต้า / เกณฑ์ทำงานซ้ำก่อนบันทึก)
 */
export function McSuggestDialog({ slotId, onPick, onClose }: { slotId: number; onPick: (personId: number) => void; onClose: () => void }) {
  const [res, setRes] = useState<{ result?: SuggestResult; error?: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ result: SuggestResult }>(`/api/owner/slots/suggest?id=${slotId}`)
      .then((r) => { if (alive) setRes(r.ok ? { result: r.result } : { error: r.message }); })
      .catch((err) => { if (alive) setRes({ error: (err as Error).message }); });
    return () => { alive = false; };
  }, [slotId, tick]);
  return <McSuggestView result={res?.result ?? null} error={res?.error ?? ""} onRetry={() => { setRes(null); setTick((n) => n + 1); }} onPick={onPick} onClose={onClose} />;
}

const FIRST = 8;
const hoursText = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));

export function McSuggestView({ result, error, onRetry, onPick, onClose }: {
  result: SuggestResult | null; error: string; onRetry: () => void; onPick: (personId: number) => void; onClose: () => void;
}) {
  const [all, setAll] = useState(false);
  const s = result?.slot;
  return (
    <AppDialog
      open onClose={onClose} title="แนะนำ Mc"
      description={s ? `${fmtDayShort.format(parseKey(s.date))} ${s.start}–${s.end} ${s.platform} · ช่วง${s.band}` : "เทียบยอดขาย 90 วันล่าสุดกับคนที่ว่าง"}
    >
      <DialogBody>
        {error ? (
          <div className="py-6 text-center text-sm text-muted-foreground">{error}<br /><Button variant="outline" className="mt-3" onClick={onRetry}>ลองใหม่</Button></div>
        ) : !result ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground"><Spinner />กำลังหาคนที่เหมาะ...</div>
        ) : (
          <>
            {result.leaveError ? <p className="mb-2 rounded-lg bg-warning px-3 py-2 text-xs text-warning-foreground">อ่านวันหยุดจากชีตห้องไลฟ์ไม่ได้ เช็กวันหยุดของ Mc ประจำเองก่อนเลือก</p> : null}
            {result.list.length ? (
              <ol className="divide-y rounded-xl border bg-card">
                {(all ? result.list : result.list.slice(0, FIRST)).map((p) => <Row key={p.id} p={p} band={result.slot.band} onPick={() => onPick(p.id)} />)}
              </ol>
            ) : <p className="py-6 text-center text-sm text-muted-foreground">ไม่มี Mc ที่ว่างในช่วงเวลานี้</p>}
            {result.list.length > FIRST && !all ? (
              <Button variant="link" size="sm" className="px-0" onClick={() => setAll(true)}>ดูอีก {result.list.length - FIRST} คน</Button>
            ) : null}
            {result.busy.length ? (
              <details className="mt-3 text-xs text-muted-foreground">
                <summary className="cursor-pointer font-semibold pointer-coarse:py-2">ไม่ว่าง {result.busy.length} คน</summary>
                <ul className="mt-1 space-y-0.5">{result.busy.map((b) => <li key={b.name}>{b.name} · {b.why}</li>)}</ul>
              </details>
            ) : null}
            <p className="mt-3 text-xs leading-relaxed text-muted-foreground">
              % = ยอดขายเทียบกับค่าเฉลี่ยของ slot แบบเดียวกัน (100% = เท่าค่าเฉลี่ย) จาก 90 วันล่าสุด ให้น้ำหนักช่องและช่วงเวลานี้มากกว่า · วันหยุดรู้เฉพาะ Mc ประจำ
              Mc คนอื่นต้องถามก่อนว่าสะดวกไหม
            </p>
          </>
        )}
      </DialogBody>
      <DialogActions><Button size="lg" variant="outline" onClick={onClose}>ปิด</Button></DialogActions>
    </AppDialog>
  );
}

function Row({ p, band, onPick }: { p: Suggestion; band: string; onPick: () => void }) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5 text-sm">
      <span className={cn("w-12 shrink-0 text-right text-base font-bold tabular-nums", p.score === null ? "text-muted-foreground" : p.tier === "A" ? "text-success" : "text-foreground")}>
        {p.score === null ? "–" : `${Math.round(p.score * 100)}%`}
      </span>
      <span className="min-w-0 flex-1 leading-snug">
        <span className="font-semibold">{p.name}</span>
        {p.salaried ? <span className="ml-1.5 text-xs text-muted-foreground">ประจำ</span> : null}
        <span className="block text-xs text-muted-foreground">
          {p.score === null ? "ยังไม่มียอดให้เทียบ" : p.sameHours ? `เคยไลฟ์ช่องนี้ช่วง${band} ${hoursText(p.sameHours)} ชม.` : `ยังไม่เคยไลฟ์ช่องนี้ช่วง${band}`} · เดือนนั้นมี {p.monthSlots} คิว
          {p.hasEmail ? "" : " · ไม่มีอีเมล"}
        </span>
        {p.warnings.map((w) => <span key={w} className="mt-0.5 flex items-start gap-1 text-xs text-warning-foreground"><TriangleAlertIcon className="mt-0.5 size-3 shrink-0" aria-hidden />{w}</span>)}
      </span>
      <Button size="sm" variant="outline" onClick={onPick} aria-label={`เลือก ${p.name}`}>เลือก</Button>
    </li>
  );
}
