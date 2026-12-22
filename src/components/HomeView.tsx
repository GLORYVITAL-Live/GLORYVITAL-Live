"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangleIcon, ArrowLeftRightIcon, CalendarClockIcon, ChartColumnIcon, CheckCircle2Icon, CheckIcon, ChevronRightIcon, CircleIcon, ClockAlertIcon, DatabaseBackupIcon,
  FileTextIcon, RadioIcon, ReceiptTextIcon, RefreshCwIcon, UserPlusIcon, UserXIcon, XIcon,
} from "lucide-react";
import { windowText } from "@/lib/campaign";
import { changeOf } from "@/lib/live-stats";
import { fmtDayMonth, fmtDayShort, fmtMonthShort, money, monthLabel, num, parseKey } from "@/lib/format";
import { SLOT_VIEW_KEY, writeLocal } from "@/lib/hooks";
import { lateCut } from "@/lib/pay";
import { tawiMonthLabel } from "@/lib/tawi-name";
import { fmtDay } from "@/lib/window";
import type { DashboardData, HomeData, HomeSlot } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BarChart, ChangeText, Legend, fadedColor } from "@/components/LiveCharts";
import { AdminLateDialog, type AdminLateTarget } from "@/components/AdminLateDialog";
import { MotionProvider, Reveal } from "@/components/motion";
import { StatNumber, StatStrip, type KpiChange } from "@/components/kpi";
import { OwnerSwaps } from "@/components/Swaps";
import { WorkRulesBody } from "@/components/WorkRules";
import { LoadError, LoadingBlock, api, useToast } from "@/components/shared";
import { PLATFORM_VAR } from "@/lib/platform-colors";
import { Button } from "@/components/ui/button";

/**
 * หน้าแรกของเจ้าของ: งานที่ต้องทำในหน้าเดียว — ไลฟ์วันนี้ / slot ที่ยังไม่มีคน / หลักฐาน + GMV ค้าง / แคมเปญถัดไป / ข้อมูลที่ควรแก้
 *   go(page, ownerTab) = ไปหน้าที่เกี่ยวข้อง (เช่น หน้าเจ้าของ > จัดการ slot)
 */

export type Go = (page: "owner" | "proof", ownerTab?: "summary" | "performance" | "slots" | "staff") => void;

const LIST_LIMIT = 8;
const dayText = (d: string) => fmtDayShort.format(parseKey(d));

/** onTrend = ไปหน้าเจาะไลฟ์ (ไม่มีสิทธิ์ = ไม่มีปุ่ม) */
export function HomeView({ go, onTrend }: { go: Go; onTrend?: () => void }) {
  const [data, setData] = useState<HomeData | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // ใส่สถานะมาสายของ Admin (slot ใน "ไลฟ์วันนี้")
  const [lateTarget, setLateTarget] = useState<AdminLateTarget | null>(null);

  useEffect(() => {
    let alive = true;
    api<{ home: HomeData }>("/api/owner/home")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res.home); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); })
      .finally(() => { if (alive) setBusy(false); });
    return () => { alive = false; };
  }, [attempt]);

  const refresh = () => { setBusy(true); setAttempt((n) => n + 1); };
  if (!data) {
    return error ? <LoadError title="โหลดหน้าแรกไม่สำเร็จ" message={error} onRetry={refresh} /> : <LoadingBlock />;
  }

  const { scope } = data;
  const nextCamp = data.campaigns.find((c) => c.status === "upcoming");
  const liveCamp = data.campaigns.find((c) => c.status === "live");
  const gmvOver = data.issues.gmvOver ?? [];
  const gmvOdd = data.issues.gmvOdd ?? [];
  const h = data.health;
  const healthCount = h ? Object.values(h).reduce((n, list) => n + (list?.length ?? 0), 0) : 0;
  const windows = data.windows ?? [];
  const issueCount = data.issues.noEmail.length + data.issues.samePhone.length + gmvOver.length + gmvOdd.length + healthCount;
  const receipts = data.receipts ?? null;
  const tawi = data.tawi ?? null;
  const tawiCount = tawi ? tawi.unmatched.length + tawi.noEmail.length + (tawi.missingMonth ? 1 : 0) : 0;
  const monthsText = (months: string[]) => months.map(tawiMonthLabel).join(", ");
  const newMc = data.newMc ?? [];
  const waiting = data.newMcWaiting ?? [];

  const stats: { label: string; value: string; tone: "ok" | "warn" | "info"; target: string; show: boolean }[] = [
    { label: "ไลฟ์วันนี้", value: `${data.live.length} slot`, tone: "info", target: "home-live", show: scope.mc || scope.proofs },
    // Mc ใหม่มีคิวไลฟ์ = เตือนให้เข้าไปดูไลฟ์เช็ก performance (ผู้ใช้ขอ 2026-11-23)
    { label: "Mc ใหม่มีคิวไลฟ์ TikTok", value: newMc.length ? `${newMc.length} คน` : "–", tone: newMc.length ? "warn" : "info", target: "home-newmc", show: scope.mc },
    { label: "ยังไม่มี Mc (7 วัน)", value: String(data.noMc.length), tone: data.noMc.length ? "warn" : "ok", target: "home-nomc", show: scope.mc },
    { label: "ยังไม่มี Admin (7 วัน)", value: String(data.noAdmin.length), tone: data.noAdmin.length ? "warn" : "ok", target: "home-noadmin", show: scope.admin },
    { label: "หลักฐานค้าง (7 วัน)", value: String(data.missingProof.length), tone: data.missingProof.length ? "warn" : "ok", target: "home-pending", show: scope.mc || scope.proofs },
    { label: "GMV ยังไม่มี (7 วัน)", value: String(data.missingGmv.length), tone: data.missingGmv.length ? "warn" : "ok", target: "home-pending", show: scope.mc },
    {
      label: liveCamp ? "แคมเปญตอนนี้" : "แคมเปญถัดไป", value: liveCamp ? liveCamp.label : nextCamp ? `${nextCamp.label} · อีก ${nextCamp.daysUntil} วัน` : "–",
      tone: "info", target: "home-campaign", show: scope.mc,
    },
    {
      label: "เอกสารรับเงินยังไม่ครบ", value: receipts?.people.length ? `${receipts.people.length} คน` : "0",
      tone: receipts?.people.length ? "warn" : "ok", target: "home-receipts", show: !!receipts,
    },
    { label: "ใบ 50 ทวิที่ต้องจัดการ", value: String(tawiCount), tone: tawiCount ? "warn" : "ok", target: "home-tawi", show: !!tawi },
    { label: "ข้อมูลที่ควรแก้", value: String(issueCount), tone: issueCount ? "warn" : "ok", target: "home-issues", show: true },
  ];
  const jump = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });

  return (
    <MotionProvider>
    <div className="pb-10">
      <div className="mb-3 flex items-center justify-between gap-2">
        {/* จำนวนที่กำลังไลฟ์อยู่ที่ป้ายบนหัวเว็บ (App LivePill นับใหม่ทุก 30 วินาที) · ข้อความที่นี่เป็นค่าตอนโหลดหน้า ค้างแล้วตัวเลขไม่ตรงกับป้าย จึงไม่ใส่ */}
        <span className="text-sm text-muted-foreground">วันนี้ {dayText(data.today)}</span>
        <Button variant="outline" size="sm" className="rounded-full" disabled={busy} onClick={refresh}>
          <RefreshCwIcon className={cn(busy && "animate-spin")} />รีเฟรช
        </Button>
      </div>

      {/* ช่วงเปิดจองใกล้หมด / หมดแล้ว: เตือนให้เปิดรอบถัดไปก่อน Mc / Admin จองไม่ได้ */}
      {windows.length ? (
        <div role="alert" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-warning-border bg-warning px-3 py-2.5 text-sm text-warning-foreground">
          <CalendarClockIcon className="size-4 shrink-0" />
          <span className="min-w-0 flex-1 leading-snug">
            {windows.map((w) => (
              <span key={w.role} className="block">
                <b>ช่วงเปิดจอง {w.role === "mc" ? "Mc" : w.role === "shopee" ? "Mc Shopee" : "Admin เสริม"}</b>{" "}
                {w.ended ? `หมดแล้ว (วันสุดท้าย ${fmtDay(w.to)}) — จองคิวใหม่ผ่านเว็บไม่ได้`
                  : w.daysLeft === 0 ? `หมดวันนี้ (${fmtDay(w.to)})` : `จะหมดในอีก ${w.daysLeft} วัน (วันสุดท้าย ${fmtDay(w.to)})`}
              </span>
            ))}
          </span>
          <GoButton onClick={() => { writeLocal(SLOT_VIEW_KEY, "daily"); go("owner", "slots"); }}>ตั้งช่วงเปิดจอง</GoButton>
        </div>
      ) : null}

      <div data-tour="home-kpis" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {stats.filter((s) => s.show).map((s, i) => (
          <Reveal key={s.label} index={i}>
            <button
              type="button" onClick={() => jump(s.target)}
              // ทุกช่องพื้นขาว: สีอยู่ที่ตัวเลขเท่านั้น (ส้ม = ต้องจัดการ / เขียว = ครบ / ดำ = ข้อมูล) หน้าจะไม่เป็นกล่องสีเต็มจอ
              className="lift press size-full cursor-pointer rounded-xl border bg-card px-3 py-2.5 text-left hover:border-primary"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                {s.tone === "warn" ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-warning-foreground" /> : null}
                {s.label}
              </span>
              <span className={cn("flex items-center gap-1 text-lg font-bold", s.tone === "warn" ? "text-warning-foreground" : s.tone === "ok" ? "text-success" : "text-foreground")}>
                {s.tone === "ok" ? <CheckCircle2Icon className="size-4" /> : null}
                <span className="truncate">{s.tone === "ok" && s.value === "0" ? "ครบ" : s.value}</span>
              </span>
            </button>
          </Reveal>
        ))}
      </div>

      <MonthDashboard go={go} attempt={attempt} />

      {/* Mc ขอให้คนอื่นไลฟ์แทน รออนุมัติ (ไม่มีคำขอ = ไม่แสดง) */}
      {scope.mc ? (
        <OwnerSwaps attempt={attempt} wrap={(count, body) => <Section id="home-swaps" title="ขอให้คนอื่นไลฟ์แทน" icon={<ArrowLeftRightIcon />} count={count}>{body}</Section>} />
      ) : null}

      {scope.mc || scope.proofs ? (
        <Section id="home-live" title="ไลฟ์วันนี้" icon={<RadioIcon />} action={<GoButton onClick={() => go("proof")}>หน้าหลักฐานไลฟ์</GoButton>}>
          {data.live.length ? (
            <ul className="divide-y">
              {data.live.map((s) => (
                <li key={s.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm", s.status === "done" && "text-muted-foreground")}>
                  <span className="w-24 font-semibold tabular-nums">{s.start}–{s.end}</span>
                  <span className="w-24 truncate text-xs text-muted-foreground max-sm:w-auto max-sm:flex-1">{s.platform}</span>
                  {/* มือถือ: บรรทัดบน เวลา / ช่อง / สถานะ · บรรทัดล่าง ชื่อ Mc · Admin + หลักฐาน / GMV (บรรทัดเดียวชื่อเหลือแค่ 2–3 ตัวอักษร) */}
                  <span className="min-w-0 flex-1 truncate max-sm:order-2">
                    {s.mc ?? <span className="font-semibold text-warning-foreground">ยังไม่มี Mc</span>}
                    <span className="text-muted-foreground"> · {s.admin ?? "ยังไม่มี Admin"}</span>
                    {s.adminSlot && s.admin ? (
                      <AdminLate
                        late={s.adminSlot.late} canEdit={!!data.canAdminLate} started={s.status !== "next"}
                        onEdit={() => setLateTarget({ slotId: s.adminSlot!.id, who: s.admin!, when: `${dayText(s.date)} ${s.start}–${s.end} ${s.platform}`, late: s.adminSlot!.late })}
                      />
                    ) : null}
                  </span>
                  <StatusChip status={s.status} />
                  <span aria-hidden className="hidden max-sm:order-1 max-sm:block max-sm:basis-full" />
                  {s.status === "done" ? (
                    <span className="flex gap-1 max-sm:order-3">
                      <Check ok={s.proof || s.noProof} label={s.noProof ? "Mc ประจำ ไม่ต้องแนบ" : "หลักฐาน"} />
                      <Check ok={s.gmv} label="GMV" />
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : <Empty>วันนี้ไม่มี slot ไลฟ์</Empty>}
        </Section>
      ) : null}

      {/* Mc ใหม่ที่มีคิวไลฟ์: เข้าไปดูไลฟ์เช็ก performance (ไลฟ์ครั้งแรก ๆ) · คนที่ยังไม่เคยมีคิว = แถว "รอคิวแรก" ได้คิวเมื่อไรขึ้นรายการเอง */}
      {scope.mc && (newMc.length || waiting.length) ? (
        <Section
          id="home-newmc" title="Mc ใหม่ · เข้าไปดูไลฟ์เช็ก performance" icon={<UserPlusIcon />} count={newMc.length}
          action={<GoButton onClick={() => go("owner", "performance")}>ผลงาน Mc</GoButton>}
        >
          {newMc.length ? null : <Empty>ยังไม่มี Mc ใหม่ที่ได้คิวไลฟ์ TikTok</Empty>}
          <ul className="divide-y">
            {newMc.map((m) => (
              <li key={m.name} className="py-2 text-sm">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <span className="font-semibold">{m.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {m.added ? `เพิ่มชื่อ ${fmtDayMonth.format(parseKey(m.added))} · ` : ""}
                    {m.past ? `ไลฟ์ไปแล้ว ${m.past} ครั้ง (${num(m.pastHours)} ชม.)${m.pastGmv !== null ? ` · GMV รวม ${money(m.pastGmv)}` : " · ยังไม่มี GMV"}` : "ยังไม่เคยไลฟ์"}
                  </span>
                </div>
                <ul className="mt-1 flex flex-wrap gap-1.5">
                  {/* คิวถัดไปไม่เกิน 4 คิว (กำลังไลฟ์ / ใกล้สุดก่อน) ที่เหลือบอกจำนวน */}
                  {m.lives.slice(0, 4).map((s) => (
                    <li
                      key={s.id}
                      className={cn("rounded-lg border px-2 py-1 text-xs tabular-nums", s.status === "live" ? "border-success bg-success/10 font-semibold text-success" : "bg-card")}
                    >
                      {s.status === "live" ? "กำลังไลฟ์ · " : `${s.date === data.today ? "วันนี้" : dayText(s.date)} `}
                      {s.start}–{s.end} {s.platform}
                      <span className={cn("ml-1", s.nth === 1 ? "font-semibold text-warning-foreground" : "text-muted-foreground")}>
                        {s.nth === 1 ? "· ไลฟ์ครั้งแรก" : `· ครั้งที่ ${s.nth}`}
                      </span>
                    </li>
                  ))}
                  {m.lives.length > 4 ? (
                    <li className="px-1 py-1 text-xs text-muted-foreground">+ อีก {m.lives.length - 4} คิว (ถึง {dayText(m.lives[m.lives.length - 1].date)})</li>
                  ) : null}
                </ul>
              </li>
            ))}
          </ul>
          {waiting.length ? (
            <div className="mt-2 rounded-lg bg-muted/50 px-3 py-2 text-sm">
              <span className="font-semibold">รอคิวแรก {waiting.length} คน</span>
              <span className="text-xs text-muted-foreground"> · ยังไม่เคยมีคิว ได้คิว TikTok เมื่อไรจะขึ้นในการ์ดนี้เอง</span>
              <ul className="mt-1.5 flex flex-wrap gap-1.5">
                {waiting.map((m) => (
                  <li key={m.name} className="rounded-lg border bg-card px-2 py-1 text-xs">
                    <span className="font-medium">{m.name}</span>
                    {m.added ? <span className="text-muted-foreground"> · เพิ่ม {fmtDayMonth.format(parseKey(m.added))}</span> : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <p className="mt-2 text-xs text-muted-foreground">
            เฉพาะคิว TikTok · Mc ใหม่ = เริ่มไลฟ์ TikTok ตั้งแต่ต้นเดือนที่แล้ว / ยังไม่เคยไลฟ์ · ไม่รวมคนที่กด &quot;ให้ผ่าน&quot; เทรนนิ่งไว้
          </p>
        </Section>
      ) : null}

      {/* Mc / Admin ประจำ: ชั่วโมง / วันหยุดตามเกณฑ์ (โหลดแยก) */}
      {scope.mc || scope.admin ? <WorkSection attempt={attempt} /> : null}

      {scope.mc ? (
        <Section id="home-nomc" title="ต้องหา Mc · 7 วันข้างหน้า" icon={<UserXIcon />} count={data.noMc.length} action={<GoButton onClick={() => go("owner", "slots")}>จัดการ slot</GoButton>}>
          <ByDate items={data.noMc} empty="ทุก slot ใน 7 วันข้างหน้ามี Mc แล้ว" render={(s) => <SlotLine s={s} who={s.admin ? `Admin ${s.admin}` : null} />} />
        </Section>
      ) : null}

      {scope.admin ? (
        <Section id="home-noadmin" title="ต้องหา Admin · 7 วันข้างหน้า" icon={<UserXIcon />} count={data.noAdmin.length} action={<GoButton onClick={() => go("owner", "slots")}>จัดการ slot</GoButton>}>
          <ByDate items={data.noAdmin} empty="ทุก slot ใน 7 วันข้างหน้ามี Admin แล้ว" render={(s) => <SlotLine s={s} who={s.mc} />} />
        </Section>
      ) : null}

      {scope.mc || scope.proofs ? (
        <Section id="home-pending" title="งานค้าง · 7 วันล่าสุด" icon={<AlertTriangleIcon />} count={data.missingProof.length + data.missingGmv.length} action={<GoButton onClick={() => go("proof")}>หน้าหลักฐานไลฟ์</GoButton>}>
          <Groups>
            <Group title="หลักฐานไลฟ์ยังไม่แนบ" count={data.missingProof.length}>
              <ByDate items={data.missingProof} empty="แนบหลักฐานครบแล้ว" render={(s) => <SlotLine s={s} who={<>{s.mc} · Admin {s.admin ?? "–"}</>} />} />
            </Group>
            {scope.mc ? (
              // คิว TikTok ไม่ต้องกรอก: อัปโหลดไฟล์เจาะไลฟ์ไฟล์เดียว ยอดขึ้นทุกคิวของไลฟ์นั้น
              <Group
                title="GMV ยังไม่มี" count={data.missingGmv.length}
                note={data.missingGmv.length ? "TikTok ไม่ต้องกรอก → อัปโหลดไฟล์เจาะไลฟ์ของวันนั้น ยอดขึ้นเองทุกคิว · Facebook Live กรอกที่หน้าหลักฐานไลฟ์" : undefined}
                action={data.missingGmv.length && onTrend ? <GoButton onClick={onTrend}>อัปโหลดไฟล์เจาะไลฟ์</GoButton> : undefined}
              >
                <ByDate items={data.missingGmv} empty="GMV ครบทุกคิวแล้ว" render={(s) => <SlotLine s={s} who={s.mc} />} />
              </Group>
            ) : null}
          </Groups>
        </Section>
      ) : null}

      {tawi ? (
        <Section
          id="home-tawi" title="ใบ 50 ทวิ" icon={<FileTextIcon />} count={tawiCount}
          action={<GoButton onClick={() => go("owner", "summary")}>แผงใบ 50 ทวิ</GoButton>}
        >
          {tawiCount ? (
            <Groups>
              {tawi.missingMonth ? (
                <Group
                  title={`ยังไม่มีใบ 50 ทวิ ${tawiMonthLabel(tawi.missingMonth)}`}
                  note="Mc / Admin ยังไม่เห็นใบของเดือนนี้ → ให้ทีมบัญชีสร้างโฟลเดอร์รายเดือน (เช่น 09Sep) ในโฟลเดอร์หลัก แล้วกดตรวจไฟล์ใน Drive"
                />
              ) : null}
              {tawi.unmatched.length ? (
                <IssueGroup
                  chips title="ชื่อในใบที่ยังไม่มีเจ้าของ"
                  note={<>เจ้าตัวยังไม่เห็นใบของตัวเอง → จับคู่ชื่อในแผงใบ 50 ทวิ · ชื่อในไฟล์สะกดผิด = แก้ชื่อไฟล์ใน Drive ก่อน · คนนอกทีม กด &quot;ไม่ใช่คนในทีม&quot;</>}
                  items={tawi.unmatched.map((u) => <>{u.name} <Dim>· {monthsText(u.months)}</Dim></>)}
                />
              ) : null}
              {tawi.noEmail.length ? (
                <IssueGroup
                  chips title="มีใบแล้วแต่ยังไม่มีอีเมล" note="เข้าเว็บมาดาวน์โหลดไม่ได้ → ใส่อีเมลที่หน้าพนักงาน"
                  action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
                  items={tawi.noEmail.map((p) => <>{p.label} <Dim>· {p.months.length} ใบ · ล่าสุด {tawiMonthLabel(p.months[p.months.length - 1])}</Dim></>)}
                />
              ) : null}
            </Groups>
          ) : <Empty>ใบ 50 ทวิจับคู่ครบ และทุกคนมีอีเมลแล้ว</Empty>}
        </Section>
      ) : null}

      {receipts ? (
        <Section
          id="home-receipts" title="เอกสารรับเงินยังไม่ครบ" icon={<ReceiptTextIcon />} count={receipts.people.length}
          action={<GoButton onClick={() => go("owner", "summary")}>แผงเอกสารรับเงิน</GoButton>}
        >
          {receipts.people.length ? (
            <>
              <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
                มีใบ 50 ทวิแล้ว (ตั้งแต่ {tawiMonthLabel(receipts.requiredFrom)}) แต่ยังไม่ส่งเอกสารรับเงิน หรือส่งแล้วไม่ผ่าน → ดาวน์โหลดใบ 50 ทวิเดือนนั้นไม่ได้จนกว่าจะส่ง ·
                ระบบเตือนเจ้าตัวทุก 3 วัน
                {receipts.people.some((p) => !p.hasEmail) ? " · คนที่ไม่มีอีเมลเข้าเว็บมาส่งเองไม่ได้ (ใส่อีเมลที่หน้าพนักงาน หรือให้ทีมบัญชีอัปไฟล์ลง Drive)" : ""}
              </p>
              <ItemList
                chips
                items={receipts.people.map((p) => (
                  <>
                    {p.label}{p.shopee ? " (Shopee)" : ""} <Dim>· {monthsText(p.months)}</Dim>
                    {p.rejected.length ? <span className="font-semibold text-destructive"> · ไม่ผ่าน ส่งใหม่</span> : null}
                    {!p.hasEmail ? <span className="font-semibold text-warning-foreground"> · ไม่มีอีเมล</span> : null}
                  </>
                ))}
              />
            </>
          ) : <Empty>ทุกคนส่งเอกสารรับเงินครบแล้ว</Empty>}
        </Section>
      ) : null}

      {scope.mc ? (
        <Section id="home-campaign" title="แคมเปญ · 30 วันข้างหน้า" icon={<CalendarClockIcon />} action={<GoButton onClick={() => go("owner", "performance")}>ผลงาน Mc</GoButton>}>
          {data.campaigns.length ? (
            // แถวละแคมเปญ (เดิมการ์ดย่อยในการ์ด): ชื่อ + ช่วงวัน | สถานะ Mc | เริ่มเมื่อไร
            <ul className="divide-y text-sm">
              {data.campaigns.map((c) => (
                <li key={c.key} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 py-2 first:pt-0">
                  <span className="min-w-0 flex-1">
                    <b className="font-semibold">{c.label}</b>
                    <span className="block text-xs text-muted-foreground">{windowText(c.start, c.end)} · {c.slots} slot</span>
                  </span>
                  {c.noMc ? <span className="text-xs font-semibold text-warning-foreground">ยังไม่มี Mc {c.noMc} slot</span>
                    : <span className="flex items-center gap-1 text-xs text-success"><CheckIcon className="size-3.5" />Mc ครบ</span>}
                  <span className={cn(
                    "w-24 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold",
                    c.status === "live" ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
                  )}>
                    {c.status === "live" ? "กำลังดำเนินอยู่" : c.daysUntil === 0 ? "เริ่มวันนี้" : `อีก ${c.daysUntil} วัน`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <Empty>ไม่มีแคมเปญใน 30 วันข้างหน้า (ตั้งชื่อ Campaign ใน slot ที่หน้า Plan Slot Live)</Empty>}
        </Section>
      ) : null}

      {/* ข้อมูลที่ควรแก้: ทุกกลุ่มหน้าตาเดียวกัน (หัวข้อ + จำนวน + ปุ่มไปหน้าที่แก้ / วิธีแก้สั้น ๆ / รายการ) */}
      <Section id="home-issues" title="ข้อมูลที่ควรแก้" icon={<AlertTriangleIcon />} count={issueCount}>
        {issueCount ? (
          <Groups>
            {h?.sheetStuck?.length ? (
              <IssueGroup
                title="slot ที่ยังไม่ลงชีต"
                note={h.sheetStuck.some((x) => x.filtered)
                  ? "แท็บในชีตเปิดตัวกรอง (filter) อยู่ ระบบแทรกแถวไม่ได้ → ปิดตัวกรองแล้วระบบจะเขียนให้เองภายใน 15 นาที"
                  : "ระบบเขียนลงชีตไม่สำเร็จ (ลองใหม่อัตโนมัติ) → ถ้ายังค้างอยู่ แจ้งผู้ดูแลระบบ"}
                items={h.sheetStuck.map((x) => (
                  <><When date={x.date} time={x.time} /> {x.platform} <Dim>· {x.role === "mc" ? "แท็บ Deal Mc" : "แท็บ Admin เสริม"}{x.filtered ? " · เปิดตัวกรองอยู่" : x.error ? ` · ${x.error}` : ""}</Dim></>
                ))}
              />
            ) : null}
            {h?.overlap.length ? (
              <IssueGroup
                title="คนละคนอยู่ slot เดียวกัน" note="ชั่วโมงและค่าจ้างนับทั้งคู่ → เช็กว่าใครไลฟ์จริง แล้วลบอีกแถวในชีต"
                items={h.overlap.map((x) => <><When date={x.date} time={x.time} /> {x.platform} <Dim>· {x.names.join(" + ")}</Dim></>)}
                action={<GoButton onClick={() => go("owner", "slots")}>ตาราง slot</GoButton>}
              />
            ) : null}
            {h?.selfOverlap?.length ? (
              <IssueGroup
                title="คนเดียวกันอยู่หลาย slot เวลาทับกัน" note="ไลฟ์พร้อมกันไม่ได้ แต่ชั่วโมงและค่าจ้างนับทุก slot → เปลี่ยนคนใน slot ที่ไม่ได้ไลฟ์จริง"
                items={h.selfOverlap.map((x) => <><When date={x.date} /> {x.name} <Dim>· {x.slots.join(" + ")}</Dim></>)}
                action={<GoButton onClick={() => go("owner", "slots")}>ตาราง slot</GoButton>}
              />
            ) : null}
            {h?.badCheckIn?.length ? (
              <IssueGroup
                title="หมายเหตุเวลาเข้างานใช้ไม่ได้" note={<>ระบบยังจ่ายเต็ม slot → แก้หมายเหตุในชีตเป็นแบบ &quot;เข้า 10:00&quot; และเวลาต้องอยู่ในช่วง slot</>}
                items={h.badCheckIn.map((x) => <><When date={x.date} time={x.time} /> {x.platform} · {x.name} <Dim>· &quot;{x.text}&quot; {x.reason}</Dim></>)}
                action={<GoButton onClick={() => go("owner", "summary")}>สรุปรายเดือน</GoButton>}
              />
            ) : null}
            {h?.notFirm.length ? (
              <IssueGroup
                title="ไลฟ์ไปแล้ว แต่สถานะยัง &quot;ไม่เฟิร์ม&quot;" note={<>ระบบนับชั่วโมงและค่าจ้างให้แล้ว → ไลฟ์จริงเปลี่ยนเป็น &quot;เรียบร้อย&quot; · ไม่ได้ไลฟ์เปลี่ยนเป็น &quot;แคน&quot;</>}
                items={h.notFirm.map((x) => <><When date={x.date} time={x.time} /> {x.platform} <Dim>· {x.name}</Dim></>)}
                action={<GoButton onClick={() => go("owner", "slots")}>ตาราง slot</GoButton>}
              />
            ) : null}
            {h?.noRate.length ? (
              <IssueGroup
                chips title="มีคิวเดือนนี้แต่ไม่ได้ตั้งค่าจ้าง" note={<>ยอดเงินในสรุปรายเดือนเป็น 0 → ตั้งค่าจ้าง หรือติ๊ก &quot;พนักงานประจำ&quot; ถ้าได้เงินเดือน</>}
                items={h.noRate.map((x) => <>{x.name} <Dim>· {x.slots} คิว</Dim></>)}
                action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
              />
            ) : null}
            {h?.dupRows.length ? (
              <IssueGroup
                title="slot ข้างหน้ามีแถวซ้ำในชีต" note={<>ช่องและเวลาเดียวกันมีหลายแถว → หน้าแรกจะนับแถวว่างเป็น &quot;ยังไม่มีคน&quot; หรือนับชั่วโมงซ้ำ</>}
                items={h.dupRows.map((x) => <><When date={x.date} time={x.time} /> {x.platform} <Dim>· {x.role === "mc" ? "แท็บ Deal Mc" : "แท็บ Admin เสริม"} {x.rows} แถว ({x.note})</Dim></>)}
                action={<GoButton onClick={() => go("owner", "slots")}>ตาราง slot</GoButton>}
              />
            ) : null}
            {h?.noPair.length ? (
              <IssueGroup
                title="slot ข้างหน้ามีแถวแค่ฝั่งเดียว" note="แท็บ Deal Mc กับ Admin เสริมไม่ตรงกัน → เพิ่มแถวที่ขาด หรือลบแถวที่ไม่ใช้"
                items={h.noPair.map((x) => <><When date={x.date} time={x.time} /> {x.platform} <Dim>· ไม่มีแถว{x.missing === "mc" ? "ในแท็บ Deal Mc" : "ในแท็บ Admin เสริม"}</Dim></>)}
                action={<GoButton onClick={() => go("owner", "slots")}>ตาราง slot</GoButton>}
              />
            ) : null}
            {h?.calendar.length ? (
              <IssueGroup
                chips title="คิวข้างหน้ายังไม่ขึ้นปฏิทิน" note="ส่วนใหญ่ยังไม่ได้แชร์ปฏิทินให้บัญชีระบบ → ส่งวิธีแชร์ได้จากหน้าพนักงาน"
                items={h.calendar.map((x) => <>{x.name} <Dim>· {x.count} คิว</Dim></>)}
                action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
              />
            ) : null}
            {h?.noPhone.length ? (
              <IssueGroup
                chips title="มีคิวข้างหน้าแต่ไม่มีเบอร์โทร" note="คู่ไลฟ์ติดต่อไม่ได้ (เบอร์ขึ้นในปฏิทินของคู่ไลฟ์) → ใส่เบอร์ที่หน้าพนักงาน"
                items={h.noPhone.map((x) => <>{x.name} <Dim>· {x.upcoming} คิว</Dim></>)}
                action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
              />
            ) : null}
            {gmvOver.length ? (
              <IssueGroup
                title="GMV ที่กรอกรวมเกินยอดไลฟ์จริง"
                note="น่าจะกรอกยอดสะสมจากแดชบอร์ดโดยไม่ได้หัก slot ก่อนหน้า (ยอด / อันดับ Mc จะสูงเกินจริง) → แก้ GMV ที่หน้าหลักฐานไลฟ์"
                items={gmvOver.map((g) => <><When date={g.date} time={`${g.from}–${g.to}`} /> {g.platform} <Dim>· กรอกรวม {baht(g.entered)} แต่ไฟล์ Export {baht(g.actual)}</Dim></>)}
                action={<GoButton onClick={() => go("proof")}>หลักฐานไลฟ์</GoButton>}
              />
            ) : null}
            {gmvOdd.length ? (
              <IssueGroup
                title="GMV ราย slot ผิดปกติ"
                note="ต่างจากยอดประมาณจากไฟล์ Export มาก (พิมพ์เลขเกิน / ไม่ใช่ GMV / ยอดสะสม) → แก้ GMV ที่หน้าหลักฐานไลฟ์"
                items={gmvOdd.map((g) => (
                  <><When date={g.date} time={g.time} /> {g.platform} · {g.mc} <Dim>· กรอก {baht(g.gmv)} · ประมาณ {baht(g.est)} ({g.high ? "สูงกว่า" : "ต่ำกว่า"} {g.high ? (g.gmv / g.est).toFixed(1) : (g.est / Math.max(1, g.gmv)).toFixed(1)} เท่า)</Dim></>
                ))}
                action={<GoButton onClick={() => go("proof")}>หลักฐานไลฟ์</GoButton>}
              />
            ) : null}
            {data.issues.noEmail.length ? (
              <IssueGroup
                chips title="มีคิวข้างหน้าแต่ยังไม่มีอีเมล"
                note={<>login ไม่ได้ และคิวไม่ลงปฏิทิน → ใส่อีเมลที่หน้าพนักงาน{data.issues.noEmailTotal > data.issues.noEmail.length ? ` (ทั้งหมด ${data.issues.noEmailTotal} คนที่ไม่มีอีเมล — ที่ไม่มีคิวข้างหน้าไม่ได้แสดง)` : ""}</>}
                items={data.issues.noEmail.map((p) => <>{p.role === "admin" ? `Admin ${p.name}` : p.name} <Dim>· {p.upcoming} คิว</Dim></>)}
                action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
              />
            ) : null}
            {data.issues.samePhone.length ? (
              <IssueGroup
                title="เบอร์เดียวกันหลายรายชื่อ" note="อาจลงชื่อซ้ำ ยอดและชั่วโมงจะแยกกัน → รวมเป็นรายชื่อเดียวที่หน้าพนักงาน"
                items={data.issues.samePhone.map((g) => <>{g.names.join(" · ")} <Dim>({g.phone})</Dim></>)}
                action={<GoButton onClick={() => go("owner", "staff")}>หน้าพนักงาน</GoButton>}
              />
            ) : null}
          </Groups>
        ) : <Empty>ไม่มีข้อมูลที่ต้องแก้</Empty>}
      </Section>

      {data.canBackup ? <BackupSection /> : null}

      <AdminLateDialog
        target={lateTarget} onClose={() => setLateTarget(null)}
        onSaved={(late) => {
          const id = lateTarget?.slotId;
          setData((d) => d && { ...d, live: d.live.map((x) => (x.adminSlot?.id === id ? { ...x, adminSlot: { ...x.adminSlot!, late } } : x)) });
        }}
      />
    </div>
    </MotionProvider>
  );
}

/** เกณฑ์ทำงานพนักงานประจำ: ป้ายตัวเลข = เรื่องที่ยังไม่ผ่านไป (src/components/WorkRules.tsx) */
function WorkSection({ attempt }: { attempt: number }) {
  const [count, setCount] = useState<number | null>(null);
  return (
    <Section id="home-work" title="เกณฑ์ทำงานพนักงานประจำ" icon={<ClockAlertIcon />} count={count ?? undefined}>
      <WorkRulesBody attempt={attempt} onCount={setCount} />
    </Section>
  );
}

// ---------- ภาพรวมเดือนนี้ (แดชบอร์ด) ----------

const CUR = "var(--viz-cur)", PREV = "var(--viz-prev)";
const shortMonthOf = (key: string) => fmtMonthShort.format(parseKey(`${key}-01`));
const baht = (n: number) => `฿${money(n)}`;
/** "1–2 พ.ย." / "1 พ.ย." */
const rangeText = (upTo: string) => {
  const day = Number(upTo.slice(8)), month = shortMonthOf(upTo.slice(0, 7));
  return day === 1 ? `1 ${month}` : `1–${day} ${month}`;
};
/** วันเดียวกันของเดือนก่อน (เดือนก่อนสั้นกว่า = วันสุดท้าย) */
function sameDayPrev(date: string, prevMonth: string) {
  const [y, m] = prevMonth.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${prevMonth}-${String(Math.min(Number(date.slice(8)), last)).padStart(2, "0")}`;
}

/**
 * ภาพรวมเดือนนี้ (โหลดแยกจากงานค้าง ไม่ให้หน้าแรกช้า): ตัวเลขหลักเทียบเดือนก่อนช่วงวันเดียวกัน · ชั่วโมงรายวัน · TikTok / Shopee · Mc ที่ไลฟ์มากที่สุด
 *   attempt = กดรีเฟรชหน้าแรก (โหลดใหม่ ตัวเลขเดิมค้างไว้จนข้อมูลใหม่มา) · ไม่มีสิทธิ์ฝั่ง Mc = ไม่แสดง
 */
function MonthDashboard({ go, attempt }: { go: Go; attempt: number }) {
  const [state, setState] = useState<{ data: DashboardData | null } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ dashboard: DashboardData | null }>("/api/owner/dashboard")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setState({ data: res.dashboard }); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [attempt, retry]);

  if (state && !state.data) return null;
  const d = state?.data;
  return (
    <Section
      id="home-month" title={d ? `ภาพรวมเดือน${monthLabel(d.month)}` : "ภาพรวมเดือนนี้"} icon={<ChartColumnIcon />}
      action={<GoButton onClick={() => go("owner", "summary")}>สรุปรายเดือน</GoButton>}
    >
      {d ? <DashboardBody d={d} go={go} /> : error ? (
        <p className="py-2 text-sm text-destructive">
          โหลดภาพรวมไม่สำเร็จ: {error}{" "}
          <button type="button" onClick={() => setRetry((n) => n + 1)} className="cursor-pointer font-semibold text-primary underline">ลองใหม่</button>
        </p>
      ) : <DashboardSkeleton />}
    </Section>
  );
}

/** ระหว่างโหลด: โครงเดียวกับตอนมีข้อมูล (ไม่กระโดดตอนข้อมูลมา) */
function DashboardSkeleton() {
  return (
    <div aria-busy className="mt-1">
      <div className="h-4 w-56 rounded bg-muted" />
      <div className="mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-lg border bg-border sm:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-card px-3 py-2.5">
            <div className="h-3 w-16 rounded bg-muted" /><div className="mt-2 h-6 w-20 rounded bg-muted" /><div className="mt-1.5 h-3 w-24 rounded bg-muted" />
          </div>
        ))}
      </div>
      <div className="mt-4 h-[226px] rounded-lg bg-muted/60" />
    </div>
  );
}

function DashboardBody({ d, go }: { d: DashboardData; go: Go }) {
  const vs = `เทียบ ${rangeText(d.prevUpTo)}`;
  // GMV: เดือนก่อนนับถึงเวลาเดียวกับไลฟ์ล่าสุดในไฟล์ (หน้าสถิติไลฟ์นับทั้งวัน ตัวเลข % จึงต่างกันได้ — บอกเวลาไว้)
  const gmvVs = d.gmv?.upTo ? `เทียบ ${rangeText(sameDayPrev(d.gmv.upTo, d.prevMonth))} ถึง ${d.gmv.time} น.` : "";
  const todayIndex = d.daily.findIndex((x) => x.date === d.upTo);
  // GMV นำ (ตัวเลขใหญ่สุด) · ไม่มีไฟล์ Export ของเดือนนี้ = ชั่วโมงไลฟ์นำแทน
  const kpis: {
    label: string; value: number | null; format: (n: number) => string; unit?: string;
    change: KpiChange | null; note?: string; roll?: boolean;
  }[] = [
    ...(d.gmv ? [{
      label: "GMV (ไฟล์ Export)", value: d.gmv.cur, format: baht, roll: true,
      note: d.gmv.upTo ? `${d.gmv.upTo < d.upTo ? `ข้อมูลถึง ${fmtDayMonth.format(parseKey(d.gmv.upTo))} · ` : ""}${gmvVs}` : "ยังไม่มีไฟล์ของเดือนนี้",
      change: d.gmv.cur === null ? null : { cur: d.gmv.cur, prev: d.gmv.prev },
    }] : []),
    { label: "ชั่วโมงไลฟ์", value: d.hours.cur, format: (n) => num(Math.round(n * 100) / 100), unit: "ชม.", change: { cur: d.hours.cur, prev: d.hours.prev } },
    { label: "คิวที่ไลฟ์", value: d.slots.cur, format: (n) => Math.round(n).toLocaleString("th-TH"), unit: "คิว", change: { cur: d.slots.cur, prev: d.slots.prev } },
    ...(d.pay ? [{
      label: d.pay.sides.length === 2 ? "ค่าจ้างสะสม Mc + Admin" : d.pay.sides[0] === "admin" ? "ค่าจ้างสะสม Admin" : "ค่าจ้างสะสม Mc",
      value: d.pay.cur, format: baht, change: { cur: d.pay.cur, prev: d.pay.prev, neutral: true },
    }] : []),
  ];
  const prevShort = rangeText(d.prevUpTo);
  const planned = d.daily.some((x) => x.planned && x.hours > 0);
  const curName = shortMonthOf(d.month), prevName = shortMonthOf(d.prevMonth);

  return (
    <div>
      {/* ตัวเลขหลักในกล่องเดียว (เดิมการ์ดแยกใบ + ไอคอน + แท่งเล็ก) · หัวกล่องบอกช่วงที่นับ / เทียบกับอะไรครั้งเดียว */}
      <StatStrip
        className="mt-1"
        head={<>{rangeText(d.upTo)} ถึงตอนนี้ · % {vs} ถึงเวลาเดียวกัน</>}
        aside={<>นับคิวที่ถึงเวลาเริ่มไลฟ์แล้ว{d.mcCount ? ` · Mc ${d.mcCount} คน` : ""}</>}
        cells={kpis.map((k) => ({
          key: k.label, label: k.label,
          value: <StatNumber value={k.value} format={k.format} unit={k.unit} roll={k.roll} empty="—" />,
          sub: <>
            {k.change ? <ChangeText {...k.change} suffix={changeOf(k.change.cur, k.change.prev) === null ? prevShort : undefined} /> : null}
            {k.note ? <span className="block">{k.note}</span> : null}
          </>,
        }))}
      />

      <Reveal index={1} className="mt-4">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <h3 className="text-sm font-semibold">ชั่วโมงไลฟ์รายวัน</h3>
          <Legend series={[
            { name: `${curName} ไลฟ์แล้ว`, color: CUR },
            ...(planned ? [{ name: "จองไว้", color: fadedColor(CUR) }] : []),
            { name: `${prevName} วันที่เดียวกัน`, color: PREV },
          ]} />
        </div>
        <BarChart
          label={`ชั่วโมงไลฟ์รายวัน ${curName} เทียบ ${prevName}`}
          categories={d.daily.map((x) => String(Number(x.date.slice(8))))}
          tooltipTitles={d.daily.map((x) => `${dayText(x.date)}${x.planned ? " · จองไว้" : ""}`)}
          series={[
            { name: curName, color: CUR, values: d.daily.map((x) => x.hours), faded: d.daily.map((x) => x.planned) },
            { name: prevName, color: PREV, values: d.daily.map((x) => x.prev) },
          ]}
          format={(v) => (v === null ? "—" : `${num(v)} ชม.`)} formatAxis={(v) => String(v)}
          highlight={todayIndex >= 0 ? todayIndex : undefined} height={200}
        />
      </Reveal>

      <div className="mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2">
        <Reveal index={2}><PlatformSplit platforms={d.platforms} /></Reveal>
        <Reveal index={3}>
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Mc ที่ไลฟ์มากที่สุด</h3>
            <GoButton onClick={() => go("owner", "performance")}>ผลงาน Mc</GoButton>
          </div>
          {d.topMc.length ? (
            <ol className="divide-y">
              {d.topMc.map((m, i) => (
                <li key={m.name} className="flex items-start gap-2.5 py-2">
                  <span className="w-3 pt-px text-sm text-muted-foreground tabular-nums">{i + 1}</span>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold">{m.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {m.slots} คิว{m.gmv !== null ? ` · GMV ${baht(m.gmv)}` : ""}
                      {m.proofNeed ? <> · <span className={cn(m.proofDone < m.proofNeed && "font-semibold text-warning-foreground")}>หลักฐาน {m.proofDone}/{m.proofNeed}</span></> : null}
                    </div>
                  </div>
                  <span className="text-sm font-semibold tabular-nums">{num(m.hours)}<span className="ml-1 text-xs font-normal text-muted-foreground">ชม.</span></span>
                </li>
              ))}
            </ol>
          ) : <p className="py-2 text-sm text-muted-foreground">ยังไม่มีคิวที่ไลฟ์แล้วในเดือนนี้</p>}
        </Reveal>
      </div>
    </div>
  );
}

/** TikTok กับ Shopee: แถบสัดส่วนต่อเรื่อง (คิว / ชั่วโมง / Mc / ค่าจ้าง / GMV) ยาวตามสัดส่วนจริง */
function PlatformSplit({ platforms }: { platforms: DashboardData["platforms"] }) {
  const [tt, sp] = [platforms.find((p) => p.key === "tiktok")!, platforms.find((p) => p.key === "shopee")!];
  type Row = [string, number, number, (n: number) => string];
  const count = (n: number) => n.toLocaleString("th-TH");
  const rows: Row[] = [
    ["คิว", tt.slots, sp.slots, count],
    ["ชั่วโมง", tt.hours, sp.hours, (n) => `${num(n)} ชม.`],
    ["Mc ที่ไลฟ์", tt.mc, sp.mc, (n) => `${count(n)} คน`],
    ...(tt.pay !== null && sp.pay !== null ? [["ค่าจ้าง", tt.pay, sp.pay, baht] as Row] : []),
    ...(tt.gmv !== null && sp.gmv !== null ? [["GMV (ไฟล์ Export)", tt.gmv, sp.gmv, baht] as Row] : []),
  ];
  // สีแพลตฟอร์ม: TikTok ดำ / Shopee ส้ม (src/lib/platform-colors.ts)
  const TIKTOK = PLATFORM_VAR.TikTok, SHOPEE = PLATFORM_VAR.Shopee;
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">TikTok กับ Shopee</h3>
        <Legend series={[{ name: "TikTok", color: TIKTOK }, { name: "Shopee", color: SHOPEE }]} />
      </div>
      <div className="mt-1 space-y-3">
        {rows.map(([label, a, b, fmt]) => (
          <div key={label}>
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted-foreground">{label}</span>
              <span className="tabular-nums">
                <b className="font-semibold">{fmt(a)}</b>
                <span className="text-muted-foreground"> · </span>
                <b className="font-semibold">{fmt(b)}</b>
              </span>
            </div>
            <div className="mt-1 flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted" role="img" aria-label={`${label} TikTok ${fmt(a)} Shopee ${fmt(b)}`}>
              {a > 0 ? <div className="bar-fill h-full" style={{ flex: `${a} 1 0`, background: TIKTOK }} /> : null}
              {b > 0 ? <div className="bar-fill h-full" style={{ flex: `${b} 1 0`, background: SHOPEE }} /> : null}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

type BackupFile = { name: string; at: string; sizeKB: number; url: string | null };
const fmtBackupAt = new Intl.DateTimeFormat("th-TH", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });

/** สำรองข้อมูลลง Google Drive: ไฟล์ล่าสุด + ปุ่มสำรองตอนนี้ (อัตโนมัติทุกวันตี 4) */
function BackupSection() {
  const toast = useToast();
  const [state, setState] = useState<{ folderUrl: string; files: BackupFile[] } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ folderUrl: string; files: BackupFile[] }>("/api/owner/backup")
      .then((res) => {
        if (!alive) return;
        if (res.ok) setState({ folderUrl: res.folderUrl, files: res.files });
        else setError(res.message ?? "โหลดไม่สำเร็จ");
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [tick]);

  async function runNow() {
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/owner/backup", {});
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      setTick((n) => n + 1);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  const last = state?.files[0];
  return (
    <Section id="home-backup" title="สำรองข้อมูล" icon={<DatabaseBackupIcon />} action={state ? <GoButton onClick={() => window.open(state.folderUrl, "_blank", "noopener")}>เปิดโฟลเดอร์ใน Drive</GoButton> : undefined}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="min-w-0 flex-1 leading-snug">
          {error ? <span className="text-destructive">{error}</span>
            : !state ? <span className="text-muted-foreground">กำลังโหลด...</span>
              : last ? <>ล่าสุด <b>{fmtBackupAt.format(new Date(last.at))}</b> <span className="text-muted-foreground">({last.sizeKB.toLocaleString("th-TH")} KB)</span></>
                : <span className="text-warning-foreground">ยังไม่เคยสำรอง</span>}
          <span className="block text-xs text-muted-foreground">สำรองอัตโนมัติทุกวันตี 4 ลง Google Drive ของบัญชีระบบ เก็บ 14 วันล่าสุด + สัปดาห์ละไฟล์ย้อนหลัง 12 สัปดาห์ (ข้อมูลทุกตาราง + รูปบิลใบเบิก)</span>
        </span>
        <Button variant="outline" size="sm" disabled={busy} onClick={runNow}>
          <RefreshCwIcon className={cn(busy && "animate-spin")} />{busy ? "กำลังสำรอง..." : "สำรองตอนนี้"}
        </Button>
      </div>
    </Section>
  );
}

function Section({ id, title, icon, count, action, children }: { id: string; title: string; icon: ReactNode; count?: number; action?: ReactNode; children: ReactNode }) {
  return (
    <section id={id} className="mt-5 scroll-mt-4 rounded-xl border bg-card p-3">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 text-base font-bold [&_svg]:size-4 [&_svg]:text-primary">
          {icon}{title}
          {count ? <span className="rounded-full bg-warning px-2 text-xs font-semibold text-warning-foreground">{count}</span> : null}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/**
 * กลุ่มย่อยในการ์ด (ผู้ใช้ขอ 2026-12-08 ให้อ่านง่าย คลีนขึ้น): บรรทัดแรก = หัวข้อ + จำนวน + ปุ่มไปหน้าที่แก้
 *   บรรทัดที่สอง = วิธีแก้สั้น ๆ (สีจาง) แล้วตามด้วยรายการ · หลายกลุ่มในการ์ดเดียวคั่นด้วยเส้น (<Groups>)
 */
function Group({ title, count, note, action, children }: { title: string; count?: number; note?: ReactNode; action?: ReactNode; children?: ReactNode }) {
  return (
    <div className="py-3 first:pt-1 last:pb-0">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex min-w-0 items-center gap-1.5 text-sm font-semibold">
          <span className="min-w-0">{title}</span>
          {count ? <span className="shrink-0 rounded-full bg-muted px-1.5 text-xs font-semibold text-muted-foreground tabular-nums">{count}</span> : null}
        </h3>
        {action ? <span className="shrink-0">{action}</span> : null}
      </div>
      {note ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{note}</p> : null}
      {children ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}

/** หลายกลุ่มในการ์ดเดียว: คั่นด้วยเส้นบาง */
function Groups({ children }: { children: ReactNode }) {
  return <div className="divide-y">{children}</div>;
}

/** กลุ่มเรื่องที่ต้องแก้ 1 แบบ: หัวข้อ + วิธีแก้ + รายการ (แสดงไม่เกิน LIST_LIMIT กดดูเพิ่ม) · chips = ป้ายเรียงกัน (รายชื่อ) / ไม่ใช่ = บรรทัดละเรื่อง */
function IssueGroup({ title, note, items, action, chips = false }: {
  title: string; note: ReactNode; items: ReactNode[]; action?: ReactNode; chips?: boolean;
}) {
  return (
    <Group title={title} count={items.length} note={note} action={action}>
      <ItemList items={items} chips={chips} />
    </Group>
  );
}

/** รายการ (ไม่เกิน LIST_LIMIT กดดูเพิ่ม) · ป้ายพื้นเทาอ่อนไม่มีขอบ / บรรทัดละเรื่อง — ไม่ใส่จุดส้มทุกรายการ (หัวการ์ดบอกแล้วว่าต้องจัดการ) */
function ItemList({ items, chips = false }: { items: ReactNode[]; chips?: boolean }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, LIST_LIMIT);
  return (
    <>
      <ul className={chips ? "flex flex-wrap gap-1.5" : "space-y-1"}>
        {shown.map((x, i) => (
          <li key={i} className={chips ? "rounded-md bg-muted px-2 py-1 text-xs leading-snug" : "text-sm leading-snug"}>{x}</li>
        ))}
      </ul>
      {items.length > shown.length ? <MoreButton onClick={() => setAll(true)}>ดูอีก {items.length - shown.length} รายการ</MoreButton> : null}
    </>
  );
}

function MoreButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="mt-1.5 cursor-pointer text-xs font-semibold text-primary hover:underline pointer-coarse:py-2">
      {children}
    </button>
  );
}

/** ข้อความรอง (สีจาง) ต่อท้ายในป้าย / บรรทัด */
function Dim({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}

/** วัน + เวลานำหน้ารายการ (ตัวหนา ไม่ตัดบรรทัด) */
function When({ date, time }: { date: string; time?: string }) {
  return <span className="font-semibold whitespace-nowrap tabular-nums">{dayText(date)}{time ? ` ${time}` : ""}</span>;
}

/** 1 slot ในรายการ: เวลา (ตัวเลขตรงแนว) · ช่อง · คน (สีจาง) */
function SlotLine({ s, who }: { s: HomeSlot; who?: ReactNode }) {
  return (
    <>
      <span className="font-medium tabular-nums">{s.start}–{s.end}</span> {s.platform}
      {who ? <Dim> · {who}</Dim> : null}
    </>
  );
}

function GoButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <Button variant="ghost" size="sm" className="h-7 rounded-full px-2 text-xs text-primary" onClick={onClick}>
      {children}<ChevronRightIcon />
    </Button>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="flex items-center gap-1.5 py-1 text-sm text-success"><CheckCircle2Icon className="size-4" />{children}</p>;
}

/**
 * สถานะมาสายของ Admin ใน "ไลฟ์วันนี้": สายแล้ว = ป้ายส้ม (กดแก้ได้) · ยังไม่ได้ใส่ + คิวเริ่มแล้ว = ปุ่มเล็ก "มาสาย?"
 *   ใส่ได้เฉพาะ Owner ที่จัดการฝั่ง Admin (canEdit) · คนอื่นเห็นป้ายอย่างเดียว
 */
function AdminLate({ late, canEdit, started, onEdit }: { late: number | null; canEdit: boolean; started: boolean; onEdit: () => void }) {
  if (late) {
    const text = <>Admin สาย {late} นาที{lateCut(late) > 0 ? ` −${Math.round(lateCut(late) * 100)}%` : ""}</>;
    return canEdit
      ? <button type="button" onClick={onEdit} className="ml-1.5 cursor-pointer rounded-full bg-warning px-2 text-xs font-semibold text-warning-foreground hover:underline">{text}</button>
      : <span className="ml-1.5 rounded-full bg-warning px-2 text-xs font-semibold text-warning-foreground">{text}</span>;
  }
  return canEdit && started ? (
    <button type="button" onClick={onEdit} className="ml-1.5 cursor-pointer rounded-full border px-2 text-xs text-muted-foreground hover:border-primary hover:text-primary pointer-coarse:py-1">
      Admin มาสาย?
    </button>
  ) : null;
}

function StatusChip({ status }: { status: "done" | "live" | "next" }) {
  return status === "live" ? (
    <span className="flex items-center gap-1 rounded-full bg-primary px-2 py-0.5 text-[11px] font-semibold text-primary-foreground">
      <CircleIcon className="size-2 animate-pulse fill-current" />กำลังไลฟ์
    </span>
  ) : <span className="rounded-full border px-2 py-0.5 text-[11px] text-muted-foreground">{status === "done" ? "จบแล้ว" : "ถัดไป"}</span>;
}

function Check({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span title={`${label}: ${ok ? "เรียบร้อย" : "ยังไม่มี"}`} className={cn("inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] font-semibold", ok ? "bg-success/15 text-success" : "bg-warning text-warning-foreground")}>
      {ok ? <CheckIcon aria-label="มีแล้ว" className="size-3" /> : <XIcon aria-label="ยังไม่มี" className="size-3" />}{label === "GMV" ? "GMV" : "หลักฐาน"}
    </span>
  );
}

/** รายการจัดกลุ่มตามวัน: วันที่ซ้าย (บรรทัดเดียว) รายการขวา คั่นวันด้วยเส้นบาง (แสดงไม่เกิน LIST_LIMIT วัน ที่เหลือกดดูเพิ่ม) */
function ByDate({ items, empty, render }: { items: HomeSlot[]; empty: string; render: (s: HomeSlot) => ReactNode }) {
  const [all, setAll] = useState(false);
  if (!items.length) return <Empty>{empty}</Empty>;
  const days = [...new Set(items.map((s) => s.date))].sort();
  const shown = all ? days : days.slice(0, LIST_LIMIT);
  return (
    <div className="text-sm">
      <ul className="divide-y">
        {shown.map((d) => {
          const list = items.filter((s) => s.date === d).sort((a, b) => a.start.localeCompare(b.start) || a.platform.localeCompare(b.platform));
          return (
            <li key={d} className="flex gap-3 py-1.5 first:pt-0">
              <span className="w-28 shrink-0 font-semibold whitespace-nowrap">{dayText(d)}</span>
              <ul className="min-w-0 flex-1 space-y-0.5">{list.map((s) => <li key={s.id} className="truncate">{render(s)}</li>)}</ul>
            </li>
          );
        })}
      </ul>
      {days.length > shown.length ? <MoreButton onClick={() => setAll(true)}>ดูอีก {days.length - shown.length} วัน</MoreButton> : null}
    </div>
  );
}
