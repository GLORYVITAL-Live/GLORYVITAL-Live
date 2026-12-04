"use client";

import { useEffect, useState } from "react";
import { CheckCircle2Icon } from "lucide-react";
import { fmtMonthShort, monthKey, monthLabel, num, parseKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { DEFAULT_RULE, RULE_FIELDS, ruleText, type WorkReport, type WorkRole, type WorkRule } from "@/lib/work-rules";
import { MyWorkRules } from "@/components/MyWorkRules";
import { AppDialog, DialogActions, DialogBody, MonthNav, api, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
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

/** จำนวนเรื่องที่ยังไม่ผ่านไป (ป้ายตัวเลขบนหัวการ์ด) · null = ยังโหลดไม่เสร็จ */
export function WorkRulesBody({ attempt, onCount }: { attempt: number; onCount?: (n: number | null) => void }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState<Person | null>(null);
  const [preview, setPreview] = useState<Person | null>(null);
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
  return (
    <div>
      {report.leaveError ? (
        <p className="mb-2 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-xs text-warning-foreground">
          {report.leaveError} — ยังไม่หักวันลาป่วยออกจากเป้าชั่วโมง
        </p>
      ) : null}
      <ul className="divide-y">
        {report.people.map((p) => (
          <PersonRow
            key={p.id} p={p} report={report} canEdit={canEdit[p.role] && report.ruleReady}
            onEdit={() => setEditing(p)} onPreview={() => setPreview(p)}
          />
        ))}
      </ul>
      <PreviewDialog person={preview} onClose={() => setPreview(null)} />
      <p className="mt-2 text-xs text-muted-foreground">
        สัปดาห์ = จันทร์–อาทิตย์ · วันทำงาน = วันที่มีคิว · วันแคมเปญ = D-Day / PayDay (ป้ายวันจากชีตของทีม + ชื่อแคมเปญใน slot)
        · ลาป่วยของ Mc อ่านจากสรุปวันหยุดใต้ตารางห้องไลฟ์ (ช่อง Sick leave) แล้วลดเป้าวันละชั่วโมงต่อวัน
        {!report.ruleReady ? " · ต้องรัน SQL 20261208000000_work_rule ก่อน ถึงจะตั้งเกณฑ์ต่อคนได้ (ตอนนี้ใช้ค่าตั้งต้นทุกคน)" : ""}
      </p>
      <RuleDialog person={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setRetry((n) => n + 1); }} />
    </div>
  );
}

function PersonRow({ p, report, canEdit, onEdit, onPreview }: { p: Person; report: WorkReport; canEdit: boolean; onEdit: () => void; onPreview: () => void }) {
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
          <span>ชั่วโมงต่อเดือนเป็นเป้าที่ต้องทำให้ครบ (เตือนทั้งขาดและเกิน · ลาป่วยลดเป้าวันละ &quot;ชั่วโมงต่อวัน&quot;)</span>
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
