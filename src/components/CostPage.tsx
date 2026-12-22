"use client";

import { Fragment, useContext, useEffect, useId, useState, type ReactNode } from "react";
import { ChevronDownIcon } from "lucide-react";
import { changeOf } from "@/lib/live-stats";
import { hasBudget, parseRate } from "@/lib/agency-budget";
import { costBook, costMoM, costRatio, costTotals, roiOf, rowCost, rowSource, type CostApp, type CostPoint, type CostReport, type CostRow } from "@/lib/cost-calc";
import { COST_VAR, PERIOD_TONE } from "@/lib/cost-colors";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { buildCostDeck } from "@/lib/cost-slides";
import { bkkStamp } from "@/lib/live-export";
import type { CostReport as McCostReport } from "@/lib/mc-cost-calc";
import { fmtDayMonth, fmtMonthShort, money, monthKey, monthLabel, num, parseKey } from "@/lib/format";
import { useLocal, writeLocal } from "@/lib/hooks";
import { cn } from "@/lib/utils";
import { ExportMenu, SlidesMenu } from "@/components/ExportMenu";
import { BarChart, ChangeText, Legend } from "@/components/LiveCharts";
import { TrendSection } from "@/components/CostTrend";
import { CostYear } from "@/components/CostYear";
import { CostAdvance } from "@/components/CostAdvance";
import { CostForecast } from "@/components/CostForecast";
import { syncForecast } from "@/components/forecast-sync";
import { McCostView } from "@/components/McCostView";
import { MonthPicker } from "@/components/MonthPicker";
import { OnlyPlatform } from "@/components/only-platform";
import { CommitHoursView, loadCommit } from "@/components/CommitHoursView";
import { ShopeeCostYear } from "@/components/ShopeeCostYear";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { StatNumber, StatStrip, type KpiChange } from "@/components/kpi";
import { LoadError, LoadingBlock, Notice, StateBox, api, useToast } from "@/components/shared";
import { PeriodBar } from "@/components/period-bar";
import { STICKY_CELL, STICKY_HEAD } from "@/components/SortHead";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// หน้า Cost: ค่าใช้จ่ายของทีมไลฟ์ในหน้าเดียว (src/lib/cost-calc.ts + ชีตของทีม src/lib/cost-sheet.ts) · งานจ่ายเงิน (โอน / ปิดงวด / ไฟล์เบิก) ยังอยู่ที่หน้าเจ้าของ

const MC_OPEN_KEY = "glory_cost_mc_open";
const ADVANCE_OPEN_KEY = "glory_cost_advance_open";
const VIEW_KEY = "glory_cost_view";
const baht = (n: number | null) => (n === null ? "-" : `฿${money(n)}`);
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const shortMonth = (key: string) => fmtMonthShort.format(new Date(`${key}-01T12:00:00Z`));

/** จุดตัด (ms) -> "5 พ.ย. 23:30 น." */
function cutText(ms: number) {
  const t = new Date(ms + 7 * 3600_000).toISOString();
  return `${fmtDayMonth.format(parseKey(t.slice(0, 10)))} ${t.slice(11, 16)} น.`;
}

/** Cost/GMV ของแถวในตาราง: ไม่มี Cost ในระบบ = "-" (0.0% จะอ่านเหมือนไม่ต้องจ่ายอะไรเลย) */
const rowPct = (cost: number, gmv: number | null) => (cost ? pct(costRatio(cost, gmv)) : "-");
/** ความคุ้มค่า Mc ของเดือนนี้ไว้ใส่ไฟล์ส่งออก / สไลด์ · null = ไม่มีสิทธิ์ดู / โหลดไม่ได้ (ส่วนอื่นยังออกได้) */
const loadMcCost = (month: string | null) => (month
  ? api<{ report: McCostReport }>(`/api/live-stats/cost?month=${month}`).then((r) => (r.ok ? r.report : null)).catch(() => null)
  : Promise.resolve(null));
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);

/** ค่าใช้จ่ายของแถวนี้มาจากอะไร */
function RowDetail({ r }: { r: CostRow }) {
  const source = rowSource(r);
  const tag = source ? <span className={cn("block", Object.values(r.sources).includes("forecast") && "font-semibold text-warning-foreground")}>{source}</span> : null;
  if (!r.owner && r.app === "Shopee") return <>ยอดขายที่ไม่มีกลุ่มในแพลนช่วงเวลานี้</>;
  if (r.owner && r.owner !== "In house" && !hasBudget(r.owner)) return <>ไม่คิดค่าใช้จ่าย{tag}</>;
  if (r.owner && hasBudget(r.owner)) {
    return (
      <>
        {r.rate ? <>฿{Math.round(r.rate).toLocaleString("th-TH")} × {num(r.planHours)} ชม.</>
          : r.sources.agency ? null : <span className="font-semibold text-warning-foreground">ยังไม่ตั้งเรท · {num(r.planHours)} ชม.</span>}
        {tag}
      </>
    );
  }
  const parts = ([[r.mc, "Mc"], [r.admin, "Admin"], [r.travel, "ค่ารถ"]] as const).filter(([v]) => v);
  if (!parts.length) return tag ?? <>ยังไม่มีค่าใช้จ่าย</>;
  // มือถือ: คนละบรรทัด (คอลัมน์แคบ) · จอกว้าง: บรรทัดเดียวคั่นด้วย ·
  return <>{parts.map(([v, name]) => <span key={name} className="block sm:inline sm:not-last:after:content-['_·_']">{name} {baht(v)}</span>)}{tag}</>;
}

/**
 * แท็บ Cost / ROI: รายเดือน (ทุกช่องทาง) / รายปี (ทุกช่องทาง · ผู้ใช้ขอ 2026-12-02) / Shopee รายปี (ผู้ใช้ขอ 2026-11-30 · จำที่เลือกไว้) / Commit ชั่วโมง (2026-12-02)
 *   ยังไม่เคยเลือก + ดู Data analytics ได้เฉพาะ Shopee = เปิดที่ Shopee รายปี · ดูได้เฉพาะ TikTok = ไม่มีมุมมอง Shopee
 */
export function CostPage() {
  const only = useContext(OnlyPlatform);
  const saved = useLocal(VIEW_KEY);
  const canShopee = only !== "TikTok";
  const view = saved === "commit" || saved === "year" ? saved : canShopee && (saved === "shopee" || (saved === null && only === "Shopee")) ? "shopee" : "month";
  // [id, ชื่อเต็ม, ชื่อสั้นบนมือถือ (4 ปุ่มชื่อเต็มล้นจอ 375px เป็น 2 บรรทัด)]
  const views = [
    ["month", "รายเดือน", "รายเดือน"], ["year", "รายปี", "รายปี"], ...(canShopee ? [["shopee", "Shopee รายปี", "Shopee ปี"]] : []), ["commit", "Commit ชั่วโมง", "Commit"],
  ] as const;
  // ปุ่มมุมมองอยู่แถวเดียวกับเดือน / ปี และปุ่มส่งออกของแต่ละมุมมอง (เดิมแยกแถว ลูกศรเดือนอยู่สุดขอบจอ)
  const modes = views.length > 1 ? (
    <ToggleGroup
      type="single" spacing={1} value={view} aria-label="มุมมองหน้า Cost"
      onValueChange={(v) => { if (v) writeLocal(VIEW_KEY, v); }}
      className="w-fit max-w-full rounded-full border bg-card p-1"
    >
      {views.map(([id, text, short]) => (
        <ToggleGroupItem key={id} value={id} className="rounded-full! px-3 text-[13px] font-semibold text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!">
          <span className="sm:hidden">{short}</span><span className="max-sm:hidden">{text}</span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  ) : null;
  return view === "commit" ? <CommitHoursView modes={modes} /> : view === "shopee" ? <ShopeeCostYear modes={modes} />
    : view === "year" ? <CostYear modes={modes} /> : <CostMonth modes={modes} />;
}

function CostMonth({ modes }: { modes?: ReactNode }) {
  const [month, setMonth] = useState(() => monthKey());
  const [state, setState] = useState<{ month: string; report?: CostReport; error?: string }>({ month: "" });
  const [trend, setTrend] = useState<CostPoint[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const mcOpen = useLocal(MC_OPEN_KEY) === "1";
  const advanceOpen = useLocal(ADVANCE_OPEN_KEY) === "1";
  const year = month.slice(0, 4);

  useEffect(() => {
    let alive = true;
    api<{ report: CostReport }>(`/api/cost?month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setState({ month, report: res.report });
      })
      .catch((err) => { if (alive) setState({ month, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [month, attempt]);

  // ยอดทั้งปีของเดือนที่เลือก: เปลี่ยนเดือนในปีเดียวกันไม่ต้องโหลดใหม่ · แก้เรทแล้วโหลดใหม่ · โหลดไม่ได้ = ซ่อนกราฟ ส่วนอื่นยังใช้ได้
  useEffect(() => {
    let alive = true;
    api<{ trend: CostPoint[] }>(`/api/cost?trend=${year}`)
      .then((res) => { if (alive) setTrend(res.ok ? res.trend : []); })
      .catch(() => { if (alive) setTrend([]); });
    return () => { alive = false; };
  }, [year, attempt]);

  const bar = (actions?: ReactNode) => (
    <PeriodBar
      modes={modes} actions={actions}
      picker={<MonthPicker mode="single" value={{ from: month, to: month }} onChange={(x) => setMonth(x.from)} />}
      prev={{ label: "เดือนก่อนหน้า", onClick: () => setMonth(monthKey(-1, month)) }}
      next={{ label: "เดือนถัดไป", onClick: () => setMonth(monthKey(1, month)) }}
    />
  );
  const report = state.month === month ? state.report : undefined;
  if (!report) {
    return <>{bar()}{state.month === month && state.error ? <LoadError title="โหลดหน้า Cost ไม่สำเร็จ" message={state.error} onRetry={() => setAttempt((n) => n + 1)} /> : <LoadingBlock />}</>;
  }

  const { see, totals, prev } = report;
  const open = report.upTo !== null;
  const prevName = shortMonth(report.prevMonth);
  const vs = `vs ${prevName}`;
  // ตัวเลขหลักในแถบเดียว (เดิมการ์ดแยกใบ + ไอคอน + กราฟเล็ก) · Cost รวม = ตัวเลขนำ · roll = ตัวเลขหมุนทีละหลัก (Cost รวม / ROI)
  type Kpi = { label: string; value: number | null; format: (n: number) => string; change: KpiChange; note: string; roll?: boolean };
  // เดือนที่ยังไม่เริ่ม: ยอดถึงวันนี้เป็น 0 ทุกช่อง (ดูเหมือนไม่ตรงแพลน) → ตัวเลขนำ = ทั้งเดือนตามแพลน เทียบทั้งเดือนของเดือนก่อน
  const upcoming = !!report.upcoming;
  const kpis: Kpi[] = upcoming ? [{
    label: "Cost ทั้งเดือนตามแพลน", value: totals.full, format: baht, change: { cur: totals.full, prev: prev.full, neutral: true },
    note: `ทีมเรา = Forecast ใน Sum 2 · Agency = เรท × ชั่วโมงในแพลน · ${prevName} ทั้งเดือน ${baht(prev.full)}`, roll: true,
  }] : [
    {
      label: "Cost รวม", value: totals.cost, format: baht, change: { cur: totals.cost, prev: prev.cost, neutral: true },
      note: [open && totals.full !== totals.cost ? `ทั้งเดือนตามแผน ${baht(totals.full)}` : "", totals.forecast ? `ประมาณการ ${baht(totals.forecast)}` : ""].filter(Boolean).join(" · "),
      roll: true,
    },
    ...(see.gmv ? [{
      label: "Cost ต่อ GMV", value: costRatio(totals.cost, totals.gmv), format: pct,
      change: { cur: costRatio(totals.cost, totals.gmv), prev: costRatio(prev.cost, prev.gmv), goodDown: true },
      // ดู GMV ได้เฉพาะช่องทางเดียว: ไม่มียอดรวม (Cost รวมทุกช่องทาง) ดูรายแถวของช่องทางนั้นแทน
      note: see.gmvApp ? `ดูได้เฉพาะ GMV ${see.gmvApp} · ดู Cost/GMV รายแถวในตาราง`
        : totals.gmv === null ? "ยังไม่มีไฟล์ Export ของเดือนนี้" : `GMV ${baht(totals.gmv)}`,
    }, {
      label: "ROI (GMV ÷ Cost)", value: roiOf(totals.gmv, totals.cost), format: roiText,
      change: { cur: roiOf(totals.gmv, totals.cost), prev: roiOf(prev.gmv, prev.cost) },
      note: roiOf(totals.gmv, totals.cost) === null ? "" : `จ่าย ฿1 ได้ยอดขาย ${baht(roiOf(totals.gmv, totals.cost))}`,
      roll: true,
    }] : []),
    ...(see.mc ? [{ label: "ค่าจ้าง Mc", value: totals.mc, format: baht, change: { cur: totals.mc, prev: prev.mc, neutral: true }, note: "" }] : []),
    ...(see.admin ? [{
      label: "Admin + ค่ารถ", value: totals.admin + totals.travel, format: baht,
      change: { cur: totals.admin + totals.travel, prev: prev.admin + prev.travel, neutral: true },
      note: totals.travel ? `ค่ารถ ${baht(totals.travel)}` : "",
    }] : []),
    ...(see.agency ? [{
      label: "งบ Agency", value: totals.agency, format: baht, change: { cur: totals.agency, prev: prev.agency, neutral: true }, note: "",
    }] : []),
  ];

  const noRate = report.rows.filter((r) => r.owner && hasBudget(r.owner) && !r.rate && !r.sources.agency);
  const groups = (["TikTok", "Shopee"] as CostApp[]).map((app) => ({ app, rows: report.rows.filter((r) => r.app === app) })).filter((g) => g.rows.length);
  // มี Cost ของกลุ่มแต่แยก GMV ไม่ได้ (เดือนที่ยังไม่มีแพลนกลุ่ม)
  //   (ดู GMV ได้เฉพาะช่องทางเดียว = นับเฉพาะแถวของช่องทางนั้น อีกช่องทางไม่มี GMV อยู่แล้ว)
  const noGroupGmv = see.gmv && report.rows.some((r) => r.owner && rowCost(r) && r.gmv === null && (!see.gmvApp || r.app === see.gmvApp));

  return (
    <div className="pb-10">
      {bar(<>
        <ExportMenu size="sm" label="ส่งออก" build={async () => costBook(report, trend, await loadMcCost(see.mc && see.gmv ? month : null))} />
        <SlidesMenu label="สไลด์" title={`GLORY Cost ROI ${monthLabel(report.month)}`} build={async (target) => buildCostDeck({
          report, trend, mc: await loadMcCost(see.mc && see.gmv ? month : null), commit: await loadCommit(report.month.slice(0, 4)),
          monthName: monthLabel(report.month), prevName, shortMonth, monthLabel,
          cutText: report.upTo !== null ? `นับถึง ${cutText(report.upTo)} · ${prevName} นับถึงเวลาเดียวกัน` : `ทั้งเดือน ${monthLabel(report.month)} · เทียบ ${monthLabel(report.prevMonth)}`,
          exportedAt: bkkStamp(new Date().toISOString()),
        }, target)} />
      </>)}

      {report.sheet.error ? (
        <Notice variant="warning" icon className="mt-2" title="ยังใช้ยอดจากชีตค่าใช้จ่ายไม่ได้ ตอนนี้แสดงเฉพาะตัวเลขที่ระบบคำนวณ">{report.sheet.error}</Notice>
      ) : null}
      {noRate.length ? (
        <Notice variant="warning" icon className="mt-2" title={`ยังไม่ตั้งเรท ${noRate.map((r) => r.label).join(", ")} — งบของกลุ่มนี้ยังไม่อยู่ในยอด`}>
          ใส่เรทได้ที่ส่วน &ldquo;เรท Agency&rdquo; ด้านล่าง
        </Notice>
      ) : null}

      {/* ช่วงที่นับ + เทียบกับเดือนไหน อยู่หัวกล่องครั้งเดียว · ในช่องเหลือแค่ % เปลี่ยน */}
      <StatStrip
        className="mt-3"
        head={<>
          {upcoming
            ? <>{monthLabel(report.month)} ยังไม่เริ่ม · ตัวเลขทั้งเดือนตามแพลน · % เทียบทั้งเดือน {monthLabel(report.prevMonth)}</>
            : report.upTo !== null
              ? <>นับถึง {cutText(report.upTo)}{see.gmv && totals.gmv !== null ? " (ไลฟ์ล่าสุดในไฟล์ Export ให้เทียบ GMV ได้ตรงกัน)" : ""} · % {vs} นับถึงเวลาเดียวกัน</>
              : <>ทั้งเดือน {monthLabel(report.month)} · % เทียบ {monthLabel(report.prevMonth)}</>}
          {totals.agency && !prev.agency ? <span className="block font-semibold text-warning-foreground">{prevName} ยังไม่มีงบ Agency ในยอด Cost ที่เทียบกันจึงดูเพิ่มขึ้นมากกว่าจริง</span> : null}
        </>}
        cells={kpis.map((k) => ({
          key: k.label, label: k.label,
          value: <StatNumber value={k.value} format={k.format} roll={k.roll} empty="-" />,
          sub: <>
            <ChangeText {...k.change} suffix={changeOf(k.change.cur, k.change.prev) === null ? vs : undefined} />
            {k.note ? <span className="block">{k.note}</span> : null}
          </>,
        }))}
      />

      {report.rows.length ? (
        <section className="my-4 rounded-2xl border bg-card p-3 sm:p-4">
          <h2 className="mb-2 font-bold">แยกตามแพลตฟอร์มและกลุ่ม</h2>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={STICKY_HEAD}>กลุ่ม</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                {see.gmv ? <><TableHead className="text-right">GMV</TableHead><TableHead className="text-right">Cost/GMV</TableHead></> : null}
                {open ? <TableHead className="text-right">ทั้งเดือนตามแผน</TableHead> : null}
              </TableRow>
            </TableHeader>
            <TableBody>
              {groups.map((g) => {
                const sub = costTotals(g.rows);
                return (
                  <Fragment key={g.app}>
                    <TableRow className="bg-muted/50 font-semibold">
                      <TableCell className={cn(STICKY_CELL, "bg-muted")}>{g.app}</TableCell>
                      <TableCell className="text-right tabular-nums">{baht(sub.cost)}</TableCell>
                      {see.gmv ? <><TableCell className="text-right tabular-nums">{baht(sub.gmv)}</TableCell><TableCell className="text-right tabular-nums">{rowPct(sub.cost, sub.gmv)}</TableCell></> : null}
                      {open ? <TableCell className="text-right tabular-nums">{baht(sub.full)}</TableCell> : null}
                    </TableRow>
                    {g.rows.map((r) => (
                      <TableRow key={r.label}>
                        <TableCell className={cn(STICKY_CELL, "max-w-56 min-w-32 whitespace-normal")}>
                          <span className="block font-medium">{r.label}</span>
                          <span className="block text-xs text-muted-foreground"><RowDetail r={r} /></span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{baht(rowCost(r))}</TableCell>
                        {see.gmv ? <><TableCell className="text-right tabular-nums">{baht(r.gmv)}</TableCell><TableCell className="text-right tabular-nums">{rowPct(rowCost(r), r.gmv)}</TableCell></> : null}
                        {open ? <TableCell className="text-right tabular-nums text-muted-foreground">{baht(r.full)}</TableCell> : null}
                      </TableRow>
                    ))}
                  </Fragment>
                );
              })}
            </TableBody>
            <TableFooter>
              <TableRow>
                <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
                <TableCell className="text-right font-semibold tabular-nums">{baht(totals.cost)}</TableCell>
                {see.gmv ? <><TableCell className="text-right font-semibold tabular-nums">{baht(totals.gmv)}</TableCell><TableCell className="text-right font-semibold tabular-nums">{pct(costRatio(totals.cost, totals.gmv))}</TableCell></> : null}
                {open ? <TableCell className="text-right font-semibold tabular-nums">{baht(totals.full)}</TableCell> : null}
              </TableRow>
            </TableFooter>
          </Table>
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            {report.sheet.ready ? "ลำดับตัวเลข: ยอดจริง (Actual) ในชีต > ระบบคำนวณ > ประมาณการ (Forecast) ในชีต · " : ""}
            ตัวเลขที่ระบบคำนวณ: ค่าจ้าง Mc / Admin สูตรเดียวกับสรุปรายเดือน · งบ Agency = เรท × ชั่วโมงในแพลน ไม่ใช่ยอดที่จ่ายจริง
            {see.gmv ? " · GMV แยกตามเวลาในแพลน ไลฟ์ที่คร่อมหลายกลุ่มแบ่งตามนาที (≈ ประมาณ)" : ""}
            {noGroupGmv ? <><br />เดือนนี้ยังไม่มีแพลนกลุ่ม จึงแยก GMV รายกลุ่มไม่ได้ ดู Cost/GMV ที่บรรทัด TikTok / Shopee แทน</> : null}
            <br />ไม่รวมเงินเดือน Mc / Admin ประจำ เพราะระบบไม่มีตัวเลขนี้{report.salaried ? ` (${report.salaried.toLocaleString("th-TH")} คิว)` : ""}
            {report.unrated ? <span className="font-semibold text-warning-foreground"> · มี {report.unrated.toLocaleString("th-TH")} คิวที่ยังไม่ได้ตั้งค่าจ้าง จึงยังไม่อยู่ในยอด</span> : null}
          </p>
        </section>
      ) : <StateBox title={`ยังไม่มีค่าใช้จ่ายของ${monthLabel(report.month)}`}>ลองเลือกเดือนอื่น</StateBox>}

      {/* แผ่นแปะ Advance Payment (ผู้ใช้ขอ 2026-12-22): ยอดรายวันรวม Mc + Admin + MCN จึงให้เฉพาะคนที่เห็นครบทุกส่วน (เซิร์ฟเวอร์ตรวจซ้ำ) */}
      {see.mc && see.admin && !see.hideOwners?.length ? (
        <Collapsible open={advanceOpen} onOpenChange={(v) => writeLocal(ADVANCE_OPEN_KEY, v ? "1" : "0")} className="group/adv my-4 rounded-2xl border bg-card p-3 sm:p-4">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 rounded text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <span>
              <span className="block font-bold">แผ่นแปะ Advance Payment</span>
              <span className="block text-xs text-muted-foreground">ค่าตัว Mc + Admin รายวัน · Export เป็น Excel ตามรูปแบบไฟล์เบิก หรือ Sync ลงชีตของทีม</span>
            </span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/adv:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-3"><CostAdvance month={month} /></CollapsibleContent>
        </Collapsible>
      ) : null}
      {/* เดือนที่ยังไม่เริ่ม: ยอดถึงวันนี้เป็น 0 ทุกกลุ่ม เทียบ MoM ไม่มีความหมาย (ดูยอดทั้งเดือนในตารางด้านบน) */}
      {!upcoming && report.prevRows && (report.rows.length || report.prevRows.length) ? <MomSection report={report} prevName={prevName} /> : null}

      <TrendSection key={attempt} trend={trend} see={see} month={month} year={year} />

      {see.agency && report.agencies.length ? (
        <AgencyRates key={`${month}|${attempt}`} report={report} onSaved={() => setAttempt((n) => n + 1)} />
      ) : null}

      {/* Forecast ในแท็บ Sum 2: อัปเดตตามแพลนจนถึงวันที่ 20 ของเดือนก่อน แล้วล็อค (ผู้ใช้ขอ 2026-11-19) */}
      {report.sheet.ready ? <CostForecast month={month} canEdit={see.agency} onChanged={() => setAttempt((n) => n + 1)} /> : null}

      {/* มี GMV จากไฟล์ Export: ต้องเห็นค่าจ้าง Mc และดูสถิติไลฟ์ได้ทั้งคู่ */}
      {see.mc && see.gmv ? (
        <Collapsible open={mcOpen} onOpenChange={(v) => writeLocal(MC_OPEN_KEY, v ? "1" : "0")} className="group/mc my-4 rounded-2xl border bg-card p-3 sm:p-4">
          <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 rounded text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            <span>
              <span className="block font-bold">ความคุ้มค่า Mc</span>
              <span className="block text-xs text-muted-foreground">ค่าจ้าง Mc เทียบยอดขายของคิวเดียวกัน แยก TikTok / Shopee แล้วแยกตามช่วงเวลา / ช่อง / Mc / แคมเปญ</span>
            </span>
            <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/mc:rotate-180" />
          </CollapsibleTrigger>
          <CollapsibleContent className="mt-2"><McCostView month={month} /></CollapsibleContent>
        </Collapsible>
      ) : null}
    </div>
  );
}

type MomMetric = "cost" | "gmv" | "roi" | "ratio";
const MOM_METRICS: { key: MomMetric; label: string; gmv: boolean }[] = [
  { key: "cost", label: "Cost", gmv: false }, { key: "gmv", label: "GMV", gmv: true },
  { key: "roi", label: "ROI (GMV ÷ Cost)", gmv: true }, { key: "ratio", label: "Cost ต่อ GMV", gmv: true },
];
const momValue = (x: { cost: number; gmv: number | null }, k: MomMetric) =>
  k === "cost" ? x.cost : k === "gmv" ? x.gmv : k === "roi" ? roiOf(x.gmv, x.cost) : x.cost ? costRatio(x.cost, x.gmv) : null;
const momFormat = (k: MomMetric, v: number | null) => (k === "roi" ? roiText(v) : k === "ratio" ? pct(v) : baht(v));

/**
 * เทียบ MoM รายแพลตฟอร์ม + กลุ่ม (ผู้ใช้ขอ 2026-11-10): กราฟแท่งคู่ เดือนนี้ (ส้ม) vs เดือนก่อน (ส้มจาง) เลือกตัวชี้วัดจากดรอปดาวน์ + ตารางครบทุกค่า
 *   เดือนที่ยังไม่จบ: เดือนก่อนนับถึงเวลาเดียวกัน (ตัวเลขระบบ ไม่ใช้ยอดทั้งเดือนในชีต) · Cost เพิ่ม = ไม่ระบายเขียว/แดง · Cost/GMV ลด = ดี
 */
function MomSection({ report, prevName }: { report: CostReport; prevName: string }) {
  const [metric, setMetric] = useState<MomMetric>("cost");
  const { see } = report;
  const rows = costMoM(report.rows, report.prevRows ?? []);
  const groups = rows.filter((r) => r.level === "group");
  const metrics = MOM_METRICS.filter((m) => see.gmv || !m.gmv);
  const active = metrics.some((m) => m.key === metric) ? metric : "cost";
  const def = MOM_METRICS.find((m) => m.key === active)!;
  const curName = shortMonth(report.month), prevShort = `${prevName}${report.upTo !== null ? " (ถึงเวลาเดียวกัน)" : ""}`;
  const delta = (k: MomMetric, r: (typeof rows)[number]) => (
    <ChangeText cur={momValue(r.cur, k)} prev={momValue(r.prev, k)} neutral={k === "cost"} goodDown={k === "ratio"} />
  );
  return (
    <section className="my-4 rounded-2xl border bg-card p-3 sm:p-4">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-bold">เทียบ MoM: {curName} vs {prevShort}</h2>
        <Select value={active} onValueChange={(v) => setMetric(v as MomMetric)}>
          <SelectTrigger aria-label="ตัวชี้วัดที่เทียบ" className="h-8 min-w-36 rounded-full bg-card text-[13px]"><SelectValue /></SelectTrigger>
          <SelectContent position="popper">
            {metrics.map((m) => <SelectItem key={m.key} value={m.key}>{m.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <p className="mb-2 text-xs text-muted-foreground">
        แท่งส้ม = {curName} · แท่งส้มจาง = {prevShort} · ชี้ / แตะแท่งดูตัวเลขและ % ที่เปลี่ยน
        {report.upTo !== null ? " · เดือนก่อนนับถึงเวลาเดียวกัน ใช้ตัวเลขที่ระบบคำนวณ (ยอดในชีตเป็นยอดทั้งเดือน)" : ""}
      </p>
      {groups.length ? (
        <BarChart
          key={`${active}|${report.month}`} label={`${def.label} แยกกลุ่ม ${curName} เทียบ ${prevShort}`} height={220}
          categories={groups.map((r) => r.label.replace(/^Agency /, ""))} tooltipTitles={groups.map((r) => `${r.app} · ${r.label}`)}
          series={[
            { name: curName, color: COST_VAR[PERIOD_TONE.cur], values: groups.map((r) => momValue(r.cur, active)) },
            { name: prevShort, color: COST_VAR[PERIOD_TONE.prev], values: groups.map((r) => momValue(r.prev, active)) },
          ]}
          format={(v) => momFormat(active, v)}
          formatAxis={(v) => (active === "roi" ? `×${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })}` : active === "ratio" ? `${(v * 100).toFixed(0)}%`
            : v >= 1_000_000 ? `฿${(v / 1_000_000).toLocaleString("th-TH", { maximumFractionDigits: 1 })}M` : v >= 1000 ? `฿${Math.round(v / 1000)}K` : `฿${v}`)}
        />
      ) : null}
      <div className="mt-1"><Legend series={[{ name: curName, color: COST_VAR[PERIOD_TONE.cur] }, { name: prevShort, color: COST_VAR[PERIOD_TONE.prev] }]} /></div>
      <div className="mt-3 overflow-x-auto rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={STICKY_HEAD}>กลุ่ม</TableHead>
              <TableHead className="text-right">Cost {curName}</TableHead><TableHead className="text-right">Cost {prevName}</TableHead><TableHead className="text-right">MoM</TableHead>
              {see.gmv ? (
                <>
                  <TableHead className="text-right">GMV {curName}</TableHead><TableHead className="text-right">GMV {prevName}</TableHead><TableHead className="text-right">MoM</TableHead>
                  <TableHead className="text-right">ROI {curName}</TableHead><TableHead className="text-right">ROI {prevName}</TableHead><TableHead className="text-right">MoM</TableHead>
                </>
              ) : null}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.key} className={cn(r.level !== "group" && "bg-muted/50 font-semibold hover:bg-muted/50")}>
                <TableCell className={cn(STICKY_CELL, r.level !== "group" && "bg-muted", r.level === "group" && "pl-5")}>{r.label}</TableCell>
                <TableCell className="text-right tabular-nums">{baht(r.cur.cost)}</TableCell>
                <TableCell className="text-right tabular-nums text-muted-foreground">{baht(r.prev.cost)}</TableCell>
                <TableCell className="text-right">{delta("cost", r)}</TableCell>
                {see.gmv ? (
                  <>
                    <TableCell className="text-right tabular-nums">{baht(r.cur.gmv)}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{baht(r.prev.gmv)}</TableCell>
                    <TableCell className="text-right">{delta("gmv", r)}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{roiText(momValue(r.cur, "roi"))}</TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">{roiText(momValue(r.prev, "roi"))}</TableCell>
                    <TableCell className="text-right">{delta("roi", r)}</TableCell>
                  </>
                ) : null}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      {report.totals.agency && !report.prev.agency ? (
        <p className="mt-1 text-xs font-semibold text-warning-foreground">{prevName} ยังไม่มีงบ Agency ในยอด Cost ที่เทียบกันจึงดูเพิ่มขึ้นมากกว่าจริง</p>
      ) : null}
    </section>
  );
}

/** เรทต่อชั่วโมงของกลุ่มภายนอก (ตั้งแยกแต่ละเดือน · ไม่ได้ตั้ง = ยึดเรทเดือนก่อน) กดบันทึกแล้วตัวเลขทั้งหน้าเปลี่ยนตาม */
function AgencyRates({ report, onSaved }: { report: CostReport; onSaved: () => void }) {
  const id = useId();
  const toast = useToast();
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const rows = report.agencies.map((g) => {
    const text = typed[g.agency] ?? (g.rate === null ? "" : String(g.rate));
    return { ...g, text, next: parseRate(text) };
  });
  // เรทที่ยึดจากเดือนก่อน: ล้างช่องไม่มีผล (ไม่ได้ตั้งของเดือนนี้ไว้อยู่แล้ว) จึงไม่นับเป็นการแก้
  const changed = rows.filter((g) => !Number.isNaN(g.next) && g.next !== g.rate && !(g.next === null && g.from));
  const bad = rows.some((g) => Number.isNaN(g.next));

  async function save() {
    setSaving(true);
    try {
      const res = await api("/api/cost", { month: report.month, rates: changed.map((g) => ({ agency: g.agency, rate: g.next })) });
      if (!res.ok) throw new Error(res.message);
      toast("บันทึกเรท Agency แล้ว");
      onSaved();
      // เรทเปลี่ยน → สูตรเงินใน Forecast ของ Sum 2 ตาม (ล็อคแล้ว = ไม่แตะ)
      void syncForecast(report.month, toast).then(onSaved);
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="my-4 space-y-3 rounded-2xl border bg-card p-3 text-sm">
      <h2 className="text-base font-bold">เรท Agency {monthLabel(report.month)}</h2>
      {rows.map((g) => {
        const wrong = Number.isNaN(g.next);
        return (
          <div key={g.agency} className="flex flex-wrap items-center gap-2">
            <Label htmlFor={`${id}-${g.agency}`} className="w-32 font-semibold">{g.label}</Label>
            <Input
              id={`${id}-${g.agency}`}
              inputMode="decimal"
              value={g.text}
              onChange={(e) => setTyped((t) => ({ ...t, [g.agency]: e.target.value }))}
              placeholder="เรทต่อชั่วโมง (บาท)"
              aria-invalid={wrong}
              className="w-44"
            />
            <span className={cn("text-xs tabular-nums", wrong ? "font-semibold text-destructive" : "text-muted-foreground")}>
              {wrong ? "ตัวเลขไม่ถูกต้อง"
                : !g.next ? `${num(g.hours)} ชม. ในแพลน · ยังไม่ตั้งเรท`
                  : <>฿{g.next.toLocaleString("th-TH")}/ชม. × {num(g.hours)} ชม. = <strong className="text-foreground">{baht(g.next * g.hours)}</strong></>}
              {g.from && g.next === g.rate ? <> · ยึดเรท{monthLabel(g.from)}</> : null}
            </span>
          </div>
        );
      })}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          เดือนที่ไม่ได้ตั้ง = ยึดเรทเดือนก่อน แก้เฉพาะเดือนที่เรทเปลี่ยน · งบเปลี่ยนตามชั่วโมงที่ติ๊กในหน้าแพลน · บันทึกแล้ว Forecast ใน Sum 2 ตาม (ก่อนวันล็อค)
        </p>
        <Button disabled={saving || bad || !changed.length} onClick={save}>
          {saving ? <><Spinner />กำลังบันทึก...</> : "บันทึกเรท"}
        </Button>
      </div>
    </section>
  );
}
