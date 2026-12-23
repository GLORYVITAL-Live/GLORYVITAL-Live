"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  ChevronDownIcon, CircleCheckIcon, DownloadIcon, FileTextIcon, FileUpIcon, LockIcon, ShareIcon, TriangleAlertIcon, XIcon,
} from "lucide-react";
import { AppDialog, DialogActions, DialogBody, api, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { shrinkImage } from "@/lib/image";
import { RECEIPT_MAX_BYTES } from "@/lib/receipts";
import { tawiMonthLabel } from "@/lib/tawi-name";
import { TAWI_VERIFY_MAX_FAILS } from "@/lib/tawi-verify";
import type { EarlyReceipt, MyTawi as MyTawiData, ReceiptState, ReceiptView, TawiDoc } from "@/lib/types";
import { cn } from "@/lib/utils";

const fileUrl = (id: number) => `/api/tawi/file?id=${id}`;
const receiptUrl = (id: number) => `/api/receipts/file?id=${id}&inline=1`;

/**
 * ใบ 50 ทวิของฉัน (ใน "ตารางของฉัน"): ใบล่าสุด + ดาวน์โหลด · ดูเดือนอื่นได้
 *   ใบที่ทีมงานจับคู่ให้แล้วแต่ยังไม่ยืนยัน = กรอกชื่อ-นามสกุลจริงยืนยันตัวตนก่อน (ครั้งเดียว — ใบที่ชื่อต่างไปต้องยืนยันใหม่)
 *   เดือนที่บังคับ (ตั้งแต่ receiptFrom) = ส่งเอกสารยืนยันการรับเงินของเดือนนั้นก่อน (ส่งแล้วโหลดได้ทันที · ไม่ผ่าน = ส่งใหม่)
 *     ส่งได้เลย ไม่ต้องรอยืนยันตัวตน · เดือนที่ใบยังไม่เข้าระบบ = ส่งไว้ก่อนได้ (EarlyReceipts) พอใบเข้าระบบดาวน์โหลดได้เลย
 *   company = บัญชีดูเอกสารอย่างเดียว ใบอาจออกในชื่อบริษัท (คำแนะนำในช่องกรอกจึงต่างไป)
 *   ยังไม่มีใบ = แค่บอกว่ายังไม่มี (การกรอกชื่อไม่จับคู่ใบให้) · ยังไม่ได้รัน SQL = ไม่แสดง
 */
export function MyTawi({ open, company = false }: { open: boolean; company?: boolean }) {
  const toast = useToast();
  const [data, setData] = useState<MyTawiData | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  // เดือนที่กำลังส่งเอกสารรับเงิน (ทีละเดือน)
  const [uploading, setUploading] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<MyTawiData>("/api/my/tawi")
      .then((res) => { if (alive && res.ok) setData(res); })
      .catch(() => undefined); // โหลดไม่ได้ = ไม่แสดงส่วนนี้ (ไม่กวนตารางคิว)
    return () => { alive = false; };
  }, [open]);

  async function verify(e: FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      const res = await api<MyTawiData & { message: string }>("/api/my/tawi", { name });
      if (!res.ok) {
        setError(res.message ?? "ยืนยันตัวตนไม่สำเร็จ");
        // ผิดครบจำนวนแล้ว = โหลดสถานะใหม่ให้ช่องกรอกเปลี่ยนเป็นข้อความล็อก
        const fresh = await api<MyTawiData>("/api/my/tawi").catch(() => null);
        if (fresh?.ok) setData(fresh);
        return;
      }
      setData(res);
      setName("");
      toast(res.message);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  /** ส่ง / ส่งใหม่เอกสารรับเงินของเดือนนี้: รูปย่อในเครื่องก่อน (ไฟล์เล็ก ส่งเร็ว) PDF ส่งตามเดิม */
  async function upload(month: string, file: File | undefined) {
    if (!file || uploading) return;
    setUploading(month);
    try {
      let blob: Blob = file, name = "receipt.pdf";
      if (file.type === "application/pdf") {
        if (file.size > RECEIPT_MAX_BYTES) throw new Error("ไฟล์ PDF ใหญ่เกิน 4 MB ลองถ่ายรูปหรือแคปหน้าจอแทน");
      } else if (file.type.startsWith("image/") || !file.type) {
        blob = await shrinkImage(file, 1800);
        name = "receipt.jpg";
        if (blob.size > RECEIPT_MAX_BYTES) throw new Error("รูปใหญ่เกินไป ลองถ่ายใหม่ให้เห็นแค่เอกสาร");
      } else {
        throw new Error("รองรับเฉพาะรูป หรือไฟล์ PDF");
      }
      const fd = new FormData();
      fd.append("month", month);
      fd.append("file", blob, name);
      let res: Response;
      try {
        res = await fetch("/api/my/receipts", { method: "POST", body: fd });
      } catch {
        throw new Error("เชื่อมต่อไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต");
      }
      const json = await res.json().catch(() => null) as { ok?: boolean; message?: string; tawi?: MyTawiData } | null;
      if (!json?.ok || !json.tawi) throw new Error(json?.message ?? `ส่งเอกสารไม่สำเร็จ (HTTP ${res.status})`);
      setData(json.tawi);
      toast(json.message ?? "ส่งเอกสารแล้ว");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setUploading(null);
    }
  }

  if (!data?.ready) return null;
  const [latest, ...older] = data.docs;
  const pending = data.verifyReady && data.docs.some((d) => !d.verified);
  const verifiedSome = data.docs.some((d) => d.verified);
  // เดือนที่ยังต้องส่งเอกสารรับเงิน (ไม่ผ่าน = ต้องส่งใหม่)
  const needMonths = data.verifyReady
    ? [...new Set(data.docs.filter((d) => d.receipt === "missing" || d.receipt === "rejected").map((d) => d.month))]
    : [];
  const receipts = new Map(data.receipts.map((r) => [r.month, r]));
  // หลายใบในเดือนเดียว = เอกสารรับเงินชุดเดียว แสดงบรรทัดสถานะครั้งเดียว
  const firstOfMonth = new Set(data.docs.filter((d, i) => data.docs.findIndex((x) => x.month === d.month) === i).map((d) => d.id));
  const action = (d: TawiDoc) => (
    <DocAction doc={d} ready={data.verifyReady} uploading={uploading} onUpload={upload} />
  );
  const line = (d: TawiDoc) => (data.verifyReady && firstOfMonth.has(d.id) ? (
    <ReceiptLine month={d.month} state={d.receipt} receipt={receipts.get(d.month)} uploading={uploading} onUpload={upload} />
  ) : null);

  return (
    <div className="rounded-xl border px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        <FileTextIcon className="size-4 shrink-0 text-primary" aria-hidden />
        <span className="min-w-0 flex-1 leading-snug">
          <b>ใบ 50 ทวิ</b>
          <span className="block text-xs text-muted-foreground">
            {latest ? `ล่าสุด ${tawiMonthLabel(latest.month)}` : "ยังไม่มีใบ 50 ทวิ"}
          </span>
        </span>
        {latest ? action(latest) : null}
      </div>
      {latest ? line(latest) : null}

      {needMonths.length ? (
        <p className="mt-1.5 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-xs leading-relaxed text-warning-foreground">
          <b>ส่งเอกสารยืนยันการรับเงินก่อนดาวน์โหลด</b> ({needMonths.map(tawiMonthLabel).join(", ")})
          <span className="block">
            ตั้งแต่ใบเดือน {data.receiptFrom ? tawiMonthLabel(data.receiptFrom) : ""} ทีมบัญชีต้องมีหลักฐานว่าคุณได้รับเงินของเดือนนั้นแล้ว
            ส่งสลิปโอนเงิน หรือรูป / PDF ใบสำคัญรับเงินที่เซ็นแล้ว · ส่งแล้วดาวน์โหลดได้ทันที
          </span>
        </p>
      ) : null}

      {latest && !data.verifyReady ? (
        <p className="mt-1.5 rounded-lg bg-muted px-2.5 py-1.5 text-xs leading-relaxed text-muted-foreground">
          ระบบใบ 50 ทวิกำลังอัปเดต ยังดาวน์โหลดไม่ได้ชั่วคราว ลองใหม่ภายหลัง
        </p>
      ) : null}

      {pending ? (
        data.locked ? (
          <p role="alert" className="mt-2 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-xs leading-relaxed text-warning-foreground">
            กรอกชื่อไม่ตรงครบ {TAWI_VERIFY_MAX_FAILS} ครั้งแล้ววันนี้ ลองใหม่พรุ่งนี้ หรือแจ้งแอดมินให้ตรวจการจับคู่
          </p>
        ) : (
          <form onSubmit={verify} className="mt-2 space-y-1.5">
            <label htmlFor="tawi-verify-name" className="block text-xs leading-snug font-semibold">
              {verifiedSome ? "ใบใหม่ต้องยืนยันตัวตนอีกครั้ง: " : ""}{company ? "กรอกชื่อบริษัท (หรือชื่อ-นามสกุลจริง ถ้าใบออกในชื่อบุคคล)" : "กรอกชื่อ-นามสกุลจริง (ตามบัตรประชาชน)"} เพื่อยืนยันตัวตนก่อนดาวน์โหลด
            </label>
            <div className="flex gap-2">
              <Input
                id="tawi-verify-name" value={name} maxLength={120} autoComplete={company ? "organization" : "name"}
                onChange={(e) => { setName(e.target.value); setError(""); }}
                placeholder={company ? "เช่น บริษัท ตัวอย่าง จำกัด" : "เช่น สมใจ ใจดี"} className="h-9 min-w-0 flex-1"
                aria-invalid={!!error} aria-describedby={error ? "tawi-verify-error" : "tawi-verify-help"}
              />
              <Button type="submit" className="h-9 shrink-0" disabled={saving || name.trim().length < 4}>
                {saving ? <Spinner /> : null}ยืนยัน
              </Button>
            </div>
            {error ? (
              <p id="tawi-verify-error" role="alert" className="text-xs leading-relaxed text-destructive">{error}</p>
            ) : (
              <p id="tawi-verify-help" className="text-[11px] leading-relaxed text-muted-foreground">
                {company ? "ใส่ บริษัท / จำกัด หรือไม่ใส่ก็ได้" : "ไม่ต้องใส่ นาย / นางสาว"} · ตัวสะกดต้องตรงกับในเอกสาร · ยืนยันครั้งเดียว ครั้งหน้าดาวน์โหลดได้เลย
              </p>
            )}
          </form>
        )
      ) : null}

      {data.early.length ? <EarlyReceipts items={data.early} receipts={receipts} uploading={uploading} onUpload={upload} /> : null}

      {older.length ? (
        <>
          <button
            type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}
            className="mt-1 flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary pointer-coarse:min-h-8"
          >
            เดือนอื่น ({older.length})
            {older.some((d) => needMonths.includes(d.month)) ? <span className="text-warning-foreground">· ต้องส่งเอกสาร</span> : null}
            <ChevronDownIcon className={cn("size-3.5 transition-transform", expanded && "rotate-180")} />
          </button>
          {expanded ? (
            <ul className="scroll-thin mt-1 max-h-72 space-y-1 overflow-y-auto">
              {older.map((d) => (
                <li key={d.id} className="rounded-lg bg-muted px-2.5 py-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="tabular-nums">{tawiMonthLabel(d.month)}</span>
                    {action(d)}
                  </div>
                  {line(d)}
                </li>
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

type Upload = { uploading: string | null; onUpload: (month: string, file: File | undefined) => void };

const needsUpload = (state: ReceiptState) => state === "missing" || state === "rejected";
const uploadText = (state: ReceiptState) => (state === "rejected" ? "ส่งเอกสารใหม่" : "ส่งเอกสารรับเงิน");

/**
 * ปุ่มของใบนี้: ยังไม่ส่ง / ไม่ผ่าน = ปุ่มส่งเอกสารได้เลย (ไม่ต้องรอยืนยันตัวตน)
 *   ส่งแล้วแต่ยังไม่ยืนยัน = ป้ายล็อก (ปุ่มจะได้ไม่พาไปหน้า error) · ครบแล้ว = ดาวน์โหลด
 */
function DocAction({ doc, ready, uploading, onUpload }: { doc: TawiDoc; ready: boolean } & Upload) {
  const lock = (text: string) => (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <LockIcon className="size-3.5" aria-hidden />{text}
    </span>
  );
  if (!ready) return lock("ยังดาวน์โหลดไม่ได้");
  if (needsUpload(doc.receipt)) {
    return <UploadButton month={doc.month} uploading={uploading} onUpload={onUpload} variant="default" text={uploadText(doc.receipt)} />;
  }
  return doc.verified ? <TawiDownload doc={doc} /> : lock("รอยืนยันตัวตน");
}

/**
 * เดือนที่ใบ 50 ทวิยังไม่เข้าระบบ: ส่งเอกสารรับเงินไว้ก่อนได้เลย ตามรอบสลิปของคนนี้
 *   พอใบเข้าระบบ เดือนนี้ย้ายไปอยู่แถวของใบ และดาวน์โหลดได้เลย (ไม่ต้องส่งซ้ำ)
 */
function EarlyReceipts({ items, receipts, uploading, onUpload }: { items: EarlyReceipt[]; receipts: Map<string, ReceiptView> } & Upload) {
  return (
    <div className="mt-2 border-t pt-2">
      <p className="text-xs leading-snug font-semibold">ส่งเอกสารรับเงินไว้ก่อนได้เลย</p>
      <p className="text-[11px] leading-relaxed text-muted-foreground">
        ใบ 50 ทวิของเดือนเหล่านี้ยังไม่เข้าระบบ ส่งสลิปโอนเงิน หรือใบสำคัญรับเงินที่เซ็นแล้วไว้ก่อน พอใบเข้าระบบดาวน์โหลดได้ทันที ไม่ต้องส่งซ้ำ
      </p>
      <ul className="mt-1.5 space-y-1">
        {items.map((e) => (
          <li key={e.month} className="rounded-lg bg-muted px-2.5 py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 leading-snug">
                <span className="tabular-nums">{tawiMonthLabel(e.month)}</span>
                {e.rounds.length ? <span className="block text-[11px] text-muted-foreground">สลิปโอนเงิน {e.rounds.join(", ")}</span> : null}
              </span>
              {needsUpload(e.receipt) ? (
                <UploadButton month={e.month} uploading={uploading} onUpload={onUpload} variant="default" text={uploadText(e.receipt)} />
              ) : (
                <span className="shrink-0 text-xs text-muted-foreground">รอใบ 50 ทวิ</span>
              )}
            </div>
            <ReceiptLine month={e.month} state={e.receipt} receipt={receipts.get(e.month)} uploading={uploading} onUpload={onUpload} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * iPhone / iPad หรือเปิดเว็บแบบแอป (ไอคอนบนหน้าจอโฮม): ลิงก์ดาวน์โหลดพาทั้งหน้าไปที่ PDF ไม่มีปุ่มย้อนกลับ (ต้องปิดแอปแล้วเปิดใหม่)
 *   → ดึงไฟล์มาแสดงในหน้าต่างของเว็บแทน + ปุ่ม "บันทึก / แชร์" (บันทึกลงไฟล์ / ส่ง LINE / พิมพ์) + "ปิด" กลับหน้าเดิม
 */
function useInAppPdf() {
  // ปุ่มนี้วาดหลังโหลดข้อมูลแล้วเท่านั้น (ฝั่งเซิร์ฟเวอร์ไม่ได้วาด) จึงอ่าน navigator ตอนเริ่มได้
  const [yes] = useState(() => {
    if (typeof window === "undefined") return false;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const app = window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    return ios || app;
  });
  return yes;
}

/** ปุ่มดาวน์โหลดใบ 50 ทวิ: คอม / Android ในเบราว์เซอร์ = ดาวน์โหลดตามปกติ · iPhone / แบบแอป = หน้าต่างดูไฟล์ในเว็บ */
function TawiDownload({ doc }: { doc: TawiDoc }) {
  const toast = useToast();
  const inApp = useInAppPdf();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<{ url: string; file: File } | null>(null);
  const [error, setError] = useState("");
  const label = `ใบ 50 ทวิ ${tawiMonthLabel(doc.month)}`;

  async function show() {
    setOpen(true);
    setError("");
    if (file) return;
    try {
      const res = await fetch(fileUrl(doc.id), { cache: "no-store" });
      if (!res.ok) {
        const j = await res.json().catch(() => null) as { message?: string } | null;
        throw new Error(j?.message || "เปิดไฟล์ไม่สำเร็จ ลองใหม่อีกครั้ง");
      }
      const blob = await res.blob();
      const name = decodeURIComponent(res.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? "") || `50ทวิ-${doc.month}.pdf`;
      const f = new File([blob], name, { type: "application/pdf" });
      setFile({ url: URL.createObjectURL(f), file: f });
    } catch (err) {
      setError((err as Error).message);
    }
  }
  // ปิดหน้าต่าง / ออกจากหน้า = คืนหน่วยความจำของไฟล์
  useEffect(() => () => { if (file) URL.revokeObjectURL(file.url); }, [file]);

  async function share() {
    if (!file) return;
    try {
      if (navigator.canShare?.({ files: [file.file] })) await navigator.share({ files: [file.file], title: label });
      else window.open(file.url, "_blank", "noopener");
    } catch (err) {
      if ((err as Error).name !== "AbortError") toast("บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง", "error");
    }
  }

  if (!inApp) {
    return (
      <Button size="sm" variant="outline" className="shrink-0 pointer-coarse:min-h-9" asChild>
        <a href={fileUrl(doc.id)} download aria-label={`ดาวน์โหลด${label}`}><DownloadIcon />ดาวน์โหลด</a>
      </Button>
    );
  }
  return (
    <>
      <Button size="sm" variant="outline" className="shrink-0 pointer-coarse:min-h-9" onClick={show} aria-label={`ดาวน์โหลด${label}`}>
        <DownloadIcon />ดาวน์โหลด
      </Button>
      <AppDialog open={open} onClose={() => setOpen(false)} title={label}>
        <DialogBody>
          {error ? (
            <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">{error}</p>
          ) : file ? (
            <iframe src={file.url} title={label} className="h-[60svh] w-full rounded-lg border bg-white" />
          ) : (
            <div className="grid h-40 place-items-center text-sm text-muted-foreground"><Spinner /></div>
          )}
        </DialogBody>
        <DialogActions>
          <Button variant="outline" onClick={() => setOpen(false)}><XIcon />ปิด</Button>
          <Button disabled={!file} onClick={share}><ShareIcon />บันทึก / แชร์</Button>
        </DialogActions>
      </AppDialog>
    </>
  );
}

/** ปุ่มเลือกไฟล์ (รูป / PDF — มือถือเลือกถ่ายรูปได้) กำลังส่งเดือนไหนอยู่ = ปิดทุกปุ่ม */
function UploadButton({ month, text, variant, uploading, onUpload }: {
  month: string; text: string; variant: "default" | "outline" | "link";
} & Upload) {
  const busy = uploading === month;
  return (
    <Button
      size="sm" variant={variant} asChild
      className={cn("shrink-0", variant === "link" ? "h-auto px-0" : "pointer-coarse:min-h-9", uploading && "pointer-events-none opacity-60")}
    >
      <label aria-label={`${text} เดือน ${tawiMonthLabel(month)}`} className="cursor-pointer">
        {busy ? <Spinner /> : variant === "link" ? null : <FileUpIcon />}{busy ? "กำลังส่ง..." : text}
        {/* ล้างค่าหลังเลือก = เลือกไฟล์เดิมซ้ำได้ */}
        <input
          type="file" accept="image/*,application/pdf" className="sr-only" disabled={!!uploading}
          onChange={(e) => { onUpload(month, e.target.files?.[0]); e.target.value = ""; }}
        />
      </label>
    </Button>
  );
}

/**
 * สถานะเอกสารรับเงินของเดือนนี้ (ใต้แถวใบ 50 ทวิ): ไม่ผ่าน + เหตุผล / ส่งแล้ว + ดูไฟล์ + ส่งใหม่
 *   เดือนก่อนบังคับที่มีเอกสารแล้ว (เช่น ไฟล์เดิมใน Drive ที่ทีมงานจับคู่ให้) = แสดงว่าส่งแล้วด้วย
 */
function ReceiptLine({ month, state, receipt, uploading, onUpload }: { month: string; state: ReceiptState; receipt: ReceiptView | undefined } & Upload) {
  if (!receipt || state === "missing" || (state === "none" && receipt.status === "rejected")) return null;
  const fromDrive = receipt.source === "drive";
  const view = (
    <a href={receiptUrl(receipt.id)} target="_blank" rel="noopener" className="font-semibold text-primary underline-offset-2 hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-8 pointer-coarse:items-center">
      {fromDrive ? "ดูไฟล์" : "ดูไฟล์ที่ส่ง"}
    </a>
  );
  if (state === "rejected") {
    return (
      <p role="alert" className="mt-1 text-xs leading-relaxed text-destructive">
        <TriangleAlertIcon className="mr-1 inline size-3.5 align-[-2px]" aria-hidden />
        เอกสารรับเงินไม่ผ่าน{receipt.reason ? `: ${receipt.reason}` : ""} — ส่งใหม่ได้เลย · {view}
      </p>
    );
  }
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1 text-success">
        <CircleCheckIcon className="size-3.5" aria-hidden />ส่งเอกสารรับเงินแล้ว{fromDrive ? " (จาก Drive)" : ""}
      </span>
      {view}
      <UploadButton month={month} text="ส่งใหม่" variant="link" uploading={uploading} onUpload={onUpload} />
    </p>
  );
}
