"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { createPortal } from "react-dom";
import { ArrowLeftIcon, BellRingIcon, CheckIcon, DownloadIcon, ImagesIcon, XIcon } from "lucide-react";
import { api, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { enablePush, installApp, readPush, readSetup, useCanInstall, useInstalled, usePush } from "@/lib/device-setup";
import { readLocal, useLocal, writeLocal } from "@/lib/hooks";
import {
  READY_AT, SHELL, SHELL_END, addSeen, clipBox, coverTitle, pageSteps, pendingTours, placeTip, scrollDelta, setupLeft, setupStep, setupSteps, setupTasks, stepFor, tourOffKey, tourSeenKey,
  type Box, type SetupCtx, type SetupTask, type TourId, type TourStep,
} from "@/lib/tour";
import { cn } from "@/lib/utils";

// ภาพเคลื่อนไหวโหลดแยกตอนคำแนะนำขึ้นเท่านั้น (คนที่กดข้ามแล้วไม่ต้องโหลด) · โหลดไม่ได้ (เว็บเพิ่งอัปเดต) = เหลือแต่ข้อความ ไม่ให้หน้าเว็บล่ม
const Nothing = () => null;
const Blank = () => <div aria-hidden className="aspect-[5/2]" />;
const Scene = dynamic(() => import("@/components/TourScenes").then((m) => m.Scene).catch(() => Nothing), { ssr: false, loading: Blank });
const Tiles = dynamic(() => import("@/components/TourScenes").then((m) => m.Tiles).catch(() => Nothing), { ssr: false, loading: Blank });
const Checklist = dynamic(() => import("@/components/TourScenes").then((m) => m.Checklist).catch(() => Nothing), { ssr: false, loading: Blank });
const CalendarGuideDialog = dynamic(() => import("@/components/CalendarGuide").then((m) => m.CalendarGuideDialog).catch(() => Nothing), { ssr: false, loading: Nothing });

/**
 * ป๊อปอัปแนะนำการใช้เว็บ (src/lib/tour.ts มีข้อความ + กติกา)
 *   ขึ้นเองเมื่อเปิดหน้าที่ยังไม่เคยดู (รอให้หน้าโหลด + ไม่มีหน้าต่างอื่นเปิดอยู่ เช่น กฎการทำงาน) เฉพาะขั้นสำคัญ
 *   ครั้งแรกนำหน้าด้วย "ทำก่อน 1/2/3/4" · ขั้นพวกนี้มีปุ่มลงมือทำในกล่องเลย (เปิดแจ้งเตือน / ติดตั้ง / ดูวิธีแชร์ปฏิทิน)
 *   replay เปลี่ยนค่า = เปิดดูเองจากปุ่ม "วิธีใช้" (ขึ้นได้แม้เคยกดข้าม) เห็นทุกขั้น
 *   ระหว่างแนะนำ: หน้าเว็บกดไม่ได้ (กันกดพลาด) · เลื่อนหน้าได้ · Esc = ปิด · ← → = ย้อน / ถัดไป
 */

type Run = { steps: TourStep[]; ids: TourId[]; setup: boolean; replay: boolean; ctx: SetupCtx | null };

/** ความสูงโดยประมาณของกล่อง (ภาพ + ข้อความ 2 บรรทัด + ปุ่ม) ใช้ตัดสินว่าต้องเลื่อนจุดที่ชี้ขึ้นไปบนจอไหม */
const TIP_SPACE = 310;
/** ผลเช็กปฏิทินล่าสุดของเครื่องนี้ ("needed" / "ok") ให้ปุ่ม "วิธีใช้" รู้โดยไม่ต้องถาม Google ใหม่ */
const calKey = (email: string) => `glory_tour_calendar:${email.toLowerCase()}`;
const calOf = (access: string): SetupCtx["calendar"] => (access === "ok" ? "ok" : access === "none" || access === "readonly" ? "needed" : "none");

/** จุดที่ชี้: data-tour="ชื่อ" หรือ #id · เอาอันแรกที่เห็นบนจอ (ซ่อนด้วย display:none = ขนาด 0) */
function findHit(at: TourStep["at"]): { el: HTMLElement; name: string } | null {
  for (const a of typeof at === "string" ? [at] : at ?? []) {
    const list = a.startsWith("#")
      ? [document.getElementById(a.slice(1))]
      : [...document.querySelectorAll<HTMLElement>(`[data-tour="${CSS.escape(a)}"]`)];
    for (const el of list) {
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden") return { el, name: a };
    }
  }
  return null;
}
const findTarget = (at: TourStep["at"]) => findHit(at)?.el ?? null;
/**
 * จุดอยู่ในหน้าต่าง: ส่วนที่เลื่อนได้ในหน้าต่างนั้น (null = จุดอยู่ในส่วนที่อยู่กับที่) · undefined = ไม่ได้อยู่ในหน้าต่าง (เลื่อนทั้งหน้า)
 *   หน้าต่าง "ตารางของฉัน" บนมือถือ หัว + ยอดเงินอยู่กับที่ รายการข้างล่างเลื่อนได้ในพื้นที่เล็กๆ ดูแค่ขอบจอไม่พอ
 */
function dialogScroller(el: HTMLElement): HTMLElement | null | undefined {
  const dialog = el.closest<HTMLElement>('[role="dialog"]');
  if (!dialog) return undefined;
  for (let p = el.parentElement; p; p = p === dialog ? null : p.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(p).overflowY) && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
}
/** ส่วนของรายการที่เห็นบนจอ */
function seenArea(sc: HTMLElement): Box {
  const r = sc.getBoundingClientRect(), top = Math.max(0, r.top);
  return { top, left: r.left, width: r.width, height: Math.max(0, Math.min(innerHeight, r.bottom) - top) };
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
    .flatMap((s) => { const hit = s.at ? findHit(s.at) : null; return !s.at ? [s] : hit ? [stepFor(s, hit.name)] : []; })
    .map((s) => (s.list ? { ...s, list: s.list.filter((i) => !i.at || findTarget(i.at)) } : s))
    .filter((s) => !s.list || s.list.length || s.body);
}
/**
 * ขึ้นเอง: [ทำก่อน 1/2/3/4] + [สถานที่ทำงาน (คนใหม่)] + ขั้นสำคัญของหน้าที่เปิด + [ปิดท้าย]
 *   คนที่เคยดูส่วนกลางแบบเดิมแล้ว และเครื่องนี้ทำครบแล้ว = ไม่มีส่วน "ทำก่อน" · ว่าง = ไม่มีอะไรต้องขึ้น
 */
function autoSteps(ids: TourId[], ctx: SetupCtx | null, isNew: boolean): TourStep[] {
  const setup = ctx && (isNew || setupLeft(setupTasks(ctx))) ? visibleSteps(setupSteps(ctx)) : [];
  return [
    ...setup, ...(isNew ? visibleSteps(SHELL.filter((s) => s.key)) : []),
    ...visibleSteps(pageSteps(ids, false)), ...(setup.length ? visibleSteps(SHELL_END) : []),
  ];
}
/**
 * กด "วิธีใช้": ทุกขั้นของหน้านี้ (ไม่มีจุดให้ชี้เลย = กล่องกลางจอบอกว่าหน้านี้ทำอะไร)
 *   หน้าแรก (first): ต่อด้วยส่วนกลาง + สิ่งที่เครื่องนี้ยังไม่ได้ทำ · หน้าอื่น / หน้าต่าง (ตารางของฉัน) = เฉพาะของหน้านั้น ไม่ซ้ำกันทุกหน้า
 */
function replaySteps(ids: TourId[], ctx: SetupCtx | null, fallback: TourStep, first: boolean): TourStep[] {
  const page = visibleSteps(pageSteps(ids, true));
  const body = page.length ? page : [fallback];
  if (!first) return body;
  const left = ctx ? setupTasks(ctx).filter((t) => !t.done && t.id !== "mine") : [];
  // กระดิ่ง: ยังไม่เปิดแจ้งเตือน = ใช้ขั้น "เปิดแจ้งเตือน" แทน ไม่ชี้ซ้ำ 2 รอบ
  const shell = SHELL.filter((s) => !(s.at === "bell" && left.some((t) => t.id === "push")));
  return [...body, ...visibleSteps(shell), ...visibleSteps(left.map((t) => setupStep(t.id, ctx!)))];
}
/**
 * หน้าโหลดข้อมูลถึงไหนแล้ว (ดูจากขั้นสำคัญที่จะขึ้นเอง): all = จุดขึ้นครบ เริ่มได้เลย · some = ขึ้นบางจุด (รอให้นิ่งก่อน) · none = ยังไม่มีเลย
 *   บางจุดไม่มีจริงๆ (ไม่มีสิทธิ์ / ไม่มีข้อมูล) จึงไม่บังคับให้ครบ
 */
function pageLoad(ids: TourId[]): { state: "all" | "some" | "none"; count: number } {
  const keys = pageSteps(ids, false);
  const count = keys.filter((s) => findTarget(s.at)).length;
  const gate = ids.every((id) => !READY_AT[id] || !!findTarget(READY_AT[id]));
  return { count, state: !gate || (!count && keys.length) ? "none" : count === keys.length ? "all" : "some" };
}
/** รอหน้าโหลด: จุดขึ้นไม่ครบแต่ไม่มีเพิ่มแล้ว STEADY มิลลิวินาที = เริ่ม · ยังไม่มีอะไรให้ชี้เลยเกิน GIVE_UP = รอบหน้าค่อยขึ้น (กันโผล่มาตอนกำลังทำงาน) */
const STEADY = 2400, GIVE_UP = 20_000;

export function PageTour({ email, ids, fallback, replay, inDialog = false, first = false, calendar = null, mine = false }: {
  email: string;
  ids: TourId[];
  /** หน้านี้ไม่มีจุดให้ชี้เลย (ไม่มีข้อมูล / ไม่มีสิทธิ์) = กล่องกลางจอบอกว่าหน้านี้ทำอะไร */
  fallback: { title: string; body: string };
  replay: number;
  /** คำแนะนำของหน้าต่างที่เปิดอยู่ (ตารางของฉัน): ไม่รอหน้าต่างนั้น · ไม่มีส่วนกลาง */
  inDialog?: boolean;
  /** หน้าแรกของบัญชีนี้: ปุ่ม "วิธีใช้" บอกส่วนกลาง (เมนู / กระดิ่ง / ...) + ตั้งค่าเครื่องด้วย */
  first?: boolean;
  /** บทบาทที่ต้องแชร์ปฏิทินให้ระบบ (Mc / Admin เสริม) · null = ไม่ต้อง */
  calendar?: "mc" | "admin" | null;
  /** มี "ตารางของฉัน" */
  mine?: boolean;
}) {
  const toast = useToast();
  const offRaw = useLocal(tourOffKey(email));
  const seenRaw = useLocal(tourSeenKey(email));
  const [run, setRun] = useState<Run | null>(null);
  // dir = ทิศที่ขั้นใหม่เลื่อนเข้ามา (1 = ถัดไป · -1 = ย้อนกลับ)
  const [go, setGo] = useState({ i: 0, dir: 1 });
  const idsKey = ids.join(",");
  const found = pendingTours(ids, seenRaw, offRaw === "1");
  const pending = inDialog ? { ...found, setup: false, isNew: false } : found;
  const pendingKey = `${pending.setup ? "setup+" : ""}${pending.isNew ? "new+" : ""}${pending.ids.join(",")}`;
  const host = inDialog ? 1 : 0;

  // แชร์ปฏิทินแล้วหรือยัง: ถามครั้งเดียว เฉพาะคนที่กำลังจะเห็น "ทำก่อน 1/2/3/4" · ถามไม่ได้ = ไม่มีขั้นนี้ (ไม่เตือนผิดคน)
  const askCal = pending.setup && !!calendar;
  const [cal, setCal] = useState<SetupCtx["calendar"] | null>(null);
  useEffect(() => {
    if (!askCal || cal !== null) return;
    let alive = true;
    api<{ access: string }>("/api/my/calendar")
      .then((r) => { if (!alive) return; const c = r.ok ? calOf(r.access) : "none"; setCal(c); if (c !== "none") writeLocal(calKey(email), c); })
      .catch(() => { if (alive) setCal("none"); });
    return () => { alive = false; };
  }, [askCal, cal, email]);
  const [calOpen, setCalOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const calNow = (): SetupCtx["calendar"] => {
    if (!calendar) return "none";
    const saved = cal ?? readLocal(calKey(email));
    return saved === "ok" || saved === "needed" ? saved : "none";
  };

  // เปลี่ยนหน้าระหว่างแนะนำ = ปิดรอบเดิม (ยังไม่นับว่าดูแล้ว) · หน้าใหม่ที่ยังไม่เคยดูจะขึ้นของตัวเอง
  const [runFor, setRunFor] = useState(idsKey);
  if (runFor !== idsKey) {
    setRunFor(idsKey);
    if (run) setRun(null);
  }

  // ขึ้นเอง: รอให้หน้าโหลด (pageLoad) และไม่มีหน้าต่างอื่นเปิดอยู่ · "ทำก่อน 1/2/3/4" รอหน้าไม่เกิน 6 วินาที
  useEffect(() => {
    if (run || (!pending.ids.length && !pending.setup)) return;
    let alive = true, waited = 0, timer = 0, count = -1, steady = 0;
    const tick = () => {
      if (!alive) return;
      if (!dialogOpen(host)) {
        // กระดิ่งตรวจเครื่องเสร็จ + รู้ผลปฏิทินแล้ว ถึงรู้ว่าต้องแนะนำอะไรบ้าง
        const known = !pending.setup || (readPush().state !== "checking" && (!askCal || cal !== null));
        const load = pageLoad(pending.ids);
        steady = load.count === count ? steady + 300 : 0;
        count = load.count;
        const ready = known && (load.state === "all" || (load.state === "some" && steady >= STEADY));
        if (ready || (pending.setup && waited >= 6000) || waited >= GIVE_UP) {
          // หน้าเพิ่งโหลดเสร็จ: รออีกนิดให้ส่วนอื่นขึ้นครบก่อนเลือกจุด
          timer = window.setTimeout(() => {
            if (!alive) return;
            if (dialogOpen(host)) { timer = window.setTimeout(tick, 400); return; }
            const ctx = pending.setup ? readSetup(calNow(), mine) : null;
            const steps = autoSteps(pending.ids, ctx, pending.isNew);
            // ไม่มีอะไรต้องแนะนำ: เครื่องนี้ทำครบแล้ว = จำไว้ ไม่ต้องเช็กอีก · หน้ายังไม่มีจุดให้ชี้ (ไม่มีข้อมูล) = ยังไม่นับว่าดูแล้ว รอบหน้าค่อยขึ้น
            if (!steps.length) { if (pending.setup) writeLocal(tourSeenKey(email), addSeen(seenRaw, ["setup", "shell"])); return; }
            const shown = pending.ids.filter((id) => visibleSteps(pageSteps([id], false)).length);
            setGo({ i: 0, dir: 1 });
            setRun({ steps, ids: shown, setup: pending.setup, replay: false, ctx });
          }, ready ? 500 : 0);
          return;
        }
        waited += 300;
      }
      timer = window.setTimeout(tick, 300);
    };
    timer = window.setTimeout(tick, 300);
    return () => { alive = false; clearTimeout(timer); };
    // pendingKey รวม ids + setup แล้ว · cal = ผลเช็กปฏิทินมาถึง
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, pendingKey, cal]);

  // เปิดดูเอง (ปุ่ม "วิธีใช้"): ทุกขั้นของหน้านี้ (หน้าแรก + ส่วนกลาง + สิ่งที่เครื่องนี้ยังไม่ได้ทำ)
  const [replayed, setReplayed] = useState(replay);
  if (replayed !== replay) {
    setReplayed(replay);
    if (replay && ids.length) {
      const ctx = inDialog ? null : readSetup(calNow(), mine);
      setGo({ i: 0, dir: 1 });
      setRun({ steps: replaySteps(ids, ctx, fallback, first && !inDialog), ids, setup: false, replay: true, ctx });
    }
  }

  if (!run) return null;
  const close = (how: "done" | "skip") => {
    if (!run.replay) {
      writeLocal(tourSeenKey(email), addSeen(seenRaw, [...run.ids, ...(run.setup ? ["setup", "shell"] : [])]));
      if (how === "skip") writeLocal(tourOffKey(email), "1");
    }
    setRun(null);
  };
  // ดูวิธีแชร์ปฏิทิน (มีรูปทีละขั้น): พักคำแนะนำไว้ ปิดหน้าต่างแล้วกลับมาที่ขั้นเดิม
  const checkCalendar = async () => {
    setChecking(true);
    try {
      const r = await api<{ access: string }>("/api/my/calendar", { role: calendar });
      if (!r.ok) throw new Error(r.message);
      const fine = r.access === "ok" || r.access === "skip";
      toast(r.message ?? "", fine ? undefined : "error");
      if (fine) { setCal("ok"); writeLocal(calKey(email), "ok"); setCalOpen(false); }
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setChecking(false);
    }
  };
  if (calOpen) return <CalendarGuideDialog open onClose={() => setCalOpen(false)} onCheck={checkCalendar} checking={checking} />;
  return createPortal(
    <TourOverlay
      key={`${run.replay ? "r" : "a"}${replay}-${run.ids.join(",")}`}
      steps={run.steps} index={Math.min(go.i, run.steps.length - 1)} dir={go.dir} replay={run.replay}
      onIndex={(i) => setGo((prev) => ({ i, dir: i < prev.i ? -1 : 1 }))}
      ctx={run.ctx ? { ...run.ctx, calendar: cal === "ok" ? "ok" : run.ctx.calendar } : null} onCalendar={() => setCalOpen(true)}
      onDone={() => close("done")} onSkip={() => close(run.replay ? "done" : "skip")}
    />,
    document.body,
  );
}

/** ปุ่มลงมือทำของขั้น "ทำก่อน 1/2/3/4" (null = ขั้นนี้ไม่มีปุ่ม ทำตามภาพเอง) */
function taskAction(task: SetupTask, ctx: SetupCtx, busy: boolean, canInstall: boolean, onCalendar: () => void): { label: ReactNode; run: () => void; busy?: boolean } | null {
  if (task.done) return null;
  if (task.id === "push" && ctx.push === "off") {
    return { label: busy ? "กด \"อนุญาต\" ที่ป๊อปอัป" : <><BellRingIcon />เปิดแจ้งเตือน</>, run: enablePush, busy };
  }
  if (task.id === "install" && canInstall) return { label: <><DownloadIcon />ติดตั้งเลย</>, run: () => void installApp() };
  if (task.id === "calendar") return { label: <><ImagesIcon />ดูวิธีแชร์ (มีรูป)</>, run: onCalendar };
  return null;
}

function TourOverlay({ steps, index, dir, onIndex, replay, ctx: start, onCalendar, onDone, onSkip }: {
  steps: TourStep[]; index: number; dir: number; onIndex: (i: number) => void; replay: boolean; ctx: SetupCtx | null; onCalendar: () => void; onDone: () => void; onSkip: () => void;
}) {
  const step = steps[index];
  const last = index === steps.length - 1;
  // สถานะเครื่องตอนนี้ (กดเปิดแจ้งเตือน / ติดตั้งในขั้นนี้แล้ว = ขึ้นว่าทำแล้วทันที)
  const push = usePush(), canInstall = useCanInstall(), installed = useInstalled();
  const ctx = start ? { ...start, push: push.state === "checking" ? start.push : push.state, installed: start.installed || installed } : null;
  const tasks = ctx ? setupTasks(ctx) : [];
  const task = step.task ? tasks.find((t) => t.id === step.task) ?? null : null;
  const view1 = task && ctx ? setupStep(task.id, ctx) : step.checklist ? { ...step, title: coverTitle(tasks) } : step;
  const action = task && ctx ? taskAction(task, ctx, push.busy, canInstall, onCalendar) : null;
  const titleId = useId(), bodyId = useId();
  const tipRef = useRef<HTMLDivElement>(null);
  const nextRef = useRef<HTMLButtonElement>(null);
  const [rect, setRect] = useState<Box | null>(null);
  const [tip, setTip] = useState({ width: 320, height: 180 });
  const [view, setView] = useState(() => ({ width: document.documentElement.clientWidth || innerWidth, height: innerHeight }));
  // ขั้นแรก: วัดขนาดจริงแล้ววางตรงที่เลย (ไม่เลื่อนมาจากที่อื่น) · ขั้นต่อไปค่อยเลื่อนตามกัน
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), 150);
    return () => clearTimeout(timer);
  }, []);

  // กลับไปที่ปุ่มเดิมหลังปิด
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    return () => { before?.focus?.({ preventScroll: true }); };
  }, []);

  // เลื่อนจุดเข้ามาในจอ แล้ววัดตำแหน่งทุกเฟรม (เลื่อนหน้า / ขนาดจอเปลี่ยน / หน้าเลื่อนแบบนุ่ม กล่องตามไปด้วย)
  useLayoutEffect(() => {
    const el = step.at ? findTarget(step.at) : null;
    const scroller = el ? dialogScroller(el) : undefined;
    if (el) {
      const r = el.getBoundingClientRect();
      const fixed = getComputedStyle(el).position === "fixed" || !!el.closest("[data-bottom-nav], aside");
      // จอเล็ก: วางกล่องเหนือ / ใต้จุดไม่พอ = เลื่อนจุดขึ้นไปใกล้ขอบบน ให้กล่องอยู่ข้างใต้ ไม่ทับกัน
      const room = (top: number) => Math.max(top, innerHeight - top - r.height) >= TIP_SPACE;
      const tight = innerWidth < 900 && !room(r.top), center = (innerHeight - r.height) / 2;
      const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
      if (scroller) {
        // ในหน้าต่าง: เลื่อนเฉพาะรายการ ให้จุดพ้นส่วนที่อยู่กับที่ (หัวหน้าต่าง / ยอดเงิน)
        const by = scrollDelta(r, seenArea(scroller), tight);
        if (Math.abs(by) >= 1) scroller.scrollBy({ top: by, behavior: reduce ? "auto" : "smooth" });
      } else if (scroller === undefined && !fixed && (r.top < 64 || r.bottom > innerHeight - 64 || tight)) {
        const margin = el.style.scrollMarginTop;
        el.style.scrollMarginTop = "72px";
        el.scrollIntoView({ block: r.height > innerHeight * 0.6 || (innerWidth < 900 && !room(center)) ? "start" : "center", behavior: reduce ? "auto" : "smooth" });
        el.style.scrollMarginTop = margin;
      }
    }
    let frame = 0;
    const measure = () => {
      const target = el?.isConnected ? el : step.at ? findTarget(step.at) : null;
      const full = target?.getBoundingClientRect();
      const r = full && scroller?.isConnected ? clipBox({ top: full.top, left: full.left, width: full.width, height: full.height }, seenArea(scroller)) : full;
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
    // offsetWidth / Height: ไม่รวมแอนิเมชันย่อขยายตอนกล่องขึ้น
    const size = () => setTip((prev) => (prev.width === el.offsetWidth && prev.height === el.offsetHeight ? prev : { width: el.offsetWidth, height: el.offsetHeight }));
    size();
    const ro = new ResizeObserver(size);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const move = (i: number) => onIndex(Math.max(0, Math.min(steps.length - 1, i)));
  const next = () => (last ? onDone() : move(index + 1));

  // Esc / ← → / Enter ฟังทั้งหน้า: คำแนะนำซ้อนบนหน้าต่าง (ตารางของฉัน) หน้าต่างดึงโฟกัสกลับไปไว้ในตัวเอง
  //   Enter ตอนโฟกัสอยู่นอกกล่อง = ถัดไป (กันไปกดปุ่มในหน้าต่างด้านหลัง)
  useEffect(() => {
    const onDoc = (e: KeyboardEvent) => {
      const inTip = !!tipRef.current?.contains(document.activeElement);
      if (e.key === "Escape") { e.preventDefault(); onDone(); return; }
      const by = e.key === "ArrowRight" || (e.key === "Enter" && !inTip) ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!by) return;
      e.preventDefault();
      e.stopPropagation();
      if (by > 0 && index >= steps.length - 1) onDone();
      else if (index + by >= 0) onIndex(index + by);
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
          // key คนละตัวกับพื้นมืด: ไม่ใช้กล่องเดียวกันต่อ (กรอบจะเลื่อนมาจากมุมจอ)
          key="hole" aria-hidden
          className={cn("pointer-events-none fixed rounded-xl ring-2 ring-primary", settled && "transition-[top,left,width,height] duration-300 ease-out motion-reduce:transition-none")}
          // วงเรืองชมพูรอบกรอบ + พื้นมืดรอบนอก (ธีมมืดพื้นเดิมก็มืดอยู่แล้ว วงเรืองช่วยให้เห็นจุดชัด)
          style={{ ...hole, boxShadow: "0 0 0 5px color-mix(in oklab, var(--primary) 35%, transparent), 0 0 0 9999px rgb(0 0 0 / 0.62)" }}
        >
          {/* วงกระเพื่อมเรียกสายตาไปที่จุดจริงในหน้า */}
          <span key={index} className="tour-pulse absolute inset-0 rounded-xl" />
        </div>
      ) : <div key="dim" aria-hidden className="absolute inset-0 bg-black/60" />}

      <div
        ref={tipRef} data-tour-tip role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
        className={cn(
          "fixed w-[min(340px,calc(100vw-24px))] animate-in overflow-hidden rounded-2xl border bg-card p-3 text-card-foreground shadow-xl duration-300 fade-in-0 zoom-in-95 motion-reduce:animate-none",
          settled && "transition-[top,left] ease-out motion-reduce:transition-none",
        )}
        style={{ top: pos.top, left: pos.left }}
      >
        {/* แถบบอกขั้นด้านบน (แบบสตอรี่) + ปุ่มปิด */}
        <div className="mb-2 flex items-center gap-2">
          <div aria-hidden className="flex min-w-0 flex-1 gap-[3px]">
            {steps.map((s, i) => (
              <span key={i} className="h-1 flex-1 overflow-hidden rounded-full bg-muted-foreground/25">
                <span className={cn("block h-full origin-left bg-primary transition-transform duration-300 motion-reduce:transition-none", i <= index ? "scale-x-100" : "scale-x-0")} />
              </span>
            ))}
          </div>
          <span className="sr-only">ขั้นที่ {index + 1} จาก {steps.length}</span>
          <button
            type="button" onClick={onDone} aria-label="ปิดคำแนะนำ" title="ปิด"
            className="-my-1 -mr-1 grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground [&_svg]:size-4"
          >
            <XIcon />
          </button>
        </div>
        <div key={index} className="tour-step" style={{ "--x": `${dir * 24}px` } as CSSProperties}>
          {/* ภาพเคลื่อนไหว / ไอคอนของแต่ละแท็บ / รายการทำก่อน 1–4 */}
          {step.checklist || step.scene || step.list?.length ? (
            <div className="overflow-hidden rounded-xl bg-secondary">
              {step.checklist ? <Checklist tasks={tasks} /> : step.scene ? <Scene id={view1.scene ?? step.scene} labels={step.labels} /> : <Tiles items={step.list ?? []} />}
            </div>
          ) : null}
          <div className="mt-2.5 flex items-center gap-2 px-1">
            {task ? (
              <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold [&_svg]:size-3.5", task.done ? "bg-success text-card" : "bg-primary text-primary-foreground")}>
                {task.done ? <CheckIcon strokeWidth={3} /> : task.no}
              </span>
            ) : null}
            <h2 id={titleId} className="min-w-0 flex-1 text-[17px] leading-snug font-bold">{view1.title}</h2>
            {task?.done ? <span className="shrink-0 text-xs font-semibold text-success">ทำแล้ว</span> : null}
          </div>
          <div id={bodyId} className="mt-0.5 px-1 text-sm leading-snug whitespace-pre-line text-muted-foreground">{view1.body}</div>
          {action ? (
            <Button size="lg" className="mt-2.5 w-full rounded-full" disabled={action.busy} onClick={action.run}>{action.label}</Button>
          ) : null}
        </div>
        <div className="mt-2.5 flex items-center gap-2">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onSkip}>{replay ? "ปิด" : "ข้าม"}</Button>
          <div className="ml-auto flex gap-2">
            {index > 0 ? <Button variant="outline" size="icon-sm" className="rounded-full" aria-label="ย้อนกลับ" title="ย้อนกลับ" onClick={() => move(index - 1)}><ArrowLeftIcon /></Button> : null}
            <Button ref={nextRef} size="sm" variant={action ? "outline" : "default"} className="rounded-full px-4" onClick={next}>
              {last ? "เข้าใจแล้ว" : action ? "ไว้ก่อน" : step.checklist ? "เริ่มเลย" : "ถัดไป"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
