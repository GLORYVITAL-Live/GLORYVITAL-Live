// สไลด์ "รายปี" (Analytics > Cost / ROI · ผู้ใช้ขอ 2026-12-02): ตัวเลขเดียวกับหน้าเว็บ (src/components/CostYear.tsx · src/lib/cost-year.ts)
//   ปก / ตัวเลขหลักทั้งปี / แยกตามแพลตฟอร์มและกลุ่ม / Cost รายเดือนตามประเภท / Cost + GMV รายเดือนแยกแพลตฟอร์ม / ROI รายเดือน (รวม + แพลตฟอร์ม)
//   / ตารางรายเดือน / ตารางแยกแพลตฟอร์มรายเดือน / Cost + GMV แยกกลุ่ม / Commit ชั่วโมงทั้งปี
//   แสดงเฉพาะส่วนที่บัญชีนี้ดูได้ (see) เหมือนหน้าเว็บ · สีโทนส้มดำ (src/lib/cost-colors.ts) · แพลตฟอร์ม TikTok ดำ / Shopee ส้ม

import type PptxGenJS from "pptxgenjs";
import { commitYearSlides, type CommitLoad } from "@/lib/commit-slides";
import { costRatio, costTotals, roiOf, rowCost, type CostPoint, type CostSee } from "@/lib/cost-calc";
import { COST_HEX } from "@/lib/cost-colors";
import { costTrendSlides, slideNote as note, tableHead as head } from "@/lib/cost-slides";
import { yearDetail, yearRangeText, type CostYearData } from "@/lib/cost-year";
import { PLATFORM_HEX } from "@/lib/platform-colors";
import {
  finish, newDeck, shapeBars, sparkline,
  SLIDE_C as C, SLIDE_FONT as FONT, SLIDE_H as H, SLIDE_M as M, SLIDE_W as W,
} from "@/lib/live-slides";

export type CostYearDeckInput = {
  year: string;
  data: CostYearData;
  see: CostSee;
  shortMonth: (key: string) => string;
  monthLabel: (key: string) => string;
  exportedAt: string;
  /** Commit ชั่วโมงของปีนี้ (src/lib/commit-hours.ts + error ตอนโหลด) · ไม่ส่ง = ไม่มีสไลด์ Commit */
  commit?: CommitLoad | null;
};

const baht = (v: number | null) => (v === null ? "-" : `฿${Math.round(v).toLocaleString("th-TH")}`);
const pctOf = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
const roiText = (v: number | null) => (v === null ? "-" : `×${v.toLocaleString("th-TH", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}`);

export async function buildCostYearDeck(o: CostYearDeckInput, target: "pptx" | "gslides" = "pptx"): Promise<Blob> {
  const { data: y, year, see } = o;
  const { total, months, apps } = y;
  const range = yearRangeText(months, o.shortMonth);
  const pres = await newDeck(`Cost / ROI ${year}`, `GLORY VITAL · Cost / ROI ปี ${year}`);
  const roi = roiOf(total.gmv, total.cost);
  const labels = months.map((p) => `${o.shortMonth(p.month)}${p.open ? "*" : p.forecast ? "~" : ""}`);
  const legend = `* = ยังไม่จบเดือน${total.forecast ? ` · ~ = มีตัวเลขประมาณการ (Forecast) รวม ${baht(total.forecast)}` : ""}`;
  const hatched = months.map((p) => p.open || p.forecast > 0);
  const gmvApps = see.gmv ? apps.filter((a) => a.total.gmv !== null) : [];
  const appHex = (app: string) => PLATFORM_HEX[app as keyof typeof PLATFORM_HEX] ?? C.muted;

  // 1) ปก: Cost รวม + ROI ทั้งปี
  {
    const s = pres.addSlide();
    s.background = { color: C.dark };
    s.addText("GLORY VITAL  ·  LIVE ANALYTICS", { x: M, y: 0.6, w: 8, h: 0.4, fontSize: 14, bold: true, color: C.pinkOnDark, charSpacing: 3, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText("Cost / ROI ทั้งปี", { x: M, y: 1.7, w: 7.6, h: 0.6, fontSize: 22, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText(`ปี ${year}`, { x: M, y: 2.3, w: 7.6, h: 1.4, fontSize: 44, bold: true, color: C.white, fontFace: FONT, margin: 0, valign: "top", fit: "shrink", isTextBox: true });
    s.addText(`${range}${range ? " · " : ""}${apps.map((a) => a.app).join(" + ")}`, { x: M, y: 3.9, w: 7.6, h: 0.5, fontSize: 15, color: C.mutedOnDark, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    s.addText(`ส่งออกเมื่อ ${o.exportedAt}`, { x: M, y: H - 0.9, w: 8, h: 0.35, fontSize: 11, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addShape(pres.ShapeType.roundRect, { x: 8.75, y: 1.7, w: 4.0, h: 3.6, fill: { color: "4A2236" }, line: { color: "4A2236" }, rectRadius: 0.15 });
    s.addText("Cost รวม", { x: 9.05, y: 1.95, w: 3.4, h: 0.4, fontSize: 16, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
    s.addText(baht(total.cost), { x: 9.05, y: 2.4, w: 3.4, h: 0.7, fontSize: 30, bold: true, color: C.white, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    if (see.gmv && roi !== null) {
      s.addText("ROI (GMV ÷ Cost)", { x: 9.05, y: 3.25, w: 3.4, h: 0.35, fontSize: 14, color: C.mutedOnDark, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(roiText(roi), { x: 9.05, y: 3.6, w: 3.4, h: 0.7, fontSize: 32, bold: true, color: C.pinkOnDark, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(`GMV ${baht(total.gmv)}`, { x: 9.05, y: 4.35, w: 3.4, h: 0.5, fontSize: 13, color: C.mutedOnDark, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
    }
  }

  // 2) ตัวเลขหลักทั้งปี (เหมือนการ์ดบนเว็บ) · เส้น / แท่งในการ์ด = ยอดรายเดือน
  {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`ตัวเลขหลัก ปี ${year}`, { placeholder: "title" });
    const spark = (f: (p: CostPoint) => number | null) => months.map(f);
    const share = (v: number) => (total.cost ? `${pctOf(v / total.cost)} ของ Cost` : "");
    type Kpi = { label: string; value: string; sub: string; spark: (number | null)[] };
    const kpis: Kpi[] = [
      { label: "Cost รวม", value: baht(total.cost), sub: [y.counted ? `เฉลี่ยเดือนละ ${baht(total.cost / y.counted)}` : "", total.forecast ? `ประมาณการ ${baht(total.forecast)}` : ""].filter(Boolean).join(" · "), spark: spark((p) => p.cost) },
      ...(see.gmv ? [
        {
          label: "Cost ต่อ GMV", value: pctOf(costRatio(total.cost, total.gmv)), spark: spark((p) => (p.cost ? costRatio(p.cost, p.gmv) : null)),
          sub: see.gmvApp ? `ดูได้เฉพาะ GMV ${see.gmvApp}` : total.gmv === null ? "ยังไม่มีไฟล์ Export" : `GMV ${baht(total.gmv)}`,
        },
        { label: "ROI (GMV ÷ Cost)", value: roiText(roi), sub: roi === null ? "" : `จ่าย ฿1 ได้ยอดขาย ${baht(roi)}`, spark: spark((p) => roiOf(p.gmv, p.cost)) },
      ] : []),
      ...(see.mc ? [{ label: "ค่าจ้าง Mc", value: baht(total.mc), sub: share(total.mc), spark: spark((p) => p.mc) }] : []),
      ...(see.admin ? [{
        label: "Admin + ค่ารถ", value: baht(total.admin + total.travel), spark: spark((p) => p.admin + p.travel),
        sub: [share(total.admin + total.travel), total.travel ? `ค่ารถ ${baht(total.travel)}` : ""].filter(Boolean).join(" · "),
      }] : []),
      ...(see.agency ? [{ label: "งบ Agency", value: baht(total.agency), sub: share(total.agency), spark: spark((p) => p.agency) }] : []),
    ];
    // ไม่เกิน 3 การ์ดต่อแถว · 5 การ์ด = Cost รวมกว้าง 2 ช่อง · 4 การ์ด = 2 × 2 (เหมือนสไลด์รายเดือน)
    const cols = kpis.length === 4 ? 2 : 3, gap = 0.3, cw = (W - 2 * M - (cols - 1) * gap) / cols, ch = 2.35;
    let slot = 0;
    kpis.forEach((k, i) => {
      const span = i === 0 && kpis.length === 5 ? 2 : 1;
      const x = M + (slot % cols) * (cw + gap), yy = 1.45 + Math.floor(slot / cols) * (ch + gap), w = cw * span + gap * (span - 1);
      slot += span;
      s.addShape(pres.ShapeType.roundRect, { x, y: yy, w, h: ch, fill: { color: C.tint }, line: { color: C.tint }, rectRadius: 0.12 });
      s.addText(k.label, { x: x + 0.25, y: yy + 0.15, w: w - 0.5, h: 0.35, fontSize: 13, color: C.muted, fontFace: FONT, margin: 0, isTextBox: true });
      s.addText(k.value, { x: x + 0.25, y: yy + 0.5, w: w - 0.5, h: 0.6, fontSize: 28, bold: true, color: C.text, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
      if (k.sub) s.addText(k.sub, { x: x + 0.25, y: yy + 1.15, w: w - 0.5, h: 0.3, fontSize: 12, color: C.muted, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
      sparkline(pres, s, { x: x + 0.25, y: yy + 1.65, w: w - 0.5, h: 0.5 }, k.spark, COST_HEX.orange);
    });
    note(s, `${range} · เส้นในการ์ด = ยอดรายเดือน · ไม่รวมเงินเดือน Mc / Admin ประจำ · ลำดับตัวเลข: ยอดจริงในชีต > ระบบคำนวณ > ประมาณการ`);
  }

  // 3) แยกตามแพลตฟอร์มและกลุ่ม ทั้งปี
  if (y.groups.length) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`แยกตามแพลตฟอร์มและกลุ่ม ปี ${year}`, { placeholder: "title" });
    const hasForecast = total.forecast > 0;
    const line = (label: string, detail: string, r: { cost: number; gmv: number | null; forecast: number }, band: boolean): PptxGenJS.TableRow => {
      const base = band ? { bold: true, fill: { color: C.tint } } : {};
      return [
        { text: band ? label : `   ${label}`, options: { ...base, align: "left" } },
        { text: detail, options: { ...base, align: "left", color: C.muted, fontSize: 10 } },
        { text: baht(r.cost), options: { ...base, align: "right", bold: true } },
        { text: r.cost ? pctOf(costRatio(r.cost, total.cost)) : "-", options: { ...base, align: "right" } },
        ...(see.gmv ? [
          { text: baht(r.gmv), options: { ...base, align: "right" as const } },
          { text: r.cost ? pctOf(costRatio(r.cost, r.gmv)) : "-", options: { ...base, align: "right" as const } },
          { text: roiText(roiOf(r.gmv, r.cost)), options: { ...base, align: "right" as const, bold: true } },
        ] : []),
        ...(hasForecast ? [{ text: r.forecast ? baht(r.forecast) : "-", options: { ...base, align: "right" as const, color: r.forecast ? C.down : C.muted } }] : []),
      ];
    };
    const rows: PptxGenJS.TableRow[] = [[
      head("กลุ่ม", "left"), head("ที่มาของ Cost", "left"), head("Cost"), head("สัดส่วน"),
      ...(see.gmv ? [head("GMV"), head("Cost/GMV"), head("ROI")] : []), ...(hasForecast ? [head("ประมาณการ")] : []),
    ]];
    for (const a of apps) {
      const list = y.groups.filter((r) => r.app === a.app);
      const sub = costTotals(list);
      rows.push(line(a.app, "", sub, true));
      for (const r of list) rows.push(line(r.label, yearDetail(r, baht), { cost: rowCost(r), gmv: r.gmv, forecast: r.forecast }, false));
    }
    rows.push(line("รวม", "", total, true));
    const widths = [2.2, 3.6, 1.45, 0.95, ...(see.gmv ? [1.6, 1.0, 0.9] : []), ...(hasForecast ? [1.3] : [])];
    const scale = (W - 2 * M) / widths.reduce((a, b) => a + b, 0);
    s.addTable(rows, {
      x: M, y: 1.4, w: W - 2 * M, colW: widths.map((c) => c * scale), fontSize: 11, fontFace: FONT, color: C.text, rowH: Math.min(0.4, 4.95 / rows.length),
      border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.06, 0, 0.06],
    });
    note(s, `${range} · งบ Agency = เรท × ชั่วโมงในแพลน (เดือนที่ยังไม่มียอดจริงในชีต) · GMV แยกตามเวลาในแพลน ไลฟ์ที่คร่อมหลายกลุ่มแบ่งตามนาที (ประมาณ)`);
  }

  // 4) Cost รายเดือนตามประเภท → (แทรก) Cost / GMV แยกแพลตฟอร์ม → ROI (รวม + แพลตฟอร์ม) → ตารางรายเดือน
  costTrendSlides(pres, target, {
    trend: months, see, shortMonth: o.shortMonth, monthLabel: o.monthLabel, groups: false,
    roiExtra: gmvApps.length > 1 && total.gmv !== null
      ? gmvApps.map((a) => ({ name: a.app, color: appHex(a.app), values: a.months.map((m) => roiOf(m.gmv, m.cost)) }))
      : [],
    afterCost: () => {
      const bars = (title: string, values: (a: (typeof apps)[number]) => number[], list: typeof apps, marks: boolean[], text: string) => {
        const s = pres.addSlide({ masterName: "CONTENT" });
        s.addText(title, { placeholder: "title" });
        s.addText(list.map((a) => `${a.app} ${baht(values(a).reduce((x, v) => x + v, 0))}`).join(" · "),
          { x: M, y: 1.2, w: W - 2 * M, h: 0.35, fontSize: 14, bold: true, color: C.text, fontFace: FONT, margin: 0, fit: "shrink", isTextBox: true });
        shapeBars(pres, s, {
          labels, box: { x: M, y: 1.55, w: W - 2 * M, h: 4.95 }, showValue: true, stacked: true, hatched: marks,
          series: list.map((a) => ({ name: a.app, color: appHex(a.app), values: values(a) })),
        });
        note(s, text);
      };
      bars(`Cost รายเดือน ปี ${year} แยกแพลตฟอร์ม`, (a) => a.months.map((m) => m.cost), apps, hatched, `${legend} · ลายทแยง = ยังไม่จบเดือน / มี Forecast`);
      if (gmvApps.length) {
        bars(`GMV รายเดือน ปี ${year} แยกแพลตฟอร์ม`, (a) => a.months.map((m) => m.gmv ?? 0), gmvApps, months.map((p) => p.open),
          `GMV จากไฟล์ Export${see.gmvApp ? ` (ดูได้เฉพาะ ${see.gmvApp})` : ""} · ลายทแยง = ยังไม่จบเดือน`);
      }
    },
  });

  // 5) ตารางแยกแพลตฟอร์มรายเดือน
  if (apps.length) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`แยกแพลตฟอร์มรายเดือน ปี ${year} (ตาราง)`, { placeholder: "title" });
    const rows: PptxGenJS.TableRow[] = [[
      head("เดือน", "left"), ...apps.flatMap((a) => [head(`Cost ${a.app}`), ...(see.gmv ? [head(`GMV ${a.app}`), head(`ROI ${a.app}`)] : [])]),
    ]];
    months.forEach((p, i) => rows.push([
      { text: `${o.monthLabel(p.month)}${p.open ? " (ยังไม่จบ)" : ""}`, options: { align: "left" } },
      ...apps.flatMap((a) => [
        { text: baht(a.months[i].cost), options: { align: "right" as const } },
        ...(see.gmv ? [
          { text: baht(a.months[i].gmv), options: { align: "right" as const } },
          { text: roiText(roiOf(a.months[i].gmv, a.months[i].cost)), options: { align: "right" as const, bold: true } },
        ] : []),
      ]),
    ]));
    const band = { bold: true, fill: { color: C.tint } };
    rows.push([
      { text: "รวม", options: { ...band, align: "left" } },
      ...apps.flatMap((a) => [
        { text: baht(a.total.cost), options: { ...band, align: "right" as const } },
        ...(see.gmv ? [
          { text: baht(a.total.gmv), options: { ...band, align: "right" as const } },
          { text: roiText(roiOf(a.total.gmv, a.total.cost)), options: { ...band, align: "right" as const } },
        ] : []),
      ]),
    ]);
    s.addTable(rows, {
      x: M, y: 1.4, w: W - 2 * M, fontSize: 11, fontFace: FONT, color: C.text, rowH: Math.min(0.36, 5.05 / rows.length),
      border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.06, 0, 0.06],
    });
    note(s, legend);
  }

  // 6) Cost / GMV แยกกลุ่มทั้งปี: คนละสเกล (GMV ใหญ่กว่า Cost หลายสิบเท่า แกนเดียวกันแท่ง Cost จะแบน)
  if (y.groups.length) {
    const s = pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Cost / GMV แยกกลุ่ม ปี ${year}`, { placeholder: "title" });
    const groupLabels = y.groups.map((r) => `${r.app === "Shopee" ? "SP" : "TT"} ${r.label.replace(/^Agency /, "")}`.slice(0, 14));
    const charts = [
      { title: "Cost", color: COST_HEX.orange, values: y.groups.map(rowCost) },
      ...(see.gmv && y.groups.some((r) => r.gmv) ? [{ title: "GMV", color: COST_HEX.ink, values: y.groups.map((r) => r.gmv ?? 0) }] : []),
    ];
    const gh = charts.length > 1 ? 2.45 : 4.9;
    charts.forEach((c, i) => {
      const top = 1.3 + i * (gh + 0.1);
      s.addText(c.title, { x: M, y: top, w: W - 2 * M, h: 0.28, fontSize: 13, bold: true, color: C.text, fontFace: FONT, margin: 0, isTextBox: true });
      shapeBars(pres, s, { labels: groupLabels, box: { x: M, y: top + 0.1, w: W - 2 * M, h: gh - 0.1 }, showValue: true, legend: false, series: [{ name: c.title, color: c.color, values: c.values }] });
    });
    note(s, `TT = TikTok · SP = Shopee · ${range} · ดูตัวเลขครบในสไลด์ "แยกตามแพลตฟอร์มและกลุ่ม"`);
  }

  // 7) Commit ชั่วโมงทั้งปี (ชั่วโมงไลฟ์เทียบ Target ในชีต Sum 2)
  if (o.commit) commitYearSlides({ pres, shortMonth: o.shortMonth, monthLabel: o.monthLabel }, o.commit, year);
  return finish(pres);
}
