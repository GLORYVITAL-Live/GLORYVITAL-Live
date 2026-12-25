"use client";

import { useRef, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * รูปชุดตัวอย่างแบบทีละรูป ปัดซ้าย / ขวาดูรูปถัดไป (ผู้ใช้ขอ 2026-12-25 แทนตารางรูปเล็ก)
 *   มือถือ = ปัด · คอม = ลูกศร / จุดใต้รูป · เห็นเต็มรูปไม่ครอป · กดที่รูป = เปิดรูปใหญ่
 *   โหลดเฉพาะรูปที่ดูอยู่ + รูปถัดไป (ปัดถึงค่อยโหลดต่อ — ประหยัดเน็ตมือถือ)
 *   onRemove = คนที่แก้บรีฟได้ ลบรูปที่ดูอยู่
 */
export function PhotoSwipe({ images, alt, onRemove, busy, className }: {
  images: { path: string; url: string }[]; alt: string; onRemove?: (path: string) => void; busy?: boolean; className?: string;
}) {
  const track = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const [reach, setReach] = useState(1);
  const last = images.length - 1;
  // ลบรูปสุดท้ายแล้วเหลือน้อยกว่าเดิม = อยู่ที่รูปสุดท้ายที่เหลือ
  const now = Math.min(at, last);

  function onScroll() {
    const el = track.current;
    if (!el?.clientWidth) return;
    const i = Math.max(0, Math.min(last, Math.round(el.scrollLeft / el.clientWidth)));
    setAt(i);
    setReach((r) => Math.max(r, i + 1));
  }
  function go(i: number) {
    const el = track.current;
    if (!el) return;
    setReach((r) => Math.max(r, i + 1));
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollTo({ left: i * el.clientWidth, behavior: still ? "auto" : "smooth" });
  }

  if (!images.length) return null;
  const arrow = "absolute top-1/2 grid size-10 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-black/55 text-white hover:bg-black/75 [&_svg]:size-5";
  return (
    <div className={className} role="group" aria-label={`${alt} ${images.length} รูป`}>
      <div className="relative overflow-hidden rounded-xl border bg-muted">
        <div ref={track} onScroll={onScroll} className="no-scrollbar flex snap-x snap-mandatory overflow-x-auto overscroll-x-contain">
          {images.map((img, i) => (
            <a
              key={img.path} href={img.url} target="_blank" rel="noopener noreferrer" tabIndex={i === now ? undefined : -1}
              className="block aspect-[3/4] max-h-[70svh] w-full shrink-0 snap-center snap-always sm:aspect-auto sm:h-[34rem]"
            >
              {i <= reach ? (
                // eslint-disable-next-line @next/next/no-img-element -- ลิงก์ชั่วคราวจาก Supabase Storage
                <img src={img.url} alt={`${alt} รูปที่ ${i + 1}`} draggable={false} className="size-full object-contain" />
              ) : null}
            </a>
          ))}
        </div>
        {last > 0 ? (
          <span className="pointer-events-none absolute top-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-xs font-semibold text-white tabular-nums">{now + 1} / {images.length}</span>
        ) : null}
        {onRemove ? (
          <button
            type="button" disabled={busy} onClick={() => onRemove(images[now].path)} aria-label="ลบรูปนี้"
            className="absolute top-2 right-2 grid size-9 cursor-pointer place-items-center rounded-full bg-black/60 text-white hover:bg-black/75 disabled:opacity-50 [&_svg]:size-4.5"
          >
            <XIcon />
          </button>
        ) : null}
        {now > 0 ? <button type="button" onClick={() => go(now - 1)} aria-label="รูปก่อนหน้า" className={cn(arrow, "left-2")}><ChevronLeftIcon /></button> : null}
        {now < last ? <button type="button" onClick={() => go(now + 1)} aria-label="รูปถัดไป" className={cn(arrow, "right-2")}><ChevronRightIcon /></button> : null}
      </div>
      {last > 0 ? (
        <div className="mt-1 flex justify-center">
          {images.map((img, i) => (
            <button key={img.path} type="button" onClick={() => go(i)} aria-label={`ดูรูปที่ ${i + 1}`} aria-current={i === now} className="grid h-6 min-w-5 cursor-pointer place-items-center">
              <span className={cn("block h-2 rounded-full transition-all motion-reduce:transition-none", i === now ? "w-5 bg-primary" : "w-2 bg-muted-foreground/35")} />
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
