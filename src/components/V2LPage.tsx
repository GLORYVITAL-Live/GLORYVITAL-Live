"use client";

import { useEffect, useRef, useState } from "react";
import { CheckCircle2Icon, FilmIcon, FolderOpenIcon, FolderPlusIcon, PencilIcon, RotateCwIcon, Trash2Icon, UploadIcon, XIcon } from "lucide-react";
import { fmtDayMonth, monthKey, monthLabel } from "@/lib/format";
import { V2L_ACCEPT, V2L_MAX_BYTES, campaignIdeas, clipText, sizeText, videoMime, type V2lCampaign, type V2lFile, type V2lMonth } from "@/lib/v2l";
import { addUploads, cancelUpload, retryUpload, useUploads, type Upload } from "@/lib/v2l-upload";
import { AppDialog, DialogActions, DialogBody, IconButton, LoadError, LoadingBlock, MonthNav, Notice, api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Textarea } from "@/components/ui/textarea";

/**
 * หน้า Video to Live (ผู้ใช้ขอ 2026-12-25): Admin ที่ติ๊กสิทธิ์อัปวิดีโอเข้าแคมเปญ → Google Drive ปี > เดือน > แคมเปญ
 *   เจ้าของ: เพิ่มแคมเปญ + remark ต่อเดือน · ย้ายวิดีโอระหว่างแคมเปญ · อ่านจาก Drive ตรงๆ (แก้ใน Drive เห็นในเว็บด้วย)
 */
export function V2LPage() {
  const [month, setMonth] = useState(() => monthKey());
  const [data, setData] = useState<V2lMonth | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState<V2lCampaign | "new" | null>(null);
  const [open, setOpen] = useState<V2lFile | null>(null);
  const uploads = useUploads();
  // อัปเสร็จเพิ่มอีกไฟล์ = โหลดรายการใหม่
  const done = uploads.filter((u) => u.status === "done" && u.month === month).length;

  useEffect(() => {
    let alive = true;
    api<V2lMonth>(`/api/v2l?month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [month, tick, done]);
  const reload = () => setTick((n) => n + 1);
  const go = (offset: number) => { setMonth(monthKey(offset, month)); setData(null); setError(""); };

  const shown = data?.month === month ? data : null;
  return (
    <div className="pb-10">
      <MonthNav label={monthLabel(month)} onPrev={() => go(-1)} onNext={() => go(1)} tour="v2l-month" />
      <UploadList items={uploads} />
      {!shown ? (error ? <LoadError title="โหลด Video to Live ไม่สำเร็จ" message={error} onRetry={reload} /> : <LoadingBlock />)
        : !shown.ready ? <Notice variant="warning" icon title="ยังเปิดใช้ไม่ได้">{shown.message}</Notice>
          : (
            <>
              <div className="my-3 flex flex-wrap items-center gap-2">
                {shown.manage ? <Button onClick={() => setEditing("new")}><FolderPlusIcon />เพิ่มแคมเปญ</Button> : null}
                {shown.manage && shown.url ? (
                  <Button variant="outline" className="bg-card" asChild>
                    <a href={shown.url} target="_blank" rel="noreferrer"><FolderOpenIcon />เปิดใน Drive</a>
                  </Button>
                ) : null}
                {shown.free !== null ? <span className="text-xs text-muted-foreground">Drive เหลือ {sizeText(shown.free)}</span> : null}
              </div>
              {shown.campaigns.length === 1 ? (
                <Notice>{shown.manage
                  ? "เดือนนี้ยังไม่มีแคมเปญ กด \"เพิ่มแคมเปญ\" เช่น Mid Month แล้วระบบจะสร้างโฟลเดอร์ใน Google Drive ให้"
                  : "เดือนนี้ยังไม่มีแคมเปญ อัปไว้ที่ \"ยังไม่ระบุแคมเปญ\" ก่อนได้ เดี๋ยวทีมงานย้ายให้"}</Notice>
              ) : null}
              <div data-tour="v2l-list" className="space-y-3">
                {shown.campaigns.map((c) => (
                  <CampaignCard key={c.id || "unsorted"} c={c} month={month} manage={shown.manage} onEdit={() => setEditing(c)} onOpen={setOpen} />
                ))}
              </div>
            </>
          )}
      {editing && shown ? (
        <CampaignDialog
          month={month} campaign={editing === "new" ? null : editing} have={shown.campaigns.map((c) => c.name)}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }}
        />
      ) : null}
      {open && shown ? (
        <FileDialog
          file={open} manage={shown.manage} campaigns={shown.campaigns.filter((c) => c.id && !c.files.some((f) => f.id === open.id))}
          onClose={() => setOpen(null)} onSaved={() => { setOpen(null); reload(); }}
        />
      ) : null}
    </div>
  );
}

/** แถบความคืบหน้า: ไปหน้าอื่นในเว็บได้ แต่ห้ามปิดแท็บ */
function UploadList({ items }: { items: Upload[] }) {
  if (!items.length) return null;
  const busy = items.some((u) => u.status === "wait" || u.status === "up");
  return (
    <Card className="my-3 shadow-card">
      <CardContent className="space-y-3">
        <div role="status" className="text-sm font-semibold">
          {busy ? "กำลังอัปโหลด อย่าเพิ่งปิดหน้าเว็บ" : items.some((u) => u.status === "error") ? "มีไฟล์ที่อัปไม่สำเร็จ" : "อัปโหลดเสร็จแล้ว"}
        </div>
        {items.map((u) => {
          const pct = Math.floor((u.sent / u.size) * 100);
          return (
            <div key={u.key} className="text-sm">
              <div className="flex items-center gap-2">
                {u.status === "done" ? <CheckCircle2Icon className="size-4 shrink-0 text-primary" aria-label="เสร็จแล้ว" /> : null}
                <span className="min-w-0 flex-1 truncate">{u.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {u.status === "wait" ? "รอคิว" : u.status === "up" ? `${pct}% ของ ${sizeText(u.size)}` : sizeText(u.size)}
                </span>
                {u.status === "error" ? <Button size="sm" variant="outline" onClick={() => retryUpload(u.key)}><RotateCwIcon />ลองใหม่</Button> : null}
                <Button size="icon" variant="ghost" aria-label={`${u.status === "done" ? "ซ่อน" : "ยกเลิก"} ${u.name}`} onClick={() => cancelUpload(u.key)}><XIcon /></Button>
              </div>
              {u.status === "up" ? <Progress value={pct} aria-label={`อัปโหลด ${u.name}`} className="h-1.5" /> : null}
              <span className={u.status === "error" ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
                {u.status === "error" ? u.error : `${monthLabel(u.month)} · ${u.campaign}`}
              </span>
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}

function CampaignCard({ c, month, manage, onEdit, onOpen }: {
  c: V2lCampaign; month: string; manage: boolean; onEdit: () => void; onOpen: (f: V2lFile) => void;
}) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  function pick(list: FileList | null) {
    const all = [...(list ?? [])];
    const good = all.filter((f) => f.size && f.size <= V2L_MAX_BYTES && videoMime(f.name, f.type));
    if (good.length < all.length) toast(`ข้าม ${all.length - good.length} ไฟล์ (รับเฉพาะวิดีโอ ไม่เกิน ${sizeText(V2L_MAX_BYTES)})`, "error");
    if (good.length) {
      addUploads(good, { month, campaignId: c.id, campaign: c.name });
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (input.current) input.current.value = "";
  }
  return (
    <Card className="shadow-card">
      <CardContent>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold break-words">
              {c.name} <span className="text-sm font-normal text-muted-foreground tabular-nums">{c.files.length} คลิป</span>
            </h2>
            {c.note ? <p className="mt-0.5 text-sm break-words whitespace-pre-line text-muted-foreground">{c.note}</p> : null}
          </div>
          {manage && !c.unsorted ? <IconButton label={`แก้แคมเปญ ${c.name}`} onClick={onEdit}><PencilIcon /></IconButton> : null}
          <Button data-tour="v2l-upload" variant={c.unsorted ? "outline" : "default"} onClick={() => input.current?.click()} aria-label={`อัปโหลดวิดีโอเข้า ${c.name}`}>
            <UploadIcon />อัปโหลด
          </Button>
          <input ref={input} type="file" multiple accept={V2L_ACCEPT} className="hidden" onChange={(e) => pick(e.target.files)} />
        </div>
        {c.files.length ? (
          <ul className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-5">
            {c.files.map((f) => <li key={f.id} className="min-w-0"><FileTile f={f} onOpen={() => onOpen(f)} /></li>)}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

const dayOf = (iso: string) => (iso ? fmtDayMonth.format(new Date(new Date(iso).getTime() + 7 * 3600_000)) : "");

function FileTile({ f, onOpen }: { f: V2lFile; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} aria-label={`ดูรายละเอียด ${f.name}`} className="press block w-full cursor-pointer text-left">
      <Thumb f={f} className="aspect-[9/16] w-full" />
      <span className="mt-1 block truncate text-xs font-semibold">{f.by || "เพิ่มใน Drive"}</span>
      <span className="block truncate text-xs text-muted-foreground tabular-nums">{dayOf(f.at)} · {sizeText(f.size)}</span>
    </button>
  );
}

/** ภาพตัวอย่างจาก Google (เพิ่งอัป = ยังไม่มี / เปิดไม่ได้ = ไอคอน) */
function Thumb({ f, className }: { f: V2lFile; className: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <span className={`relative grid place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground ${className}`}>
      {f.thumb && !broken
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={f.thumb} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} className="size-full object-cover" />
        : <FilmIcon className="size-6" />}
      {f.seconds ? <span className="absolute right-1 bottom-1 rounded bg-black/65 px-1 text-[11px] text-white tabular-nums">{clipText(f.seconds)}</span> : null}
    </span>
  );
}

function CampaignDialog({ month, campaign, have, onClose, onSaved }: {
  month: string; campaign: V2lCampaign | null; have: string[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast(), confirm = useConfirm();
  const [name, setName] = useState(campaign?.name ?? "");
  const [note, setNote] = useState(campaign?.note ?? "");
  const [busy, setBusy] = useState(false);
  async function call(body: object, method: "POST" | "PATCH" | "DELETE") {
    setBusy(true);
    try {
      const res = await api("/api/v2l", body, method);
      if (!res.ok) throw new Error(res.message);
      toast(res.message ?? "บันทึกแล้ว");
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  return (
    <AppDialog
      open onClose={onClose} busy={busy} title={campaign ? "แก้แคมเปญ" : `เพิ่มแคมเปญ ${monthLabel(month)}`}
      description={campaign ? "ชื่อโฟลเดอร์ใน Google Drive เปลี่ยนตาม" : "ระบบสร้างโฟลเดอร์ใน Google Drive ให้ทันที"}
    >
      <DialogBody className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="v2l-name">ชื่อแคมเปญ</Label>
          <Input id="v2l-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="เช่น Mid Month" />
          {!campaign ? (
            <div className="flex flex-wrap gap-1.5">
              {campaignIdeas(month, have).map((n) => <Button key={n} type="button" size="sm" variant="outline" className="rounded-full" onClick={() => setName(n)}>{n}</Button>)}
            </div>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="v2l-note">Remark (ไม่บังคับ)</Label>
          <Textarea id="v2l-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="เช่น ช่วงวันที่ โปรดักต์ที่ต้องถ่าย จำนวนคลิป" />
        </div>
      </DialogBody>
      <DialogActions>
        {campaign && !campaign.files.length ? (
          <Button
            variant="ghost" className="mr-auto text-destructive" disabled={busy}
            onClick={async () => { if (await confirm({ title: `ลบแคมเปญ ${campaign.name}?`, description: "โฟลเดอร์ว่างนี้จะลงถังขยะ Google Drive", confirmText: "ลบ", destructive: true })) void call({ id: campaign.id }, "DELETE"); }}
          >
            <Trash2Icon />ลบแคมเปญ
          </Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={onClose}>ยกเลิก</Button>
        <Button disabled={busy || !name.trim()} onClick={() => void call(campaign ? { id: campaign.id, name, note } : { month, name, note }, campaign ? "PATCH" : "POST")}>
          {busy ? "กำลังบันทึก" : campaign ? "บันทึก" : "เพิ่มแคมเปญ"}
        </Button>
      </DialogActions>
    </AppDialog>
  );
}

function FileDialog({ file, manage, campaigns, onClose, onSaved }: {
  file: V2lFile; manage: boolean; campaigns: V2lCampaign[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast(), confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  async function call(body: object, method: "PATCH" | "DELETE") {
    setBusy(true);
    try {
      const res = await api("/api/v2l/files", body, method);
      if (!res.ok) throw new Error(res.message);
      toast(res.message ?? "บันทึกแล้ว");
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  return (
    <AppDialog open onClose={onClose} busy={busy} title={<span className="break-all">{file.name}</span>} description={[file.by, dayOf(file.at), sizeText(file.size)].filter(Boolean).join(" · ")}>
      <DialogBody className="space-y-4">
        <Thumb f={file} className="mx-auto aspect-[9/16] h-64" />
        {manage && campaigns.length ? (
          <div className="space-y-2">
            <span className="text-sm font-medium">ย้ายไปแคมเปญ</span>
            <div className="flex flex-wrap gap-1.5">
              {campaigns.map((c) => <Button key={c.id} size="sm" variant="outline" disabled={busy} onClick={() => void call({ id: file.id, campaignId: c.id }, "PATCH")}>{c.name}</Button>)}
            </div>
          </div>
        ) : null}
      </DialogBody>
      <DialogActions>
        {file.canDelete ? (
          <Button
            variant="ghost" className="mr-auto text-destructive" disabled={busy}
            onClick={async () => { if (await confirm({ title: "ลบวิดีโอนี้?", description: "ลงถังขยะ Google Drive กู้คืนได้ภายใน 30 วัน", confirmText: "ลบ", destructive: true })) void call({ id: file.id }, "DELETE"); }}
          >
            <Trash2Icon />ลบ
          </Button>
        ) : null}
        {file.canOpen
          ? <Button asChild><a href={file.url} target="_blank" rel="noreferrer"><FolderOpenIcon />เปิดใน Google Drive</a></Button>
          : <Button variant="outline" disabled={busy} onClick={onClose}>ปิด</Button>}
      </DialogActions>
    </AppDialog>
  );
}