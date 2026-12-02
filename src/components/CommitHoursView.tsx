"use client";

import { useEffect, useState } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  STATUS_TEXT, commitTotal, commitYear, diffText, hoursText, isOpenMonth, monthRanges, type CommitCell, type CommitMonth, type CommitTotal, type CommitYear,
} from "@/lib/commit-hours";
import { fmtMonthShort, monthKey, monthLabel } from "@/lib/format";
import { bkkStamp } from "@/lib/live-export";
import { PLATFORM_SOFT_VAR, PLATFORM_VAR, platformOfLabel } from "@/lib/platform-colors";
import { cn } from "@/lib/utils";
import { ExportMenu, SlidesMenu } from "@/components/ExportMenu";
import { BarChart, Legend, TableView } from "@/components/LiveCharts";
import { IconButton, LoadError, LoadingBlock, Notice, StateBox, api } from "@/components/shared";

/**
 * Analytics > Cost / ROI > "Commit ชั่วโมง" (ผู้ใช้ขอ 2026-12-02)
 *   ชั่วโมงไลฟ์รวมของแต่ละกลุ่ม (แถว Total ในตาราง HR ของแท็บ Sum 2) เทียบ Target (ชั่วโมงที่ commit) รายเดือน + ทั้งปี
 *   เดือนที่ไม่ได้ใส่ Target = เปลี่ยนวิธี commit (เช่น TikTok) ไม่นับในยอดรวม · สูตร: src/lib/commit-hours.ts
 */

const shortMonth = (key: string) => fmtMonthShort.format(new Date(`${key}-01T12:00:00Z`));
const pctText = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const TONE: Record<CommitMonth["status"], string> = {
  met: "text-success", short: "text-destructive", plan: "text-muted-foreground", changed: "text-muted-foreground", awaiting: "text-muted-foreground",
};

/**
 * Commit ชั่วโมงของปี สำหรับใส่สไลด์ (โหลดตอนกดสไลด์)
 *   โหลดไม่ได้ / ยังไม่ตั้งลิงก์ชีต = error (สไลด์ขึ้นหน้าบอกสาเหตุ ไม่หายเงียบ ๆ)
 */
export async function loadCommit(year: string): Promise<{ groups: CommitYear[]; error: string | null }> {
  try {
    const res = await api<{ commit: { cells: CommitCell[]; ready: boolean; error: string | null } }>(`/api/cost?commit=${year}`);
    if (!res.ok) return { groups: [], error: res.message ?? "โหลดข้อมูลไม่สำเร็จ" };
    if (!res.commit.ready) return { groups: [], error: "ยังไม่ได้ตั้งลิงก์ชีตค่าใช้จ่าย (แท็บ Sum 2)" };
    if (res.commit.error) return { groups: [], error: res.commit.error };
    return { groups: commitYear(res.commit.cells, monthKey()), error: null };
  } catch (err) {
    return { groups: [], error: (err as Error).message };
  }
}

export function CommitHoursView() {
  const thisMonth = monthKey();
  const thisYear = thisMonth.slice(0, 4);
  const [year, setYear] = useState(thisYear);
  const [state, setState] = useState<{ year: string; cells?: CommitCell[]; ready?: boolean; error?: string }>({ year: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ commit: { cells: CommitCell[]; ready: boolean; error: string | null } }>(`/api/cost?commit=${year}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (!alive) return;
        if (res.commit.error) setState({ year, error: res.commit.error });
        else setState({ year, cells: res.commit.cells, ready: res.commit.ready });
      })
      .catch((err) => { if (alive) setState({ year, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [year, attempt]);

  const nav = (
    <div className="my-2 flex items-center justify-between gap-3">
      <IconButton label="ปีก่อนหน้า" onClick={() => setYear(String(Number(year) - 1))}><ChevronLeftIcon /></IconButton>
      <span className="font-bold tabular-nums">ปี {year}</span>
      <IconButton label="ปีถัดไป" disabled={year >= thisYear} onClick={() => setYear(String(Number(year) + 1))}><ChevronRightIcon /></IconButton>
    </div>
  );
  const cells = state.year === year ? state.cells : undefined;
  if (!cells) {
    return <>{nav}{state.year === year && state.error ? <LoadError title="โหลด Commit ชั่วโมงไม่สำเร็จ" message={state.error} onRetry={() => setAttempt((n) => n + 1)} /> : <LoadingBlock />}</>;
  }
  if (!state.ready) return <>{nav}<StateBox title="ยังไม่ได้ตั้งลิงก์ชีตค่าใช้จ่าย">Commit ชั่วโมงอ่านจากตาราง HR ในแท็บ Sum 2 ของชีตค่าใช้จ่าย</StateBox></>;
  const groups = commitYear(cells, thisMonth);
  if (!groups.length) return <>{nav}<StateBox title={`ยังไม่มีชั่วโมงของปี ${year}`}>อ่านจากตาราง HR (แถว Total / Target) ในแท็บ Sum 2</StateBox></>;

  // หน้ารายเดือนในสไลด์ = เดือนล่าสุดที่จบแล้ว (เดือนนี้ยังมีแค่ Forecast) · ปีก่อน = ธ.ค.
  const prev = monthKey(-1);
  const slideMonth = year !== thisYear ? `${year}-12` : prev.startsWith(year) ? prev : thisMonth;
  const total = commitTotal(groups);
  return (
    <div className="space-y-3">
      {nav}
      <div className="flex flex-wrap justify-end gap-2">
        <ExportMenu size="sm" label="ส่งออก" build={async () => (await import("@/lib/commit-slides")).commitBook({ year, groups, shortMonth, monthLabel })} />
        <SlidesMenu label="สไลด์" title={`GLORY Commit ชั่วโมง ${year}`} build={async () => (await import("@/lib/commit-slides")).buildCommitDeck({
          year, groups, month: slideMonth, shortMonth, monthLabel, exportedAt: bkkStamp(new Date().toISOString()),
        })} />
      </div>
      <p className="text-xs text-muted-foreground">
        ชั่วโมงไลฟ์รวมของแต่ละกลุ่ม (แถว Total ในตาราง HR ของแท็บ Sum 2) เทียบ Target ที่ commit · ยอดทั้งปีนับเฉพาะเดือนที่จบแล้ว มี Target และกรอก Actual แล้ว
        · เดือนที่ไม่ได้ใส่ Target = เปลี่ยนวิธี commit ไม่นับ
      </p>
      {total ? <TotalSection t={total} /> : null}
      {groups.map((g) => <GroupSection key={g.group} g={g} />)}
    </div>
  );
}

/** การ์ดรวมทุกแพลตฟอร์ม (ผู้ใช้ขอ 2026-12-02): รวมชั่วโมงจริง ÷ รวม Target ของเดือนที่นับของแต่ละกลุ่ม · สูตร: commitTotal */
function TotalSection({ t }: { t: CommitTotal }) {
  const tone = (pct: number | null) => (pct !== null && pct >= 1 ? "text-success" : "text-destructive");
  return (
    <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">รวมทุกแพลตฟอร์ม</h3>
        <span className="text-xs text-muted-foreground">{t.parts.map((p) => p.group).join(" + ")}</span>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat label="Target ทั้งปี" value={hoursText(t.target)} sub="รวมเดือนที่นับของทุกกลุ่ม" />
        <Stat label="ชั่วโมงจริง" value={hoursText(t.actual)} sub="Actual ในชีต" />
        <Stat label={t.diff >= 0 ? "เกิน commit" : "ขาด commit"} value={diffText(t.diff)} sub="ชั่วโมงจริง - Target" tone={t.diff >= 0 ? "text-success" : "text-destructive"} />
        <Stat label="% ของ commit" value={pctText(t.pct)} sub="รวมชั่วโมงจริง ÷ รวม Target" tone={tone(t.pct)} />
      </div>
      <ul className="divide-y rounded-xl border bg-background text-xs">
        {t.parts.map((p) => (
          <li key={p.group} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span className="flex items-baseline gap-1.5">
              <span aria-hidden className="size-2 shrink-0 translate-y-[-1px] rounded-full" style={{ background: PLATFORM_VAR[platformOfLabel(p.group)] }} />
              <span className="font-semibold">{p.group}</span>
              <span className="text-muted-foreground">{monthRanges(p.months, shortMonth)} ({p.months.length} เดือน)</span>
            </span>
            <span className="tabular-nums">
              {hoursText(p.actual)} / {hoursText(p.target)} · <span className={cn("font-semibold", tone(p.pct))}>{pctText(p.pct)}</span>
            </span>
          </li>
        ))}
        {t.same ? (
          <li className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <span>
              <span className="font-semibold">ช่วงเดียวกัน {monthRanges(t.same.months, shortMonth)}</span>
              <span className="text-muted-foreground"> · ทุกกลุ่มมี Target</span>
            </span>
            <span className="tabular-nums">
              {hoursText(t.same.actual)} / {hoursText(t.same.target)} · <span className={cn("font-semibold", tone(t.same.pct))}>{pctText(t.same.pct)}</span>
              <span className="text-muted-foreground"> ({diffText(t.same.diff)})</span>
            </span>
          </li>
        ) : null}
      </ul>
      <p className="text-xs text-muted-foreground">
        แต่ละกลุ่มนับเฉพาะเดือนที่จบแล้ว มี Target และกรอก Actual แล้ว · % ถ่วงตามชั่วโมง (ไม่ใช่เฉลี่ย % ของแต่ละกลุ่ม)
        {t.excluded.length ? ` · ไม่นับ ${t.excluded.join(", ")} (ไม่มีเดือนที่มี Target ให้เทียบ)` : ""}
      </p>
    </section>
  );
}

function GroupSection({ g }: { g: CommitYear }) {
  // สีตามแพลตฟอร์ม: Shopee ส้ม / TikTok (รวม Admin TikTok) ดำ · Target = สีจางของแพลตฟอร์มเดียวกัน
  const plat = platformOfLabel(g.group);
  const HOURS_COLOR = PLATFORM_VAR[plat], TARGET_COLOR = PLATFORM_SOFT_VAR[plat];
  const ms = g.months;
  const categories = ms.map((m) => `${shortMonth(m.month)}${isOpenMonth(m) ? "*" : ""}`);
  const titles = ms.map((m) => `${monthLabel(m.month)} · ${STATUS_TEXT[m.status]}`);
  const hatched = ms.map(isOpenMonth);
  const hasTarget = ms.some((m) => m.target !== null);
  return (
    <section className="space-y-3 rounded-xl border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-bold">{g.group}</h3>
        {g.counted ? (
          <span className="text-xs text-muted-foreground">ตาม commit {g.metCount} จาก {g.counted} เดือน</span>
        ) : null}
      </div>

      {g.counted ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat label="Target ทั้งปี" value={hoursText(g.target)} sub={`${g.counted} เดือนที่นับ`} />
          <Stat label="ชั่วโมงจริง" value={hoursText(g.actual)} sub="Actual ในชีต" />
          <Stat label={g.diff >= 0 ? "เกิน commit" : "ขาด commit"} value={diffText(g.diff)} sub="ชั่วโมงจริง - Target" tone={g.diff >= 0 ? "text-success" : "text-destructive"} />
          <Stat label="% ของ commit" value={pctText(g.pct)} sub="ชั่วโมงจริง ÷ Target" tone={g.pct !== null && g.pct >= 1 ? "text-success" : "text-destructive"} />
        </div>
      ) : (
        <Notice>ยังไม่มีเดือนที่จบแล้วและมี Target ให้เทียบ{!hasTarget ? " · กลุ่มนี้ไม่ได้ใส่ Target ในปีนี้ (ใช้วิธี commit แบบอื่น)" : ""}</Notice>
      )}
      {g.changed.length ? (
        <p className="text-xs text-muted-foreground">
          ไม่ได้ใส่ Target (เปลี่ยนวิธี commit): {g.changed.map(shortMonth).join(", ")} · ไม่นับในยอดทั้งปี
        </p>
      ) : null}
      {g.awaiting.length ? (
        <p className="text-xs text-muted-foreground">ยังไม่ได้ใส่ Target ในชีต: {g.awaiting.map(shortMonth).join(", ")} (ยังไม่จบเดือน)</p>
      ) : null}

      {hasTarget ? <Legend series={[{ name: "Target (ชม.)", color: TARGET_COLOR }, { name: "ชั่วโมงจริง / แผน", color: HOURS_COLOR }]} hatch={hatched.some(Boolean) ? "ยังไม่จบเดือน (แผน)" : undefined} /> : null}
      {hasTarget ? (
        <BarChart
          label={`ชั่วโมงเทียบ Target ${g.group}`} categories={categories} tooltipTitles={titles} hatched={hatched} compare={false} height={190}
          format={(v) => hoursText(v)} formatAxis={(v) => `${Math.round(v)}`}
          series={[
            { name: "Target", color: TARGET_COLOR, values: ms.map((m) => m.target) },
            { name: "ชั่วโมงจริง / แผน", color: HOURS_COLOR, values: ms.map((m) => m.hours) },
          ]}
          extra={(i) => <span className={TONE[ms[i].status]}>{ms[i].diff === null ? STATUS_TEXT[ms[i].status] : `${diffText(ms[i].diff)} (${pctText(ms[i].pct)})`}</span>}
        />
      ) : null}

      <TableView title="ดูเป็นตารางรายเดือน">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-xs tabular-nums">
            <thead className="text-muted-foreground">
              <tr className="border-b text-right">
                <th className="py-1 text-left font-medium">เดือน</th><th className="py-1 font-medium">Target</th><th className="py-1 font-medium">Actual</th>
                <th className="py-1 font-medium">Forecast</th><th className="py-1 font-medium">ส่วนต่าง</th><th className="py-1 font-medium">% commit</th>
                <th className="py-1 pl-3 text-left font-medium">สถานะ</th>
              </tr>
            </thead>
            <tbody>
              {ms.map((m) => (
                <tr key={m.month} className="border-b text-right last:border-0">
                  <td className="py-1.5 text-left">{shortMonth(m.month)}</td>
                  <td className="py-1.5">{hoursText(m.target)}</td><td className="py-1.5">{hoursText(m.actual)}</td><td className="py-1.5">{hoursText(m.forecast)}</td>
                  <td className={cn("py-1.5 font-semibold", TONE[m.status])}>{diffText(m.diff)}</td><td className="py-1.5">{pctText(m.pct)}</td>
                  <td className={cn("py-1.5 pl-3 text-left", TONE[m.status])}>{STATUS_TEXT[m.status]}</td>
                </tr>
              ))}
              {g.counted ? (
                <tr className="border-t text-right font-semibold">
                  <td className="py-1.5 text-left">รวม ({g.counted} เดือน)</td>
                  <td className="py-1.5">{hoursText(g.target)}</td><td className="py-1.5">{hoursText(g.actual)}</td><td className="py-1.5" />
                  <td className={cn("py-1.5", g.diff >= 0 ? "text-success" : "text-destructive")}>{diffText(g.diff)}</td><td className="py-1.5">{pctText(g.pct)}</td><td />
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        <p className="mt-1 text-[11px] text-muted-foreground">* ยังไม่จบเดือน / ยังไม่กรอก Actual = เทียบตามแผน (Forecast) ไม่นับในยอดรวม</p>
      </TableView>
    </section>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub: string; tone?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-background px-3 py-2.5">
      <span className="block truncate text-xs text-muted-foreground">{label}</span>
      <span className={cn("block truncate text-lg font-bold tabular-nums", tone)}>{value}</span>
      <span className="block truncate text-[11px] text-muted-foreground">{sub}</span>
    </div>
  );
}
