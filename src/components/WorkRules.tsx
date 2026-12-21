"use client";

import { useEffect, useState } from "react";
import { CalendarDaysIcon, CheckCircle2Icon, ClockAlertIcon } from "lucide-react";
import { fmtMonthShort, monthKey, monthLabel, num, parseKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  DEFAULT_RULE, LATE_END, RULE_FIELDS, datesText, offSummary, ruleText, type MyWork, type WorkReport, type WorkRole, type WorkRule,
} from "@/lib/work-rules";
import { MonthGrid, MyWorkRules } from "@/components/MyWorkRules";
import { AppDialog, DialogActions, DialogBody, MonthNav, api, useToast } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/**
 * เกณฑ์ทำงานของ Mc / Admin ประจำ (การ์ดในหน้าแรกของเจ้าของ · ผู้ใช้ขอ 2026-12-04)
 *   ต่อคน: เกณฑ์ · ชั่วโมง / slot เดือนนี้ + เดือนหน้า · เรื่องที่ผิดเกณฑ์ (ที่ยังไม่ผ่านไปก่อน)
 *   Owner ที่จัดการฝั่งนั้นได้ กด "ตั้งเกณฑ์" แก้ของแต่ละคน · โหลดแยกจากหน้าแรก (อ่านวันลาจากชีต อาจช้า)
 */

type Data = { report: WorkReport; canEdit: Record<WorkRole, boolean> };
type Person = WorkReport["people"][number];

const monthShort = (m: string) => fmtMonthShort.format(parseKey(`${m}-01`));
const who = (p: Pick<Person, "role" | "name">) => (p.role === "mc" ? `Mc ${p.name}` : p.name);

/**
 * เมนู "เกณฑ์ทำงาน" (หน้าแยก ดูอย่างเดียว) ของทีมอื่นที่ติ๊กในหน้าพนักงาน เช่น HR (ผู้ใช้ขอ 2026-12-21)
 *   เนื้อหาเดียวกับการ์ดในหน้าแรกของเจ้าของ · ปุ่มตั้งเกณฑ์ / ปรับเลิกดึกไม่แสดง (API ตอบ canEdit = false)
 */
export function WorkRulesPage() {
  const [count, setCount] = useState<number | null>(null);
  return (
    <>
      <TeamCalendar />
      <Card className="my-3 shadow-card">
        <CardContent>
          <h2 className="mb-1 flex items-center gap-2 text-base font-semibold">
            <ClockAlertIcon aria-hidden className="size-4.5 text-primary" />
            เกณฑ์ทำงานพนักงานประจำ
            {count ? <Badge variant="secondary" className="tabular-nums">{count}</Badge> : null}
          </h2>
          <WorkRulesBody attempt={0} onCount={setCount} />
        </CardContent>
      </Card>
    </>
  );
}

// ---------- ปฏิทินวันทำงาน / วันหยุดของทุกคน (หน้า HR · ผู้ใช้ขอ 2026-12-21 ให้เห็นเลย ไม่ต้องกด "ดูแบบที่น้องเห็น") ----------

type Member = { id: number; name: string; role: WorkRole; work: MyWork };

function TeamCalendar() {
  const [month, setMonth] = useState(() => monthKey());
  const [data, setData] = useState<{ month: string; team: Member[] } | null>(null);
  const [error, setError] = useState<{ month: string; text: string } | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ team: Member[] }>(`/api/owner/work-rules?team=1&month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setData({ month, team: res.team });
      })
      .catch((err) => { if (alive) setError({ month, text: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, retry]);

  const team = data?.month === month ? data.team : null;
  const failed = !team && error?.month === month ? error.text : "";
  const leaveError = team?.find((m) => m.work.leaveError)?.work.leaveError;
  return (
    <Card className="my-3 shadow-card">
      <CardContent>
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <CalendarDaysIcon aria-hidden className="size-4.5 text-primary" />
          ปฏิทินวันทำงาน / วันหยุด
        </h2>
        <p className="text-xs text-muted-foreground">พนักงานประจำทุกคน · วันหยุด / ลา ตามที่ทีมพิมพ์ในสรุปวันหยุดใต้ตารางห้องไลฟ์</p>
        <MonthNav label={monthLabel(month)} onPrev={() => setMonth(monthKey(-1, month))} onNext={() => setMonth(monthKey(1, month))} />
        {team ? (
          team.length ? (
            <div className="space-y-3">
              {team.map((m) => <MemberCalendar key={m.id} m={m} month={month} />)}
            </div>
          ) : <p className="py-1 text-sm text-muted-foreground">ยังไม่มีพนักงานประจำ</p>
        ) : failed ? (
          <p className="py-2 text-sm text-destructive">
            โหลดปฏิทินไม่สำเร็จ: {failed}{" "}
            <button type="button" onClick={() => setRetry((n) => n + 1)} className="cursor-pointer font-semibold text-primary underline">ลองใหม่</button>
          </p>
        ) : (
          <div aria-busy className="space-y-3">
            {[0, 1].map((i) => <div key={i} className="h-72 rounded-xl bg-muted/60" />)}
          </div>
        )}
        {leaveError ? <p className="mt-2 text-xs text-warning-foreground">อ่านวันลาจากตารางห้องไลฟ์ไม่ได้: {leaveError}</p> : null}
        <p className="mt-2 text-xs text-muted-foreground">
          ตัวเลข = ชั่วโมงไลฟ์วันนั้น · off / Holiday / sick leave = ข้อความที่ทีมพิมพ์ · หยุด = ไม่มีคิวและไม่ได้พิมพ์อะไร
          · สีเขียว = Holiday · สีส้ม = เกินเกณฑ์ต่อวัน · จุด = วันแคมเปญ · พระจันทร์ = เลิกดึก (คิวจบ {LATE_END})
          · ต้นมะพร้าว = วันหยุดบริษัท · ช่องขวา = วันทำงาน/วันที่ทำได้ของสัปดาห์ (สีชมพู = สัปดาห์แคมเปญ · สีส้ม = เกินวัน / วันหยุดไม่ติดกัน)
        </p>
      </CardContent>
    </Card>
  );
}

/** ปฏิทินของคนหนึ่ง + สรุปวันหยุดของเดือน (ทำงาน N วัน · หยุด M วัน แยกตามข้อความที่ทีมพิมพ์ · offSummary) */
function MemberCalendar({ m, month }: { m: Member; month: string }) {
  const s = offSummary(m.work, month);
  return (
    <section className="rounded-xl border px-3 py-2.5 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="font-semibold">{who(m)}</h3>
        <span className="text-xs text-muted-foreground">{m.role === "mc" ? "Mc" : "Admin"} ประจำ</span>
      </div>
      <p className="mt-0.5 text-xs tabular-nums">
        ทำงาน <b>{s.work}</b> วัน · หยุด <b>{s.off}</b> วัน
        {s.kinds.length ? <span className="text-muted-foreground"> ({s.kinds.map(([k, n]) => `${k} ${n}`).join(" · ")})</span> : null}
      </p>
      <MonthGrid work={m.work} month={month} legend={false} />
    </section>
  );
}

/** จำนวนเรื่องที่ยังไม่ผ่านไป (ป้ายตัวเลขบนหัวการ์ด) · null = ยังโหลดไม่เสร็จ */
export function WorkRulesBody({ attempt, onCount }: { attempt: number; onCount?: (n: number | null) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<Person | null>(null);
  const [preview, setPreview] = useState<Person | null>(null);
  const [late, setLate] = useState<{ person: Person; month: string } | null>(null);
  useEffect(() => {
    let alive = true;
    api<Data>("/api/owner/work-rules")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (!alive) return;
        setData({ report: res.report, canEdit: res.canEdit });
        setError("");
        onCount?.(res.report.issues.filter((x) => !x.past).length);
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [attempt, retry, onCount]);

  if (!data) {
    return error ? (
      <p className="py-2 text-sm text-destructive">
        โหลดเกณฑ์ทำงานไม่สำเร็จ: {error}{" "}
        <button type="button" onClick={() => setRetry((n) => n + 1)} className="cursor-pointer font-semibold text-primary underline">ลองใหม่</button>
      </p>
    ) : (
      <div aria-busy className="mt-1 space-y-2">
        {[0, 1, 2].map((i) => <div key={i} className="h-12 rounded-lg bg-muted/60" />)}
      </div>
    );
  }

  const { report, canEdit } = data;
  if (!report.people.length) return <p className="py-1 text-sm text-muted-foreground">ยังไม่มีพนักงานประจำ (ติ๊ก &quot;พนักงานประจำ&quot; ที่หน้าพนักงาน)</p>;
  const holidays = holidayNote(report);
  return (
    <div>
      {report.leaveError ? (
        <p className="mb-2 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-xs text-warning-foreground">
          {report.leaveError} — ยังไม่หักวันลาป่วย / Holiday ออกจากเป้าชั่วโมง
        </p>
      ) : null}
      <ul className="divide-y">
        {report.people.map((p) => (
          <PersonRow
            key={p.id} p={p} report={report} canEdit={canEdit[p.role] && report.ruleReady}
            onEdit={() => setEditing(p)} onPreview={() => setPreview(p)} onLate={(month) => setLate({ person: p, month })}
          />
        ))}
      </ul>
      <PreviewDialog person={preview} onClose={() => setPreview(null)} />
      <LateDialog edit={late} onClose={() => setLate(null)} onSaved={() => { setLate(null); setRetry((n) => n + 1); }} />
      <p className="mt-2 text-xs text-muted-foreground">
        สัปดาห์ = จันทร์–อาทิตย์ · วันทำงาน = วันที่มีคิว · วันแคมเปญ = D-Day / PayDay (ป้ายวันจากชีตของทีม + ชื่อแคมเปญใน slot)
        · ลาป่วย / Holiday ของ Mc อ่านจากสรุปวันหยุดใต้ตารางห้องไลฟ์ (ช่อง Sick leave / Holiday) แล้วลดเป้าวันละชั่วโมงต่อวัน
        · เลิกดึก = วันที่มีคิวจบ {LATE_END} (นับคิวที่จัดไว้ทั้งเดือน · ครบ = แจ้ง · ขาด / เกิน = เตือน · กดตัวเลขเลิกดึกเพื่อปรับเดือนนั้นเคสบายเคส)
        · Holiday = พนักงานประจำได้เท่าวันหยุดบริษัทของเดือน หยุดวันไหนก็ได้ในเดือน นับช่องที่พิมพ์ Holiday ในสรุปวันหยุดใต้ตารางห้องไลฟ์
        (ครบ = แจ้ง · ขาด / เกิน = เตือน){holidays ? ` · วันหยุดบริษัท ${holidays}` : ""}
        {!report.ruleReady ? " · ต้องรัน SQL 20261208000000_work_rule ก่อน ถึงจะตั้งเกณฑ์ต่อคนได้ (ตอนนี้ใช้ค่าตั้งต้นทุกคน)" : ""}
      </p>
      <RuleDialog person={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setRetry((n) => n + 1); }} />
    </div>
  );
}

/** วันหยุดบริษัทของเดือนนี้ + เดือนหน้า: "ธ.ค. 2 วัน (6, 31)" · เดือนที่ยังไม่มีปฏิทิน = ไม่แสดง */
function holidayNote(report: WorkReport) {
  const parts = report.months.flatMap((m) => {
    const list = report.holidays?.[m];
    if (!list) return [];
    return [`${monthShort(m)} ${list.length} วัน${list.length ? ` (${list.map((h) => Number(h.date.slice(8))).join(", ")})` : ""}`];
  });
  return parts.length ? parts.join(" · ") : null;
}

/** วันเลิกดึกของเดือน: ขาด / เกิน = สีเตือน · กดได้ = ปรับจำนวนวันของเดือนนั้น (เคสบายเคส) */
function LateChip({ count, target, adjusted, title, onClick }: { count: number; target: number; adjusted: boolean; title?: string; onClick?: () => void }) {
  const text = <>· เลิกดึก {count}/{target} วัน{adjusted ? " (ปรับเดือนนี้)" : ""}</>;
  const cls = cn(count !== target ? "font-semibold text-warning-foreground" : "text-muted-foreground");
  return onClick ? (
    <>{" "}<button type="button" title={title} onClick={onClick} className={cn(cls, "cursor-pointer underline decoration-dotted underline-offset-2")}>{text}</button></>
  ) : <span title={title} className={cls}> {text}</span>;
}

function PersonRow({ p, report, canEdit, onEdit, onPreview, onLate }: {
  p: Person; report: WorkReport; canEdit: boolean; onEdit: () => void; onPreview: () => void; onLate: (month: string) => void;
}) {
  const [showPast, setShowPast] = useState(false);
  const mine = report.issues.filter((x) => x.pid === p.id);
  const open = mine.filter((x) => !x.past), past = mine.filter((x) => x.past);
  const r = p.rule;
  return (
    <li className="py-2.5 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="font-semibold">{who(p)}</span>
        <span className="text-xs text-muted-foreground">{p.role === "mc" ? "Mc" : "Admin"} ประจำ · {ruleText(r)}{p.custom ? "" : " (ค่าตั้งต้น)"}</span>
        {canEdit ? (
          <button type="button" onClick={onEdit} className="cursor-pointer text-xs font-semibold text-primary underline pointer-coarse:py-1">ตั้งเกณฑ์</button>
        ) : null}
        <button type="button" onClick={onPreview} className="cursor-pointer text-xs font-semibold text-primary underline pointer-coarse:py-1">ดูแบบที่น้องเห็น</button>
      </div>
      {/* ชั่วโมง / slot ต่อเดือน เทียบเกณฑ์ */}
      <div className="mt-1 flex flex-wrap gap-1.5">
        {p.months.map((m) => {
          const limitH = r.monthHours !== null ? (m.target ?? r.monthHours) : null;
          const overH = r.monthHours !== null && m.hours > r.monthHours + 1e-6;
          const underH = m.target !== null && m.slots > 0 && m.hours < m.target - 1e-6;
          const overS = r.monthSlots !== null && m.slots > r.monthSlots;
          return (
            <span key={m.month} className="rounded-lg border bg-card px-2 py-0.5 text-xs tabular-nums">
              <b className="font-semibold">{monthShort(m.month)}</b>{" "}
              {m.slots ? (
                <>
                  <span className={cn((overH || underH) && "font-semibold text-warning-foreground")}>
                    {num(Math.round(m.hours * 100) / 100)}{limitH !== null ? `/${num(limitH)}` : ""} ชม.
                  </span>
                  <span className="text-muted-foreground"> · </span>
                  <span className={cn(overS && "font-semibold text-warning-foreground")}>{m.slots}{r.monthSlots !== null ? `/${r.monthSlots}` : ""} slot</span>
                  <span className="text-muted-foreground"> · {m.days} วัน{m.sick ? ` · ลาป่วย ${m.sick} วัน` : ""}</span>
                  {m.lateTarget !== null ? (
                    <LateChip
                      count={m.lateDates.length} target={m.lateTarget} adjusted={m.lateTarget !== r.lateDays}
                      title={m.lateDates.length ? `เลิกดึก ${datesText(m.lateDates)}` : undefined}
                      onClick={canEdit ? () => onLate(m.month) : undefined}
                    />
                  ) : null}
                  {m.holidayTarget !== null && (m.holidayTarget > 0 || m.holidayDates.length) ? (
                    <span
                      title={m.holidayDates.length ? `Holiday ${datesText(m.holidayDates)}` : "ยังไม่ได้พิมพ์ Holiday ในสรุปวันหยุดใต้ตารางห้องไลฟ์"}
                      className={cn(m.holidayDates.length !== m.holidayTarget ? "font-semibold text-warning-foreground" : "text-muted-foreground")}
                    >
                      {" "}· Holiday {m.holidayDates.length}/{m.holidayTarget} วัน
                    </span>
                  ) : null}
                </>
              ) : <span className="text-muted-foreground">ยังไม่มีคิว</span>}
            </span>
          );
        })}
      </div>
      {open.length ? (
        <ul className="mt-1.5 space-y-1 text-xs">
          {open.map((x) => (
            <li key={x.key} className="rounded-lg border bg-card px-2.5 py-1.5 before:mr-1.5 before:inline-block before:size-1.5 before:rounded-full before:bg-warning-foreground before:align-middle before:content-['']">
              {x.text}
              {canEdit && (x.kind === "late_over" || x.kind === "late_under") ? (
                <button type="button" onClick={() => onLate(x.from.slice(0, 7))} className="ml-1.5 cursor-pointer font-semibold text-primary underline pointer-coarse:py-1">
                  ปรับจำนวนวันเดือนนี้
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 flex items-center gap-1 text-xs text-success"><CheckCircle2Icon className="size-3.5" />ตามเกณฑ์ (ที่ยังไม่ผ่านไป)</p>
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
    </li>
  );
}

// ---------- การ์ดที่น้องเห็นในตารางของฉัน ----------

function PreviewDialog({ person, onClose }: { person: Person | null; onClose: () => void }) {
  const [month, setMonth] = useState(() => monthKey());
  return (
    <AppDialog open={!!person} onClose={onClose} title={person ? `แบบที่ ${who(person)} เห็น` : "แบบที่น้องเห็น"}
      description={'การ์ด "เกณฑ์การทำงานของฉัน" ในตารางของฉัน (น้องเห็นเฉพาะของตัวเอง)'}>
      <MonthNav label={monthLabel(month)} onPrev={() => setMonth(monthKey(-1, month))} onNext={() => setMonth(monthKey(1, month))} />
      <DialogBody>
        {person ? <MyWorkRules key={person.id} open role={person.role} month={month} staffId={person.id} calendarOpen /> : null}
      </DialogBody>
      <DialogActions>
        <Button variant="outline" onClick={onClose}>ปิด</Button>
      </DialogActions>
    </AppDialog>
  );
}

// ---------- ปรับวันเลิกดึกของเดือนหนึ่ง (เคสบายเคส) ----------

function LateDialog({ edit, onClose, onSaved }: { edit: { person: Person; month: string } | null; onClose: () => void; onSaved: () => void }) {
  return (
    <AppDialog
      open={!!edit} onClose={onClose}
      title={edit ? `เลิกดึก ${monthLabel(edit.month)} · ${who(edit.person)}` : "เลิกดึก"}
      description={`เคสบายเคส: ปรับจำนวนวันที่มีคิวจบ ${LATE_END} ของเดือนนี้ของคนนี้ (เดือนอื่นใช้ค่าปกติ)`}
    >
      {edit ? <LateForm key={`${edit.person.id}:${edit.month}`} {...edit} onClose={onClose} onSaved={onSaved} /> : null}
    </AppDialog>
  );
}

function LateForm({ person, month, onClose, onSaved }: { person: Person; month: string; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const m = person.months.find((x) => x.month === month);
  const count = m?.lateDates.length ?? 0;
  const base = person.rule.lateDays ?? 0;
  const target = m?.lateTarget ?? base;
  // เกินอยู่ = ตั้งให้เท่าที่จัดไว้เลย (อนุมัติเพิ่ม) · ไม่เกิน = ค่าปัจจุบันของเดือนนี้
  const [value, setValue] = useState(String(count > target ? count : target));

  async function save(lateDays: number | null) {
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/owner/work-rules", { id: person.id, lateMonth: month, lateDays }, "PATCH");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }
  const n = Number(value);
  const valid = value.trim() !== "" && Number.isInteger(n) && n >= 0 && n <= 31;
  return (
    <>
      <DialogBody>
        <p className="text-sm">
          จัดไว้แล้ว <b className="tabular-nums">{count}</b> วัน{count ? ` (${datesText(m!.lateDates)})` : ""} · ปกติ {base} วัน/เดือน
        </p>
        <label className="mt-3 flex flex-col gap-1 text-sm">
          <span className="text-muted-foreground">เลิกดึกเดือนนี้</span>
          <span className="flex items-center gap-2">
            <Input
              inputMode="numeric" value={value} aria-label="จำนวนวันเลิกดึกเดือนนี้" className="h-9 w-24 tabular-nums"
              onChange={(e) => setValue(e.target.value.replace(/\D/g, "").slice(0, 2))}
            />
            <span className="text-xs text-muted-foreground">วัน</span>
          </span>
        </label>
        <p className="mt-2 text-xs text-muted-foreground">ครบ = แจ้งเจ้าตัวและ Owner · ขาด / เกิน = เตือน (กระดิ่ง เฉพาะเดือนนี้)</p>
      </DialogBody>
      <DialogActions>
        {target !== base ? (
          <Button variant="outline" className="mr-auto" disabled={busy} onClick={() => save(null)}>กลับเป็นปกติ ({base} วัน)</Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={onClose}>ยกเลิก</Button>
        <Button disabled={busy || !valid} onClick={() => save(n)}>{busy ? "กำลังบันทึก..." : "บันทึก"}</Button>
      </DialogActions>
    </>
  );
}

// ---------- ตั้งเกณฑ์ของคนนี้ ----------

function RuleDialog({ person, onClose, onSaved }: { person: Person | null; onClose: () => void; onSaved: () => void }) {
  return (
    <AppDialog open={!!person} onClose={onClose} title={person ? `เกณฑ์ทำงาน ${who(person)}` : "เกณฑ์ทำงาน"}>
      {person ? <RuleForm key={person.id} person={person} onClose={onClose} onSaved={onSaved} /> : null}
    </AppDialog>
  );
}

type NumKey = (typeof RULE_FIELDS)[number]["key"];

function RuleForm({ person, onClose, onSaved }: { person: Person; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [nums, setNums] = useState<Record<NumKey, string>>(
    () => Object.fromEntries(RULE_FIELDS.map((f) => [f.key, person.rule[f.key] === null ? "" : String(person.rule[f.key])])) as Record<NumKey, string>,
  );
  const [monthTarget, setMonthTarget] = useState(person.rule.monthTarget);
  const [restTogether, setRestTogether] = useState(person.rule.restTogether);
  const def = DEFAULT_RULE[person.role];

  async function save(rule: Partial<WorkRule> | null) {
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/owner/work-rules", { id: person.id, rule }, "PATCH");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onSaved();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <DialogBody>
        <p className="text-xs text-muted-foreground">ว่าง = ไม่จำกัด · ค่าตั้งต้นของ {person.role === "mc" ? "Mc" : "Admin"} ประจำ: {ruleText(def)}</p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {RULE_FIELDS.map((f) => (
            <label key={f.key} className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">
                {f.key === "monthHours" ? (monthTarget ? "ชั่วโมงต่อเดือน (เป้า)" : "ชั่วโมงต่อเดือน ไม่เกิน") : f.label}
              </span>
              <span className="flex items-center gap-2">
                <Input
                  inputMode="decimal" value={nums[f.key]} aria-label={f.label} className="h-9 w-24 tabular-nums"
                  onChange={(e) => setNums({ ...nums, [f.key]: e.target.value.replace(/[^\d.]/g, "").slice(0, 6) })}
                />
                <span className="text-xs text-muted-foreground">{f.unit}</span>
              </span>
            </label>
          ))}
        </div>
        <Label className="mt-3 flex items-start gap-2 text-sm font-normal">
          <Checkbox checked={monthTarget} onCheckedChange={(v) => setMonthTarget(v === true)} className="mt-0.5 bg-card" />
          <span>ชั่วโมงต่อเดือนเป็นเป้าที่ต้องทำให้ครบ (เตือนทั้งขาดและเกิน · ลาป่วย / Holiday ลดเป้าวันละ &quot;ชั่วโมงต่อวัน&quot;)</span>
        </Label>
        <Label className="mt-2 flex items-start gap-2 text-sm font-normal">
          <Checkbox checked={restTogether} onCheckedChange={(v) => setRestTogether(v === true)} className="mt-0.5 bg-card" />
          <span>วันหยุดในสัปดาห์ต้องติดกัน (หยุด อา. + จ. ถัดไป นับว่าติดกัน)</span>
        </Label>
      </DialogBody>
      <DialogActions>
        {person.custom ? (
          <Button variant="outline" className="mr-auto" disabled={busy} onClick={() => save(null)}>ใช้ค่าตั้งต้น</Button>
        ) : null}
        <Button variant="outline" disabled={busy} onClick={onClose}>ยกเลิก</Button>
        <Button disabled={busy} onClick={() => save({ ...Object.fromEntries(RULE_FIELDS.map((f) => [f.key, nums[f.key].trim() || null])), monthTarget, restTogether })}>
          {busy ? "กำลังบันทึก..." : "บันทึก"}
        </Button>
      </DialogActions>
    </>
  );
}
