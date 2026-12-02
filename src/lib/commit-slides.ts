// สไลด์ Commit ชั่วโมง (ผู้ใช้ขอ 2026-12-02 ใส่ทั้งสไลด์รายเดือน และภาพรวมรายปี) — ใช้ร่วมกันใน
//   สไลด์ Cost / ROI รายเดือน (src/lib/cost-slides.ts) และ Shopee รายปี (src/lib/cost-shopee-slides.ts)
//   ตัวเลขชุดเดียวกับมุมมอง "Commit ชั่วโมง" บนเว็บ (src/lib/commit-hours.ts)

import type PptxGenJS from "pptxgenjs";
import { STATUS_TEXT, commitTotal, diffText, hoursText, isOpenMonth, monthRanges, type CommitMonth, type CommitTotal, type CommitYear } from "@/lib/commit-hours";
import type { ExportBook } from "@/lib/export";
import { PLATFORM_HEX, PLATFORM_SOFT_HEX, platformOfLabel } from "@/lib/platform-colors";
import { SLIDE_C as C, SLIDE_FONT as FONT, SLIDE_H as H, SLIDE_M as M, SLIDE_W as W, finish, newDeck, shapeBars } from "@/lib/live-slides";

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
/** "Shopee ม.ค.–พ.ย. (11 เดือน) + TikTok ม.ค.–ส.ค. (8 เดือน)" */
const partsText = (t: CommitTotal, short: (key: string) => string) =>
  t.parts.map((p) => `${p.group} ${monthRanges(p.months, short)} (${p.months.length} เดือน)`).join(" + ");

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
  // กราฟกลุ่มละช่อง สีตามแพลตฟอร์ม (Shopee ส้ม / TikTok ดำ) · Target = สีจางของแพลตฟอร์มเดียวกัน
  const gap = 0.4, cw = (W - 2 * M - gap * (withTarget.length - 1)) / Math.max(1, withTarget.length);
  withTarget.forEach((m, i) => {
    const plat = platformOfLabel(m.group);
    shapeBars(ctx.pres, s, {
      labels: [m.group], box: { x: M + i * (cw + gap), y: 1.3, w: cw, h: 2.7 }, showValue: true, change: false, format: (v) => `${hrs1(v)} ชม.`,
      series: [
        { name: "Target", color: PLATFORM_SOFT_HEX[plat], values: [m.target ?? 0] },
        { name: m.status === "plan" ? "ชั่วโมงจริง / แผน" : "ชั่วโมงจริง", color: PLATFORM_HEX[plat], values: [m.hours ?? 0] },
      ],
    });
  });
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
    // แถวรวมทุกแพลตฟอร์ม (+ ช่วงเดียวกัน ถ้าแต่ละกลุ่มนับไม่เท่ากัน) · พื้นจาง ตัวหนา
    const total = commitTotal(groups);
    const sumRow = (label: string, v: { target: number; actual: number; diff: number; pct: number | null }): PptxGenJS.TableRow => {
      const o = { bold: true, fill: { color: C.tint } };
      return [
        { text: label, options: o },
        { text: hoursText(v.target), options: { ...o, align: "right" } }, { text: hoursText(v.actual), options: { ...o, align: "right" } },
        { text: diffText(v.diff), options: { ...o, align: "right", color: v.diff >= 0 ? C.up : C.down } },
        { text: pctOf(v.pct), options: { ...o, align: "right", color: v.pct !== null && v.pct >= 1 ? C.up : C.down } },
        { text: "-", options: { ...o, align: "right", bold: false, color: C.muted } }, { text: "-", options: { ...o, bold: false, color: C.muted } },
      ];
    };
    const totalRows = total ? [
      sumRow("รวมทุกแพลตฟอร์ม", total),
      ...(total.same ? [sumRow(`ช่วงเดียวกัน ${monthRanges(total.same.months, ctx.shortMonth)}`, total.same)] : []),
    ] : [];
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
      ...totalRows,
    ], {
      x: M, y: 1.4, w: W - 2 * M, colW: [2.4, 1.5, 1.5, 1.4, 1.3, 1.4, W - 2 * M - 9.5], fontSize: 13, fontFace: FONT, color: C.text,
      rowH: 0.5, border: { type: "solid", pt: 0.5, color: C.grid }, valign: "middle", margin: [0, 0.08, 0, 0.08],
    });
    if (total) {
      text(s, [
        { text: "รวมทุกแพลตฟอร์ม = ", options: { color: C.muted } }, { text: partsText(total, ctx.shortMonth), options: { bold: true } },
        { text: `${total.excluded.length ? ` · ไม่นับ ${total.excluded.join(", ")} (ไม่มีเดือนที่มี Target)` : ""}\n`, options: { color: C.muted } },
        { text: "% = รวมชั่วโมงจริง ÷ รวม Target (ถ่วงตามชั่วโมง ไม่ใช่เฉลี่ย % ของแต่ละกลุ่ม)", options: { color: C.muted } },
        ...(total.same ? [{ text: ` · ช่วงเดียวกัน = เดือนที่ทุกกลุ่มมี Target`, options: { color: C.muted } }] : []),
      ], { x: M, y: 1.4 + 0.5 * (groups.length + 1 + totalRows.length) + 0.2, w: W - 2 * M, h: 0.7, fontSize: 12, color: C.text, valign: "top", fit: "shrink" });
    }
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
        labels: ms.map((m) => `${ctx.shortMonth(m.month)}${isOpenMonth(m) ? "*" : ""}`), box: { x: M, y: 1.7, w: W - 2 * M, h: 2.85 }, showValue: true, change: false,
        hatched: ms.map(isOpenMonth), format: hrs1,
        series: [
          { name: "Target (ชม.)", color: PLATFORM_SOFT_HEX[platformOfLabel(g.group)], values: ms.map((m) => m.target ?? 0) },
          { name: "ชั่วโมงจริง / แผน", color: PLATFORM_HEX[platformOfLabel(g.group)], values: ms.map((m) => m.hours ?? 0) },
        ],
      });
    }
    // ตารางแนวนอน: เดือนเป็นคอลัมน์
    const cell = (t: string, o: PptxGenJS.TableCellProps = {}) => ({ text: t, options: { align: "right" as const, ...o } });
    s.addTable([
      [head("", "left"), ...ms.map((m) => head(`${ctx.shortMonth(m.month)}${isOpenMonth(m) ? "*" : ""}`))],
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

// ---------- ชุดสไลด์ / ไฟล์ตัวเลขของมุมมอง "Commit ชั่วโมง" (ผู้ใช้ขอ 2026-12-02: หน้านี้ไม่มีปุ่มสไลด์) ----------

export type CommitDeckInput = {
  year: string;
  groups: CommitYear[];
  /** เดือนของหน้ารายเดือน (ไม่มีข้อมูล = ใช้เดือนล่าสุดก่อนหน้าที่มี) */
  month: string;
  shortMonth: (key: string) => string;
  monthLabel: (key: string) => string;
  exportedAt: string;
};

/** ปก · Commit ของเดือน · ภาพรวมทั้งปี (สรุปทุกกลุ่ม + กลุ่มละหน้า) */
export async function buildCommitDeck(o: CommitDeckInput): Promise<Blob> {
  const pres = await newDeck(`Commit ชั่วโมง ปี ${o.year}`, `GLORY VITAL · Commit ชั่วโมง ปี ${o.year}`);
  const ctx: Ctx = { pres, shortMonth: o.shortMonth, monthLabel: o.monthLabel };
  // ปก: ทั้งปีของแต่ละกลุ่ม
  {
    const s = pres.addSlide();
    s.background = { color: C.dark };
    text(s, "GLORY VITAL  ·  Commit ชั่วโมงไลฟ์", { x: M, y: 0.6, w: 8, h: 0.4, fontSize: 14, bold: true, color: C.pinkOnDark, charSpacing: 3 });
    text(s, `ปี ${o.year}`, { x: M, y: 1.7, w: 7.6, h: 1.2, fontSize: 48, bold: true, color: C.white });
    text(s, "ชั่วโมงไลฟ์รวมเทียบ Target ที่ commit (ชีต Sum 2)", { x: M, y: 2.95, w: 7.6, h: 0.6, fontSize: 20, color: C.mutedOnDark });
    text(s, `ส่งออกเมื่อ ${o.exportedAt}`, { x: M, y: H - 0.9, w: 8, h: 0.35, fontSize: 11, color: C.mutedOnDark });
    s.addShape(pres.ShapeType.roundRect, { x: 8.55, y: 1.3, w: 4.2, h: 4.7, fill: { color: "4A2236" }, line: { color: "4A2236" }, rectRadius: 0.15 });
    // บนสุด = รวมทุกแพลตฟอร์ม (มีอย่างน้อย 2 กลุ่มที่เทียบได้)
    const total = commitTotal(o.groups);
    const cover = [...(total ? [{ group: "รวมทุกแพลตฟอร์ม", counted: 1, diff: total.diff, pct: total.pct }] : []), ...o.groups];
    text(s, cover.flatMap((g, i) => [
      { text: `${g.group}\n`, options: { color: C.mutedOnDark, fontSize: 12 } },
      {
        text: g.counted ? `${diffText(g.diff)} (${pctOf(g.pct)})` : "ไม่มี Target ให้เทียบ",
        options: { color: g.counted ? C.white : C.mutedOnDark, bold: true, fontSize: g.counted ? 20 : 14, breakLine: i < cover.length - 1 },
      },
    ]), { x: 8.85, y: 1.5, w: 3.6, h: 4.3, valign: "top", paraSpaceAfter: 8, fit: "shrink" });
  }
  commitMonthSlide(ctx, { groups: o.groups, error: null }, o.month);
  commitYearSlides(ctx, { groups: o.groups, error: null }, o.year);
  return finish(pres);
}

/** ไฟล์ Excel / Google Sheet: แผ่นสรุปทั้งปี + แผ่นรายเดือนของแต่ละกลุ่ม */
export function commitBook(o: Pick<CommitDeckInput, "year" | "groups" | "shortMonth" | "monthLabel">): ExportBook {
  const dec = (v: number | null) => ({ v: v === null ? null : Math.round(v * 10) / 10, f: "dec" as const });
  const pct = (v: number | null) => ({ v: v === null ? null : Math.round(v * 10000) / 10000, f: "pct" as const });
  // แถวรวมทุกแพลตฟอร์ม (+ ช่วงเดียวกัน) ใต้แถวของแต่ละกลุ่ม
  const total = commitTotal(o.groups);
  const totalRows = total ? [
    ["รวมทุกแพลตฟอร์ม", dec(total.target), dec(total.actual), dec(total.diff), pct(total.pct), null, partsText(total, o.shortMonth), "", ""],
    ...(total.same ? [[
      `ช่วงเดียวกัน ${monthRanges(total.same.months, o.shortMonth)}`, dec(total.same.target), dec(total.same.actual), dec(total.same.diff), pct(total.same.pct),
      null, `${total.same.months.length} เดือน (ทุกกลุ่มมี Target)`, "", "",
    ]] : []),
  ] : [];
  return {
    title: `Commit ชั่วโมง ปี ${o.year}`,
    sheets: [
      {
        name: "สรุปทั้งปี",
        rows: [
          ["กลุ่ม", "Target ทั้งปี (ชม.)", "ชั่วโมงจริง", "เกิน / ขาด (ชม.)", "% commit", "ตาม commit (เดือน)", "เดือนที่นับ", "เปลี่ยนวิธี commit", "ยังไม่ได้ใส่ Target"],
          ...o.groups.map((g) => [
            g.group, dec(g.counted ? g.target : null), dec(g.counted ? g.actual : null), dec(g.counted ? g.diff : null), pct(g.pct),
            g.metCount, g.counted, g.changed.map(o.monthLabel).join(", "), g.awaiting.map(o.monthLabel).join(", "),
          ]),
          ...totalRows,
          [],
          [NOTE],
          ["ยอดทั้งปีนับเฉพาะเดือนที่จบแล้ว มี Target และกรอก Actual แล้ว"],
          ...(total ? [[
            `รวมทุกแพลตฟอร์ม: % = รวมชั่วโมงจริง ÷ รวม Target (ถ่วงตามชั่วโมง)${total.excluded.length ? ` · ไม่นับ ${total.excluded.join(", ")} (ไม่มีเดือนที่มี Target)` : ""}`,
          ]] : []),
        ],
      },
      ...o.groups.map((g) => ({
        name: g.group,
        rows: [
          ["เดือน", "Target (ชม.)", "Actual", "Forecast", "ชั่วโมงที่ใช้เทียบ", "ส่วนต่าง (ชม.)", "% commit", "สถานะ"],
          ...g.months.map((m) => [
            o.monthLabel(m.month), dec(m.target), dec(m.actual), dec(m.forecast), dec(m.hours), dec(m.diff), pct(m.pct), STATUS_TEXT[m.status],
          ]),
        ],
      })),
    ],
  };
}
