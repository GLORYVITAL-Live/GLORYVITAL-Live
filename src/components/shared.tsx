"use client";

import {
  createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type FocusEvent, type KeyboardEvent, type ReactNode,
} from "react";
import { toast as sonner } from "sonner";
import { ChevronLeftIcon, ChevronRightIcon, InfoIcon, TriangleAlertIcon } from "lucide-react";
import { UPDATE_PRESS, UPDATE_RELOADING, isChunkError, reloadForUpdate } from "@/lib/chunk-reload";
import { platformLabel } from "@/lib/platform";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";
import { Toaster } from "@/components/ui/sonner";

// ---------- เรียก API ----------

export async function api<T>(
  url: string,
  body?: object,
  method: "POST" | "PUT" | "PATCH" | "DELETE" = "POST",
): Promise<T & { ok: boolean; message?: string; authError?: boolean }> {
  let res: Response;
  try {
    res = await fetch(url, body
      ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : { cache: "no-store" });
  } catch {
    throw new Error("เชื่อมต่อไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต");
  }
  const data = await res.json().catch(() => null);
  if (!data) throw new Error("ระบบตอบกลับผิดรูปแบบ (HTTP " + res.status + ")");
  if (res.status === 401 && data.authError) reloadSignedOut();
  return data;
}

/**
 * หลุดล็อกอินระหว่างเปิดหน้าอยู่ (session หมด / ถูกออกจากระบบ) = โหลดหน้าใหม่ให้เห็นปุ่มเข้าสู่ระบบ
 *   แทนข้อความ "โหลดไม่สำเร็จ" ค้างทุกส่วน · ไม่เกิน 1 ครั้งต่อนาที (กันโหลดวน)
 */
function reloadSignedOut() {
  try {
    const key = "glory_auth_reload", last = Number(sessionStorage.getItem(key)) || 0;
    if (Date.now() - last < 60_000) return;
    sessionStorage.setItem(key, String(Date.now()));
  } catch { /* เข้าถึง sessionStorage ไม่ได้ = โหลดใหม่ตามปกติ */ }
  location.reload();
}

// ---------- toast (sonner) ----------

const showToast = (message: string, type?: "error") => {
  // ส่งออก / สไลด์ที่โหลดไฟล์ไม่ได้เพราะเว็บเพิ่งอัปเดต (ข้อความ "Failed to load chunk ...") = รีเฟรชหน้าเองครั้งเดียว (src/lib/chunk-reload.ts)
  if (type === "error" && isChunkError(message)) return updateToast();
  if (type === "error") sonner.error(message);
  else sonner(message);
};
/** เว็บเพิ่งอัปเดต: รีเฟรชเอง · เพิ่งรีเฟรชไปไม่ถึงนาที = ให้กดเอง */
function updateToast() {
  if (reloadForUpdate()) sonner(UPDATE_RELOADING);
  else sonner.error(UPDATE_PRESS, { action: { label: "รีเฟรช", onClick: () => location.reload() } });
}
/** แจ้งเตือนสั้นๆ: toast("บันทึกแล้ว") / toast("ผิดพลาด", "error") (ฟังก์ชันเดิมทุกครั้ง ใส่ใน deps ได้) */
export const useToast = () => showToast;

// ---------- กล่องยืนยัน (แทน window.confirm) ----------

/** alert = กล่องแจ้งอย่างเดียว (ไม่มีปุ่มยกเลิก) */
type ConfirmOptions = { title: string; description?: ReactNode; confirmText?: string; destructive?: boolean; alert?: boolean };
const ConfirmCtx = createContext<(o: ConfirmOptions) => Promise<boolean>>(async () => false);
/** const ok = await confirm({ title: "ลบ slot นี้?", destructive: true }) */
export const useConfirm = () => useContext(ConfirmCtx);

/** ครอบทั้งแอป: toast + กล่องยืนยัน */
export function AppProviders({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<(ConfirmOptions & { resolve: (ok: boolean) => void }) | null>(null);
  // เนื้อหาที่แสดง: ไม่ล้างตอนปิด (ระหว่างแอนิเมชันปิดกล่องจะไม่กระพริบเป็นหัวว่าง / ปุ่ม "ยกเลิก ตกลง")
  const [shown, setShown] = useState<ConfirmOptions | null>(null);
  const ask = useCallback((o: ConfirmOptions) => new Promise<boolean>((resolve) => { setShown(o); setReq({ ...o, resolve }); }), []);
  const answer = (ok: boolean) => {
    req?.resolve(ok);
    setReq(null);
  };
  const actionRef = useRef<HTMLButtonElement>(null);
  // โหลดไฟล์ของเว็บไม่ได้ในจุดที่ไม่มีใครจับ error (เว็บเพิ่งอัปเดตระหว่างเปิดหน้าค้าง) = รีเฟรชเองครั้งเดียว
  useEffect(() => {
    const onRejection = (e: PromiseRejectionEvent) => { if (isChunkError(e.reason)) updateToast(); };
    const onError = (e: ErrorEvent) => { if (isChunkError(e.error ?? e.message)) updateToast(); };
    window.addEventListener("unhandledrejection", onRejection);
    window.addEventListener("error", onError);
    return () => {
      window.removeEventListener("unhandledrejection", onRejection);
      window.removeEventListener("error", onError);
    };
  }, []);
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      <Toaster position="top-center" offset={{ top: "calc(12px + env(safe-area-inset-top))" }} />
      <AlertDialog open={!!req} onOpenChange={(open) => { if (!open) answer(false); }}>
        {/* เปิดมาโฟกัสปุ่มยืนยัน (ปกติโฟกัส "ยกเลิก") -> กด Enter = ยืนยัน, Esc = ยกเลิก */}
        <AlertDialogContent onOpenAutoFocus={(e) => { e.preventDefault(); actionRef.current?.focus({ preventScroll: true }); }}>
          <AlertDialogHeader>
            <AlertDialogTitle>{shown?.title}</AlertDialogTitle>
            {shown?.description ? <AlertDialogDescription>{shown.description}</AlertDialogDescription> : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            {shown?.alert ? null : <AlertDialogCancel>ยกเลิก</AlertDialogCancel>}
            <AlertDialogAction ref={actionRef} variant={shown?.destructive ? "danger" : "default"} onClick={() => answer(true)}>
              {shown?.confirmText ?? "ตกลง"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </ConfirmCtx.Provider>
  );
}

// ---------- หน้าต่าง (dialog): แผ่นล่างบนมือถือ กลางจอบนคอม ----------

const SHEET = cn(
  "flex max-h-[88dvh] flex-col gap-3 p-5 pb-[calc(20px+env(safe-area-inset-bottom))] sm:max-w-[560px]",
  "max-sm:top-auto max-sm:bottom-0 max-sm:left-0 max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-b-none max-sm:rounded-t-2xl",
);

// Enter ที่ช่องเหล่านี้มีหน้าที่ของมันเอง (ขึ้นบรรทัดใหม่ / กดปุ่มนั้น / เลือกตัวเลือก / เปิดเลือกไฟล์)
const NATIVE_ENTER = "textarea, button, a[href], select, [role=combobox], [role=listbox], [role=option], [role=menuitem], [contenteditable=true], input[type=file]";
// ปุ่มติ๊ก / สลับ: เปลี่ยนค่าด้วย Space อยู่แล้ว Enter จึงใช้ยืนยันได้
const TOGGLE = "[role=checkbox], [role=switch], [role=radio], [role=tab], [aria-pressed], input[type=checkbox], input[type=radio]";
const TEXT_INPUT = "input:not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset])";
const TEXT_ENTRY = `${TEXT_INPUT}, textarea, select`;

/** จอสัมผัส (มือถือ / แท็บเล็ต) = พิมพ์ด้วยแป้นบนจอ */
const isTouch = () => typeof window !== "undefined" && window.matchMedia("(pointer: coarse)").matches;
/** ช่องพิมพ์ถัดไปในกล่อง (ข้ามช่องที่ปิด / มองไม่เห็น) ไม่มี = null */
function nextField(box: HTMLElement, from: HTMLElement) {
  const fields = [...box.querySelectorAll<HTMLElement>(`${TEXT_INPUT}, textarea`)]
    .filter((el) => !el.matches(":disabled, [readonly]") && el.getClientRects().length > 0);
  const i = fields.indexOf(from);
  return i >= 0 ? fields[i + 1] ?? null : null;
}

/** มือถือ: ปุ่ม Enter บนแป้นพิมพ์ขึ้นว่า "ถัดไป" (ยังมีช่องต่อ) หรือ "เสร็จ" (ช่องสุดท้าย = กดยืนยัน) */
function hintEnter(e: FocusEvent<HTMLDivElement>) {
  const el = e.target as HTMLElement;
  if (!isTouch() || !e.currentTarget.contains(el) || !el.matches(TEXT_INPUT)) return;
  el.setAttribute("enterkeyhint", nextField(e.currentTarget, el) ? "next" : "done");
}

/** กด Enter = กดปุ่มหลักของหน้าต่าง (ปุ่มขวาสุดใน DialogActions) ถ้าปุ่มนั้นกดไม่ได้ (ยังกรอกไม่ครบ / กำลังบันทึก) ก็ไม่ทำอะไร
 *  ในช่องหลายบรรทัด Enter = ขึ้นบรรทัดใหม่ ใช้ Ctrl+Enter แทน · มือถือ: Enter = ไปช่องถัดไป ช่องสุดท้ายค่อยยืนยัน */
function enterToConfirm(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key !== "Enter" || e.shiftKey || e.altKey) return;
  if (e.nativeEvent.isComposing || e.keyCode === 229) return; // กำลังเลือกคำจากคีย์บอร์ดภาษา
  const target = e.target as HTMLElement;
  if (!e.currentTarget.contains(target)) return; // ปฏิทิน / เมนูที่ลอยออกนอกกล่อง
  if (isTouch() && !e.defaultPrevented && target.matches(TEXT_INPUT)) {
    const next = nextField(e.currentTarget, target);
    if (next) {
      e.preventDefault();
      next.focus();
      return;
    }
  }
  if (!target.closest(TOGGLE)) {
    if (e.defaultPrevented) return;
    const native = target.closest(NATIVE_ENTER);
    if (native && !((e.ctrlKey || e.metaKey) && native.tagName === "TEXTAREA")) return;
  }
  const rows = e.currentTarget.querySelectorAll("[data-slot=dialog-actions]");
  const buttons = rows[rows.length - 1]?.querySelectorAll<HTMLButtonElement>("button");
  const primary = buttons?.[buttons.length - 1];
  if (!primary) return;
  e.preventDefault();
  if (!primary.disabled) primary.click();
}

/** เปิดหน้าต่างมา ถ้าช่องแรกเป็นช่องพิมพ์ โฟกัสช่องนั้นตามเดิม ไม่งั้นโฟกัสตัวกล่อง (ไม่ใช่ปุ่ม "ยกเลิก") ให้ Enter ไปที่ปุ่มหลัก
 *  มือถือ: โฟกัสตัวกล่องเสมอ (แป้นพิมพ์ไม่เด้งขึ้นมาบังฟอร์มก่อนได้อ่าน แตะช่องเองเมื่อจะพิมพ์) */
function focusForEnter(e: Event) {
  const box = e.currentTarget instanceof HTMLElement ? e.currentTarget : null;
  if (!box) return;
  const first = [...box.querySelectorAll<HTMLElement>("input, textarea, select, button, a[href], [tabindex]")]
    .find((el) => el.tabIndex >= 0 && !el.matches(":disabled, [type=hidden], a[href]") && el.getClientRects().length > 0);
  if (first?.matches(TEXT_ENTRY) && !isTouch()) return;
  e.preventDefault();
  box.focus({ preventScroll: true });
}

/** busy = กำลังทำงาน ปิดหน้าต่างไม่ได้ (กด Esc / คลิกนอกกล่อง / ปุ่ม X) · กด Enter = ปุ่มหลักใน DialogActions */
export function AppDialog({ open, onClose, busy = false, title, description, children, className, headerAction }: {
  open: boolean;
  onClose: () => void;
  busy?: boolean;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  className?: string;
  /** ปุ่มเล็กข้างชื่อหน้าต่าง (เช่น "วิธีใช้" ของตารางของฉัน) */
  headerAction?: ReactNode;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) onClose(); }}>
      <DialogContent
        showCloseButton={!busy}
        className={cn(SHEET, className)}
        onKeyDown={enterToConfirm}
        onFocus={hintEnter}
        onOpenAutoFocus={focusForEnter}
        // คำแนะนำการใช้เว็บซ้อนบนหน้าต่าง: กดกล่องคำแนะนำ / Esc ปิดคำแนะนำอย่างเดียว ไม่ปิดหน้าต่าง
        onInteractOutside={(e) => { if (inTour(e.target) || inTour(e.detail.originalEvent.target)) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (document.querySelector("[data-tour-tip]")) e.preventDefault(); }}
        {...(description ? {} : { "aria-describedby": undefined })}
      >
        <DialogHeader className="pr-8">
          {headerAction ? (
            <div className="flex items-center gap-2">
              <DialogTitle className="min-w-0 flex-1 text-lg leading-snug font-bold">{title}</DialogTitle>
              {headerAction}
            </div>
          ) : <DialogTitle className="text-lg leading-snug font-bold">{title}</DialogTitle>}
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

/** อยู่ในกล่องคำแนะนำการใช้เว็บ (src/components/Tour.tsx) */
const inTour = (t: EventTarget | null) => t instanceof Element && !!t.closest("[data-tour-root]");

/** ส่วนเนื้อหาที่เลื่อนได้ในหน้าต่าง */
export function DialogBody({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("scroll-thin -mx-1 min-h-0 flex-1 overflow-y-auto px-1", className)} {...props} />;
}

/** แถวปุ่มท้ายหน้าต่าง: ปุ่มหลักไว้ขวาสุด (กด Enter ในหน้าต่าง = ปุ่มนี้) */
export function DialogActions({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-actions" className={cn("mt-1 flex flex-wrap items-center justify-end gap-2", className)} {...props} />;
}

// ---------- ปุ่ม ----------

export function IconButton({ label, className, ...props }: ComponentProps<typeof Button> & { label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon-lg"
      aria-label={label}
      title={label}
      className={cn("rounded-full", className)}
      {...props}
    />
  );
}

// ---------- ชิ้นส่วนที่ใช้ซ้ำ ----------

/** สีประจำแพลตฟอร์ม (วนตามลำดับที่เจอ) */
export const TAG_COLORS = [
  "bg-p0/15 text-p0",
  "bg-p1/15 text-p1",
  "bg-p2/15 text-p2",
  "bg-p3/15 text-p3",
];

export function PlatformBadge({ name, index, className }: { name: string; index: number; className?: string }) {
  // ชื่อช่องที่แสดง (เช่น GLORY MALL -> GLORY VITAL) ชีตยังใช้ชื่อเดิม
  return <Badge className={cn("font-semibold", TAG_COLORS[index % 4], className)}>{platformLabel(name)}</Badge>;
}

/** กล่องว่าง / ข้อความแจ้ง (เช่น ยังไม่มีข้อมูล) */
export function StateBox({ title, children, action, className }: {
  title: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <Empty className={cn("my-6 border bg-card py-8", className)}>
      <EmptyHeader>
        <EmptyTitle className="text-base font-bold">{title}</EmptyTitle>
        {children ? <EmptyDescription>{children}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

/** โหลดไม่สำเร็จ + ปุ่มลองใหม่ */
export function LoadError({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <StateBox title={title} action={<Button variant="outline" onClick={onRetry}>ลองอีกครั้ง</Button>}>
      {message}
    </StateBox>
  );
}

export function LoadingBlock({ className }: { className?: string }) {
  return <Skeleton aria-label="กำลังโหลด" className={cn("my-4 h-40 rounded-2xl", className)} />;
}

/** กล่องข้อความ: info = ชมพูอ่อน / warning = ส้ม */
export function Notice({ variant = "info", title, icon = false, children, className, ...props }: {
  variant?: "info" | "warning";
  title?: ReactNode;
  icon?: boolean;
  children?: ReactNode;
  className?: string;
} & Omit<ComponentProps<"div">, "title">) {
  const Icon = variant === "warning" ? TriangleAlertIcon : InfoIcon;
  return (
    <Alert
      role={variant === "warning" ? "alert" : "status"}
      className={cn(
        "my-2 px-3 py-2.5",
        variant === "warning"
          ? "border-warning-border bg-warning text-warning-foreground"
          : "border-transparent bg-secondary text-secondary-foreground",
        className,
      )}
      {...props}
    >
      {icon ? <Icon /> : null}
      {title ? <AlertTitle className="text-base font-bold">{title}</AlertTitle> : null}
      {children ? <AlertDescription className="text-inherit">{children}</AlertDescription> : null}
    </Alert>
  );
}

/**
 * แถบแจ้งแบบกะทัดรัด (หน้าจองบนมือถือ: ป้ายหลายอันไม่กินจอแรก) — หัวข้อบรรทัดเดียว + ปุ่ม
 *   children = รายละเอียด: มือถือซ่อนไว้ กด "รายละเอียด" เพื่อดู / จอกว้างแสดงเลย (ข้อมูลไม่หาย)
 */
export function NoticeStrip({ variant = "info", title, action, children }: {
  variant?: "info" | "warning";
  title: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const Icon = variant === "warning" ? TriangleAlertIcon : InfoIcon;
  return (
    <div
      role={variant === "warning" ? "alert" : "status"}
      className={cn(
        "my-1.5 rounded-xl border px-3 py-1.5 text-sm",
        variant === "warning" ? "border-warning-border bg-warning text-warning-foreground" : "border-transparent bg-secondary text-secondary-foreground",
      )}
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <Icon className="size-4 shrink-0" aria-hidden />
        {/* หัวข้อกว้างอย่างน้อย ~12rem: ปุ่มไม่พอที่ = ขึ้นบรรทัดใหม่ชิดขวา (หัวข้อไม่ถูกบีบเป็นหลายบรรทัด) */}
        <span className="min-w-48 flex-1 leading-snug font-semibold">{title}</span>
        {children || action ? (
          <span className="ml-auto flex shrink-0 flex-wrap items-center justify-end gap-1.5">
            {children ? (
              <button
                type="button" aria-expanded={open} onClick={() => setOpen(!open)}
                className="cursor-pointer px-1 text-xs font-medium underline pointer-coarse:min-h-8 sm:hidden"
              >
                {open ? "ซ่อน" : "รายละเอียด"}
              </button>
            ) : null}
            {action}
          </span>
        ) : null}
      </div>
      {children ? <div className={cn("mt-1 pl-6 text-xs leading-relaxed sm:block", !open && "hidden")}>{children}</div> : null}
    </div>
  );
}

/** tour = ชื่อจุดสำหรับคำแนะนำการใช้เว็บ (data-tour · src/lib/tour.ts) */
export function MonthNav({ label, onPrev, onNext, tour }: { label: string; onPrev: () => void; onNext: () => void; tour?: string }) {
  return (
    <div data-tour={tour} className="my-2 flex items-center justify-between gap-3">
      <IconButton label="เดือนก่อนหน้า" onClick={onPrev}><ChevronLeftIcon /></IconButton>
      <strong aria-live="polite">{label}</strong>
      <IconButton label="เดือนถัดไป" onClick={onNext}><ChevronRightIcon /></IconButton>
    </div>
  );
}

export function Stats({ items, tour }: { items: [string, string][]; tour?: string }) {
  return (
    // กล่องเดียวแบ่งช่องด้วยเส้นบาง: ป้ายเทาด้านบน ตัวเลขสีดำด้านล่าง (สีชมพูเก็บไว้ให้ข้อมูลที่ต้องตัดสินใจ)
    <div data-tour={tour} className="my-3 grid grid-cols-3 divide-x rounded-xl border bg-card">
      {items.map(([n, l]) => (
        <div key={l} className="min-w-0 px-3 py-2.5">
          <span className="block truncate text-xs text-muted-foreground">{l}</span>
          <span className="block text-xl font-semibold tabular-nums">{n}</span>
        </div>
      ))}
    </div>
  );
}

/** ป้ายวันนี้ / พรุ่งนี้ */
export function DayBadge({ label }: { label: string }) {
  return label ? <Badge>{label}</Badge> : null;
}
