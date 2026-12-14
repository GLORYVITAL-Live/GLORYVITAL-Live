"use client";

import { useEffect, useState } from "react";
import { AppDialog, DialogBody, LoadError, LoadingBlock, Notice, api } from "@/components/shared";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { LOOK_GENDERS, type LookGender, type LooksResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Look แต่งหน้า + แต่งตัว (รูป Ref) ในโปรไฟล์ Mc / Admin (ตารางของฉัน → Look แต่งหน้า/แต่งตัว) + หน้าเฟรมไลฟ์ > แท็บ Look
 *   แยกผู้หญิง / ผู้ชาย · จำแท็บที่เลือกไว้ในเครื่อง · แก้ได้ที่หน้าเฟรมไลฟ์ (คนที่แก้บรีฟได้ · src/components/LiveFrames.tsx)
 */

const LABEL: Record<LookGender, string> = { female: "ผู้หญิง", male: "ผู้ชาย" };
const TAB_KEY = "look-tab";

function savedTab(): LookGender {
  try {
    const v = localStorage.getItem(TAB_KEY);
    return v === "male" ? "male" : "female";
  } catch {
    return "female";
  }
}

/** ผู้หญิง / ผู้ชาย ที่เลือกไว้ (จำในเครื่อง ใช้ร่วมกันทั้งหน้าต่างและหน้าเฟรมไลฟ์) */
function useLookTab() {
  // วาดฝั่งเครื่องเท่านั้น (หน้าต่างปิดอยู่ตอนโหลด / หน้าเฟรมโหลดแยก) อ่านแท็บที่จำไว้ได้เลย
  const [tab, setTab] = useState<LookGender>(savedTab);
  const pick = (v: string) => {
    if (v !== "female" && v !== "male") return;
    setTab(v);
    try { localStorage.setItem(TAB_KEY, v); } catch { /* เครื่องที่ปิดที่เก็บข้อมูล = ไม่จำ */ }
  };
  return [tab, pick] as const;
}

function LookToggle({ tab, pick }: { tab: LookGender; pick: (v: string) => void }) {
  return (
    <ToggleGroup type="single" variant="outline" spacing={0} value={tab} onValueChange={pick} aria-label="Look" className="w-full bg-card">
      {LOOK_GENDERS.map((g) => (
        <ToggleGroupItem key={g} value={g} className="flex-1 font-semibold">{LABEL[g]}</ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}

/** ข้อความ + รูป Ref ของ Look ที่เลือก (โหลดแล้ว) */
function LookContent({ data, tab, wide }: { data: LooksResponse; tab: LookGender; wide?: boolean }) {
  const look = data.looks[tab] ?? null;
  if (!data.ready) return <Notice variant="warning" icon title="ยังเปิด Look ไม่ได้">{data.message}</Notice>;
  if (!look || (!look.note && !look.images.length)) {
    return <p className="py-8 text-center text-sm text-muted-foreground">ยังไม่มี Look {LABEL[tab]} — ทีมงานกำลังเตรียม</p>;
  }
  return (
    <div className="pt-2">
      {look.note ? <p className="mb-3 rounded-xl border bg-card px-3 py-2 text-sm leading-relaxed whitespace-pre-line">{look.note}</p> : null}
      {/* รูปเต็มไม่ครอป (รูป Ref มีทั้งแนวตั้ง / แนวนอน) · กดรูป = เปิดรูปใหญ่ */}
      <div className={cn("columns-2 gap-2", wide && "sm:columns-3")}>
        {look.images.map((img, i) => (
          <a
            key={img.path} href={img.url} target="_blank" rel="noopener noreferrer"
            className="mb-2 block break-inside-avoid overflow-hidden rounded-xl border"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- ลิงก์ชั่วคราวจาก Supabase Storage */}
            <img src={img.url} alt={`Look ${LABEL[tab]} รูปที่ ${i + 1}`} loading="lazy" className="block h-auto w-full" />
          </a>
        ))}
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">กดที่รูปเพื่อดูรูปใหญ่</p>
    </div>
  );
}

/** หน้าเฟรมไลฟ์ > Look (ดูอย่างเดียว · data โหลดมาแล้วจากหน้าเฟรม) */
export function LookPanel({ data }: { data: LooksResponse }) {
  const [tab, pick] = useLookTab();
  return (
    <div>
      <p className="mb-2 text-xs leading-relaxed text-muted-foreground">โทนการแต่งหน้าแต่งตัวที่ใช้ทุกไลฟ์ (ไม่ขึ้นกับเฟรม) ดูรูป Ref แล้วแต่งให้ใกล้เคียง</p>
      <LookToggle tab={tab} pick={pick} />
      <LookContent data={data} tab={tab} wide />
    </div>
  );
}

export function LookDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [data, setData] = useState<LooksResponse | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [tab, pick] = useLookTab();

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<LooksResponse>("/api/looks")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [open, tick]);

  return (
    <AppDialog open={open} onClose={onClose} title="Look แต่งหน้า / แต่งตัว Mc" description="โทนการแต่งหน้าแต่งตัวที่ใช้ทุกไลฟ์ ดูรูป Ref แล้วแต่งให้ใกล้เคียง">
      <LookToggle tab={tab} pick={pick} />
      <DialogBody>
        {!data ? (
          error ? <LoadError title="โหลด Look ไม่สำเร็จ" message={error} onRetry={() => setTick((n) => n + 1)} /> : <LoadingBlock />
        ) : <LookContent data={data} tab={tab} />}
      </DialogBody>
    </AppDialog>
  );
}
