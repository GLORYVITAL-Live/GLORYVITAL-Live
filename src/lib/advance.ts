// แผ่นแปะ "ตารางคุม Advance Payment" (ผู้ใช้ขอ 2026-12-22) — ฟังก์ชันล้วน (เทสได้ · ใช้ได้ทั้งเซิร์ฟเวอร์และหน้าเว็บ)
//   ไฟล์ของทีม: 1 แท็บ = 1 เดือน · 1 แถว = 1 วันที่ไลฟ์ · ช่อง G = Mc Shopee (รวม MCN) + Mc TikTok + Admin (รวมค่ารถ) ก่อนหัก 3%
//   ลิงก์ไฟล์อยู่ที่ settings.advance_sheet_id (ตั้งในหน้า Cost / ROI · ไม่อยู่ในโค้ด เพราะ repo เป็น public) — src/lib/advance-sync.ts

/** เดือนแรกที่เว็บมีข้อมูลครบทุกฝั่ง (คิว Shopee เข้าเว็บ 11 พ.ย. 2026) · ก่อนหน้านี้ใช้ยอดในชีตอย่างเดียว เว็บไม่เขียนทับ */
export const ADVANCE_FROM = "2026-12";

/** ชื่อเดือนในแท็บ ตามที่ทีมตั้งไว้ (June / July เขียนเต็ม) */
const TAB_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "June", "July", "Aug", "Sep", "Oct", "Nov", "Dec"];
const TH_MONTHS = ["มกราคม", "กุมภาพันธ์", "มีนาคม", "เมษายน", "พฤษภาคม", "มิถุนายน", "กรกฎาคม", "สิงหาคม", "กันยายน", "ตุลาคม", "พฤศจิกายน", "ธันวาคม"];
const DAY_TEXT = "ค่าตัว Mc Live,Admin Live";

export type AdvanceCell = string | number | boolean | null | undefined;
/** ช่องที่ต้องเขียน · value null = ล้าง · ขึ้นต้นด้วย "=" = สูตร */
export type AdvanceWrite = { col: string; row: number; value: string | number | null };
export type AdvanceDay = { day: number; date: string; shopee: number; tiktok: number; admin: number; total: number };
export type AdvanceChange = { day: number; from: number | null; to: number; /** ช่องในชีตเป็นสูตรที่คนพิมพ์ไว้ */ formula: boolean };
export type AdvanceTab<T = unknown> = { title: string; month: string; ref: T };

const round2 = (n: number) => Math.round(n * 100) / 100;
export const daysIn = (month: string) => new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)).getUTCDate();
const serialOf = (month: string, day: number) => Math.round((Date.UTC(+month.slice(0, 4), +month.slice(5, 7) - 1, day) - Date.UTC(1899, 11, 30)) / 86400_000);

export const advanceTabName = (month: string) => `ตารางคุม Advance Payment ${TAB_MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;
export const advanceMonthText = (month: string) => `ประจำเดือน ${TH_MONTHS[+month.slice(5, 7) - 1]} ${month.slice(0, 4)}`;

/** ชื่อแท็บ → "YYYY-MM" · ไม่ใช่แท็บรายเดือน (เช่น "Ex>ตารางคุม ...") = null */
export function advanceMonthOf(title: string) {
  const m = title.trim().match(/^ตารางคุม\s+Advance\s+Payment\s+([A-Za-z]{3})[A-Za-z]*\.?\s+(\d{4})$/i);
  const i = m ? TAB_MONTHS.findIndex((x) => x.slice(0, 3).toLowerCase() === m[1].toLowerCase()) : -1;
  return m && i >= 0 ? `${m[2]}-${String(i + 1).padStart(2, "0")}` : null;
}

export type AdvanceLine = { row: number; no: AdvanceCell; date: AdvanceCell; text: string; amount: number | null; formula: boolean };
export type AdvanceLayout = { start: number; totalRow: number; totalFormula: boolean; grandRow: number | null; lines: AdvanceLine[] };

const toNum = (v: AdvanceCell) => (typeof v === "number" ? v : typeof v === "string" && v.trim() && Number.isFinite(+v.replace(/,/g, "")) ? +v.replace(/,/g, "") : null);
const text = (v: AdvanceCell) => String(v ?? "").trim();

/**
 * หาตำแหน่งแถวในแท็บ (จำนวนแถวแต่ละเดือนไม่เท่ากัน: บางเดือนมีแถวเบิกย้อนหลังต่อท้าย)
 *   values = ค่าดิบ (วันที่เป็นเลข) · formulas = สูตร · ทั้งคู่เริ่มที่ A1
 */
export function advanceLayout(values: AdvanceCell[][], formulas: AdvanceCell[][]): AdvanceLayout {
  const head = values.findIndex((r) => text(r[1]).toUpperCase() === "NO");
  const first = head < 0 ? -1 : values.findIndex((r, i) => i > head && toNum(r[1]) === 1);
  if (first < 0) throw new Error("รูปแบบแท็บไม่เหมือนแผ่นแปะเดิม (ไม่พบหัวตาราง NO / แถววันที่ 1)");
  const lines: AdvanceLine[] = [];
  let i = first;
  // แถวข้อมูล = มีเลข NO หรือรายละเอียด · แถวแรกที่ว่างทั้งคู่ = แถวรวม
  for (; i < values.length && (text(values[i][1]) || text(values[i][5])); i++) {
    const r = values[i];
    lines.push({ row: i + 1, no: r[1], date: r[2], text: text(r[5]), amount: toNum(r[6]), formula: text(formulas[i]?.[6]).startsWith("=") });
  }
  // เดือนที่มีไม่ถึง 31 วัน: แถวที่เว็บเว้นว่างไว้อยู่ก่อนแถวรวม (แถวรวมมีสูตรรวมในช่อง G หรือ H)
  const isTotal = (k: number) => /^=\s*SUM\([GH]\d+:[GH]\d+\)/i.test(text(formulas[k]?.[6])) || /^=\s*SUM\([GH]\d+:[GH]\d+\)/i.test(text(formulas[k]?.[7]));
  let total = i;
  for (let k = i; k < Math.min(formulas.length, i + 5); k++) if (isTotal(k)) { total = k; break; }
  const grand = values.findIndex((r, k) => k > total && /รวม\s*ค่าใช้จ่าย/.test(text(r[5])));
  return { start: first + 1, totalRow: total + 1, totalFormula: text(formulas[total]?.[6]).startsWith("="), grandRow: grand < 0 ? null : grand + 1, lines };
}

/** แถวของวันที่ 1..n (เรียงต่อกันจากแถวแรก) · มีคนแทรก / ลบแถวจนวันที่ไม่ตรง = throw ไม่เดา */
function dayLines(l: AdvanceLayout, month: string) {
  const n = daysIn(month);
  if (l.lines.length < n) throw new Error(`แท็บนี้มี ${l.lines.length} แถว ไม่ครบ ${n} วัน ให้เพิ่มแถวในชีตก่อน`);
  const from = serialOf(month, 1), to = serialOf(month, n);
  return l.lines.slice(0, n).map((x, i) => {
    const d = typeof x.date === "number" ? Math.floor(x.date) : null;
    if (d !== null && d >= from && d <= to && d !== from + i) {
      throw new Error(`แถว ${x.row} ในชีตเป็นวันที่ ${d - from + 1} แต่ลำดับควรเป็นวันที่ ${i + 1} (มีคนแทรกหรือลบแถว) ให้เรียงวันที่ในชีตก่อน`);
    }
    return x;
  });
}

/** รวมค่าจ้างเป็นรายวัน · date นอกเดือน = ไม่นับ */
export function advanceDays(month: string, items: { date: string; kind: "shopee" | "tiktok" | "admin"; amount: number }[]): AdvanceDay[] {
  const out = Array.from({ length: daysIn(month) }, (_, i): AdvanceDay => (
    { day: i + 1, date: `${month}-${String(i + 1).padStart(2, "0")}`, shopee: 0, tiktok: 0, admin: 0, total: 0 }
  ));
  for (const x of items) {
    const d = x.date.startsWith(month) ? out[+x.date.slice(8) - 1] : undefined;
    if (d) d[x.kind] += x.amount;
  }
  return out.map((d) => ({ ...d, shopee: round2(d.shopee), tiktok: round2(d.tiktok), admin: round2(d.admin), total: round2(d.shopee + d.tiktok + d.admin) }));
}

export type AdvancePlan = {
  /** ยอดในชีตตอนนี้ของแต่ละวัน (ยังไม่กรอก = null) */
  sheet: (number | null)[];
  /** แถวต่อท้ายที่ไม่ใช่รายวัน เช่น เบิกย้อนหลัง — เว็บไม่แตะ */
  extras: { row: number; text: string; amount: number }[];
  changes: AdvanceChange[];
  /** วันที่ในแท็บผิดเดือน (คัดลอกแท็บมาแล้วยังไม่แก้) = แก้ให้ */
  fixDates: boolean;
  writes: AdvanceWrite[];
};

/**
 * แท็บที่มีอยู่แล้ว: เขียนเฉพาะวันที่ 1..until ที่ยอดไม่ตรงกับเว็บ + แก้วันที่ผิดเดือน + เติมสูตรรวมที่หาย
 *   วันหลัง until และแถวเบิกย้อนหลังไม่แตะ · ชีตว่างและเว็บเป็น 0 = ไม่ถือว่าต่าง
 */
export function advancePlan(l: AdvanceLayout, month: string, days: AdvanceDay[], until: number): AdvancePlan {
  const rows = dayLines(l, month), changes: AdvanceChange[] = [], writes: AdvanceWrite[] = [];
  const from = serialOf(month, 1);
  const fixDates = rows.some((x, i) => x.date !== from + i);
  rows.forEach((x, i) => {
    if (x.date !== from + i) writes.push({ col: "C", row: x.row, value: from + i });
    const to = days[i].total;
    if (i + 1 > until || round2(x.amount ?? 0) === to) return;
    changes.push({ day: i + 1, from: x.amount, to, formula: x.formula });
    writes.push({ col: "G", row: x.row, value: to });
  });
  if (!l.totalFormula) writes.push({ col: "G", row: l.totalRow, value: `=SUM(G${l.start}:G${l.totalRow - 1})` });
  return {
    sheet: rows.map((x) => x.amount),
    extras: l.lines.slice(rows.length).filter((x) => x.amount).map((x) => ({ row: x.row, text: x.text, amount: x.amount! })),
    changes, fixDates, writes,
  };
}

/** เดือนที่ยังไม่มีแท็บ: คัดลอกแท็บก่อนหน้า (รูปแบบ / โลโก้ / ช่องเซ็นเหมือนเดิม) แล้วเขียนช่องเหล่านี้ */
export function advanceNewTab(l: AdvanceLayout, month: string, days: AdvanceDay[], until: number): AdvanceWrite[] {
  const n = daysIn(month);
  if (l.totalRow - l.start < n) throw new Error(`แท็บต้นแบบมี ${l.totalRow - l.start} แถว ไม่ครบ ${n} วัน`);
  const out: AdvanceWrite[] = [{ col: "B", row: 3, value: advanceMonthText(month) }];
  for (let row = l.start; row < l.totalRow; row++) {
    const i = row - l.start, has = i < n;
    out.push(
      { col: "B", row, value: has ? i + 1 : null }, { col: "C", row, value: has ? serialOf(month, i + 1) : null },
      { col: "D", row, value: has ? "Live" : null }, { col: "F", row, value: has ? DAY_TEXT : null },
      { col: "G", row, value: has && i < until && days[i].total ? days[i].total : null },
    );
  }
  if (!l.totalFormula) out.push({ col: "G", row: l.totalRow, value: `=SUM(G${l.start}:G${l.totalRow - 1})` });
  return out;
}

/** แท็บต้นแบบของเดือนที่ยังไม่มีแท็บ: เดือนล่าสุดก่อนหน้านั้น (ใหม่ก่อน) */
export const advanceTemplates = <T,>(tabs: AdvanceTab<T>[], month: string) =>
  tabs.filter((t) => t.month < month).sort((a, b) => b.month.localeCompare(a.month));

/** ลายเซ็นของสิ่งที่จะเขียน: หน้าเว็บส่งกลับมาตอนยืนยัน ตัวเลขเปลี่ยนระหว่างนั้น = ไม่เขียน ให้ดูใหม่ก่อน */
export const advanceSig = (writes: AdvanceWrite[]) => writes.map((w) => `${w.col}${w.row}=${w.value ?? ""}`).join("|");

// ---------- ไฟล์ Excel: แก้ค่าในไฟล์ที่ Google ส่งออกมา (รูปแบบเดิมทุกอย่าง) ----------

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** แก้ 1 ช่องใน sheet1.xml · edit รับ (attribute ที่เหลือ, เนื้อในช่อง) คืนช่องใหม่ (null = คงเดิม) · ไม่มีช่องนี้ในไฟล์ = throw */
function editCell(xml: string, ref: string, edit: (attrs: string, inner: string) => string | null) {
  const at = xml.indexOf(`<c r="${ref}"`);
  if (at < 0) throw new Error(`ไฟล์ Excel จาก Google ไม่มีช่อง ${ref}`);
  const open = xml.indexOf(">", at), self = xml[open - 1] === "/";
  const end = self ? open + 1 : xml.indexOf("</c>", open) + 4;
  const attrs = xml.slice(at + `<c r="${ref}"`.length, self ? open - 1 : open).replace(/\s+t="[^"]*"/, "");
  const next = edit(attrs, self ? "" : xml.slice(open + 1, end - 4));
  return next === null ? xml : xml.slice(0, at) + next + xml.slice(end);
}

/**
 * ใส่ค่าลงไฟล์ + คิดผลของสูตรใหม่ (หัก 3% / สุทธิ / แถวรวม) เก็บไว้ในไฟล์ด้วย
 *   เปิดดูในมือถือ / ตัวดูไฟล์ที่ไม่คิดสูตรเองจึงเห็นยอดถูก · ใน Excel ยังเป็นสูตรเหมือนเดิม
 */
export function patchAdvanceXml(xml: string, l: AdvanceLayout, writes: AdvanceWrite[]) {
  const amounts = new Map(l.lines.map((x) => [x.row, x.amount ?? 0]));
  for (const w of writes) {
    const ref = `${w.col}${w.row}`, v = w.value;
    xml = editCell(xml, ref, (attrs, inner) => {
      // ช่องต้นทางของสูตรที่ลากต่อกัน: เขียนทับแล้วช่องอื่นที่ใช้สูตรเดียวกันเสีย (เปิดไฟล์ไม่ได้)
      if (/<f[^>]*\bref=/.test(inner)) throw new Error(`ช่อง ${ref} ในชีตเป็นสูตรที่ลากต่อกันหลายช่อง ให้เปลี่ยนเป็นตัวเลขก่อน (หรือกด Sync แล้วค่อย Export)`);
      return v === null ? `<c r="${ref}"${attrs}/>`
        : typeof v === "number" ? `<c r="${ref}"${attrs}><v>${v}</v></c>`
          : v.startsWith("=") ? `<c r="${ref}"${attrs}><f>${esc(v.slice(1))}</f><v>0</v></c>`
            : `<c r="${ref}"${attrs} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`;
    });
    if (w.col === "G" && w.row < l.totalRow) amounts.set(w.row, typeof v === "number" ? v : 0);
  }
  // เปลี่ยนเฉพาะผลที่เก็บไว้ของช่องที่เป็นสูตร (ช่องที่คนพิมพ์ค่าทับไว้คงเดิม)
  const cached = (ref: string, n: number) => {
    xml = editCell(xml, ref, (attrs, inner) => {
      const f = inner.match(/<f[\s\S]*?(?:\/>|<\/f>)/)?.[0];
      return f ? `<c r="${ref}"${attrs}>${f}<v>${round2(n)}</v></c>` : null;
    });
  };
  let sum = 0;
  for (let row = l.start; row < l.totalRow; row++) {
    const g = amounts.get(row) ?? 0;
    sum += g;
    cached(`H${row}`, g * 0.97);
    cached(`I${row}`, g * 0.03);
  }
  cached(`G${l.totalRow}`, sum);
  cached(`H${l.totalRow}`, sum * 0.97);
  cached(`I${l.totalRow}`, sum * 0.03);
  if (l.grandRow) cached(`G${l.grandRow}`, sum);
  return xml;
}

/** workbook.xml: ชื่อแท็บในไฟล์ + ให้ Excel คิดสูตรใหม่ตอนเปิด */
export const patchAdvanceBook = (xml: string, month: string) => xml
  .replace(/(<sheet\b[^>]*\bname=")[^"]*"/, `$1Advance Payment ${advanceTabName(month).split(" Payment ")[1]}"`)
  .replace(/<calcPr[^>]*\/>/, '<calcPr fullCalcOnLoad="1"/>');
