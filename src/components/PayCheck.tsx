"use client";

import { useEffect, useState, type ReactNode } from "react";
import { BellRingIcon, CheckCircle2Icon, ChevronDownIcon, CircleAlertIcon, ClipboardCheckIcon } from "lucide-react";
import { fmtDayMonth, monthLabel, parseKey } from "@/lib/format";
import { checkSlotText, leftOf, type CheckPerson, type PayCheckData } from "@/lib/pay-check";
import { payRounds, roundText } from "@/lib/pay-rounds";
import { api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

const dayMonth = (d: string) => fmtDayMonth.format(parseKey(d));

/**
 * เช็กลิสต์ก่อนปิดรอบเบิก (ผู้ใช้ขอ 2026-12-22) — การ์ดในสรุปรายเดือน เหนือปุ่มไฟล์เบิก
 *   ค่าจ้าง (noRate) คิดจากข้อมูลสรุปที่หน้าแม่โหลดแล้ว · ที่เหลือจาก /api/owner/pay-check
 *   ปุ่มทวง = แจ้งเตือนในเว็บ + เด้งเข้ามือถือ (คนเดิมวันละครั้งต่อรอบ)
 */
export function PayCheck({ month, round, noRate }: {
  month: string; round: number;
  /** คนที่มีคิวในช่วงนี้แต่ยังไม่มีค่าจ้าง · null = บัญชีนี้ไม่เห็นค่าจ้าง */
  noRate: { name: string; slots: number }[] | null;
}) {
  const key = `${month}|${round}`;
  const [res, setRes] = useState<{ key: string; data?: PayCheckData; error?: string } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ check: PayCheckData }>(`/api/owner/pay-check?month=${month}&round=${round}`)
      .then((r) => { if (alive) setRes(r.ok ? { key, data: r.check } : { key, error: r.message }); })
      .catch((err) => { if (alive) setRes({ key, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, round, key, tick]);
  const now = res?.key === key ? res : null;
  if (now?.error) {
    return (
      <div className="my-3 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm text-muted-foreground">
        <span className="min-w-0 flex-1">โหลดเช็กลิสต์ก่อนปิดรอบไม่สำเร็จ: {now.error}</span>
        <Button size="sm" variant="outline" onClick={() => setTick((n) => n + 1)}>ลองใหม่</Button>
      </div>
    );
  }
  return <PayCheckCard month={month} round={round} data={now?.data ?? null} noRate={noRate} onChanged={() => setTick((n) => n + 1)} />;
}

export function PayCheckCard({ month, round, data, noRate, onChanged }: {
  month: string; round: number; data: PayCheckData | null; noRate: { name: string; slots: number }[] | null; onChanged: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<number | "all" | null>(null);
  const r = payRounds(month).find((x) => x.no === round);
  const period = r ? roundText(r) : monthLabel(month);
  const title = <>เช็กลิสต์ก่อนปิด{r ? "รอบ" : "งวด"} {period}</>;
  if (!data) {
    return (
      <section className="my-3 flex items-center gap-2 rounded-xl border bg-card p-3 text-sm">
        <ClipboardCheckIcon className="size-4 shrink-0 text-primary" /><b>{title}</b><Spinner className="ml-auto text-muted-foreground" />
      </section>
    );
  }

  const sum = (k: "proofs" | "gmv" | "lates") => data.people.reduce((a, p) => a + p[k].length, 0);
  const proofs = sum("proofs"), gmv = sum("gmv"), lates = sum("lates"), shopee = data.shopeeGmv.length;
  const total = proofs + gmv + lates + shopee + (noRate?.length ?? 0);
  const askable = data.people.filter((p) => p.id !== null && p.hasEmail && !p.nudged);

  async function nudge(p: CheckPerson | null) {
    if (!p) {
      const go = await confirm({
        title: `ทวง ${askable.length} คนที่ยังค้าง?`,
        description: `ส่งแจ้งเตือนในเว็บและเด้งเข้ามือถือ: ${askable.map((x) => `${x.name} (${leftOf(x)})`).join(", ")}`,
        confirmText: `ส่งทวง ${askable.length} คน`,
      });
      if (!go) return;
    }
    setBusy(p ? p.id : "all");
    try {
      const out = await api<{ message: string }>("/api/owner/pay-check", { month, round, ...(p ? { staffId: p.id } : {}) });
      if (!out.ok) throw new Error(out.message);
      toast(out.message);
      onChanged();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="เช็กลิสต์ก่อนปิดรอบเบิก" className="my-3 rounded-xl border bg-card p-3">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex min-w-48 flex-1 items-center gap-1.5 text-base font-bold">
          <ClipboardCheckIcon className="size-4 shrink-0 text-primary" />
          <span className="min-w-0">{title}</span>
          {total ? <span className="shrink-0 rounded-full bg-warning px-2 text-xs font-semibold text-warning-foreground tabular-nums">{total}</span> : null}
        </h2>
        {data.canNudge && askable.length > 1 ? (
          <Button size="sm" disabled={busy !== null} onClick={() => nudge(null)}>
            {busy === "all" ? <Spinner /> : <BellRingIcon />}ทวงทุกคน ({askable.length})
          </Button>
        ) : null}
      </div>
      {data.upTo < data.to ? <p className="mt-0.5 text-xs text-muted-foreground">นับคิวที่จบแล้วถึง {dayMonth(data.upTo)} · รอบนี้ถึง {dayMonth(data.to)}</p> : null}

      <ul className="mt-2 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        <Line n={proofs} unit="slot" label="หลักฐานไลฟ์" note="ใช้คิดเงินมาสาย / ไลฟ์ชดเชย" />
        <Line n={gmv + shopee} unit="slot" label="GMV" note={shopee ? `Shopee ${shopee} slot (กรอกที่หน้าหลักฐานไลฟ์) · ไม่กระทบค่าจ้าง` : "ไม่กระทบค่าจ้าง"} />
        {data.claims ? <Line n={lates} unit="วัน" label="บิลค่ารถ Admin ประจำ" note="วันเลิก 23:30 ที่ยังไม่มีบิล · วันที่ไม่เบิกข้ามได้" /> : null}
        {noRate ? <Line n={noRate.length} unit="คน" label="ค่าจ้าง" note={noRate.length ? `ยังไม่ได้ตั้ง: ${noRate.map((x) => x.name).join(", ")} → หน้าพนักงาน` : "ตั้งครบทุกคนที่มีคิว"} /> : null}
      </ul>

      {data.people.length || shopee ? (
        <>
          <button
            type="button" aria-expanded={open} onClick={() => setOpen(!open)}
            className="mt-2 flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary hover:underline pointer-coarse:min-h-9"
          >
            <ChevronDownIcon className={cn("size-4 transition-transform", open && "rotate-180")} />
            {open ? "ซ่อนรายคน" : `ดูรายคน (${data.people.length + (shopee ? 1 : 0)})`}
          </button>
          {open ? (
            <ul className="mt-1 divide-y border-t">
              {data.people.map((p) => (
                <li key={p.id ?? "none"} className="py-2.5 text-sm">
                  <div className="flex items-center gap-2">
                    <span className={cn("min-w-0 flex-1 font-semibold", p.id === null && "text-warning-foreground")}>
                      {p.name} <span className="font-normal text-muted-foreground">· ค้าง {leftOf(p)} เรื่อง</span>
                    </span>
                    {p.id === null || !data.canNudge ? null
                      : p.nudged ? <span className="shrink-0 text-xs text-muted-foreground">ทวงแล้ววันนี้</span>
                        : p.hasEmail ? (
                          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => nudge(p)} aria-label={`ทวง ${p.name}`}>
                            {busy === p.id ? <Spinner /> : <BellRingIcon />}ทวง
                          </Button>
                        ) : <span className="shrink-0 text-xs text-warning-foreground">ไม่มีอีเมล ต้องทักเอง</span>}
                  </div>
                  <Items label="หลักฐาน" list={p.proofs.map((s) => `${checkSlotText(s)} · ${s.mc}`)} />
                  <Items label="GMV" list={p.gmv.map((s) => `${checkSlotText(s)} · ${s.mc}`)} />
                  {p.lates.length ? <p className="mt-1 text-xs text-muted-foreground"><b className="font-semibold text-foreground">บิลค่ารถ</b> {p.lates.map(dayMonth).join(", ")}</p> : null}
                </li>
              ))}
              {shopee ? (
                <li className="py-2.5 text-sm">
                  <span className="font-semibold">คิว Shopee <span className="font-normal text-muted-foreground">· ไม่มี Admin ของ slot ให้ทวง ทีมงานกรอกเอง</span></span>
                  <Items label="GMV" list={data.shopeeGmv.map((s) => `${checkSlotText(s)} · ${s.mc}`)} />
                </li>
              ) : null}
            </ul>
          ) : null}
        </>
      ) : null}
    </section>
  );
}

function Line({ n, unit, label, note }: { n: number; unit: string; label: string; note: ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {n ? <CircleAlertIcon aria-label="ยังไม่ครบ" className="mt-0.5 size-4 shrink-0 text-warning-foreground" /> : <CheckCircle2Icon aria-label="ครบแล้ว" className="mt-0.5 size-4 shrink-0 text-success" />}
      <span className="min-w-0 leading-snug">
        <b className="font-semibold">{label}</b>{" "}
        {n ? <span className="font-semibold text-warning-foreground tabular-nums">ค้าง {n} {unit}</span> : <span className="text-success">ครบ</span>}
        <span className="block text-xs text-muted-foreground">{note}</span>
      </span>
    </li>
  );
}

const SHOW = 5;
function Items({ label, list }: { label: string; list: string[] }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <div className="mt-1 text-xs text-muted-foreground">
      <b className="font-semibold text-foreground">{label} {list.length} slot</b>
      <ul className="mt-0.5 space-y-0.5 tabular-nums">{(all ? list : list.slice(0, SHOW)).map((t) => <li key={t}>{t}</li>)}</ul>
      {list.length > SHOW && !all ? (
        <button type="button" onClick={() => setAll(true)} className="mt-0.5 cursor-pointer font-semibold text-primary hover:underline pointer-coarse:py-2">ดูอีก {list.length - SHOW} slot</button>
      ) : null}
    </div>
  );
}
