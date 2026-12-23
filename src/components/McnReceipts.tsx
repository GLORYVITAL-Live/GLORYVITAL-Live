"use client";

import { useEffect, useState } from "react";
import { FileUpIcon, ReceiptIcon, Trash2Icon } from "lucide-react";
import { IconButton, api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { shrinkImage } from "@/lib/image";
import { RECEIPT_MAX_BYTES } from "@/lib/receipts";
import { tawiMonthLabel } from "@/lib/tawi-name";
import type { McnReceipts as Data } from "@/lib/types";
import { cn } from "@/lib/utils";

const URL_API = "/api/my/mcn-receipts";
const SHOW = 3;

/** ใบเสร็จรับเงินของ MCN: เลือกเดือนของรอบเบิกแล้วอัปโหลด ไฟล์ไปอยู่ในโฟลเดอร์ของทีมเดือนนั้น (ไม่บังคับ · ส่งได้หลายใบ · ลบไฟล์ที่ส่งผิดได้) */
export function McnReceipts() {
  const toast = useToast();
  const confirm = useConfirm();
  const [data, setData] = useState<Data | null>(null);
  const [all, setAll] = useState(false);
  // เดือนที่กำลังส่ง / id ที่กำลังลบ (ทีละอย่าง)
  const [busy, setBusy] = useState<string | number | null>(null);

  useEffect(() => {
    let alive = true;
    api<Data>(URL_API).then((res) => { if (alive && res.ok) setData(res); })
      .catch(() => undefined); // โหลดไม่ได้ = ไม่แสดงส่วนนี้ (สลิป / ใบ 50 ทวิ ยังใช้ได้)
    return () => { alive = false; };
  }, []);

  async function upload(month: string, file: File | undefined) {
    if (!file || busy !== null) return;
    setBusy(month);
    try {
      let blob: Blob = file;
      if (file.type.startsWith("image/")) blob = await shrinkImage(file, 1800);
      else if (file.type !== "application/pdf") throw new Error("รองรับเฉพาะรูป หรือไฟล์ PDF");
      if (blob.size > RECEIPT_MAX_BYTES) throw new Error("ไฟล์ใหญ่เกิน 4 MB");
      const fd = new FormData();
      fd.append("month", month);
      fd.append("file", blob, file.name);
      const res = await fetch(URL_API, { method: "POST", body: fd }).catch(() => { throw new Error("เชื่อมต่อไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต"); });
      const json = await res.json().catch(() => null) as (Data & { ok?: boolean; message?: string }) | null;
      if (!json?.ok) throw new Error(json?.message ?? `ส่งใบเสร็จไม่สำเร็จ (HTTP ${res.status})`);
      setData(json);
      toast(json.message ?? "ส่งใบเสร็จแล้ว");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove(id: number, name: string) {
    if (busy !== null || !(await confirm({ title: "ลบใบเสร็จนี้?", description: name, confirmText: "ลบ", destructive: true }))) return;
    setBusy(id);
    try {
      const res = await api<Data>(URL_API, { id }, "DELETE");
      if (!res.ok) throw new Error(res.message ?? "ลบไม่สำเร็จ");
      setData(res);
      toast(res.message ?? "ลบไฟล์แล้ว");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  if (!data?.ready) return null;
  const months = all ? data.months : data.months.slice(0, SHOW);
  return (
    <div className="rounded-xl border px-3 py-2">
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <ReceiptIcon aria-hidden className="size-4 text-muted-foreground" />ใบเสร็จรับเงิน
      </span>
      <p className="text-xs leading-relaxed text-muted-foreground">อัปโหลดใบเสร็จของบริษัทคุณ เลือกให้ตรงเดือนที่ได้รับเงิน (PDF หรือรูป ไม่เกิน 4 MB ส่งได้หลายใบ)</p>
      <ul className="mt-1 divide-y text-sm">
        {months.map((m) => (
          <li key={m.month} className="py-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="min-w-0 leading-snug">
                <span className="font-semibold">{tawiMonthLabel(m.month)}</span>
                <span className="block text-xs text-muted-foreground">{m.rounds.length ? `โอนเงิน ${m.rounds.join(", ")}` : "ยังไม่มีสลิปโอนเงินของเดือนนี้"}</span>
              </span>
              <Button size="sm" variant="outline" asChild className={cn("shrink-0 pointer-coarse:min-h-9", busy !== null && "pointer-events-none opacity-60")}>
                <label aria-label={`อัปโหลดใบเสร็จ เดือน ${tawiMonthLabel(m.month)}`} className="cursor-pointer">
                  {busy === m.month ? <Spinner /> : <FileUpIcon />}{busy === m.month ? "กำลังส่ง..." : "อัปโหลดใบเสร็จ"}
                  {/* ล้างค่าหลังเลือก = เลือกไฟล์เดิมซ้ำได้ */}
                  <input
                    type="file" accept="image/*,application/pdf" className="sr-only" disabled={busy !== null}
                    onChange={(e) => { upload(m.month, e.target.files?.[0]); e.target.value = ""; }}
                  />
                </label>
              </Button>
            </div>
            {m.files.map((f) => (
              <div key={f.id} className="mt-1 flex items-center justify-between gap-2 rounded-lg bg-muted px-2.5 py-1 text-xs">
                <a href={`${URL_API}/file?id=${f.id}`} target="_blank" rel="noopener" className="min-w-0 font-semibold break-words text-primary underline">{f.name}</a>
                <IconButton label={`ลบ ${f.name}`} variant="ghost" size="icon-sm" disabled={busy !== null} onClick={() => remove(f.id, f.name)}>
                  {busy === f.id ? <Spinner /> : <Trash2Icon />}
                </IconButton>
              </div>
            ))}
          </li>
        ))}
      </ul>
      {data.months.length > SHOW ? (
        <Button variant="link" size="xs" className="h-auto px-0 font-semibold" onClick={() => setAll(!all)}>
          {all ? "ย่อ" : `ดูทั้งหมด ${data.months.length} เดือน`}
        </Button>
      ) : null}
    </div>
  );
}
