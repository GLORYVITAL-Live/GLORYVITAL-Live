"use client";

import { costRatio, roiOf, rowCost, yearRows, type CostPoint, type CostSee } from "@/lib/cost-calc";
import { COST_VAR, PERIOD_TONE, TYPE_TONE } from "@/lib/cost-colors";
import { fmtMonthShort, money, monthLabel } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BarChart, ChangeText, Legend, LineChart, TableView, TipRow } from "@/components/LiveCharts";
import { LoadingBlock } from "@/components/shared";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";

// Cost ทั้งปีตามประเภทค่าใช้จ่าย: ใช้ทั้งหน้า Cost รายเดือน (ท้ายหน้า) และมุมมองรายปี (src/components/CostYear.tsx)

const baht = (n: number | null) => (n === null ? "-" : `฿${money(n)}`);
const pct = (x: number | null) => (x === null ? "-" : `${(x * 100).toFixed(1)}%`);
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
const shortMonth = (key: string) => fmtMonthShort.format(new Date(`${key}-01T12:00:00Z`));
export const axisBaht = (v: number) => (v >= 1_000_000 ? `฿${(v / 1_000_000).toLocaleString("th-TH", { maximumFractionDigits: 1 })}M` : v >= 1000 ? `฿${Math.round(v / 1000)}K` : `฿${Math.round(v)}`);

/** แท่งซ้อนตามประเภท (ส่วนที่บัญชีนี้เห็น): Mc / Admin + ค่ารถ / Agency */
export const typeSeries = (trend: CostPoint[], see: Pick<CostSee, "mc" | "admin" | "agency">) => [
  ...(see.mc ? [{ name: "Mc", color: COST_VAR[TYPE_TONE.mc], values: trend.map((p) => p.mc) }] : []),
  ...(see.admin ? [{ name: "Admin + ค่ารถ", color: COST_VAR[TYPE_TONE.admin], values: trend.map((p) => p.admin + p.travel) }] : []),
  ...(see.agency ? [{ name: "Agency", color: COST_VAR[TYPE_TONE.agency], values: trend.map((p) => p.agency) }] : []),
];

/**
 * Cost ทั้งปี: แท่งซ้อนรายเดือนตามประเภทค่าใช้จ่าย (ความสูง = Cost รวมจริง) + ROI รายเดือน + ตารางรายเดือน + ตารางแยกกลุ่ม
 *   month = เดือนที่เลือก (ชื่อตัวหนา) · มุมมองรายปีไม่ส่ง · roi / groups = false ไม่แสดงส่วนนั้น (มุมมองรายปีมีแยกแพลตฟอร์ม / ตารางกลุ่มเองแล้ว)
 */
export function TrendSection({ trend, see, month, year, title, roi: showRoi = true, groups: showGroups = true }: {
  trend: CostPoint[] | null; see: CostSee; month?: string; year: string; title?: string; roi?: boolean; groups?: boolean;
}) {
  if (!trend) return <LoadingBlock />;
  if (!trend.length) return null;
  const sum = (f: (p: CostPoint) => number) => trend.reduce((a, p) => a + f(p), 0);
  const yearCost = sum((p) => p.cost), yearForecast = sum((p) => p.forecast);
  const hasGmv = trend.some((p) => p.gmv !== null), yearGmv = hasGmv ? sum((p) => p.gmv ?? 0) : null;
  const byGroup = yearRows(trend);
  const series = typeSeries(trend, see);
  const at = month ? trend.findIndex((p) => p.month === month) : -1;
  const roi = trend.map((p) => roiOf(p.gmv, p.cost));
  // เฉลี่ยเฉพาะเดือนที่จบแล้วและไม่มีตัวเลขประมาณการ (ไม่ถึง 2 เดือน = ไม่มีเส้น)
  //   ใช้ผลรวมของส่วนที่บัญชีนี้เห็น (ความสูงแท่งจริง) ไม่ใช่ Cost รวม
  const shownCost = (i: number) => series.reduce((a, s) => a + (s.values[i] ?? 0), 0);
  const actual = trend.flatMap((p, i) => (!p.open && !p.forecast && shownCost(i) > 0 ? [shownCost(i)] : []));
  const actualAvg = actual.length > 1 ? actual.reduce((a, v) => a + v, 0) / actual.length : null;
  return (
    <section className="my-4 rounded-2xl border bg-card p-3 sm:p-4">
      <h2 className="font-bold">{title ?? `Cost ปี ${year}`}</h2>
      <p className="text-sm">
        รวม <b className="tabular-nums">{baht(yearCost)}</b>
        {see.gmv && yearGmv !== null ? <> · GMV <span className="tabular-nums">{baht(yearGmv)}</span> · Cost/GMV <b className="tabular-nums">{pct(costRatio(yearCost, yearGmv))}</b> · ROI <b className="tabular-nums">{roiText(roiOf(yearGmv, yearCost))}</b></> : null}
      </p>
      <p className="mb-2 text-xs text-muted-foreground">
        * = ยังไม่จบเดือน · ~ = มีตัวเลขประมาณการ (Forecast){yearForecast ? ` รวม ${baht(yearForecast)}` : ""}{at >= 0 ? " · ชื่อตัวหนา = เดือนที่เลือก" : ""}
      </p>
      <BarChart
        label={`Cost รายเดือน ปี ${year} แยกประเภท`}
        categories={trend.map((p) => `${shortMonth(p.month)}${p.open ? "*" : p.forecast ? "~" : ""}`)}
        tooltipTitles={trend.map((p) => `${monthLabel(p.month)}${p.open ? " (ยังไม่จบเดือน)" : p.forecast ? ` (ประมาณการ ${baht(p.forecast)})` : ""}`)}
        series={series}
        format={baht}
        formatAxis={axisBaht}
        highlight={at >= 0 ? at : undefined}
        stacked
        compare={false}
        // ลายทแยง = ตัวเลขยังไม่จบ (เดือนที่ยังไม่จบ / มี Forecast) · เส้นประ = เฉลี่ยของเดือนที่เป็นตัวเลขจริงทั้งเดือน
        hatched={trend.map((p) => p.open || p.forecast > 0)}
        avg={actualAvg === null ? null : { value: actualAvg, label: `เฉลี่ย ${axisBaht(actualAvg)}` }}
        extra={(i) => {
          const p = trend[i];
          return (
            <>
              {see.gmv && p.gmv !== null ? <TipRow label="GMV">{baht(p.gmv)}</TipRow> : null}
              {see.gmv && roi[i] !== null ? <TipRow label="ROI">{roiText(roi[i])}</TipRow> : null}
              {p.forecast ? <TipRow label="ในนี้เป็น Forecast">{baht(p.forecast)}</TipRow> : null}
            </>
          );
        }}
      />
      <div className="mt-1">
        <Legend
          series={series.length > 1 ? series : []}
          hatch={trend.some((p) => p.open || p.forecast > 0) ? "ยังไม่จบเดือน / มี Forecast" : undefined}
          avg={actualAvg === null ? undefined : "เฉลี่ยต่อเดือน (เดือนที่จบแล้ว ไม่มี Forecast)"}
        />
      </div>
      {showRoi && see.gmv && roi.some((v) => v !== null) ? (
        <>
          <h3 className="mt-4 text-sm font-semibold">ROI รายเดือน (GMV ÷ Cost)</h3>
          <p className="text-xs text-muted-foreground">จ่ายค่าทีมไลฟ์ ฿1 ได้ยอดขายกี่บาท · สูงขึ้น = คุ้มขึ้น{month && at > 0 && roi[at] !== null && roi[at - 1] !== null ? <> · {monthLabel(month)} เทียบเดือนก่อน <ChangeText cur={roi[at]} prev={roi[at - 1]} /></> : null}</p>
          <LineChart
            label={`ROI รายเดือน ปี ${year}`} height={200}
            categories={trend.map((p) => `${shortMonth(p.month)}${p.open ? "*" : p.forecast ? "~" : ""}`)}
            tooltipTitles={trend.map((p) => monthLabel(p.month))}
            series={[{ name: "ROI", color: COST_VAR[PERIOD_TONE.cur], values: roi }]}
            format={roiText} formatAxis={(v) => `×${v.toLocaleString("th-TH", { maximumFractionDigits: 1 })}`}
          />
        </>
      ) : null}
      <TableView title="ดูรายเดือนเป็นตาราง">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>เดือน</TableHead>
              {series.map((s) => <TableHead key={s.name} className="text-right">{s.name}</TableHead>)}
              <TableHead className="text-right">Cost รวม</TableHead>
              {see.gmv ? <><TableHead className="text-right">GMV</TableHead><TableHead className="text-right">Cost/GMV</TableHead><TableHead className="text-right">ROI</TableHead><TableHead className="text-right">ROI MoM</TableHead></> : null}
              <TableHead className="text-right">ในนี้เป็นประมาณการ</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {trend.map((p, i) => (
              <TableRow key={p.month}>
                <TableCell className={cn(i === at && "font-semibold")}>{monthLabel(p.month)}{p.open ? <span className="text-xs text-muted-foreground"> (ยังไม่จบ)</span> : null}</TableCell>
                {series.map((s) => <TableCell key={s.name} className="text-right tabular-nums">{baht(s.values[i])}</TableCell>)}
                <TableCell className="text-right font-semibold tabular-nums">{baht(p.cost)}</TableCell>
                {see.gmv ? (
                  <>
                    <TableCell className="text-right tabular-nums">{baht(p.gmv)}</TableCell><TableCell className="text-right tabular-nums">{pct(costRatio(p.cost, p.gmv))}</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{roiText(roi[i])}</TableCell>
                    <TableCell className="text-right">{i > 0 ? <ChangeText cur={roi[i]} prev={roi[i - 1]} /> : null}</TableCell>
                  </>
                ) : null}
                <TableCell className={cn("text-right tabular-nums", p.forecast ? "font-semibold text-warning-foreground" : "text-muted-foreground")}>{p.forecast ? baht(p.forecast) : "-"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableHead className="font-semibold text-foreground">รวม</TableHead>
              {series.map((s) => <TableCell key={s.name} className="text-right font-semibold tabular-nums">{baht(s.values.reduce<number>((a, v) => a + (v ?? 0), 0))}</TableCell>)}
              <TableCell className="text-right font-semibold tabular-nums">{baht(yearCost)}</TableCell>
              {see.gmv ? (
                <>
                  <TableCell className="text-right font-semibold tabular-nums">{baht(yearGmv)}</TableCell><TableCell className="text-right font-semibold tabular-nums">{pct(costRatio(yearCost, yearGmv))}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{roiText(roiOf(yearGmv, yearCost))}</TableCell><TableCell />
                </>
              ) : null}
              <TableCell className="text-right font-semibold tabular-nums">{yearForecast ? baht(yearForecast) : "-"}</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </TableView>
      {showGroups ? (
        <TableView title="ดูแยกกลุ่มทั้งปีเป็นตาราง">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>กลุ่ม</TableHead>
                <TableHead className="text-right">Cost</TableHead>
                <TableHead className="text-right">สัดส่วน</TableHead>
                <TableHead className="text-right">ในนี้เป็นประมาณการ</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {byGroup.filter((r) => rowCost(r)).map((r) => (
                <TableRow key={`${r.app}|${r.owner ?? ""}`}>
                  <TableCell>{r.app} · {r.label}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{baht(rowCost(r))}</TableCell>
                  <TableCell className="text-right tabular-nums">{pct(costRatio(rowCost(r), yearCost))}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", r.forecast ? "font-semibold text-warning-foreground" : "text-muted-foreground")}>{r.forecast ? baht(r.forecast) : "-"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableView>
      ) : null}
    </section>
  );
}
