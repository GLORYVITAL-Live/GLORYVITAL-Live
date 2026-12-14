"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useLocal, writeLocal } from "@/lib/hooks";
import { READY_AT, SHELL_END, SHELL_START, TOURS, addSeen, pendingTours, placeTip, stepsOf, tourOffKey, tourSeenKey, type Box, type TourId, type TourStep } from "@/lib/tour";
import { cn } from "@/lib/utils";

/**
 * ป๊อปอัปแนะนำการใช้เว็บ (src/lib/tour.ts มีข้อความ + กติกา)
 *   ขึ้นเองเมื่อเปิดหน้าที่ยังไม่เคยดู (รอให้หน้าโหลด + ไม่มีหน้าต่างอื่นเปิดอยู่ เช่น กฎการทำงาน)
 *   replay เปลี่ยนค่า = เปิดดูเองจากปุ่ม "วิธีใช้" (ขึ้นได้แม้เคยกดข้าม)
 *   ระหว่างแนะนำ: หน้าเว็บกดไม่ได้ (กันกดพลาด) · เลื่อนหน้าได้ · Esc = ปิด · ← → = ย้อน / ถัดไป
 */

type Run = { steps: TourStep[]; ids: TourId[]; shell: boolean; replay: boolean };

/** จุดที่ชี้: data-tour="ชื่อ" หรือ #id · เอาอันแรกที่เห็นบนจอ (ซ่อนด้วย display:none = ขนาด 0) */
function findTarget(at: TourStep["at"]): HTMLElement | null {
  for (const a of typeof at === "string" ? [at] : at ?? []) {
    const list = a.startsWith("#")
      ? [document.getElementById(a.slice(1))]
      : [...document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(a)}"]`)];
    for (const el of list) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return el;
    }
  }
  return null;
}
/**
 * หน้าต่างอื่นเปิดอยู่ (กฎการทำงาน / ยืนยัน / ปฏิทิน) = รอก่อน
 *   host = คำแนะนำของหน้าต่างที่เปิดอยู่เอง (ตารางของฉัน) ไม่นับหน้าต่างนั้น 1 บาน
 */
const dialogOpen = (host = 0) =>
  document.querySelectorAll('[role="dialog"]:not([data-tour-tip])').length > host || !!document.querySelector('[role="alertdialog"]');
/** ขั้นที่มีจุดบนจอ (ขั้นกลางจอขึ้นเสมอ) · รายการย่อยเหลือเฉพาะที่มีบนจอ */
function visibleSteps(steps: TourStep[]): TourStep[] {
  return steps
    .filter((s) => !s.at || findTarget(s.at))
    .map((s) => (s.list ? { ...s, list: s.list.filter((i) => !i.at || findTarget(i.at)) } : s))
    .filter((s) => !s.list || s.list.length || s.body);
}
/**
 * ขั้นของรอบนี้: [ส่วนกลาง] + หน้าที่เปิด (ไม่มีจุดให้ชี้เลย = กล่องกลางจอบอกว่าหน้านี้ทำอะไร) + [ปิดท้าย]
 *   replay = ส่วนกลางต่อท้ายแบบไม่มีขั้นต้อนรับ / ปิดท้าย
 */
function buildSteps(ids: TourId[], shell: boolean, fallback: TourStep, replay: boolean, inDialog: boolean): TourStep[] {
  const page = visibleSteps(stepsOf(ids, false));
  const body = page.length ? page : [fallback];
  // ในหน้าต่าง: ส่วนกลาง (เมนู / กระดิ่ง) อยู่หลังหน้าต่าง ชี้ไม่ได้
  if (inDialog) return body;
  if (replay) return [...body, ...visibleSteps(SHELL_START.filter((s) => s.at))];
  return shell ? [...visibleSteps(SHELL_START), ...body, ...visibleSteps(SHELL_END)] : body;
}
/** ทุกหน้าในรอบนี้มีจุดขึ้นบนจอแล้วอย่างน้อย 1 จุด (หน้าโหลดข้อมูลเสร็จ) */
const pagesReady = (ids: TourId[]) =>
  ids.every((id) => (READY_AT[id] ? !!findTarget(READY_AT[id]) : TOURS[id].some((s) => s.at && findTarget(s.at))));

export function PageTour({ email, ids, fallback, replay, inDialog = false }: {
  email: string;
  ids: TourId[];
  /** หน้านี้ไม่มีจุดให้ชี้เลย (ไม่มีข้อมูล / ไม่มีสิทธิ์) = กล่องกลางจอบอกว่าหน้านี้ทำอะไร */
  fallback: { title: string; body: string };
  replay: number;
  /** คำแนะนำของหน้าต่างที่เปิดอยู่ (ตารางของฉัน): ไม่รอหน้าต่างนั้น · ไม่มีส่วนกลาง */
  inDialog?: boolean;
}) {
  const offRaw = useLocal(tourOffKey(email));
  const seenRaw = useLocal(tourSeenKey(email));
  const [run, setRun] = useState<Run | null>(null);
  const [index, setIndex] = useState(0);
  const idsKey = ids.join(",");
  const found = pendingTours(ids, seenRaw, offRaw === "1");
  const pending = inDialog ? { ...found, shell: false } : found;
  const pendingKey = `${pending.shell ? "shell+" : ""}${pending.ids.join(",")}`;
  const host = inDialog ? 1 : 0;

  // เปลี่ยนหน้าระหว่างแนะนำ = ปิดรอบเดิม (ยังไม่นับว่าดูแล้ว) · หน้าใหม่ที่ยังไม่เคยดูจะขึ้นของตัวเอง
  const [runFor, setRunFor] = useState(idsKey);
  if (runFor !== idsKey) {
    setRunFor(idsKey);
    if (run) setRun(null);
  }

  // ขึ้นเอง: รอให้หน้าโหลด (ทุกหน้าในรอบมีจุดขึ้นแล้ว หรือรอครบ 6 วินาที) และไม่มีหน้าต่างอื่นเปิดอยู่
  useEffect(() => {
    if (run || !pending.ids.length) return;
    let alive = true, waited = 0, timer = 0;
    const tick = () => {
      if (!alive) return;
      if (!dialogOpen(host)) {
        const ready = pagesReady(pending.ids);
        if (ready || waited >= 6000) {
          // หน้าเพิ่งโหลดเสร็จ: รออีกนิดให้ส่วนอื่นขึ้นครบก่อนเลือกจุด
          timer = window.setTimeout(() => {
            if (!alive) return;
            if (dialogOpen(host)) { timer = window.setTimeout(tick, 400); return; }
            setIndex(0);
            setRun({ steps: buildSteps(pending.ids, pending.shell, fallback, false, inDialog), ids: pending.ids, shell: pending.shell, replay: false });
          }, ready ? 500 : 0);
          return;
        }
        waited += 300;
      }
      timer = window.setTimeout(tick, 300);
    };
    timer = window.setTimeout(tick, 300);
    return () => { alive = false; clearTimeout(timer); };
    // pendingKey รวม ids + shell แล้ว · fallback เปลี่ยนตามหน้า (เปลี่ยนหน้า = pendingKey เปลี่ยน)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, pendingKey]);

  // เปิดดูเอง (ปุ่ม "วิธีใช้"): หน้านี้ + ส่วนกลาง (ไม่มีขั้นต้อนรับ / ปิดท้าย)
  const [replayed, setReplayed] = useState(replay);
  if (replayed !== replay) {
    setReplayed(replay);
    if (replay && ids.length) {
      setIndex(0);
      setRun({ steps: buildSteps(ids, false, fallback, true, inDialog), ids, shell: false, replay: true });
    }
  }

  if (!run) return null;
  const close = (how: "done" | "skip") => {
    if (!run.replay) {
      writeLocal(tourSeenKey(email), addSeen(seenRaw, [...run.ids, ...(run.shell ? ["shell"] : [])]));
      if (how === "skip") writeLocal(tourOffKey(email), "1");
    }
    setRun(null);
  };
  return createPortal(
    <TourOverlay
      key={`${run.replay ? "r" : "a"}${replay}-${run.ids.join(",")}`}
      steps={run.steps} index={Math.min(index, run.steps.length - 1)} onIndex={setIndex} replay={run.replay}
      onDone={() => close("done")} onSkip={() => close(run.replay ? "done" : "skip")}
    />,
    document.body,
  );
}

function TourOverlay({ steps, index, onIndex, replay, onDone, onSkip }: {
  steps: TourStep[]; index: number; onIndex: (i: number) => void; replay: boolean; onDone: () => void; onSkip: () => void;
}) {
  const step = steps[index];
  const last = index === steps.length - 1;
  const titleId = useId(), bodyId = useId();
  const tipRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [rect, setRect] = useState<Box | null>(null);
  const [tip, setTip] = useState({ width: 320, height: 180 });
  const [view, setView] = useState({ width: 1024, height: 768 });

  // กลับไปที่ปุ่มเดิมหลังปิด
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => { before?.focus?.({ preventScroll: true }); };
  }, []);

  // เลื่อนจุดเข้ามาในจอ แล้ววัดตำแหน่งทุกเฟรม (เลื่อนหน้า / ขนาดจอเปลี่ยน / หน้าเลื่อนแบบนุ่ม กล่องตามไปด้วย)
  useLayoutEffect(() => {
    const el = step.at ? findTarget(step.at) : null;
    if (el) {
      const r = el.getBoundingClientRect();
      const fixed = getComputedStyle(el).position === "fixed" || !!el.closest("[data-bottom-nav], aside");
      if (!fixed && (r.top < 64 || r.bottom > innerHeight - 64)) {
        const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
        el.scrollIntoView({ block: r.height > innerHeight * 0.6 ? "start" : "center", behavior: reduce ? "auto" : "smooth" });
      }
    }
    let frame = 0;
    const measure = () => {
      const target = el?.isConnected ? el : step.at ? findTarget(step.at) : null;
      const r = target?.getBoundingClientRect();
      setRect((prev) => {
        if (!r) return prev === null ? prev : null;
        if (prev && Math.abs(prev.top - r.top) < 0.5 && Math.abs(prev.left - r.left) < 0.5 && Math.abs(prev.width - r.width) < 0.5 && Math.abs(prev.height - r.height) < 0.5) return prev;
        return { top: r.top, left: r.left, width: r.width, height: r.height };
      });
      // ความกว้างไม่รวมแถบเลื่อน (กรอบ / กล่องไม่จมใต้แถบเลื่อน)
      const w = document.documentElement.clientWidth || innerWidth, h = innerHeight;
      setView((prev) => (prev.width === w && prev.height === h ? prev : { width: w, height: h }));
      frame = requestAnimationFrame(measure);
    };
    measure();
    nextRef.current?.focus({ preventScroll: true });
    return () => cancelAnimationFrame(frame);
  }, [step]);

  // ขนาดกล่องจริง (ข้อความยาวไม่เท่ากัน)
  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setTip((prev) => (prev.width === r.width && prev.height === r.height ? prev : { width: r.width, height: r.height }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const go = (i: number) => onIndex(Math.max(0, Math.min(steps.length - 1, i)));
  const next = () => (last ? onDone() : go(index + 1));

  // Esc / ← → / Enter ฟังทั้งหน้า: คำแนะนำซ้อนบนหน้าต่าง (ตารางของฉัน) หน้าต่างดึงโฟกัสกลับไปไว้ในตัวเอง
  //   Enter ตอนโฟกัสอยู่นอกกล่อง = ถัดไป (กันไปกดปุ่มในหน้าต่างด้านหลัง)
  useEffect(() => {
    const onDoc = (e: KeyboardEvent) => {
      const inTip = !!tipRef.current?.contains(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); onDone(); return; }
      const move = e.key === "ArrowRight" || (e.key === "Enter" && !inTip) ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!move) return;
      e.preventDefault();
      e.stopPropagation();
      if (move > 0 && index >= steps.length - 1) onDone();
      else onIndex(Math.max(0, Math.min(steps.length - 1, index + move)));
    };
    document.addEventListener("keydown", onDoc, true);
    return () => document.removeEventListener("keydown", onDoc, true);
  }, [index, steps.length, onDone, onIndex]);

  function onKey(e: ReactKeyboardEvent<HTMLDivElement>) {
    // วนโฟกัสอยู่ในกล่อง (หน้าเว็บด้านหลังกดไม่ได้ระหว่างแนะนำ)
    if (e.key === "Tab") {
      const items = [...(tipRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [])];
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const to = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1);
      e.preventDefault();
      items[to].focus();
    }
  }

  // ช่องรอบจุดที่ชี้ ไม่เกินขอบจอ (เมนูล่าง / เมนูซ้ายชิดขอบ = เห็นกรอบครบทุกด้าน)
  const pad = 6, edge = 3;
  const hole = rect ? (() => {
    const top = Math.max(edge, rect.top - pad), left = Math.max(edge, rect.left - pad);
    const bottom = Math.min(view.height - edge, rect.top + rect.height + pad), right = Math.min(view.width - edge, rect.left + rect.width + pad);
    return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
  })() : null;
  const pos = placeTip(hole, tip, view);
  return (
    // pointer-events-auto: หน้าต่างที่เปิดอยู่ปิดการกดทั้งหน้า (body) ไว้ · data-tour-root = หน้าต่างไม่ปิดตัวเองเมื่อกดในนี้ (AppDialog)
    <div data-tour-root className="pointer-events-auto fixed inset-0 z-[60]" onKeyDown={onKey}>
      {/* พื้นมืด: เจาะช่องรอบจุดที่ชี้ (เงาขนาดใหญ่) · ไม่มีจุด = มืดทั้งจอ · กดพื้นไม่มีผล (กันกดพลาด · โฟกัสอยู่ที่ปุ่มเดิม) */}
      <div className="absolute inset-0" aria-hidden onMouseDown={(e) => e.preventDefault()} />
      {hole ? (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-xl ring-2 ring-primary transition-[top,left,width,height] duration-300 ease-out motion-reduce:transition-none"
          // วงเรืองชมพูรอบกรอบ + พื้นมืดรอบนอก (ธีมมืดพื้นเดิมก็มืดอยู่แล้ว วงเรืองช่วยให้เห็นจุดชัด)
          style={{ ...hole, boxShadow: "0 0 0 5px color-mix(in oklab, var(--primary) 35%, transparent), 0 0 0 9999px rgb(0 0 0 / 0.62)" }}
        />
      ) : <div aria-hidden className="absolute inset-0 bg-black/60" />}

      <div
        ref={tipRef} data-tour-tip role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
        className="fixed w-[min(340px,calc(100vw-24px))] rounded-2xl border bg-card p-4 text-card-foreground shadow-xl transition-[top,left] duration-300 ease-out motion-reduce:transition-none"
        style={{ top: pos.top, left: pos.left }}
      >
        <div key={index} className="animate-in fade-in-0 duration-200 motion-reduce:animate-none">
          <div className="flex items-start gap-2">
            <h2 id={titleId} className="min-w-0 flex-1 text-base font-bold">{step.title}</h2>
            <span className="shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">{index + 1}/{steps.length}</span>
            <button
              type="button" onClick={onDone} aria-label="ปิดคำแนะนำ" title="ปิด"
              className="-mt-1 -mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4"
            >
              <XIcon />
            </button>
          </div>
          <div id={bodyId} className="mt-1.5 text-sm leading-relaxed">
            {step.body ? <p className="whitespace-pre-line">{step.body}</p> : null}
            {step.list?.length ? (
              <ul className="mt-1 space-y-1">
                {step.list.map((i) => <li key={i.text} className="flex gap-2"><span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-primary" />{i.text}</li>)}
              </ul>
            ) : null}
          </div>
        </div>
        {/* จุดบอกขั้น (ยาวเกิน 12 ขั้นใช้ตัวเลขมุมขวาบนอย่างเดียว) */}
        {steps.length > 1 && steps.length <= 12 ? (
          <div aria-hidden className="mt-3 flex gap-1">
            {steps.map((s, i) => <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none", i === index ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/30")} />)}
          </div>
        ) : null}
        <div className="mt-3 flex items-center gap-2">
          <Button variant="ghost" size="sm" className="-ml-2 text-muted-foreground" onClick={onSkip}>
            {replay ? "ปิด" : "ข้ามคำแนะนำ"}
          </Button>
          <div className="ml-auto flex gap-2">
            {index > 0 ? <Button variant="outline" size="sm" onClick={() => go(index - 1)}>ย้อนกลับ</Button> : null}
            <Button ref={nextRef} size="sm" onClick={next}>{last ? "เข้าใจแล้ว" : "ถัดไป"}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}
