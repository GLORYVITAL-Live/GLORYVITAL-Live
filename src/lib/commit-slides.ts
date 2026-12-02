// สไลด์ Commit ชั่วโมง (ผู้ใช้ขอ 2026-12-02 ใส่ทั้งสไลด์รายเดือน และภาพรวมรายปี) — ใช้ร่วมกันใน
//   สไลด์ Cost / ROI รายเดือน (src/lib/cost-slides.ts) และ Shopee รายปี (src/lib/cost-shopee-slides.ts)
//   ตัวเลขชุดเดียวกับมุมมอง "Commit ชั่วโมง" บนเว็บ (src/lib/commit-hours.ts)

import type PptxGenJS from "pptxgenjs";
import { STATUS_TEXT, diffText, hoursText, type CommitMonth, type CommitYear } from "@/lib/commit-hours";
import { SLIDE_C as C, SLIDE_FONT as FONT, SLIDE_M as M, SLIDE_W as W, shapeBars } from "@/lib/live-slides";

const pctOf = (v: number | null) => (v === null ? "-" : `${(v * 100).toFixed(1)}%`);
/** ชั่วโมงบนแท่ง: ทศนิยม 1 ตำแหน่ง (612.5 กับ 613 ปัดแล้วเท่ากัน อ่านผิดว่าตาม commit) */
const hrs1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString("th-TH");
const statusColor = (m: Pick<CommitMonth, "status">) => (m.status === "met" ? C.up : m.status === "short" ? C.down : C.muted);
const NOTE = "ชั่วโมงไลฟ์รวมของกลุ่ม (แถว Total ในตาราง HR แท็บ Sum 2) เทียบ Target ที่ commit · ไม่ได้ใส่ Target = เปลี่ยนวิธี commit ไม่นับ";

type Ctx = { pres: PptxGenJS; shortMonth: (key: string) => string; monthLabel: (key: string) => string };
/** ข้อมูลที่โหลดตอนกดสไลด์: error = โหลดไม่ได้ (ขึ้นหน้าบอกสาเหตุแทน ไม่หายเงียบ ๆ) */
export type CommitLoad = { groups: CommitYear[]; error: string | null };

/** หน้าบอกว่าไม่มีข้อมูล / โหลดไม่ได้ */
function infoSlide(ctx: Ctx, title: string, msg: string) {
  const s = ctx.pres.addSlide({ masterName: "CONTENT" });
  s.addText(title, { placeholder: "title" });
  text(s, msg, { x: M, y: 1.6, w: W - 2 * M, h: 1.2, fontSize: 18, color: C.text, valign: "top", fit: "shrink" });
  note(s, NOTE);
}

const text = (s: PptxGenJS.Slide, t: string | PptxGenJS.TextProps[], opts: PptxGenJS.TextPropsOptions) =>
  s.addText(t, { fontFace: FONT, margin: 0, isTextBox: true, ...opts });
const note = (s: PptxGenJS.Slide, t: string) => text(s, t, { x: M, y: 6.55, w: W - 2 * M, h: 0.35, fontSize: 11, italic: true, color: C.muted, fit: "shrink" });
const head = (t: string, align: "left" | "right" = "right") => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.pink }, align } });

/**
 * สไลด์รายเดือน: ทุกกลุ่มของเดือนนี้
 *   เดือนนี้ยังไม่มีชั่วโมงในชีต (เช่น ต้นเดือน) = ใช้เดือนล่าสุดก่อนหน้าที่มีข้อมูล และบอกในหัวข้อ · ไม่มีเลย / โหลดไม่ได้ = หน้าบอกสาเหตุ
 */
export function commitMonthSlide(ctx: Ctx, load: CommitLoad, selected: string) {
  if (load.error) return infoSlide(ctx, `Commit ชั่วโมง ${ctx.monthLabel(selected)}`, `โหลดข้อมูล Commit ชั่วโมงไม่สำเร็จ: ${load.error}`);
  const groups = load.groups;
  const has = [...new Set(groups.flatMap((g) => g.months.map((m) => m.month)))].filter((m) => m <= selected).sort();
  const month = has.includes(selected) ? selected : has[has.length - 1];
  if (!month) return infoSlide(ctx, `Commit ชั่วโมง ${ctx.monthLabel(selected)}`, `ยังไม่มีชั่วโมงของปีนี้ในตาราง HR แท็บ Sum 2 (แถว Total / Target)`);
  const list = groups.flatMap((g) => g.months.filter((m) => m.month === month));
  const s = ctx.pres.addSlide({ masterName: "CONTENT" });
  s.addText(`Commit ชั่วโมง ${ctx.monthLabel(month)}${month !== selected ? ` (${ctx.monthLabel(selected)} ยังไม่มีข้อมูลในชีต)` : ""}`, { placeholder: "title" });
  const withTarget = list.filter((m) => m.target !== null);
  if (withTarget.length) {
    shapeBars(ctx.pres, s, {
      labels: withTarget.map((m) => m.group), box: { x: M, y: 1.3, w: W - 2 * M, h: 2.7 }, showValue: true, change: false, format: (v) => `${hrs1(v)} ชม.`,
      series: [
        { name: "Target", color: C.muted, values: withTarget.map((m) => m.target ?? 0) },
        { name: list.some((m) => m.status === "plan") ? "ชั่วโมงจริง / แผน" : "ชั่วโมงจริง", color: C.pink, values: withTarget.map((m) => m.hours ?? 0) },
      ],
    });
  }
  s.addTable([
    [head("กลุ่ม", "left"), head("Target"), head("Actual"), head("Forecast"), head("ส่วนต่าง"), head("% commit"), head("สถานะ", "left")],
    ...list.map((m): PptxGenJS.TableRow => [
      { text: m.group, options: { bold: true } },
      { text: hoursText(m.target), options: { align: "right" } }, { text: hoursText(m.actual), options: { align: "right" } },
      { text: hoursText(m.forecast), options: { align: "right", color: C.muted } },
      { text: diffText(m.diff), options: { align: "right", bold: true, color: statusColor(m) } },
      { text: pctOf(m.pct), options: { align: "right" } },
      { text: STATUS_TEXT[m.status], options: { color: statusColor(m) } },
    ]),
  ], {
    x: M, y: withTarget.length ? 4.2 : 1.4, w: W - 2 * M, colW: [2.0, 1.5, 1.5, 1.5, 1.6, 1.4, W - 2 * M - 9.5], fontSize: 12, fontFace: FONT, color: C.text,
    rowH: 0.38, border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.08, 0, 0.08],
  });
  note(s, `${NOTE} · ยังไม่จบเดือน / ยังไม่กรอก Actual = เทียบตามแผน (Forecast)`);
}

/** สไลด์ภาพรวมรายปี: สรุปทุกกลุ่ม 1 หน้า + กลุ่มละ 1 หน้า (กราฟ Target เทียบชั่วโมงรายเดือน + ตาราง) · โหลดไม่ได้ / ไม่มีข้อมูล = หน้าบอกสาเหตุ */
export function commitYearSlides(ctx: Ctx, load: CommitLoad, year: string) {
  if (load.error) return infoSlide(ctx, `Commit ชั่วโมง ปี ${year}`, `โหลดข้อมูล Commit ชั่วโมงไม่สำเร็จ: ${load.error}`);
  const groups = load.groups;
  if (!groups.length) return infoSlide(ctx, `Commit ชั่วโมง ปี ${year}`, `ยังไม่มีชั่วโมงของปี ${year} ในตาราง HR แท็บ Sum 2 (แถว Total / Target)`);
  // สรุปทุกกลุ่ม (มีกลุ่มเดียว เช่น Shopee รายปี = ข้ามหน้านี้ ใช้หน้าของกลุ่มเลย)
  if (groups.length > 1) {
    const s = ctx.pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Commit ชั่วโมง ปี ${year}`, { placeholder: "title" });
    s.addTable([
      [head("กลุ่ม", "left"), head("Target ทั้งปี"), head("ชั่วโมงจริง"), head("เกิน / ขาด"), head("% commit"), head("ตาม commit"), head("เปลี่ยนวิธี commit", "left")],
      ...groups.map((g): PptxGenJS.TableRow => [
        { text: g.group, options: { bold: true } },
        { text: g.counted ? hoursText(g.target) : "-", options: { align: "right" } },
        { text: g.counted ? hoursText(g.actual) : "-", options: { align: "right" } },
        { text: g.counted ? diffText(g.diff) : "-", options: { align: "right", bold: true, color: !g.counted ? C.muted : g.diff >= 0 ? C.up : C.down } },
        { text: pctOf(g.pct), options: { align: "right" } },
        { text: g.counted ? `${g.metCount} / ${g.counted} เดือน` : "-", options: { align: "right" } },
        { text: g.changed.length ? g.changed.map(ctx.shortMonth).join(", ") : "-", options: { color: C.muted, fontSize: 11 } },
      ]),
    ], {
      x: M, y: 1.4, w: W - 2 * M, colW: [1.9, 1.6, 1.6, 1.5, 1.3, 1.5, W - 2 * M - 9.4], fontSize: 13, fontFace: FONT, color: C.text,
      rowH: 0.5, border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.08, 0, 0.08],
    });
    note(s, `${NOTE} · ยอดทั้งปีนับเฉพาะเดือนที่จบแล้ว มี Target และกรอก Actual แล้ว`);
  }
  for (const g of groups) {
    const ms = g.months;
    const s = ctx.pres.addSlide({ masterName: "CONTENT" });
    s.addText(`Commit ชั่วโมง ${g.group} ปี ${year}`, { placeholder: "title" });
    text(s, g.counted ? [
      { text: "ทั้งปี  ", options: { color: C.muted } }, { text: `${hoursText(g.actual)} จาก Target ${hoursText(g.target)}`, options: { bold: true } },
      { text: `   ${g.diff >= 0 ? "เกิน" : "ขาด"} `, options: { color: C.muted } },
      { text: `${diffText(g.diff)} (${pctOf(g.pct)})`, options: { bold: true, color: g.diff >= 0 ? C.up : C.down } },
      { text: `   ตาม commit ${g.metCount} / ${g.counted} เดือน`, options: { color: C.muted } },
    ] : "ยังไม่มีเดือนที่จบแล้วและมี Target ให้เทียบ (ไม่ได้ใส่ Target = เปลี่ยนวิธี commit)", { x: M, y: 1.2, w: W - 2 * M, h: 0.4, fontSize: 15, color: C.text, fit: "shrink" });
    const hasTarget = ms.some((m) => m.target !== null);
    if (hasTarget) {
      shapeBars(ctx.pres, s, {
        labels: ms.map((m) => `${ctx.shortMonth(m.month)}${m.status === "plan" ? "*" : ""}`), box: { x: M, y: 1.7, w: W - 2 * M, h: 2.85 }, showValue: true, change: false,
        hatched: ms.map((m) => m.status === "plan"), format: hrs1,
        series: [
          { name: "Target (ชม.)", color: C.muted, values: ms.map((m) => m.target ?? 0) },
          { name: "ชั่วโมงจริง / แผน", color: C.pink, values: ms.map((m) => m.hours ?? 0) },
        ],
      });
    }
    // ตารางแนวนอน: เดือนเป็นคอลัมน์
    const cell = (t: string, o: PptxGenJS.TableCellProps = {}) => ({ text: t, options: { align: "right" as const, ...o } });
    s.addTable([
      [head("", "left"), ...ms.map((m) => head(`${ctx.shortMonth(m.month)}${m.status === "plan" ? "*" : ""}`))],
      [{ text: "Target", options: { bold: true } }, ...ms.map((m) => cell(m.target === null ? "-" : `${Math.round(m.target)}`))],
      [{ text: "ชั่วโมง", options: { bold: true } }, ...ms.map((m) => cell(m.hours === null ? "-" : `${Math.round(m.hours * 10) / 10}`))],
      [{ text: "ส่วนต่าง", options: { bold: true } }, ...ms.map((m) => cell(m.diff === null ? (m.status === "changed" ? "ไม่มี Target" : "-") : diffText(m.diff).replace(" ชม.", ""), {
        bold: true, color: statusColor(m), fontSize: m.status === "changed" ? 8 : undefined,
      }))],
      [{ text: "% commit", options: { bold: true } }, ...ms.map((m) => cell(pctOf(m.pct)))],
    ], {
      x: M, y: hasTarget ? 4.7 : 1.8, w: W - 2 * M, fontSize: ms.length > 9 ? 10 : 11, fontFace: FONT, color: C.text, rowH: 0.3,
      colW: [1.3, ...ms.map(() => (W - 2 * M - 1.3) / ms.length)], border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.05, 0, 0.05],
    });
    note(s, `${NOTE} · * ยังไม่จบเดือน / ยังไม่กรอก Actual = แผน ไม่นับในยอดทั้งปี`);
  }
}
