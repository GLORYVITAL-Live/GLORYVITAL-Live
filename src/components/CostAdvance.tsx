"use client";

import { useEffect, useId, useState } from "react";
import { CircleCheckIcon, CloudUploadIcon, ExternalLinkIcon, FileSpreadsheetIcon, RefreshCwIcon } from "lucide-react";
import { ADVANCE_FROM } from "@/lib/advance";
import type { AdvanceStatus } from "@/lib/advance-sync";
import { fmtDayMonth, money, monthLabel, parseKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { LoadError, LoadingBlock, Notice, api, useConfirm, useToast } from "@/components/shared";
import { STICKY_CELL, STICKY_HEAD } from "@/components/SortHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// หน้า Cost > แผ่นแปะ Advance Payment (ผู้ใช้ขอ 2026-12-22): จำลิงก์ไฟล์ของทีม ใช้ทุกเดือน · Export Excel รูปแบบเดิม · Sync ลงชีต (src/lib/advance.ts)

const URL_API = "/api/cost/advance";
const baht = (n: number | null) => (n === null ? "-" : money(n));
const dayText = (month: string, day: number) => fmtDayMonth.format(parseKey(`${month}-${String(day).padStart(2, "0")}`));
const sum = (list: (number | null)[]) => list.reduce<number>((a, n) => a + (n ?? 0), 0);

export function CostAdvance({ month }: { month: string }) {
  const [state, setState] = useState<{ key: string; status?: AdvanceStatus; error?: string }>({ key: "" });
  const [picked, setPicked] = useState<{ month: string; until: number } | null>(null);
  const [tick, setTick] = useState(0);
  const [editing, setEditing] = useState(false);
  const until = picked?.month === month ? picked.until : null;
  const key = `${month}|${until ?? ""}|${tick}`;

  useEffect(() => {
    let alive = true;
    api<{ status: AdvanceStatus }>(`${URL_API}?month=${month}${until ? `&until=${until}` : ""}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setState({ key, status: res.status });
      })
      .catch((err) => { if (alive) setState({ key, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, until, key]);

  const reload = () => setTick((n) => n + 1);
  const loading = state.key !== key;
  // เปลี่ยนวัน / ดูยอดล่าสุดของเดือนเดิม: คงตารางเดิมไว้ระหว่างโหลด (ปุ่มกดไม่ได้จนกว่าจะเสร็จ)
  const s = state.status?.month === month ? state.status : undefined;
  if (!loading && state.error) return <LoadError title="โหลดแผ่นแปะไม่สำเร็จ" message={state.error} onRetry={reload} />;
  if (!s) return <LoadingBlock />;
  if (!s.ready) return <Notice variant="warning" icon title="ยังใช้ไม่ได้">ต้องรัน SQL 20261223000000_advance_sheet ใน Supabase ก่อน</Notice>;
  if (!s.linked || editing) {
    return <LinkForm first={!s.linked} onCancel={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />;
  }
  return <AdvanceView s={s} loading={loading} onUntil={(n) => setPicked({ month, until: n })} onReload={reload} onEdit={() => setEditing(true)} />;
}

function LinkForm({ first, onCancel, onSaved }: { first: boolean; onCancel: () => void; onSaved: () => void }) {
  const id = useId();
  const toast = useToast();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const res = await api<{ tabs: number }>(URL_API, { action: "link", url });
      if (!res.ok) throw new Error(res.message);
      toast(`จำไฟล์แล้ว พบ ${res.tabs} เดือนในไฟล์`);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="space-y-2 text-sm" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <Label htmlFor={id}>ลิงก์ไฟล์แผ่นแปะ (Google Sheets)</Label>
      <Input id={id} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/..." autoComplete="off" />
      <p className="text-xs text-muted-foreground">วางครั้งเดียว เว็บจำไว้ใช้ทุกเดือน · ขึ้นปีใหม่แล้วใช้ไฟล์ใหม่ ค่อยมาเปลี่ยนลิงก์ที่นี่</p>
      <div className="flex justify-end gap-2">
        {first ? null : <Button type="button" variant="outline" disabled={busy} onClick={onCancel}>ยกเลิก</Button>}
        <Button type="submit" disabled={busy || !url.trim()}>{busy ? <Spinner /> : null}จำไฟล์นี้</Button>
      </div>
    </form>
  );
}

export function AdvanceView({ s, loading, onUntil, onReload, onEdit }: {
  s: AdvanceStatus; loading: boolean; onUntil: (day: number) => void; onReload: () => void; onEdit: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState<"" | "file" | "sync">("");
  const name = monthLabel(s.month);
  const inRange = s.days.filter((d) => d.day <= s.until);
  const webTotal = sum(inRange.map((d) => d.total)), sheetTotal = sum(s.days.map((d) => d.sheet)) + sum(s.extras.map((x) => x.amount));
  const total = s.web ? webTotal : sheetTotal;
  // วันนี้ก็ยังเปลี่ยนได้ (ไลฟ์ยังไม่จบ) จึงนับเป็นยอดตามคิวด้วย
  const planned = s.web ? inRange.filter((d) => d.date >= s.today && d.total) : [];
  const changed = new Map(s.changes.map((c) => [c.day, c]));
  const off = loading || !!busy;

  async function exportFile() {
    setBusy("file");
    try {
      const res = await fetch(`${URL_API}/file?month=${s.month}&until=${s.until}`, { cache: "no-store" });
      if (!res.ok) throw new Error((await res.json().catch(() => null) as { message?: string } | null)?.message || "โหลดไฟล์ไม่สำเร็จ");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      a.download = decodeURIComponent(res.headers.get("content-disposition")?.match(/filename\*=UTF-8''([^;]+)/)?.[1] ?? "") || `Advance Payment ${s.month}.xlsx`;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy("");
    }
  }

  async function sync() {
    const overwrite = s.changes.filter((c) => c.from !== null);
    if (!(await confirm({
      title: s.newTab ? `สร้างแท็บ ${name} ในไฟล์แผ่นแปะ?` : `Sync ${name} ลงไฟล์แผ่นแปะ?`,
      description: (
        <span className="block space-y-1">
          <span className="block">
            {s.newTab ? `คัดลอกรูปแบบจากแท็บ "${s.template}" แล้วใส่ยอดวันที่ 1–${s.until}` : s.changes.length ? `เขียน ${s.changes.length} วัน ในแท็บ "${s.tab}"` : `แก้วันที่ / สูตรรวมในแท็บ "${s.tab}" (ยอดตรงอยู่แล้ว)`}
          </span>
          {overwrite.length ? (
            <span className="block">
              ทับยอดเดิม: {overwrite.slice(0, 6).map((c) => `วันที่ ${c.day}: ${baht(c.from)} → ${baht(c.to)}${c.formula ? " (ช่องนี้เป็นสูตร)" : ""}`).join(" · ")}
              {overwrite.length > 6 ? ` และอีก ${overwrite.length - 6} วัน` : ""}
            </span>
          ) : null}
          <span className="block">วันหลังวันที่ {s.until} และแถวเบิกย้อนหลังไม่ถูกแก้</span>
        </span>
      ),
      confirmText: s.newTab ? "สร้างแท็บ" : "Sync ลงชีต",
    }))) return;
    setBusy("sync");
    try {
      const res = await api<{ changed: number; created: boolean }>(URL_API, { action: "sync", month: s.month, until: s.until, sig: s.sig });
      if (!res.ok) throw new Error(res.message);
      toast(res.created ? `สร้างแท็บ ${name} แล้ว` : res.changed ? `Sync ลงชีตแล้ว ${res.changed} วัน` : "แก้ในชีตแล้ว");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy("");
      onReload();
    }
  }

  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <span className="block text-xs text-muted-foreground">{s.web ? `ยอดเต็ม 1–${dayText(s.month, s.until)}` : `ยอดเต็มในชีต ${name}`}</span>
          <strong className="block text-2xl tabular-nums">฿{money(total)}</strong>
          <span className="block text-xs text-muted-foreground tabular-nums">หัก 3% ฿{money(total * 0.03)} · จ่ายสุทธิ ฿{money(total * 0.97)}</span>
        </div>
        {s.web ? (
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground">ใส่ถึงวันที่</span>
            <Select value={String(s.until)} disabled={off} onValueChange={(v) => onUntil(Number(v))}>
              <SelectTrigger aria-label="ใส่ยอดถึงวันที่" className="h-8 min-w-24 rounded-full bg-card text-[13px]"><SelectValue /></SelectTrigger>
              <SelectContent position="popper">
                {s.days.map((d) => <SelectItem key={d.day} value={String(d.day)}>{dayText(s.month, d.day)}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>

      {s.error ? <Notice variant="warning" icon title="ยังใช้ไฟล์แผ่นแปะไม่ได้">{s.error}</Notice> : null}
      {!s.web && !s.error ? (
        <Notice>{s.tab
          ? `${monthLabel(ADVANCE_FROM)} เป็นเดือนแรกที่เว็บมีข้อมูลครบ เดือนนี้จึงใช้ยอดในชีต เว็บไม่เขียนทับ`
          : "ในไฟล์แผ่นแปะไม่มีแท็บของเดือนนี้"}</Notice>
      ) : null}
      {s.web && !s.error ? (
        s.newTab ? <Notice>ในไฟล์ยังไม่มีแท็บ {name} · กด Sync แล้วเว็บสร้างให้ โดยคัดลอกรูปแบบจาก &ldquo;{s.template}&rdquo;</Notice>
          : s.sig ? (
            <Notice variant="warning" icon title={s.changes.length ? `ยอดในชีตไม่ตรงกับเว็บ ${s.changes.length} วัน` : "ยอดตรงแล้ว แต่วันที่หรือสูตรรวมในแท็บต้องแก้"}>
              {[s.changes.length ? "ดูวันที่ต่างในตาราง แล้วกด Sync เพื่อเขียนยอดจากเว็บลงชีต" : "", s.fixDates ? "วันที่ในแท็บยังเป็นของเดือนอื่น กด Sync แล้วแก้ให้" : ""].filter(Boolean).join(" · ")}
            </Notice>
          ) : <p className="flex items-center gap-1.5 font-semibold text-success"><CircleCheckIcon className="size-4" aria-hidden />ชีตตรงกับเว็บแล้ว (1–{dayText(s.month, s.until)})</p>
      ) : null}
      {planned.length ? (
        <p className="text-xs font-semibold text-warning-foreground">
          {planned.length > 1 ? `${dayText(s.month, planned[0].day)} – ${dayText(s.month, planned.at(-1)!.day)}` : dayText(s.month, planned[0].day)} เป็นยอดตามคิวที่ลงไว้ (฿{money(sum(planned.map((d) => d.total)))}) ยังเปลี่ยนได้
        </p>
      ) : null}
      {s.warnings.map((w) => <p key={w} className="text-xs font-semibold text-warning-foreground">{w}</p>)}

      {/* จอกว้าง ปุ่มหลักอยู่ขวาสุด · มือถือ เต็มแถวเรียงลงมา */}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:justify-end">
        <Button variant="ghost" disabled={off} onClick={onReload}>{loading ? <Spinner /> : <RefreshCwIcon />}ดูยอดล่าสุด</Button>
        {s.url ? <Button variant="outline" asChild><a href={s.url} target="_blank" rel="noopener"><ExternalLinkIcon />เปิดชีต</a></Button> : null}
        <Button variant="outline" disabled={off || !!s.error || (!s.web && !s.tab)} onClick={exportFile}>
          {busy === "file" ? <Spinner /> : <FileSpreadsheetIcon />}Export Excel
        </Button>
        {s.web ? (
          <Button disabled={off || !!s.error || !s.sig} onClick={sync}>
            {busy === "sync" ? <Spinner /> : <CloudUploadIcon />}{s.newTab ? "สร้างแท็บ + Sync" : "Sync ลงชีต"}
          </Button>
        ) : null}
      </div>

      {s.web || s.tab ? (
        <div className={cn("max-h-96 overflow-auto rounded-xl border transition-opacity", loading && "opacity-60")}>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={STICKY_HEAD}>วันที่</TableHead>
                {s.web ? <><TableHead className="text-right">Shopee</TableHead><TableHead className="text-right">TikTok</TableHead><TableHead className="text-right">Admin</TableHead><TableHead className="text-right">รวมจากเว็บ</TableHead></> : null}
                <TableHead className="text-right">ในชีต</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {s.days.map((d) => {
                const diff = changed.has(d.day) && !s.newTab;
                return (
                  <TableRow key={d.day} className={cn(s.web && d.day > s.until && "text-muted-foreground")}>
                    <TableCell className={STICKY_CELL}>{dayText(s.month, d.day)}</TableCell>
                    {s.web ? (
                      <>
                        <TableCell className="text-right tabular-nums">{baht(d.shopee)}</TableCell>
                        <TableCell className="text-right tabular-nums">{baht(d.tiktok)}</TableCell>
                        <TableCell className="text-right tabular-nums">{baht(d.admin)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{baht(d.total)}</TableCell>
                      </>
                    ) : null}
                    <TableCell className={cn("text-right tabular-nums", diff && "font-semibold text-warning-foreground")}>{d.sheet === null ? (diff ? "ว่าง" : "-") : baht(d.sheet)}</TableCell>
                  </TableRow>
                );
              })}
              {s.extras.map((x) => (
                <TableRow key={x.row}>
                  <TableCell colSpan={s.web ? 5 : 1} className="whitespace-normal text-muted-foreground">{x.text || `แถว ${x.row}`}</TableCell>
                  <TableCell className="text-right tabular-nums">{baht(x.amount)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
                {s.web ? (["shopee", "tiktok", "admin", "total"] as const).map((k) => (
                  <TableCell key={k} className="text-right font-semibold tabular-nums">{money(sum(inRange.map((d) => d[k])))}</TableCell>
                )) : null}
                <TableCell className="text-right font-semibold tabular-nums">{money(sheetTotal)}</TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        </div>
      ) : null}
      <p className="text-xs leading-relaxed text-muted-foreground">
        {s.web ? "Shopee รวม MCN · Admin รวมค่ารถ · ไม่รวมคนประจำ · Export ใช้ยอดจากเว็บถึงวันที่เลือก ไม่แก้ชีต · " : ""}
        <button type="button" className="cursor-pointer underline underline-offset-2 hover:text-foreground" onClick={onEdit}>เปลี่ยนไฟล์แผ่นแปะ</button>
      </p>
    </div>
  );
}