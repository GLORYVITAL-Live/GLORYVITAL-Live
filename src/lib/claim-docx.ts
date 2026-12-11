import { strToU8, zipSync, type Zippable } from "fflate";
import {
  TAX_LABEL, baht, claimFileName, formDate, netOf, receiptTotal, round2, thaiDate, travelItems, travelPeople,
  type ClaimHead, type ClaimItem, type ClaimsResponse, type TaxKind,
} from "@/lib/claims";
import { platformLabel } from "@/lib/platform";

/**
 * สร้างไฟล์ Word (.docx) ของใบเบิกทั้งเดือนในเบราว์เซอร์ — หน้าตาตามแบบฟอร์ม "ใบรับเงิน AC-001 Rev.00"
 *   ใบรับเงิน 1 ใบ = 1 ส่วน: แบบฟอร์ม (ขึ้นหน้าใหม่เสมอ) แล้วตามด้วยหลักฐาน (รูปบิล / ตารางคิวช่วงเช้า) ในหน้าถัดไป
 *   จุดไข่ปลาและช่องเซ็นเป็นตัวอักษรจริง (ไม่ใช่ tab leader) → เปิดใน Google Docs แล้วยังเหมือนใน Word
 *   ทำในเครื่องผู้ใช้ ไม่ใช้หน่วยความจำของเซิร์ฟเวอร์ (Render 512 MB)
 */

const FORM_CODE = "AC-001 Rev.00 (07/05/2026)";
/** Latin / ตัวเลข = Arial · ไทย = Tahoma (มีในทุกเครื่อง Windows / Mac สระไม่ลอย) */
const LATIN = "Arial", THAI = "Tahoma";

export type DocxImage = { data: Uint8Array; w: number; h: number; ext: "jpg" | "png" };
export type Evidence = {
  title?: string;
  images: { img: DocxImage; caption?: string }[];
  table?: { head: string[]; widths: number[]; rows: string[][] };
};
export type ClaimSection = { head: ClaimHead; taxKind: TaxKind; items: ClaimItem[]; evidence: Evidence[] };

// ---------- รูป ----------

/** ขนาดรูป JPG / PNG จากไบต์ในไฟล์ (null = ไม่ใช่รูปที่รองรับ) */
export function readImage(data: Uint8Array): DocxImage | null {
  const u16 = (i: number) => (data[i] << 8) | data[i + 1];
  if (data[0] === 0x89 && data[1] === 0x50 && data.length > 24) {
    const u32 = (i: number) => u16(i) * 65536 + u16(i + 2);
    return { data, w: u32(16), h: u32(20), ext: "png" };
  }
  if (data[0] !== 0xff || data[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < data.length;) {
    if (data[i] !== 0xff) { i++; continue; }
    const m = data[i + 1];
    if (m === 0xff) { i++; continue; }
    // SOF0–SOF15 (ยกเว้น DHT C4 / JPG C8 / DAC CC) มีความสูง + ความกว้าง
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { data, w: u16(i + 7), h: u16(i + 5), ext: "jpg" };
    i += m >= 0xd0 && m <= 0xd9 ? 2 : 2 + u16(i + 2);
  }
  return null;
}

const CM = 360_000; // EMU ต่อ ซม.
/** ย่อให้พอดีกรอบ (ไม่ขยายเกินขนาดจริงที่ 96 dpi ยกเว้นรูปเล็กมาก) คืนขนาดเป็น EMU */
export function fitCm(img: { w: number; h: number }, maxW: number, maxH: number) {
  const natural = (img.w / 96) * 2.54;
  const scale = Math.min(maxW / img.w, maxH / img.h, Math.max(natural, 4) / img.w);
  return { cx: Math.round(img.w * scale * CM), cy: Math.round(img.h * scale * CM) };
}

// ---------- ชิ้นส่วน XML ----------

const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
type RunOpt = { size?: number; bold?: boolean };
/**
 * size = พอยต์ (docx เก็บเป็นครึ่งพอยต์)
 *   แยกช่วงตัวไทยออกมาใส่ <w:cs/> — ไม่ใส่ Word จะใช้ฟอนต์ / ขนาดของตัวอังกฤษกับตัวไทยด้วย
 */
const run = (t: string, { size = 10, bold = false }: RunOpt = {}) =>
  t.split(/([\u0e00-\u0e7f]+(?: +[\u0e00-\u0e7f]+)*)/).map((part, i) => (part || !t
    ? `<w:r><w:rPr>${bold ? "<w:b/><w:bCs/>" : ""}<w:sz w:val="${size * 2}"/><w:szCs w:val="${size * 2}"/>${i % 2 ? "<w:cs/>" : ""}</w:rPr><w:t xml:space="preserve">${esc(part)}</w:t></w:r>`
    : "")).join("");
type ParaOpt = { align?: "left" | "center" | "right"; before?: number; after?: number; keep?: boolean; pageBreak?: boolean; indent?: number };
const para = (inner: string, { align = "left", before = 0, after = 0, keep = false, pageBreak = false, indent = 0 }: ParaOpt = {}) =>
  `<w:p><w:pPr>${keep ? "<w:keepNext/><w:keepLines/>" : ""}${pageBreak ? "<w:pageBreakBefore/>" : ""}<w:spacing w:before="${before}" w:after="${after}"/>${indent ? `<w:ind w:left="${indent}"/>` : ""}<w:jc w:val="${align}"/></w:pPr>${inner}</w:p>`;
/** ย่อหน้าเปล่าเตี้ยๆ (คั่นตาราง / ขึ้นหน้าใหม่) */
const gap = (opt: ParaOpt = {}) => para(run("", { size: 2 }), opt);

const SIDES = ["top", "left", "bottom", "right"] as const;
const borders = (tag: string, sides: readonly string[], on: boolean) =>
  `<w:${tag}>${sides.map((s) => `<w:${s} w:val="${on ? "single" : "nil"}"${on ? ' w:sz="8" w:space="0" w:color="000000"' : ""}/>`).join("")}</w:${tag}>`;
type CellOpt = { span?: number; valign?: "top" | "center" };
const cell = (w: number, inner: string, { span = 1, valign = "center" }: CellOpt = {}) =>
  `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ""}<w:vAlign w:val="${valign}"/></w:tcPr>${inner}</w:tc>`;
const row = (cells: string[], { height = 0, header = false }: { height?: number; header?: boolean } = {}) =>
  `<w:tr><w:trPr><w:cantSplit/>${height ? `<w:trHeight w:val="${height}" w:hRule="atLeast"/>` : ""}${header ? "<w:tblHeader/>" : ""}</w:trPr>${cells.join("")}</w:tr>`;
const table = (widths: number[], rows: string[], lines: boolean) =>
  `<w:tbl><w:tblPr><w:tblW w:w="${widths.reduce((a, b) => a + b, 0)}" w:type="dxa"/>${borders("tblBorders", [...SIDES, "insideH", "insideV"], lines)}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${widths.map((w) => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>${rows.join("")}</w:tbl>`;

/** เก็บรูปที่ใช้ในไฟล์ (รูปเดียวกันใช้ซ้ำได้) แล้วคืน XML ของรูปในบรรทัด */
class Media {
  readonly list: DocxImage[] = [];
  private n = 0;
  draw(img: DocxImage, size: { cx: number; cy: number }, name: string) {
    let i = this.list.indexOf(img);
    if (i < 0) i = this.list.push(img) - 1;
    const id = ++this.n, alt = esc(name);
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${size.cx}" cy="${size.cy}"/><wp:docPr id="${id}" name="${alt}" descr="${alt}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="${alt}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg${i + 1}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${size.cx}" cy="${size.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
}

// ---------- แบบฟอร์มใบรับเงิน ----------

/** ความกว้างข้อความโดยประมาณ หน่วย = จุด 1 จุด (อักษร 1 ตัว ≈ 2 จุด · สระบน / ล่าง / วรรณยุกต์ไม่กินที่) */
const dotWidth = (s: string) => s.replace(/[ัิ-ฺ็-๎]/g, "").length * 2;
/** "......ข้อความ............" เติมจุดให้ยาวเท่าๆ กันทุกบรรทัด (ข้อความยาวเกิน = เหลือจุดท้ายนิดเดียว) */
export const dotted = (value: string, width: number) => {
  const lead = value ? 6 : 0;
  return ".".repeat(lead) + value + ".".repeat(Math.max(6, width - lead - dotWidth(value)));
};

const COLS = [700, 4600, 1250, 1250, 1250];
const SIGN = [4525, 4525];

function formXml(s: ClaimSection, logo: DocxImage | null, media: Media, first: boolean) {
  const d = s.head.docDate ? formDate(s.head.docDate) : { d: "", m: "", y: "" };
  const line = (label: string, value: string, width: number, tail = "") => para(run(label) + run(dotted(value, width)) + (tail ? run(tail) : ""), { after: 80 });
  const num = (w: number, n: number | null) => cell(w, para(run(n === null ? "" : baht(n), { size: 11 }), { align: "center" }));
  // ตารางอย่างน้อย 2 แถว (แบบในฟอร์มเดิม) · หลายแถว = แถวเตี้ยลงให้ช่องเซ็นยังอยู่หน้าเดียวกัน
  const height = s.items.length <= 12 ? 420 : 320;
  const rows = s.items.map((i, n) => row([
    cell(COLS[0], para(run(String(n + 1), { size: 11 }), { align: "center" })),
    cell(COLS[1], para(run(i.name))),
    num(COLS[2], i.amount), num(COLS[3], i.tax || null), num(COLS[4], netOf(i, s.taxKind)),
  ], { height }));
  while (rows.length < 2) rows.push(row(COLS.map((w) => cell(w, para(run("")))), { height }));
  const headCell = (w: number, t: string) => cell(w, para(run(t), { align: "center" }));
  const sign = (role: string) => [
    para(run(`ลงชื่อ${".".repeat(38)}${role}`), { keep: true, before: 120, after: 60 }),
    para(run(`(${"_".repeat(26)})`), { keep: true, after: 60, indent: 420 }),
    para(run(`ตำแหน่ง${"_".repeat(22)}`), { keep: true, after: 60 }),
    para(run(`วันที่${".".repeat(12)}/${".".repeat(12)}/${".".repeat(12)}`), { keep: true, before: 60, after: 120 }),
  ].join("");

  return [
    gap({ pageBreak: !first }),
    table([4000, 5050], [row([
      cell(4000, para(logo ? media.draw(logo, fitCm(logo, 4.2, 1.6), "GLORY VITAL") : run("GLORY VITAL", { size: 14, bold: true }))),
      cell(5050, para(run("ใบรับเงิน", { size: 12, bold: true }) + run(`        ${FORM_CODE}`, { size: 11 }))),
    ])], false),
    para(run(`วันที่.....${d.d || "......"}...../.....${d.m || "......"}...../.....${d.y || "......"}.....`), { align: "right", before: 200, after: 200 }),
    line("จ่ายเงินให้", s.head.payee, 96, "(ผู้ขายสินค้า/ให้บริการ)"),
    line("เลขประจำตัวผู้เสียภาษี/เลขบัตรประจำตัวประชาชน", s.head.taxId, 80),
    line("ที่อยู่", s.head.address, 150),
    line("โทรศัพท์", s.head.phone, 144),
    line("ได้รับเงินจากบริษัท", s.head.company, 68, "(ผู้ซื้อ/ผู้รับบริการ) ดังรายการต่อไปนี้"),
    gap({ after: 120 }),
    table(COLS, [
      row([
        headCell(COLS[0], "ลำดับ"), headCell(COLS[1], "รายการ (ชนิด/ชื่อ)"), headCell(COLS[2], "จำนวนเงิน"),
        headCell(COLS[3], TAX_LABEL[s.taxKind]), headCell(COLS[4], "เงินจ่ายสุทธิ"),
      ], { height: 520, header: true }),
      ...rows,
      row([
        cell(COLS.slice(0, 4).reduce((a, b) => a + b, 0), para(run("รวม"), { align: "center" }), { span: 4 }),
        num(COLS[4], receiptTotal(s)),
      ], { height: 420 }),
    ], true),
    gap({ after: 120, keep: true }),
    table(SIGN, [["ผู้จ่ายเงิน", "ผู้อนุมัติ"], ["ผู้รับเงิน", "ผู้รับเอกสาร"]].map((pair) =>
      row(pair.map((r, i) => cell(SIGN[i], sign(r), { valign: "top" })))), false),
  ].join("");
}

// ---------- หลักฐาน (รูปบิล / ตารางคิว) ----------

function evidenceXml(list: Evidence[], media: Media) {
  const out: string[] = [];
  const total = list.reduce((a, e) => a + e.images.length, 0);
  // รูปเดียว / สองรูปทั้งใบ = ใหญ่เต็มหน้า · มากกว่านั้น = 2 คอลัมน์ แถวละครึ่งหน้า
  const single = total === 1 && list.length === 1, pair = total === 2 && list.length === 1;
  list.forEach((e, i) => {
    if (!e.images.length && !e.table) return;
    const fresh = out.length === 0;
    out.push(e.title ? para(run(e.title, { size: 12, bold: true }), { keep: true, before: fresh ? 0 : 240, after: 120, pageBreak: fresh }) : gap({ pageBreak: fresh, keep: true }));
    if (single) {
      out.push(para(media.draw(e.images[0].img, fitCm(e.images[0].img, 13, 21), `บิล ${i + 1}`), { align: "center" }));
      if (e.images[0].caption) out.push(para(run(e.images[0].caption, { size: 9 }), { align: "center", before: 60 }));
    } else if (e.images.length) {
      const box = (x: Evidence["images"][number] | undefined, n: number) => cell(4525, x
        ? para(media.draw(x.img, fitCm(x.img, 7.4, pair ? 20 : 9.6), `บิล ${i + 1}-${n + 1}`), { align: "center" })
          + (x.caption ? para(run(x.caption, { size: 9 }), { align: "center", before: 40, after: 120 }) : gap({ after: 120 }))
        : para(""), { valign: "top" });
      const rows: string[] = [];
      for (let n = 0; n < e.images.length; n += 2) rows.push(row([box(e.images[n], n), box(e.images[n + 1], n + 1)]));
      out.push(table([4525, 4525], rows, false));
    }
    if (e.table) {
      const { head, widths, rows } = e.table;
      // แถวเกาะกัน (ยกเว้นแถวสุดท้าย) ตารางสั้นๆ ไม่ขาดข้ามหน้า
      const line = (cells: string[], keep: boolean, header = false) => row(cells.map((t, c) => cell(widths[c], para(run(t, { size: 9, bold: header }), { align: "center", keep }))), { height: 300, header });
      out.push(gap({ after: 60, keep: true }), table(widths, [line(head, true, true), ...rows.map((r, n) => line(r, n < rows.length - 1))], true));
    }
  });
  return out.join("");
}

// ---------- ไฟล์ ----------

const XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const W_NS = `xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${REL}"`;

export function buildClaimDocx({ title, logo, sections }: { title: string; logo: DocxImage | null; sections: ClaimSection[] }): Uint8Array {
  const media = new Media();
  const body = sections.map((s, i) => formXml(s, logo, media, i === 0) + evidenceXml(s.evidence, media)).join("");
  const exts = [...new Set(media.list.map((m) => m.ext))];
  const files: Zippable = {};
  files["[Content_Types].xml"] = strToU8(`${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${exts.map((e) => `<Default Extension="${e}" ContentType="image/${e === "jpg" ? "jpeg" : "png"}"/>`).join("")}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  files["_rels/.rels"] = strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  files["docProps/core.xml"] = strToU8(`${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(title)}</dc:title></cp:coreProperties>`);
  // ขนาดกระดาษ + ขอบซ้ายขวาเท่าไฟล์ตัวอย่าง (A4 · 1 นิ้ว) ขอบบนล่างแคบลงให้ใบรับเงินจบในหน้าเดียว
  files["word/document.xml"] = strToU8(`${XML}<w:document ${W_NS} xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}${gap()}<w:sectPr><w:pgSz w:w="11909" w:h="16834"/><w:pgMar w:top="1000" w:right="1420" w:bottom="900" w:left="1420" w:header="600" w:footer="600" w:gutter="0"/></w:sectPr></w:body></w:document>`);
  files["word/styles.xml"] = strToU8(`${XML}<w:styles ${W_NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${LATIN}" w:hAnsi="${LATIN}" w:eastAsia="${LATIN}" w:cs="${THAI}"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="th-TH"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:uiPriority w:val="99"/><w:semiHidden/><w:unhideWhenUsed/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`);
  files["word/settings.xml"] = strToU8(`${XML}<w:settings ${W_NS}><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`);
  files["word/_rels/document.xml.rels"] = strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/styles" Target="styles.xml"/><Relationship Id="rId2" Type="${REL}/settings" Target="settings.xml"/>${media.list.map((m, i) => `<Relationship Id="rIdImg${i + 1}" Type="${REL}/image" Target="media/image${i + 1}.${m.ext}"/>`).join("")}</Relationships>`);
  // รูปบีบอัดมาแล้ว เก็บตรงๆ (level 0) เร็วกว่า
  media.list.forEach((m, i) => { files[`word/media/image${i + 1}.${m.ext}`] = [m.data, { level: 0 }]; });
  return zipSync(files, { level: 6 });
}

/** ข้อมูลของเดือน -> ใบรับเงินทุกใบในไฟล์ (ค่ารถก่อน แล้วของที่ซื้อตามลำดับในเว็บ) · image = รูปที่โหลดมาแล้วตาม path */
export function claimSections(d: Pick<ClaimsResponse, "people" | "rides" | "mornings" | "travel" | "receipts">, image: (path: string) => DocxImage): ClaimSection[] {
  const out: ClaimSection[] = [];
  const people = travelPeople(d);
  if (people.length) {
    out.push({
      head: { ...d.travel, payee: d.travel.payee || people.map((p) => p.name).join(",") }, taxKind: "wht", items: travelItems(people),
      evidence: people.map((p) => ({
        title: `ค่ารถ${p.name} ${p.sum}`,
        images: p.rides.flatMap((r) => r.images.map((x, i) => ({
          img: image(x.path), caption: `${thaiDate(r.date)} · ${baht(r.amount)} บาท${r.images.length > 1 ? ` (${i + 1}/${r.images.length})` : ""}${r.note ? ` · ${r.note}` : ""}`,
        }))),
        ...(p.mornings.length ? {
          table: {
            head: ["วันที่", "เวลา", "ช่อง", "Mc", "Admin", "ค่ารถช่วงเช้า"], widths: [1500, 1600, 1750, 1500, 1350, 1350],
            rows: p.mornings.map((m) => [thaiDate(m.date), `${m.start}–${m.end}`, platformLabel(m.platform), m.mc || "-", p.name, baht(d.travel.rate)]),
          },
        } : {}),
      })),
    });
  }
  for (const r of d.receipts) {
    out.push({ head: r, taxKind: r.taxKind, items: r.items, evidence: r.images.length ? [{ images: r.images.map((x) => ({ img: image(x.path) })) }] : [] });
  }
  return out;
}

/** ยอดเงินทั้งไฟล์ */
export const sectionsTotal = (s: ClaimSection[]) => round2(s.reduce((a, x) => a + receiptTotal(x), 0));

// ---------- ดาวน์โหลด (browser) ----------

async function loadImage(url: string, what: string): Promise<DocxImage> {
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) throw new Error(`โหลดรูป${what}ไม่สำเร็จ ลองรีเฟรชหน้าแล้วดาวน์โหลดใหม่`);
  const img = readImage(new Uint8Array(await res.arrayBuffer()));
  if (!img) throw new Error(`รูป${what}เปิดไม่ได้ ลองลบแล้วแนบใหม่`);
  return img;
}

export async function downloadClaimDocx(d: ClaimsResponse) {
  const want = new Map<string, { url: string; what: string }>();
  for (const r of d.rides) for (const x of r.images) want.set(x.path, { url: x.url, what: `บิลค่ารถ${r.staffName} ${thaiDate(r.date)} ` });
  for (const r of d.receipts) for (const x of r.images) want.set(x.path, { url: x.url, what: `บิลของ "${r.payee}" ` });
  const images = new Map<string, DocxImage>();
  const queue = [...want];
  // ทีละ 4 รูปพร้อมกัน
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let x = queue.shift(); x; x = queue.shift()) images.set(x[0], await loadImage(x[1].url, x[1].what));
  }));
  const logo = await loadImage("/logo-glory-vital.png", "โลโก้").catch(() => null);
  const title = claimFileName(d.month, d.round);
  const data = buildClaimDocx({ title, logo, sections: claimSections(d, (p) => images.get(p)!) });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
  a.download = `${title}.docx`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
