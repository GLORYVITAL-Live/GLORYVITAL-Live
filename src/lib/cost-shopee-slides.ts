// สไลด์ "Shopee รายปี" (Analytics > Cost / ROI): ตัวเลขเดียวกับหน้าเว็บ (src/components/ShopeeCostYear.tsx · src/lib/cost-shopee.ts)
//   ปก / ตัวเลขหลัก / Cost รายเดือน (แท่งซ้อนตามกลุ่ม) / GMV รายเดือน / ROI รายเดือน / ตารางรายเดือน / แยกกลุ่มทั้งปี / Commit ชั่วโมง Shopee

import type PptxGenJS from "pptxgenjs";
import { commitYearSlides, type CommitLoad } from "@/lib/commit-slides";
import { costRatio, roiOf } from "@/lib/cost-calc";
import { COST_HEX, TOTAL_LINE, shopeeGroupHex } from "@/lib/cost-colors";
import { costGroups, freeGroupText, shopeeScopeText, type ShopeeYear } from "@/lib/cost-shopee";
import {
  finish, lineChart, newDeck, pctColor, pctText, shapeBars, sparkline,
  SLIDE_C as C, SLIDE_FONT as FONT, SLIDE_H as H, SLIDE_M as M, SLIDE_W as W,
} from "@/lib/live-slides";

export type ShopeeDeckInput = {
  year: string;
  data: ShopeeYear;
  shortMonth: (key: string) => string;
  monthLabel: (key: string) => string;
  exportedAt: string;
  /** Commit ชั่วโมงของ Shopee ปีนี้ (src/lib/commit-hours.ts + error ตอนโหลด) · ไม่ส่ง = ไม่มีสไลด์ Commit */
  commit?: CommitLoad | null;
};

/** สีของกลุ่ม โทนส้มดำ (เหมือนเว็บ · src/lib/cost-colors.ts) */
const shopeeHex = shopeeGroupHex;

const baht = (v: number | null) => (v === null ? "-" : `฿${Math.round(v).toLocaleString("th-TH")}`);
const pctOf = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);
const changeOf = (a: number | null, b: number | null) => (a === null || b === null || !b ? null : a / b - 1);

export async function buildShopeeCostDeck(o: ShopeeDeckInput, target: "pptx" | "gslides" = "pptx"): Promise<Blob> {
  const { data: y, year } = o;
  const scope = shopeeScopeText(y);
  const pres = await newDeck(`Shopee Cost / ROI ${year}`, `GLORY VITAL · Shopee Cost / ROI ปี ${year} · ${scope}`);
  const head = (text: string, align: "left" | "right" = "right") => ({ text, options: { bold: true, color: C.white, fill: { color: C.pink }, align } });
  const note = (s: PptxGenJS.Slide, text: string) => s.addText(text, { x: M, y: 6.55, w: W - 2 * M, h: 0.35, fontSize: 11, italic: true, color: C.muted, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
  const roi = roiOf(y.total.gmv, y.total.cost);
  const rois = y.months.map((m) => roiOf(m.gmv, m.cost));
  const hasGmv = y.total.gmv !== null;
  const labels = y.months.map((m) => `${o.shortMonth(m.month)}${m.open ? "*" : m.forecast ? "~" : ""}`);
  const hatched = y.months.map((m) => m.open || m.forecast > 0);
  const first = y.months[0]?.month, last = y.months[y.months.length - 1];
  const range = first && last ? `${o.shortMonth(first)}–${o.shortMonth(last.month)}${last.open ? ` (${o.shortMonth(last.month)} ยังไม่จบเดือน)` : ""}` : "";
  const legend = `* = ยังไม่จบเดือน${y.total.forecast ? ` · ~ = มีตัวเลขประมาณการ (Forecast) รวม ${baht(y.total.forecast)}` : ""}`;
  const free = freeGroupText(y);
  const paid = costGroups(y);
  const hasForecast = y.total.forecast > 0;
  // กลุ่มที่ไม่มีค่าเลยทั้งปี (เช่น Cost ของ Vis) ไม่ต้องอยู่ในแท่ง / ตำนาน
  const groupSeries = (f: (key: string, i: number) => number) => y.groups
    .map((g) => ({ name: g.label, color: shopeeHex(g.key), values: y.months.map((_, i) => f(g.key, i)) }))
    .filter((sr) => sr.values.some((v) => v > 0));
  // เฉลี่ยเฉพาะเดือนที่จบแล้วและไม่มี Forecast (ไม่ถึง 2 เดือน = ไม่มีเส้น)
  const avgOf = (values: number[]) => {
    const list = values.filter((v, i) => !hatched[i] && v > 0);
    return list.length > 1 ? list.reduce((a, v) => a + v, 0) / list.length : null;
  };

  // 1) ปก
  {
    const s = pres.addSlide();
    s.background = { color: C.dark };
    s.addText("GLORY VITAL  ·  LIVE ANALYTICS", { x: M, y: 0.6, w: 8, h: 0.4, fontSize: 14, bold: true, color: C.pinkOnDark, charSpacing: 3, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText("Shopee Cost / ROI", { x: M, y: 1.7, w: 7.6, h: 0.6, fontSize: 22, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText(`ปี ${year}`, { x: M, y: 2.3, w: 7.6, h: 1.4, fontSize: 44, bold: true, color: C.white, fontFace: FONT, margin: 0, valign: "top", fit: "shrink", isTextBox: true });
    s.addText(`${range}${range ? " · " : ""}${scope}`, { x: M, y: 3.9, w: 7.6, h: 0.5, fontSize: 15, color: C.mutedOnDark, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    s.addText(`กลุ่มที่นับ: ${y.groups.map((g) => g.label).join(", ") || "-"}`, { x: M, y: 4.4, w: 7.6, h: 0.45, fontSize: 14, color: C.mutedOnDark, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    s.addText(`ส่งออกเมื่อ ${o.exportedAt}`, { x: M, y: H - 0.9, w: 8, h: 0.35, fontSize: 11, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addShape(pres.ShapeType.roundRect, { x: 8.75, y: 1.7, w: 4.0, h: 3.6, fill: { color: "4A2236" }, line: { color: "4A2236" }, rectRadius: 0.15 });
    s.addText("Cost รวม", { x: 9.05, y: 1.95, w: 3.4, h: 0.4, fontSize: 16, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText(baht(y.total.cost), { x: 9.05, y: 2.4, w: 3.4, h: 0.7, fontSize: 30, bold: true, color: C.white, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    if (hasGmv) {
      s.addText("ROI (GMV ÷ Cost)", { x: 9.05, y: 3.25, w: 3.4, h: 0.35, fontSize: 14, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(roiText(roi), { x: 9.05, y: 3.6, w: 3.4, h: 0.7, fontSize: 32, bold: true, color: C.pinkOnDark, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(`GMV ${baht(y.total.gmv)}`, { x: 9.05, y: 4.35, w: 3.4, h: 0.5, fontSize: 13, color: C.mutedOnDark, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    }
  }

  // 2) ตัวเลขหลักทั้งปี (เหมือนการ์ดบนเว็บ) · เส้นในการ์ด = ยอดรายเดือน
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`ตัวเลขหลัก Shopee ปี ${year}`, { placeholder: "title" });
    const n = y.months.filter((m) => m.cost > 0).length;
    type Kpi = { label: string; value: string; sub: string; spark: (number | null)[] };
    const kpis: Kpi[] = [
      { label: "Cost รวม", value: baht(y.total.cost), sub: n ? `เฉลี่ยเดือนละ ${baht(y.total.cost / n)}` : "", spark: y.months.map((m) => m.cost) },
      ...(hasGmv ? [
        { label: "GMV", value: baht(y.total.gmv), sub: "", spark: y.months.map((m) => m.gmv) },
        { label: "ROI (GMV ÷ Cost)", value: roiText(roi), sub: roi === null ? "" : `จ่าย ฿1 ได้ยอดขาย ${baht(roi)}`, spark: rois },
        { label: "Cost ต่อ GMV", value: pctOf(costRatio(y.total.cost, y.total.gmv)), sub: "ต่ำ = คุ้ม", spark: y.months.map((m) => (m.cost ? costRatio(m.cost, m.gmv) : null)) },
      ] : []),
      { label: "ค่าจ้าง In house", value: baht(y.total.mc), sub: y.total.cost ? `${pctOf(y.total.mc / y.total.cost)} ของ Cost` : "", spark: y.months.map((m) => m.mc) },
      ...(y.total.agency ? [{ label: "งบ Agency", value: baht(y.total.agency), sub: `${pctOf(y.total.agency / y.total.cost)} ของ Cost`, spark: y.months.map((m) => m.agency) }] : []),
    ];
    const cols = kpis.length === 4 ? 2 : 3, gap = 0.3, cw = (W - 2 * M - (cols - 1) * gap) / cols, ch = 2.35;
    kpis.forEach((k, i) => {
      const x = M + (i % cols) * (cw + gap), yy = 1.45 + Math.floor(i / cols) * (ch + gap);
      s.addShape(pres.ShapeType.roundRect, { x, y: yy, w: cw, h: ch, fill: { color: C.tint }, line: { color: C.tint }, rectRadius: 0.12 });
      s.addText(k.label, { x: x + 0.25, y: yy + 0.15, w: cw - 0.5, h: 0.35, fontSize: 13, color: C.muted, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(k.value, { x: x + 0.25, y: yy + 0.5, w: cw - 0.5, h: 0.6, fontSize: 28, bold: true, color: C.text, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
      if (k.sub) s.addText(k.sub, { x: x + 0.25, y: yy + 1.15, w: cw - 0.5, h: 0.3, fontSize: 12, color: C.muted, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
      sparkline(pres, s, { x: x + 0.25, y: yy + 1.65, w: cw - 0.5, h: 0.5 }, k.spark, COST_HEX.orange);
    });
    note(s, `${range} · ${scope} · เส้นในการ์ด = ยอดรายเดือน · ไม่รวมเงินเดือน Mc ประจำ${free ? ` · ${free}` : ""}`);
  }

  // 3) Cost รายเดือน: แท่งซ้อนตามกลุ่ม (ความสูง = Cost รวม)
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Cost Shopee รายเดือน ปี ${year}`, { placeholder: "title" });
    s.addText(`รวม ${baht(y.total.cost)}${hasGmv ? ` · GMV ${baht(y.total.gmv)} · Cost/GMV ${pctOf(costRatio(y.total.cost, y.total.gmv))} · ROI ${roiText(roi)}` : ""} · ${scope}`,
      { x: M, y: 1.2, w: W - 2 * M, h: 0.35, fontSize: 14, bold: true, color: C.text, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    const avg = avgOf(y.months.map((m) => m.cost));
    shapeBars(pres, s, {
      labels, box: { x: M, y: 1.55, w: W - 2 * M, h: 4.95 }, showValue: true, stacked: true, hatched,
      series: groupSeries((k, i) => y.months[i].cells[k]?.cost ?? 0),
      avg: avg === null ? null : { value: avg, label: `เฉลี่ยเดือนที่จบแล้ว ${baht(avg)}` },
    });
    note(s, `${legend} · ลายทแยง = ยังไม่จบเดือน${hasForecast ? " / มี Forecast" : ""}${avg === null ? "" : ` · เส้นประ = เฉลี่ยของเดือนที่จบแล้ว${hasForecast ? "และไม่มี Forecast" : ""}`}`);
  }

  // 4) GMV รายเดือน: แท่งซ้อนตามกลุ่ม
  if (hasGmv) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`GMV Shopee รายเดือน ปี ${year}`, { placeholder: "title" });
    s.addText(`รวม ${baht(y.total.gmv)} · ${scope}`, { x: M, y: 1.2, w: W - 2 * M, h: 0.35, fontSize: 14, bold: true, color: C.text, fontFace: FONT, margin: 0, isTextBox: true });
    shapeBars(pres, s, {
      labels, box: { x: M, y: 1.55, w: W - 2 * M, h: 4.95 }, showValue: true, stacked: true,
      hatched: y.months.map((m) => m.open), series: groupSeries((k, i) => y.months[i].cells[k]?.gmv ?? 0),
    });
    note(s, "GMV จากไฟล์ Export แยกตามเวลาในแพลน / กลุ่มที่บันทึกไว้ของแต่ละไลฟ์ · ลายทแยง = ยังไม่จบเดือน");
  }

  // 5) ROI รายเดือน: รวม + แต่ละกลุ่ม
  if (hasGmv && rois.some((v) => v !== null)) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`ROI Shopee รายเดือน ปี ${year} (GMV ÷ Cost)`, { placeholder: "title" });
    const perGroup = y.groups.length > 1
      ? y.groups.map((g) => ({ name: g.label, color: shopeeHex(g.key), values: y.months.map((m) => { const c = m.cells[g.key]; return c ? roiOf(c.gmv, c.cost) : null; }) }))
        .filter((sr) => sr.values.some((v) => v !== null))
      : [];
    lineChart(pres, s, target, {
      title: "ROI รายเดือน", labels, box: { x: M, y: 1.4, w: W - 2 * M, h: 5.05 },
      series: [perGroup.length ? { name: "รวม", color: TOTAL_LINE.hex, dash: true, values: rois } : { name: "ROI", color: COST_HEX.orange, values: rois }, ...perGroup],
      format: { code: '"×"0.0', fn: (v) => `×${v.toFixed(1)}` },
    });
    note(s, `จ่าย ฿1 ได้ยอดขายกี่บาท · สูงขึ้น = คุ้มขึ้น${perGroup.length ? " · เส้นประ = รวมทุกกลุ่มที่นับ" : ""} · ${legend}${free ? ` · ${free}` : ""}`);
  }

  // 6) ตารางรายเดือน
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Cost Shopee รายเดือน ปี ${year} (ตาราง)`, { placeholder: "title" });
    const rows: PptxGenJS.TableRow[] = [[
      head("เดือน", "left"), ...paid.map((g) => head(g.label)), head("Cost รวม"),
      ...(hasGmv ? [head("GMV"), head("Cost/GMV"), head("ROI"), head("ROI MoM")] : []), ...(hasForecast ? [head("ประมาณการ")] : []),
    ]];
    y.months.forEach((m, i) => {
      const c = i ? changeOf(rois[i], rois[i - 1]) : null;
      rows.push([
        { text: `${o.shortMonth(m.month)} ${m.month.slice(0, 4)}${m.open ? " (ยังไม่จบ)" : ""}`, options: { align: "left" } },
        ...paid.map((g) => ({ text: baht(m.cells[g.key]?.cost ?? 0), options: { align: "right" as const } })),
        { text: baht(m.cost), options: { align: "right", bold: true } },
        ...(hasGmv ? [
          { text: baht(m.gmv), options: { align: "right" as const } },
          { text: m.cost ? pctOf(costRatio(m.cost, m.gmv)) : "-", options: { align: "right" as const } },
          { text: roiText(rois[i]), options: { align: "right" as const, bold: true } },
          { text: c === null ? "-" : pctText(c), options: { align: "right" as const, bold: c !== null, color: pctColor(c) } },
        ] : []),
        ...(hasForecast ? [{ text: m.forecast ? baht(m.forecast) : "-", options: { align: "right" as const, color: m.forecast ? C.down : C.muted } }] : []),
      ]);
    });
    const band = { bold: true, fill: { color: C.tint } };
    rows.push([
      { text: "รวม", options: { ...band, align: "left" } },
      ...paid.map((g) => ({ text: baht(g.cost), options: { ...band, align: "right" as const } })),
      { text: baht(y.total.cost), options: { ...band, align: "right" } },
      ...(hasGmv ? [
        { text: baht(y.total.gmv), options: { ...band, align: "right" as const } },
        { text: pctOf(costRatio(y.total.cost, y.total.gmv)), options: { ...band, align: "right" as const } },
        { text: roiText(roi), options: { ...band, align: "right" as const } },
        { text: "", options: band },
      ] : []),
      ...(hasForecast ? [{ text: baht(y.total.forecast), options: { ...band, align: "right" as const } }] : []),
    ]);
    s.addTable(rows, {
      x: M, y: 1.4, w: W - 2 * M, fontSize: 11, fontFace: FONT, color: C.text, rowH: Math.min(0.36, 5.05 / rows.length),
      border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.06, 0, 0.06],
    });
    note(s, [scope, legend, free].filter(Boolean).join(" · "));
  }

  // 7) แยกกลุ่มทั้งปี: แท่ง Cost (บน) / GMV (ล่าง) คนละสเกล (GMV ใหญ่กว่า Cost ~40 เท่า แกนเดียวกันแท่ง Cost จะแบน) + ตาราง
  if (y.byGroup.length) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Shopee แยกกลุ่ม ปี ${year}`, { placeholder: "title" });
    const labels = y.byGroup.map((g) => g.label.replace(/^Agency /, "").slice(0, 14));
    const charts = [
      { title: "Cost", color: COST_HEX.orange, values: y.byGroup.map((g) => g.cost) },
      ...(hasGmv ? [{ title: "GMV", color: COST_HEX.ink, values: y.byGroup.map((g) => g.gmv ?? 0) }] : []),
    ];
    const gh = charts.length > 1 ? 2.45 : 4.9;
    charts.forEach((c, i) => {
      const top = 1.3 + i * (gh + 0.1);
      s.addText(c.title, { x: M, y: top, w: 6.0, h: 0.28, fontSize: 13, bold: true, color: C.text, fontFace: FONT, margin: 0, isTextBox: true });
      shapeBars(pres, s, { labels, box: { x: M, y: top + 0.1, w: 6.0, h: gh - 0.1 }, showValue: true, legend: false, series: [{ name: c.title, color: c.color, values: c.values }] });
    });
    s.addTable([
      [head("กลุ่ม", "left"), head("Cost"), head("สัดส่วน"), ...(hasGmv ? [head("GMV"), head("ROI")] : []), ...(hasForecast ? [head("ประมาณการ")] : [])],
      ...y.byGroup.map((g): PptxGenJS.TableRow => [
        { text: g.label, options: { align: "left" } },
        { text: baht(g.cost), options: { align: "right", bold: true } },
        { text: pctOf(costRatio(g.cost, y.total.cost)), options: { align: "right" } },
        ...(hasGmv ? [
          { text: baht(g.gmv), options: { align: "right" as const } },
          { text: roiText(roiOf(g.gmv, g.cost)), options: { align: "right" as const, bold: true } },
        ] : []),
        ...(hasForecast ? [{ text: g.forecast ? baht(g.forecast) : "-", options: { align: "right" as const, color: g.forecast ? C.down : C.muted } }] : []),
      ]),
      [
        { text: "รวม", options: { align: "left", bold: true, fill: { color: C.tint } } },
        { text: baht(y.total.cost), options: { align: "right", bold: true, fill: { color: C.tint } } },
        { text: "", options: { fill: { color: C.tint } } },
        ...(hasGmv ? [
          { text: baht(y.total.gmv), options: { align: "right" as const, bold: true, fill: { color: C.tint } } },
          { text: roiText(roi), options: { align: "right" as const, bold: true, fill: { color: C.tint } } },
        ] : []),
        ...(hasForecast ? [{ text: baht(y.total.forecast), options: { align: "right" as const, bold: true, fill: { color: C.tint } } }] : []),
      ],
    ], {
      // GMV รวม 9 หลักตัวหนาต้องไม่ตัดบรรทัด: คอลัมน์ GMV กว้างกว่าคอลัมน์อื่น แล้วขยายทั้งชุดให้เต็มที่ว่าง
      x: 6.9, y: 1.4, w: W - M - 6.9, colW: (() => {
        const widths = [1.5, 1.15, 0.75, ...(hasGmv ? [1.55, 0.75] : []), ...(hasForecast ? [1.0] : [])];
        const k = (W - M - 6.9) / widths.reduce((a, b) => a + b, 0);
        return widths.map((v) => v * k);
      })(),
      fontSize: 11, fontFace: FONT, color: C.text,
      rowH: Math.min(0.42, 5.0 / (y.byGroup.length + 2)), border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.06, 0, 0.06],
    });
    note(s, [scope, legend, free].filter(Boolean).join(" · "));
  }

  // 8) Commit ชั่วโมง Shopee ทั้งปี (ชั่วโมงไลฟ์เทียบ Target ในชีต Sum 2)
  if (o.commit) commitYearSlides({ pres, shortMonth: o.shortMonth, monthLabel: o.monthLabel }, o.commit, year);
  return finish(pres);
}
