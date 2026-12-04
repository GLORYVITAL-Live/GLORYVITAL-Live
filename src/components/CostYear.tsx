"use client";

import { Fragment, useEffect, useState, type ReactNode } from "react";
import { costRatio, costTotals, roiOf, rowCost, type CostPoint, type CostSee } from "@/lib/cost-calc";
import { TOTAL_LINE } from "@/lib/cost-colors";
import { costYear, costYearBook, yearDetail, yearRangeText, type CostYearData } from "@/lib/cost-year";
import { buildCostYearDeck } from "@/lib/cost-year-slides";
import { fmtMonthShort, money, monthKey, monthLabel } from "@/lib/format";
import { bkkStamp } from "@/lib/live-export";
import { PLATFORM_VAR } from "@/lib/platform-colors";
import { cn } from "@/lib/utils";
import { loadCommit } from "@/components/CommitHoursView";
import { axisBaht, TrendSection } from "@/components/CostTrend";
import { ExportMenu, SlidesMenu } from "@/components/ExportMenu";
import { BarChart, Legend, LineChart, TableView, TipRow } from "@/components/LiveCharts";
import { StatNumber, StatStrip } from "@/components/kpi";
import { PeriodBar } from "@/components/period-bar";
import { LoadError, LoadingBlock, StateBox, api } from "@/components/shared";
import { STICKY_CELL, STICKY_HEAD } from "@/components/SortHead";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

/**
 * Analytics > Cost / ROI > "รายปี" (ผู้ใช้ขอ 2026-12-02): Cost + GMV ทุกช่องทางทั้งปี · ส่งออก / สไลด์ได้ทั้งปี
 *   ตัวเลขชุดเดียวกับหน้ารายเดือน (/api/cost?trend=YYYY) · แสดงเฉพาะส่วนที่บัญชีนี้ดูได้ (see) เหมือนหน้ารายเดือน
 *   ไม่เทียบปีก่อน (ปีก่อนมีข้อมูลไม่ครบ — src/lib/cost-year.ts)
 */

const baht = (n: number | null) => (n === null ? "-" : `฿${money(n)}`);
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
const roiAxis = (v: number) => `×${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })}`;
const shortMonth = (key: string) => fmtMonthShort.format(new Date(`${key}-01T12:00:00Z`));
/** เซิร์ฟเวอร์เก่ายังไม่ส่ง see: เดาจากตัวเลข (มีค่า = ดูได้) */
const guessSee = (trend: CostPoint[]): CostSee => ({
  mc: trend.some((p) => p.mc), admin: trend.some((p) => p.admin || p.travel), agency: trend.some((p) => p.agency), gmv: trend.some((p) => p.rows.some((r) => r.gmv !== null)),
});

export function CostYear({ modes }: { modes?: ReactNode }) {
  const thisYear = monthKey().slice(0, 4);
  const [year, setYear] = useState(thisYear);
  const [state, setState] = useState<{ year: string; trend?: CostPoint[]; see?: CostSee; error?: string }>({ year: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    api<{ trend: CostPoint[]; see?: CostSee }>(`/api/cost?trend=${year}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setState({ year, trend: res.trend, see: res.see ?? guessSee(res.trend) });
      })
      .catch((err) => { if (alive) setState({ year, error: (err as Error).message }); });
    return () => { alive = false; };
  }, [year, attempt]);

  const bar = (actions?: ReactNode) => (
    <PeriodBar
      modes={modes} actions={actions}
      picker={<span className="px-2 font-bold tabular-nums">ปี {year}</span>}
      prev={{ label: "ปีก่อนหน้า", onClick: () => setYear(String(Number(year) - 1)) }}
      next={{ label: "ปีถัดไป", disabled: year >= thisYear, onClick: () => setYear(String(Number(year) + 1)) }}
    />
  );
  const trend = state.year === year ? state.trend : undefined;
  const see = state.see;
  if (!trend || !see) {
    return <>{bar()}{state.year === year && state.error ? <LoadError title="โหลด Cost รายปีไม่สำเร็จ" message={state.error} onRetry={() => setAttempt((n) => n + 1)} /> : <LoadingBlock />}</>;
  }
  if (!trend.some((p) => p.rows.length)) {
    return <>{bar()}<StateBox title={`ยังไม่มีค่าใช้จ่ายของปี ${year}`}>ลองเลือกปีอื่น</StateBox></>;
  }

  const y = costYear(trend);
  const { total } = y;
  const range = yearRangeText(trend, shortMonth);
  const roi = roiOf(total.gmv, total.cost);
  const share = (v: number) => (total.cost ? `${pct(v / total.cost)} ของ Cost` : "");
  // ตัวเลขหลักในแถบเดียว (เดิมการ์ดแยกใบ + ไอคอน + กราฟเล็ก) · Cost รวม = ตัวเลขนำ
  type Kpi = { label: string; value: number | null; format: (n: number) => string; note: string; roll?: boolean };
  const kpis: Kpi[] = [
    {
      label: "Cost รวม", value: total.cost, format: baht, roll: true,
      note: [y.counted ? `เฉลี่ยเดือนละ ${baht(total.cost / y.counted)}` : "", total.forecast ? `ประมาณการ ${baht(total.forecast)}` : ""].filter(Boolean).join(" · "),
    },
    ...(see.gmv ? [{
      label: "Cost ต่อ GMV", value: costRatio(total.cost, total.gmv), format: pct,
      note: see.gmvApp ? `ดูได้เฉพาะ GMV ${see.gmvApp} · ดู Cost/GMV รายแพลตฟอร์มในตาราง` : total.gmv === null ? "ยังไม่มีไฟล์ Export ของปีนี้" : `GMV ${baht(total.gmv)}`,
    }, {
      label: "ROI (GMV ÷ Cost)", value: roi, format: roiText, roll: true,
      note: roi === null ? "" : `จ่าย ฿1 ได้ยอดขาย ${baht(roi)}`,
    }] : []),
    ...(see.mc ? [{ label: "ค่าจ้าง Mc", value: total.mc, format: baht, note: share(total.mc) }] : []),
    ...(see.admin ? [{
      label: "Admin + ค่ารถ", value: total.admin + total.travel, format: baht,
      note: [share(total.admin + total.travel), total.travel ? `ค่ารถ ${baht(total.travel)}` : ""].filter(Boolean).join(" · "),
    }] : []),
    ...(see.agency ? [{ label: "งบ Agency", value: total.agency, format: baht, note: share(total.agency) }] : []),
  ];

  return (
    <div className="pb-10">
      {bar(<>
        <ExportMenu size="sm" label="ส่งออก" build={() => costYearBook(year, y, monthLabel, shortMonth)} />
        <SlidesMenu label="สไลด์" title={`GLORY Cost ROI ${year}`} build={async (target) => buildCostYearDeck({
          year, data: y, see, shortMonth, monthLabel, exportedAt: bkkStamp(new Date().toISOString()), commit: await loadCommit(year),
        }, target)} />
      </>)}

      <StatStrip
        className="mt-3"
        head={<>ทั้งปี {year}{range ? ` · ${range}` : ""} · ตัวเลขชุดเดียวกับหน้ารายเดือน (ยอดจริงในชีต &gt; ระบบคำนวณ &gt; ประมาณการ) · ไม่รวมเงินเดือน Mc / Admin ประจำ</>}
        cells={kpis.map((k) => ({
          key: k.label, label: k.label, value: <StatNumber value={k.value} format={k.format} roll={k.roll} empty="-" />, sub: k.note || undefined,
        }))}
      />

      <GroupTable y={y} see={see} year={year} />
      <TrendSection trend={trend} see={see} year={year} title={`Cost รายเดือน ปี ${year} แยกประเภท`} roi={false} groups={false} />
      <PlatformSection y={y} see={see} year={year} />
    </div>
  );
}

/** แยกตามแพลตฟอร์มและกลุ่ม ทั้งปี (เหมือนตารางของหน้ารายเดือน + สัดส่วน / ROI) */
function GroupTable({ y, see, year }: { y: CostYearData; see: CostSee; year: string }) {
  const { total } = y;
  return (
    <section className="my-4 rounded-2xl border bg-card p-3 sm:p-4">
      <h2 className="mb-2 font-bold">แยกตามแพลตฟอร์มและกลุ่ม ปี {year}</h2>
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className={STICKY_HEAD}>กลุ่ม</TableHead>
            <TableHead className="text-right">Cost</TableHead>
            <TableHead className="text-right">สัดส่วน</TableHead>
            {see.gmv ? <><TableHead className="text-right">GMV</TableHead><TableHead className="text-right">Cost/GMV</TableHead><TableHead className="text-right">ROI</TableHead></> : null}
          </TableRow>
        </TableHeader>
        <TableBody>
          {y.apps.map((a) => {
            const rows = y.groups.filter((r) => r.app === a.app);
            const sub = costTotals(rows);
            return (
              <Fragment key={a.app}>
                <TableRow className="bg-muted/50 font-semibold">
                  <TableCell className={cn(STICKY_CELL, "bg-muted")}>{a.app}</TableCell>
                  <TableCell className="text-right tabular-nums">{baht(sub.cost)}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(costRatio(sub.cost, total.cost))}</TableCell>
                  {see.gmv ? (
                    <>
                      <TableCell className="text-right tabular-nums">{baht(sub.gmv)}</TableCell>
                      <TableCell className="text-right tabular-nums">{sub.cost ? pct(costRatio(sub.cost, sub.gmv)) : "-"}</TableCell>
                      <TableCell className="text-right tabular-nums">{roiText(roiOf(sub.gmv, sub.cost))}</TableCell>
                    </>
                  ) : null}
                </TableRow>
                {rows.map((r) => (
                  <TableRow key={`${r.app}|${r.owner ?? ""}`}>
                    <TableCell className={cn(STICKY_CELL, "max-w-56 min-w-32 whitespace-normal")}>
                      <span className="block font-medium">{r.label}</span>
                      <span className="block text-xs text-muted-foreground">{yearDetail(r, (v) => baht(v))}</span>
                      {r.forecast ? <span className="block text-xs font-semibold text-warning-foreground">ประมาณการ {baht(r.forecast)}</span> : null}
                    </TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{baht(rowCost(r))}</TableCell>
                    <TableCell className="text-right tabular-nums">{rowCost(r) ? pct(costRatio(rowCost(r), total.cost)) : "-"}</TableCell>
                    {see.gmv ? (
                      <>
                        <TableCell className="text-right tabular-nums">{baht(r.gmv)}</TableCell>
                        <TableCell className="text-right tabular-nums">{rowCost(r) ? pct(costRatio(rowCost(r), r.gmv)) : "-"}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(r.gmv, rowCost(r)))}</TableCell>
                      </>
                    ) : null}
                  </TableRow>
                ))}
              </Fragment>
            );
          })}
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
            <TableCell className="text-right font-semibold tabular-nums">{baht(total.cost)}</TableCell>
            <TableCell />
            {see.gmv ? (
              <>
                <TableCell className="text-right font-semibold tabular-nums">{baht(total.gmv)}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{pct(costRatio(total.cost, total.gmv))}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(total.gmv, total.cost))}</TableCell>
              </>
            ) : null}
          </TableRow>
        </TableFooter>
      </Table>
      <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
        งบ Agency = เรท × ชั่วโมงในแพลน (เดือนที่ยังไม่มียอดจริงในชีต) · กลุ่มที่ไม่คิดค่าใช้จ่าย (เช่น Vis) มีแค่ GMV
        {see.gmv ? " · GMV แยกตามเวลาในแพลน ไลฟ์ที่คร่อมหลายกลุ่มแบ่งตามนาที (≈ ประมาณ)" : ""}
      </p>
    </section>
  );
}

/** แยกแพลตฟอร์มรายเดือน: Cost / GMV แท่งซ้อน (TikTok ดำ · Shopee ส้ม) + ROI รายแพลตฟอร์ม (เส้นประ = รวม) + ตาราง */
function PlatformSection({ y, see, year }: { y: CostYearData; see: CostSee; year: string }) {
  const { months, apps, total } = y;
  if (!apps.length) return null;
  const categories = months.map((p) => `${shortMonth(p.month)}${p.open ? "*" : p.forecast ? "~" : ""}`);
  const titles = months.map((p) => `${monthLabel(p.month)}${p.open ? " (ยังไม่จบเดือน)" : p.forecast ? ` (ประมาณการ ${baht(p.forecast)})` : ""}`);
  const costSeries = apps.map((a) => ({ name: a.app, color: PLATFORM_VAR[a.app], values: a.months.map((m) => m.cost) }));
  const gmvApps = see.gmv ? apps.filter((a) => a.total.gmv !== null) : [];
  const gmvSeries = gmvApps.map((a) => ({ name: a.app, color: PLATFORM_VAR[a.app], values: a.months.map((m) => m.gmv) }));
  const appRoi = gmvApps.map((a) => ({ name: a.app, color: PLATFORM_VAR[a.app], values: a.months.map((m) => roiOf(m.gmv, m.cost)) }))
    .filter((s) => s.values.some((v) => v !== null));
  const totalRoi = months.map((p) => roiOf(p.gmv, p.cost));
  // เส้นรวม = มี GMV รวม และมีมากกว่า 1 แพลตฟอร์ม (แพลตฟอร์มเดียว เส้นรวมทับเส้นเดียวกัน)
  const withTotal = total.gmv !== null && appRoi.length > 1;
  const roiSeries: { name: string; color: string; values: (number | null)[]; dash?: boolean }[] = [
    ...(withTotal ? [{ name: "รวม", color: TOTAL_LINE.var, dash: true, values: totalRoi }] : []),
    ...appRoi,
  ];
  return (
    <section className="@container my-4 rounded-2xl border bg-card p-3 sm:p-4">
      <h2 className="font-bold">แยกแพลตฟอร์มรายเดือน ปี {year}</h2>
      <p className="text-sm">
        {apps.map((a, i) => (
          <Fragment key={a.app}>
            {i ? " · " : ""}{a.app} <b className="tabular-nums">{baht(a.total.cost)}</b>
            {see.gmv && a.total.gmv !== null ? <> (ROI <b className="tabular-nums">{roiText(roiOf(a.total.gmv, a.total.cost))}</b>)</> : null}
          </Fragment>
        ))}
      </p>
      <p className="mb-2 text-xs text-muted-foreground">* = ยังไม่จบเดือน · ~ = มีตัวเลขประมาณการ (Forecast) · ชี้ / แตะแท่งดูตัวเลข</p>

      {/* จอกว้าง: Cost กับ GMV รายเดือนคู่กัน (เดือนเดียวกันอยู่ระดับเดียวกัน เทียบง่าย) */}
      <div className="grid grid-cols-1 gap-x-6 @4xl:grid-cols-2">
        <div className="min-w-0">
          <h3 className="mt-2 text-sm font-semibold">Cost รายเดือน แยกแพลตฟอร์ม</h3>
          <p className="text-xs text-muted-foreground">ค่าจ้าง Mc / Admin / ค่ารถ / งบ Agency</p>
          <BarChart
            label={`Cost รายเดือน ปี ${year} แยกแพลตฟอร์ม`} categories={categories} tooltipTitles={titles} series={costSeries}
            format={baht} formatAxis={axisBaht} stacked compare={false} hatched={months.map((p) => p.open || p.forecast > 0)}
            extra={(i) => (see.gmv && months[i].gmv !== null ? <TipRow label="ROI รวม">{roiText(totalRoi[i])}</TipRow> : null)}
          />
          <div className="mt-1"><Legend series={costSeries.length > 1 ? costSeries : []} hatch={months.some((p) => p.open || p.forecast > 0) ? "ยังไม่จบเดือน / มี Forecast" : undefined} /></div>
        </div>

        {gmvSeries.length ? (
          <div className="min-w-0">
            <h3 className="mt-4 text-sm font-semibold @4xl:mt-2">GMV รายเดือน แยกแพลตฟอร์ม</h3>
            <p className="text-xs text-muted-foreground">ยอดจากไฟล์ Export{see.gmvApp ? ` (ดูได้เฉพาะ ${see.gmvApp})` : ""}</p>
            <BarChart
              label={`GMV รายเดือน ปี ${year} แยกแพลตฟอร์ม`} categories={categories} tooltipTitles={titles} series={gmvSeries}
              format={baht} formatAxis={axisBaht} stacked compare={false} hatched={months.map((p) => p.open)}
            />
            <div className="mt-1"><Legend series={gmvSeries.length > 1 ? gmvSeries : []} /></div>
          </div>
        ) : null}
      </div>

      {roiSeries.length ? (
        <>
          <h3 className="mt-4 text-sm font-semibold">ROI รายเดือน แยกแพลตฟอร์ม (GMV ÷ Cost)</h3>
          <p className="text-xs text-muted-foreground">จ่าย ฿1 ได้ยอดขายกี่บาท · สูงขึ้น = คุ้มขึ้น{withTotal ? " · เส้นประ = รวมทุกแพลตฟอร์ม" : ""}</p>
          <LineChart
            label={`ROI รายเดือน ปี ${year} แยกแพลตฟอร์ม`} height={220} categories={categories} tooltipTitles={titles}
            series={roiSeries} format={roiText} formatAxis={roiAxis}
          />
          {roiSeries.length > 1 ? <div className="mt-1"><Legend line series={roiSeries} /></div> : null}
        </>
      ) : null}

      <TableView title="ดูแยกแพลตฟอร์มรายเดือนเป็นตาราง">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className={STICKY_HEAD}>เดือน</TableHead>
              {apps.map((a) => (
                <Fragment key={a.app}>
                  <TableHead className="text-right">Cost {a.app}</TableHead>
                  {see.gmv ? <><TableHead className="text-right">GMV {a.app}</TableHead><TableHead className="text-right">ROI {a.app}</TableHead></> : null}
                </Fragment>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {months.map((p, i) => (
              <TableRow key={p.month}>
                <TableCell className={STICKY_CELL}>{monthLabel(p.month)}{p.open ? <span className="text-xs text-muted-foreground"> (ยังไม่จบ)</span> : null}</TableCell>
                {apps.map((a) => (
                  <Fragment key={a.app}>
                    <TableCell className="text-right tabular-nums">{baht(a.months[i].cost)}</TableCell>
                    {see.gmv ? (
                      <>
                        <TableCell className="text-right tabular-nums">{baht(a.months[i].gmv)}</TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(a.months[i].gmv, a.months[i].cost))}</TableCell>
                      </>
                    ) : null}
                  </Fragment>
                ))}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableHead className={cn(STICKY_CELL, "font-semibold text-foreground")}>รวม</TableHead>
              {apps.map((a) => (
                <Fragment key={a.app}>
                  <TableCell className="text-right font-semibold tabular-nums">{baht(a.total.cost)}</TableCell>
                  {see.gmv ? (
                    <>
                      <TableCell className="text-right font-semibold tabular-nums">{baht(a.total.gmv)}</TableCell>
                      <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(a.total.gmv, a.total.cost))}</TableCell>
                    </>
                  ) : null}
                </Fragment>
              ))}
            </TableRow>
          </TableFooter>
        </Table>
      </TableView>
    </section>
  );
}
