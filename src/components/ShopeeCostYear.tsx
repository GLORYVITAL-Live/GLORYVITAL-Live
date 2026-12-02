"use client";

import { useEffect, useState } from "react";
import { Building2Icon, ChevronLeftIcon, ChevronRightIcon, MicIcon, PercentIcon, ShoppingBagIcon, TrendingUpIcon, WalletIcon, type LucideIcon } from "lucide-react";
import { costRatio, roiOf, type CostPoint } from "@/lib/cost-calc";
import { SHOPEE_DEFAULT_OFF, costGroups, freeGroupText, shopeeCostBook, shopeeGroups, shopeeScopeText, shopeeYear, type ShopeeCell } from "@/lib/cost-shopee";
import { buildShopeeCostDeck } from "@/lib/cost-shopee-slides";
import { fmtMonthShort, money, monthKey, monthLabel } from "@/lib/format";
import { useLocal, writeLocal } from "@/lib/hooks";
import { bkkStamp } from "@/lib/live-export";
import { cn } from "@/lib/utils";
import { loadCommit } from "@/components/CommitHoursView";
import { ExportMenu, SlidesMenu } from "@/components/ExportMenu";
import { BarChart, ChangeText, Legend, LineChart, TableView, TipRow } from "@/components/LiveCharts";
import { KpiCard } from "@/components/kpi";
import { IconButton, LoadError, LoadingBlock, StateBox, api } from "@/components/shared";
import { STICKY_CELL, STICKY_HEAD } from "@/components/SortHead";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";

/**
 * Analytics > Cost / ROI > "Shopee รายปี" (ผู้ใช้ขอ 2026-11-30 ให้สิงดึงไปทำสไลด์): Cost + GMV ของฝั่ง Shopee ทั้งปี แยกกลุ่ม
 *   ตัวเลขชุดเดียวกับ "Cost ปี ..." ของหน้า Cost (/api/cost?trend=YYYY) เฉพาะแถว Shopee — src/lib/cost-shopee.ts
 *   เลือกกลุ่มที่นับได้ (จำไว้ในเครื่อง) · ค่าเริ่มต้นนับทุกกลุ่มที่เห็น · ไม่นับทั้ง Cost และ GMV ของกลุ่มที่ปิด
 *   MCN: บัญชีที่ดูได้จำกัด (สิง) ไม่ได้รับจากเซิร์ฟเวอร์เลย จึงไม่มีปุ่ม MCN (ผู้ใช้ขอ 2026-12-01)
 */

const OFF_KEY = "glory_cost_shopee_off";
/** สีตามกลุ่ม (ไม่ตามยอด) — In house / Infinite / MCN เหมือนกราฟแยก Agency ของสถิติไลฟ์ · สไลด์ใช้ชุดเดียวกัน (shopeeHex) */
const SHOPEE_COLOR: Record<string, string> = { "In house": "var(--cost-mc)", Infinite: "var(--viz-prev)", MCN: "var(--cost-admin)", Vis: "var(--cost-agency)" };
const colorOf = (key: string) => SHOPEE_COLOR[key] ?? "var(--muted-foreground)";

const baht = (n: number | null) => (n === null ? "-" : `฿${money(n)}`);
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
const shortMonth = (key: string) => fmtMonthShort.format(new Date(`${key}-01T12:00:00Z`));
const axisBaht = (v: number) => (v >= 1_000_000 ? `฿${(v / 1_000_000).toLocaleString("th-TH", { maximumFractionDigits: 1 })}M` : v >= 1000 ? `฿${Math.round(v / 1000)}K` : `฿${Math.round(v)}`);

/** กลุ่มที่ไม่นับ: ยังไม่เคยเลือก = ค่าเริ่มต้น (นับทุกกลุ่ม) */
function readOff(saved: string | null) {
  if (saved === null) return SHOPEE_DEFAULT_OFF;
  try {
    const list = JSON.parse(saved);
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : SHOPEE_DEFAULT_OFF;
  } catch {
    return SHOPEE_DEFAULT_OFF;
  }
}

export function ShopeeCostYear() {
  const thisYear = monthKey().slice(0, 4);
  const [year, setYear] = useState(thisYear);
  const [state, setState] = useState<{ year: string; trend?: CostPoint[]; error?: string }>({ year: "" });
  const [attempt, setAttempt] = useState(0);
  const off = readOff(useLocal(OFF_KEY));

  useEffect(() => {
    let alive = true;
    api<{ trend: CostPoint[] }>(`/api/cost?trend=${year}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setState({ year, trend: res.trend });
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
  const trend = state.year === year ? state.trend : undefined;
  if (!trend) {
    return <>{nav}{state.year === year && state.error ? <LoadError title="โหลด Cost Shopee ไม่สำเร็จ" message={state.error} onRetry={() => setAttempt((n) => n + 1)} /> : <LoadingBlock />}</>;
  }

  const all = shopeeGroups(trend);
  if (!all.length) {
    return <>{nav}<StateBox title={`ยังไม่มีค่าใช้จ่าย Shopee ของปี ${year}`}>ลองเลือกปีอื่น (นับเฉพาะส่วนที่บัญชีนี้ดูได้: ค่าจ้าง Mc / งบ Agency)</StateBox></>;
  }
  const y = shopeeYear(trend, off);
  const { total, months } = y;
  const scope = shopeeScopeText(y);
  const hasGmv = total.gmv !== null;
  const roi = roiOf(total.gmv, total.cost);
  const rois = months.map((m) => roiOf(m.gmv, m.cost));
  const counted = months.filter((m) => m.cost > 0).length;
  const categories = months.map((m) => `${shortMonth(m.month)}${m.open ? "*" : m.forecast ? "~" : ""}`);
  const titles = months.map((m) => `${monthLabel(m.month)}${m.open ? " (ยังไม่จบเดือน)" : m.forecast ? ` (ประมาณการ ${baht(m.forecast)})` : ""}`);
  const hatched = months.map((m) => m.open || m.forecast > 0);
  const hasForecast = total.forecast > 0;
  const paid = costGroups(y);
  const free = freeGroupText(y);
  // กลุ่มที่ไม่มีค่าเลยทั้งปี (เช่น Cost ของ Vis) ไม่ต้องอยู่ในแท่ง / ตำนาน
  const seriesOf = (f: (c: ShopeeCell | undefined) => number | null) => y.groups
    .map((g) => ({ name: g.label, color: colorOf(g.key), values: months.map((m) => f(m.cells[g.key])) }))
    .filter((s) => s.values.some((v) => v));
  const costSeries = seriesOf((c) => c?.cost ?? null);
  const gmvSeries = seriesOf((c) => c?.gmv ?? null);
  const roiGroups = y.groups.length > 1
    ? y.groups.map((g) => ({ name: g.label, color: colorOf(g.key), values: months.map((m) => { const c = m.cells[g.key]; return c ? roiOf(c.gmv, c.cost) : null; }) }))
      .filter((s) => s.values.some((v) => v !== null))
    : [];
  // เฉลี่ยเฉพาะเดือนที่จบแล้วและไม่มี Forecast (ไม่ถึง 2 เดือน = ไม่มีเส้น)
  const actual = months.flatMap((m, i) => (!hatched[i] && m.cost > 0 ? [m.cost] : []));
  const avg = actual.length > 1 ? actual.reduce((a, v) => a + v, 0) / actual.length : null;
  const spark = (f: (m: (typeof months)[number]) => number | null) => (months.length > 1 ? months.map(f) : undefined);

  type Kpi = { label: string; icon: LucideIcon; value: number | null; format: (n: number) => string; note: string; spark?: (number | null)[]; kind: "line" | "bars"; roll?: boolean };
  const kpis: Kpi[] = [
    { label: "Cost รวม", icon: WalletIcon, value: total.cost, format: baht, note: counted ? `เฉลี่ยเดือนละ ${baht(total.cost / counted)}` : "", spark: spark((m) => m.cost), kind: "bars", roll: true },
    ...(hasGmv ? [
      { label: "GMV", icon: ShoppingBagIcon, value: total.gmv, format: baht, note: "", spark: spark((m) => m.gmv), kind: "bars" as const, roll: true },
      { label: "ROI (GMV ÷ Cost)", icon: TrendingUpIcon, value: roi, format: roiText, note: roi === null ? "" : `จ่าย ฿1 ได้ยอดขาย ${baht(roi)}`, spark: spark((m) => roiOf(m.gmv, m.cost)), kind: "line" as const, roll: true },
      { label: "Cost ต่อ GMV", icon: PercentIcon, value: costRatio(total.cost, total.gmv), format: pct, note: "ต่ำ = คุ้ม", spark: spark((m) => (m.cost ? costRatio(m.cost, m.gmv) : null)), kind: "line" as const },
    ] : []),
    { label: "ค่าจ้าง In house", icon: MicIcon, value: total.mc, format: baht, note: total.cost ? `${pct(total.mc / total.cost)} ของ Cost` : "", spark: spark((m) => m.mc), kind: "bars" },
    ...(total.agency ? [{ label: "งบ Agency", icon: Building2Icon, value: total.agency, format: baht, note: `${pct(total.agency / total.cost)} ของ Cost`, spark: spark((m) => m.agency), kind: "bars" as const }] : []),
  ];

  return (
    <div>
      {nav}
      {/* มือถือ: ปุ่มกลุ่มเต็มแถว (แคบแล้วปุ่มเรียงลงทีละอัน) ปุ่มส่งออก / สไลด์ ขึ้นแถวใหม่ชิดขวา */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="w-full min-w-0 sm:w-auto sm:flex-1">
          <p className="text-xs font-semibold text-muted-foreground">กลุ่มที่นับ (กดเพื่อเปิด / ปิด)</p>
          <ToggleGroup
            type="multiple" spacing={1} aria-label="กลุ่ม Shopee ที่นับ"
            value={y.groups.map((g) => g.key)}
            onValueChange={(on) => writeLocal(OFF_KEY, JSON.stringify(all.map((g) => g.key).filter((k) => !on.includes(k))))}
            className="mt-1 flex-wrap gap-1.5"
          >
            {all.map((g) => (
              <ToggleGroupItem
                key={g.key} value={g.key}
                className="rounded-full! border bg-card px-3 text-[13px] font-semibold text-muted-foreground data-[state=off]:line-through data-[state=on]:border-primary/40 data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!"
              >
                <span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: colorOf(g.key) }} />{g.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <ExportMenu size="sm" label="ส่งออก" build={() => shopeeCostBook(year, y, monthLabel)} />
          <SlidesMenu label="สไลด์" title={`GLORY Shopee Cost ROI ${year}`} build={async (target) => buildShopeeCostDeck({
            year, data: y, shortMonth, monthLabel, exportedAt: bkkStamp(new Date().toISOString()),
            commit: await loadCommit(year).then((c) => ({ ...c, groups: c.groups.filter((g) => g.group === "Shopee") })),
          }, target)} />
        </div>
      </div>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        เฉพาะฝั่ง Shopee · {scope} (ไม่นับทั้ง Cost และ GMV ของกลุ่มที่ปิด) · Cost = ค่าจ้าง In house + งบ Agency ตัวเลขชุดเดียวกับหน้า Cost รายเดือน
        (ยอดจริงในชีต &gt; ระบบคำนวณ &gt; ประมาณการ) · ไม่รวมเงินเดือน Mc ประจำ · ส่งออก / สไลด์ ได้ตามกลุ่มที่เลือก
        {free ? <span className="block font-semibold text-warning-foreground">{free}</span> : null}
      </p>

      {!y.groups.length ? (
        <StateBox title="ยังไม่ได้เลือกกลุ่ม">กดชื่อกลุ่มด้านบนเพื่อนับกลุ่มนั้น</StateBox>
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {kpis.map((k, i) => (
              <KpiCard
                key={k.label} index={i} icon={k.icon} label={k.label} value={k.value} format={k.format} empty="-" spark={k.spark} sparkKind={k.kind} roll={k.roll}
                className={cn(i === 0 && kpis.length % 2 === 1 && "max-sm:col-span-2")}
              >
                {k.note ? <span className="block text-muted-foreground">{k.note}</span> : null}
              </KpiCard>
            ))}
          </div>

          <section className="my-4 rounded-2xl border bg-card p-3">
            <h2 className="font-bold">Cost Shopee รายเดือน</h2>
            <p className="text-sm">
              รวม <b className="tabular-nums">{baht(total.cost)}</b>
              {hasGmv ? <> · GMV <span className="tabular-nums">{baht(total.gmv)}</span> · Cost/GMV <b className="tabular-nums">{pct(costRatio(total.cost, total.gmv))}</b> · ROI <b className="tabular-nums">{roiText(roi)}</b></> : null}
            </p>
            <p className="mb-2 text-xs text-muted-foreground">* = ยังไม่จบเดือน{hasForecast ? ` · ~ = มีตัวเลขประมาณการ (Forecast) รวม ${baht(total.forecast)}` : ""}</p>
            <BarChart
              label={`Cost Shopee รายเดือน ปี ${year} แยกกลุ่ม`} categories={categories} tooltipTitles={titles} series={costSeries}
              format={baht} formatAxis={axisBaht} stacked compare={false} hatched={hatched}
              avg={avg === null ? null : { value: avg, label: `เฉลี่ย ${axisBaht(avg)}` }}
              extra={(i) => (
                <>
                  {hasGmv && months[i].gmv !== null ? <TipRow label="GMV">{baht(months[i].gmv)}</TipRow> : null}
                  {hasGmv && rois[i] !== null ? <TipRow label="ROI">{roiText(rois[i])}</TipRow> : null}
                  {months[i].forecast ? <TipRow label="ในนี้เป็น Forecast">{baht(months[i].forecast)}</TipRow> : null}
                </>
              )}
            />
            <div className="mt-1">
              <Legend
                series={costSeries.length > 1 ? costSeries : []}
                hatch={hatched.some(Boolean) ? `ยังไม่จบเดือน${hasForecast ? " / มี Forecast" : ""}` : undefined}
                avg={avg === null ? undefined : `เฉลี่ยต่อเดือน (เดือนที่จบแล้ว${hasForecast ? " ไม่มี Forecast" : ""})`}
              />
            </div>

            {hasGmv ? (
              <>
                <h3 className="mt-4 text-sm font-semibold">GMV Shopee รายเดือน</h3>
                <p className="text-xs text-muted-foreground">ยอดจากไฟล์ Export แยกตามเวลาในแพลน / กลุ่มที่บันทึกไว้ของแต่ละไลฟ์</p>
                <BarChart
                  label={`GMV Shopee รายเดือน ปี ${year} แยกกลุ่ม`} categories={categories} tooltipTitles={titles} series={gmvSeries}
                  format={baht} formatAxis={axisBaht} stacked compare={false} hatched={months.map((m) => m.open)}
                />
                <div className="mt-1"><Legend series={gmvSeries.length > 1 ? gmvSeries : []} /></div>
              </>
            ) : null}

            {hasGmv && rois.some((v) => v !== null) ? (
              <>
                <h3 className="mt-4 text-sm font-semibold">ROI รายเดือน (GMV ÷ Cost)</h3>
                <p className="text-xs text-muted-foreground">จ่าย ฿1 ได้ยอดขายกี่บาท · สูงขึ้น = คุ้มขึ้น{roiGroups.length ? " · เส้นดำ = รวมทุกกลุ่มที่นับ" : ""}</p>
                <LineChart
                  label={`ROI Shopee รายเดือน ปี ${year}`} height={220} categories={categories} tooltipTitles={titles}
                  series={[{ name: roiGroups.length ? "รวม" : "ROI", color: roiGroups.length ? "var(--foreground)" : "var(--viz-cur)", values: rois }, ...roiGroups]}
                  format={roiText} formatAxis={(v) => `×${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })}`}
                />
                {roiGroups.length ? <div className="mt-1"><Legend line series={[{ name: "รวม", color: "var(--foreground)" }, ...roiGroups]} /></div> : null}
              </>
            ) : null}

            <TableView title="ดูรายเดือนเป็นตาราง">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className={STICKY_HEAD}>เดือน</TableHead>
                    {paid.map((g) => <TableHead key={g.key} className="text-right">{g.label}</TableHead>)}
                    <TableHead className="text-right">Cost รวม</TableHead>
                    {hasGmv ? <><TableHead className="text-right">GMV</TableHead><TableHead className="text-right">Cost/GMV</TableHead><TableHead className="text-right">ROI</TableHead><TableHead className="text-right">ROI MoM</TableHead></> : null}
                    {hasForecast ? <TableHead className="text-right">ในนี้เป็นประมาณการ</TableHead> : null}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {months.map((m, i) => (
                    <TableRow key={m.month}>
                      <TableCell className={STICKY_CELL}>{monthLabel(m.month)}{m.open ? <span className="text-xs text-muted-foreground"> (ยังไม่จบ)</span> : null}</TableCell>
                      {paid.map((g) => <TableCell key={g.key} className="text-right tabular-nums">{baht(m.cells[g.key]?.cost ?? 0)}</TableCell>)}
                      <TableCell className="text-right font-semibold tabular-nums">{baht(m.cost)}</TableCell>
                      {hasGmv ? (
                        <>
                          <TableCell className="text-right tabular-nums">{baht(m.gmv)}</TableCell>
                          <TableCell className="text-right tabular-nums">{m.cost ? pct(costRatio(m.cost, m.gmv)) : "-"}</TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">{roiText(rois[i])}</TableCell>
                          <TableCell className="text-right">{i > 0 ? <ChangeText cur={rois[i]} prev={rois[i - 1]} /> : null}</TableCell>
                        </>
                      ) : null}
                      {hasForecast ? <TableCell className={cn("text-right tabular-nums", m.forecast ? "font-semibold text-warning-foreground" : "text-muted-foreground")}>{m.forecast ? baht(m.forecast) : "-"}</TableCell> : null}
                    </TableRow>
                  ))}
                </TableBody>
                <TableFooter>
                  <TableRow>
                    <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
                    {paid.map((g) => <TableCell key={g.key} className="text-right font-semibold tabular-nums">{baht(g.cost)}</TableCell>)}
                    <TableCell className="text-right font-semibold tabular-nums">{baht(total.cost)}</TableCell>
                    {hasGmv ? (
                      <>
                        <TableCell className="text-right font-semibold tabular-nums">{baht(total.gmv)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{pct(costRatio(total.cost, total.gmv))}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{roiText(roi)}</TableCell><TableCell />
                      </>
                    ) : null}
                    {hasForecast ? <TableCell className="text-right font-semibold tabular-nums">{baht(total.forecast)}</TableCell> : null}
                  </TableRow>
                </TableFooter>
              </Table>
            </TableView>
          </section>

          <section className="my-4 rounded-2xl border bg-card p-3">
            <h2 className="mb-2 font-bold">แยกกลุ่มทั้งปี {year}</h2>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className={STICKY_HEAD}>กลุ่ม</TableHead>
                  <TableHead className="text-right">Cost</TableHead>
                  <TableHead className="text-right">สัดส่วน</TableHead>
                  {hasGmv ? <><TableHead className="text-right">GMV</TableHead><TableHead className="text-right">Cost/GMV</TableHead><TableHead className="text-right">ROI</TableHead></> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {y.byGroup.map((g) => (
                  <TableRow key={g.key}>
                    <TableCell className={STICKY_CELL}>
                      <span className="inline-flex items-center gap-1.5 font-medium"><span aria-hidden className="size-2.5 rounded-[3px]" style={{ background: colorOf(g.key) }} />{g.label}</span>
                      {g.forecast ? <span className="block text-xs font-semibold text-warning-foreground">ประมาณการ {baht(g.forecast)}</span> : null}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{baht(g.cost)}</TableCell>
                    <TableCell className="text-right tabular-nums">{pct(costRatio(g.cost, total.cost))}</TableCell>
                    {hasGmv ? (
                      <>
                        <TableCell className="text-right tabular-nums">{baht(g.gmv)}</TableCell>
                        <TableCell className="text-right tabular-nums">{g.cost ? pct(costRatio(g.cost, g.gmv)) : "-"}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(g.gmv, g.cost))}</TableCell>
                      </>
                    ) : null}
                  </TableRow>
                ))}
              </TableBody>
              <TableFooter>
                <TableRow>
                  <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
                  <TableCell className="text-right font-semibold tabular-nums">{baht(total.cost)}</TableCell>
                  <TableCell />
                  {hasGmv ? (
                    <>
                      <TableCell className="text-right font-semibold tabular-nums">{baht(total.gmv)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{pct(costRatio(total.cost, total.gmv))}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{roiText(roi)}</TableCell>
                    </>
                  ) : null}
                </TableRow>
              </TableFooter>
            </Table>
          </section>
        </>
      )}
    </div>
  );
}
