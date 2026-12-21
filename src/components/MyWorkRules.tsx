"use client";

import { useEffect, useState } from "react";
import { CalendarDaysIcon, CheckCircle2Icon, ChevronDownIcon, MoonIcon, TreePalmIcon, TriangleAlertIcon } from "lucide-react";
import { api } from "@/components/shared";
import { isHolidayText } from "@/lib/holidays";
import { cn } from "@/lib/utils";
import { addDays, weekStart } from "@/lib/window";
import {
  LATE_END, UNDER_KINDS, campaignWeekLimit, campaignWeeks, companyText, cutText, datesText, ruleText, workHealth,
  type HealthLevel, type HealthMeter, type MyWork,
} from "@/lib/work-rules";

/**
 * "เกณฑ์การทำงานของฉัน" ในตารางของฉัน (Mc / Admin ประจำ · ผู้ใช้ขอ 2026-12-04)
 *   บอกเกณฑ์ของตัวเอง + เดือนนี้อยู่ในเกณฑ์ไหม (อยู่ในเกณฑ์ / ใกล้ถึงเกณฑ์ / เกินเกณฑ์) + ปฏิทินวันทำงาน / วันหยุด
 *   คำที่ใช้ = เทียบเกณฑ์ (ผู้ใช้ไม่เอาคำว่า "สุขภาพการทำงาน")
 */

const LEVEL: Record<HealthLevel, { text: string; cls: string }> = {
  ok: { text: "อยู่ในเกณฑ์", cls: "border-success/30 bg-success/10 text-success" },
  near: { text: "ใกล้ถึงเกณฑ์", cls: "border-warning-border bg-warning text-warning-foreground" },
  over: { text: "เกินเกณฑ์", cls: "border-destructive/30 bg-destructive/10 text-destructive" },
};
const WEEK_HEAD = ["จ", "อ", "พ", "พฤ", "ศ", "ส", "อา"];
const hrs = (h: number) => {
  const r = Math.round(h * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};
const lastDay = (m: string) => {
  const [y, mm] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mm, 0)).toISOString().slice(0, 10);
};

export function MyWorkRules({ open, role, month, staffId, calendarOpen = false, className }: {
  open: boolean; role: "mc" | "admin"; month: string;
  /** Owner ดูแบบที่น้องคนนี้เห็น (การ์ดเกณฑ์ในหน้าแรกของเจ้าของ) */
  staffId?: number;
  calendarOpen?: boolean;
  className?: string;
}) {
  const [data, setData] = useState<{ month: string; work: MyWork | null } | null>(null);
  const [error, setError] = useState("");
  const [showCal, setShowCal] = useState(calendarOpen);
  const [showPast, setShowPast] = useState(false);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<{ work: MyWork | null }>(staffId ? `/api/owner/work-rules?id=${staffId}&month=${month}` : `/api/my/work?role=${role}&month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData({ month, work: res.work }); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [open, role, month, staffId]);

  const work = data?.month === month ? data.work : undefined;
  if (work === null) return null; // ไม่ใช่พนักงานประจำ
  if (!work) {
    return error ? <p className={cn("mb-3 text-xs text-muted-foreground", className)}>โหลดเกณฑ์การทำงานไม่สำเร็จ: {error}</p>
      : <div aria-busy className={cn("mb-3 h-16 rounded-xl bg-muted/60", className)} />;
  }

  const thisMonth = work.today.slice(0, 7);
  // เดือนที่ผ่านไปแล้ว = สรุปทั้งเดือน · เดือนนี้ / เดือนหน้า = เฉพาะเรื่องที่ยังไม่ผ่านไป
  const relevant = month < thisMonth ? work.issues : work.issues.filter((x) => !x.past);
  const past = month < thisMonth ? [] : work.issues.filter((x) => x.past);
  // เรื่องที่ "ยังไม่ครบ" (ขาดเป้าชั่วโมง / เลิกดึก) แสดงในแถบด้านบนแล้ว ไม่ซ้ำในกล่องเตือน
  const shown = relevant.filter((x) => !UNDER_KINDS.includes(x.kind));
  const { level, meters } = workHealth(work.rule, work.usage, relevant);
  const lv = LEVEL[level];
  const campLimit = campaignWeekLimit(work.rule);
  const campWeeks = campLimit ? campaignWeeks(work.campaign, month) : [];

  return (
    <section className={cn("mb-3 rounded-xl border bg-card px-3 py-2.5 text-sm", className)}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h3 className="font-bold">เกณฑ์การทำงานของฉัน</h3>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-semibold", lv.cls)}>
          {month < thisMonth ? `เดือนนี้${lv.text}` : lv.text}
        </span>
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{role === "mc" ? "Mc" : "Admin"} ประจำ · {ruleText(work.rule)}</p>
      {campLimit ? (
        // ช่วงแคมเปญทำงานได้มากกว่าสัปดาห์ปกติ (ผู้ใช้ขอให้บอกน้องชัด ๆ 2026-12-04) · จุดสีเดียวกับจุดวันแคมเปญในปฏิทิน
        <div className="mt-1.5 flex gap-2 rounded-lg bg-primary/5 px-2.5 py-1.5 text-xs">
          <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-primary" />
          <div>
            <p><b>ช่วงแคมเปญ (D-Day / PayDay) ทำงาน {campLimit} วัน/สัปดาห์</b> · สัปดาห์ปกติ {work.rule.weekDays} วัน</p>
            <p className="text-muted-foreground">
              {campWeeks.length
                ? `สัปดาห์แคมเปญ${month === thisMonth ? "เดือนนี้" : ""}: ${campWeeks.map((w) => `${w.text} (${w.names.join(", ")})`).join(" · ")}`
                : "เดือนนี้ยังไม่มีวันแคมเปญ"}
            </p>
          </div>
        </div>
      ) : null}

      {meters.length ? (
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          {meters.map((m) => <Meter key={m.key} m={m} cut={work.usage ? cutText(work.usage) : ""} lateBase={work.rule.lateDays} />)}
        </div>
      ) : null}
      {work.holidays?.length ? (
        // วันหยุดบริษัท: ไม่ได้หยุดตรงวัน แต่ได้ Holiday เท่าจำนวนนี้ หยุดวันไหนก็ได้ในเดือน (ผู้ใช้ขอ 2026-12-04)
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          {companyText(work.holidays)} ({work.holidays.map((h) => h.name).filter((n, i, a) => a.indexOf(n) === i).join(", ")})
          {" "}· ได้ Holiday {work.holidays.length} วัน หยุดวันไหนก็ได้ในเดือนนี้ ทีมงานจัดในตาราง
          {work.rule.monthTarget && work.rule.monthHours !== null && work.rule.dayHours ? ` · วัน Holiday ลดเป้าชั่วโมงวันละ ${work.rule.dayHours} ชม.` : ""}
        </p>
      ) : null}

      {shown.length ? (
        <ul className="mt-2 space-y-1 text-xs">
          {shown.map((x) => (
            <li key={x.key} className="flex gap-1.5 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-warning-foreground">
              <TriangleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>{x.text}</span>
            </li>
          ))}
          <li className="text-muted-foreground">ถ้าคิวที่ทำให้เกินเกณฑ์ไม่ได้ตั้งใจ แจ้งทีมงานได้เลย</li>
        </ul>
      ) : work.usage?.slots ? (
        <p className="mt-2 flex items-center gap-1 text-xs text-success">
          <CheckCircle2Icon className="size-3.5" aria-hidden />
          {month < thisMonth ? "ทั้งเดือนไม่เกินเกณฑ์ต่อวัน / ต่อสัปดาห์" : "คิวที่ยังไม่ถึง ไม่เกินเกณฑ์ต่อวัน / ต่อสัปดาห์"}
        </p>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">เดือนนี้ยังไม่มีคิว</p>
      )}
      {past.length ? (
        showPast ? (
          <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
            {past.map((x) => <li key={x.key}>ผ่านไปแล้ว · {x.text}</li>)}
          </ul>
        ) : (
          <button type="button" onClick={() => setShowPast(true)} className="mt-1 cursor-pointer text-xs text-muted-foreground underline pointer-coarse:py-1">
            ผ่านไปแล้ว {past.length} เรื่อง
          </button>
        )
      ) : null}

      <button
        type="button" aria-expanded={showCal} onClick={() => setShowCal(!showCal)}
        className="mt-2 flex cursor-pointer items-center gap-1 text-xs font-semibold text-primary pointer-coarse:py-1"
      >
        <CalendarDaysIcon className="size-3.5" aria-hidden />วันทำงาน / วันหยุดของเดือน
        <ChevronDownIcon className={cn("size-3.5 transition-transform", showCal && "rotate-180")} aria-hidden />
      </button>
      {showCal ? <MonthGrid work={work} month={month} /> : null}
      {work.leaveError ? <p className="mt-1 text-[11px] text-muted-foreground">อ่านวันลาจากตารางห้องไลฟ์ไม่ได้ (ยังไม่หักลาป่วย / Holiday จากเป้า)</p> : null}
    </section>
  );
}

/** cut = วันที่หักออกจากเป้าชั่วโมง ("หักลาป่วย 1 วัน + Holiday 2 วันแล้ว") */
function Meter({ m, cut, lateBase }: { m: HealthMeter; cut: string; lateBase: number | null }) {
  const late = m.key === "late", holiday = m.key === "holiday";
  // เลิกดึก / Holiday = นับวัน ครบ / ขาด / เกิน
  const dayCount = late || holiday;
  const unit = m.key === "hours" ? "ชม." : dayCount ? "วัน" : "slot";
  const label = m.key === "hours" ? (m.target ? "ชั่วโมงเดือนนี้ (เป้า)" : "ชั่วโมงเดือนนี้")
    : late ? `เลิกดึก (คิวจบ ${LATE_END})` : holiday ? "Holiday เดือนนี้" : "slot เดือนนี้";
  const val = m.key === "hours" ? hrs(m.value) : String(m.value);
  const lim = m.key === "hours" ? hrs(m.limit) : String(m.limit);
  const left = m.limit - m.value;
  // วันที่ + เลิกดึกที่ทีมปรับจำนวนวันให้เดือนนี้ (เคสบายเคส)
  const days = dayCount && m.dates?.length ? ` · ${datesText(m.dates)}` : "";
  const adjusted = late && lateBase !== null && m.limit !== lateBase ? ` · เดือนนี้ ${m.limit} วัน (ปกติ ${lateBase})` : "";
  const note = dayCount
    ? (m.state === "over" ? `${holiday ? "เกินวันหยุดบริษัท" : "เกินเกณฑ์"} ${-left} วัน` : m.state === "done" ? "ครบแล้ว"
      : holiday && !m.value ? `ยังไม่ได้จัด (${m.limit} วัน)` : `ขาดอีก ${left} วัน`) + days + adjusted
    : m.state === "over" ? `เกินเกณฑ์ ${m.key === "hours" ? hrs(-left) : -left} ${unit}`
      : m.state === "done" ? "ครบเป้าแล้ว"
        : m.state === "under" ? `อีก ${hrs(left)} ${unit} ถึงเป้า${m.key === "hours" && cut ? ` (${cut})` : ""}`
          : `ทำได้อีก ${m.key === "hours" ? hrs(left) : left} ${unit}`;
  const pct = m.limit > 0 ? Math.min(100, (m.value / m.limit) * 100) : 0;
  const bar = m.state === "over" ? "bg-destructive" : m.state === "near" || (dayCount && m.state === "under") ? "bg-warning-foreground"
    : m.state === "done" || m.state === "ok" ? "bg-success" : "bg-primary";
  const noteCls = m.state === "over" ? "font-semibold text-destructive"
    : m.state === "near" || (dayCount && m.state === "under") ? "font-semibold text-warning-foreground" : "text-muted-foreground";
  const Icon = late ? MoonIcon : holiday ? TreePalmIcon : null;
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="flex items-center gap-1 text-muted-foreground">{Icon ? <Icon className="size-3" aria-hidden /> : null}{label}</span>
        <span className="font-semibold tabular-nums">{val}/{lim} {unit}</span>
      </div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-muted" role="meter" aria-valuemin={0} aria-valuemax={m.limit} aria-valuenow={m.value} aria-label={label}>
        <div className={cn("h-full rounded-full", bar)} style={{ width: `${pct}%` }} />
      </div>
      <div className={cn("mt-0.5 text-[11px]", noteCls)}>{note}</div>
    </div>
  );
}

/**
 * ปฏิทินจันทร์–อาทิตย์ของเดือน: ชั่วโมงต่อวัน · ข้อความวันหยุด / ลาที่ทีมพิมพ์ · วันเกินเกณฑ์ = สีส้ม · จุด = วันแคมเปญ
 *   legend = false: ไม่มีคำอธิบายใต้ปฏิทิน (หน้า HR แสดงหลายคน ใส่คำอธิบายรวมครั้งเดียว)
 */
export function MonthGrid({ work, month, legend = true }: { work: MyWork; month: string; legend?: boolean }) {
  const days = new Map(work.days.map((d) => [d.date, d]));
  const leave = new Map(work.leave.map((d) => [d.date, d.text]));
  const camp = new Map(work.campaign.map((d) => [d.date, d.name]));
  const company = new Map((work.holidays ?? []).map((h) => [h.date, h.name]));
  const overDay = new Set(work.issues.filter((x) => x.kind === "day").map((x) => x.from));
  const badWeek = new Map(work.issues.filter((x) => x.kind === "week_days" || x.kind === "rest_split").map((x) => [x.from, x.text]));
  const weekly = work.rule.weekDays !== null;
  const campLimit = campaignWeekLimit(work.rule);
  const campWeek = new Set(campLimit ? campaignWeeks(work.campaign, month).map((w) => w.from) : []);
  const first = `${month}-01`, last = lastDay(month);
  const weeks: string[][] = [];
  for (let mon = weekStart(first); mon <= last; mon = addDays(mon, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => addDays(mon, i)));
  const cols = weekly ? "grid-cols-[repeat(7,minmax(0,1fr))_2.5rem]" : "grid-cols-7";
  return (
    <div className="mt-1.5">
      <div className={cn("grid gap-1 text-center text-[11px] text-muted-foreground", cols)}>
        {WEEK_HEAD.map((d) => <span key={d}>{d}</span>)}
        {weekly ? <span>วัน</span> : null}
      </div>
      {weeks.map((week) => {
        const worked = week.filter((d) => days.has(d)).length;
        const bad = badWeek.get(week[0]);
        const isCamp = campWeek.has(week[0]);
        const limit = isCamp ? campLimit : work.rule.weekDays;
        return (
          <div key={week[0]} className={cn("mt-1 grid gap-1", cols)}>
            {week.map((d) => {
              const x = days.get(d), lv = leave.get(d), inMonth = d >= first && d <= last;
              return (
                <div
                  key={d}
                  title={[
                    camp.get(d) ? `วันแคมเปญ ${camp.get(d)}` : "", company.get(d) ? `วันหยุดบริษัท ${company.get(d)} (หยุดวันอื่นในเดือนแทนได้)` : "",
                    x?.late ? `เลิกดึก (คิวจบ ${LATE_END})` : "", lv ?? "",
                  ].filter(Boolean).join(" · ") || undefined}
                  className={cn(
                    "relative flex min-h-10 flex-col items-center justify-center rounded-md border px-0.5 py-1 leading-tight tabular-nums",
                    !inMonth && "opacity-40",
                    overDay.has(d) ? "border-warning-border bg-warning text-warning-foreground" : x ? "bg-secondary"
                      : lv && isHolidayText(lv) ? "border-success/30 bg-success/10 text-success" : "border-dashed bg-card text-muted-foreground",
                    d === work.today && "ring-2 ring-primary",
                  )}
                >
                  {camp.has(d) ? <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-primary" /> : null}
                  {/* เลิกดึก / วันหยุดบริษัท: ไอคอนข้างเลขวัน (ไว้มุมช่อง = ทับเลขวัน / คำว่า "หยุด" ในจอมือถือ 360 px) */}
                  <span className="flex items-center gap-0.5 text-[10px] text-muted-foreground">
                    {Number(d.slice(8))}
                    {x?.late ? <MoonIcon aria-label="เลิกดึก" className="size-2.5" /> : null}
                    {company.has(d) ? <TreePalmIcon aria-label="วันหยุดบริษัท" className="size-2.5" /> : null}
                  </span>
                  {x ? <span className="text-xs font-semibold">{hrs(x.hours)}<span className="text-[9px] font-normal">ชม.</span></span>
                    : <span className="max-w-full truncate text-[10px]">{lv ?? "หยุด"}</span>}
                </div>
              );
            })}
            {weekly ? (
              <div
                title={bad ?? (isCamp ? `สัปดาห์แคมเปญ ทำได้ ${limit} วัน` : undefined)}
                className={cn(
                  "flex items-center justify-center rounded-md text-xs font-semibold tabular-nums",
                  bad ? "bg-warning text-warning-foreground" : isCamp ? "bg-primary/5 text-primary" : "text-muted-foreground",
                )}
              >
                {worked}<span className="text-[10px] font-normal">/{limit}</span>
              </div>
            ) : null}
          </div>
        );
      })}
      {legend ? (
        <p className="mt-1.5 text-[11px] text-muted-foreground">
          ตัวเลข = ชั่วโมงไลฟ์วันนั้น · สีส้ม = เกินเกณฑ์ต่อวัน · จุด = วันแคมเปญ · พระจันทร์ = เลิกดึก (คิวจบ {LATE_END})
          {company.size ? " · ต้นมะพร้าว = วันหยุดบริษัท (หยุดวันอื่นในเดือนแทนได้)" : ""}
          {work.leave.some((x) => isHolidayText(x.text)) ? " · สีเขียว = วัน Holiday ของคุณ" : ""}
          {weekly ? ` · ช่องขวา = วันทำงาน/วันที่ทำได้ของสัปดาห์${campLimit ? " (สีชมพู = สัปดาห์แคมเปญ)" : ""} · สีส้ม = เกินวัน / วันหยุดไม่ติดกัน` : ""}
        </p>
      ) : null}
    </div>
  );
}
