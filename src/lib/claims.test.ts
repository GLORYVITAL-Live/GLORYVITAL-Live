// เทสใบเบิกประจำเดือน: ยอดค่ารถ / VAT / ตรวจข้อมูล / ไฟล์ Word (bun test) — ชื่อและยอดเป็นตัวอย่างทั้งหมด
import { describe, expect, test } from "bun:test";
import { strFromU8, unzipSync } from "fflate";
import { buildClaimDocx, claimSections, dotted, fitCm, readImage, type DocxImage } from "@/lib/claim-docx";
import {
  baht, claimAccess, claimFileName, claimRound, cleanReceipt, cleanRide, cleanTravel, formDate, missingLates, netOf, parseBaht, receiptTotal, splitVat, travelItems, travelPeople,
  type ClaimReceipt, type ClaimRide, type ClaimsResponse, type MorningSlot,
} from "@/lib/claims";

const P1 = "00000000-0000-4000-8000-000000000001.jpg", P2 = "00000000-0000-4000-8000-000000000002.png";
const ride = (id: number, staffId: number | null, staffName: string, date: string, amount: number, images: string[] = []): ClaimRide =>
  ({ id, month: "2026-11", staffId, staffName, date, amount, note: "", images: images.map((path) => ({ path, url: "" })), updatedBy: "", sentOn: date });
const morning = (staffId: number, date: string, platform = "GLORY MALL"): MorningSlot => ({ staffId, date, start: "07:30", end: "09:30", platform, mc: "ตัวอย่าง" });
const people = [{ id: 1, name: "เอ" }, { id: 2, name: "บี" }, { id: 3, name: "ซี" }];
const travel = { docDate: "2026-11-30", payee: "", taxId: "", address: "", phone: "", company: "GLORY VITAL", rate: 50, skip: [] as string[] };

describe("ค่ารถ Admin", () => {
  const d = {
    people, travel,
    rides: [ride(2, 1, "เอ", "2026-11-20", 239), ride(1, 1, "เอ", "2026-11-02", 102.5), ride(3, 9, "คนเก่า", "2026-11-05", 80)],
    mornings: [morning(1, "2026-11-09"), morning(1, "2026-11-09", "Skin Expert"), morning(2, "2026-11-10"), morning(2, "2026-11-11")],
  };

  test("บิลเรียงตามวัน + ช่วงเช้าวันละครั้ง (วันเดียวสองช่องนับครั้งเดียว) · ไม่มีรายการ = ไม่อยู่ในใบ", () => {
    const list = travelPeople(d);
    expect(list.map((p) => [p.name, p.sum, p.total])).toEqual([["เอ", "102.50+239+50=391.50", 391.5], ["บี", "50+50=100", 100], ["คนเก่า", "80", 80]]);
    expect(travelItems(list).map((i) => [i.name, i.amount])).toEqual([
      ["ค่ารถเอ", 102.5], ["ค่ารถเอ", 239], ["ค่ารถเอช่วงเช้า", 50], ["ค่ารถบีช่วงเช้า", 100], ["ค่ารถคนเก่า", 80],
    ]);
  });

  test("วันเช้าที่เอาออกไม่นับ · เรท 0 = ไม่มีช่วงเช้า", () => {
    expect(travelPeople({ ...d, travel: { ...travel, skip: ["2|2026-11-10"] } }).find((p) => p.id === 2)?.morningTotal).toBe(50);
    expect(travelPeople({ ...d, travel: { ...travel, rate: 0 } }).map((p) => p.name)).toEqual(["เอ", "คนเก่า"]);
  });

  test("วันเลิก 23:30 ที่ยังไม่มีบิล: บิลหลังเที่ยงคืนนับให้วันก่อน ยกเว้นวันถัดไปก็เลิกดึก", () => {
    const lates = ["2026-11-01", "2026-11-02", "2026-11-10", "2026-11-20"].map((date) => ({ staffId: 1, date }));
    const rides = [ride(1, 1, "เอ", "2026-11-02", 100), ride(2, 1, "เอ", "2026-11-11", 100), ride(3, 2, "บี", "2026-11-20", 100)];
    expect(missingLates(1, lates, rides)).toEqual(["2026-11-01", "2026-11-20"]);
  });
});

describe("เดือนที่เบิก 2 รอบ (ธ.ค. 2026 ตัดรอบวันที่ 25)", () => {
  const receipt = (id: number, docDate: string, sentOn: string): ClaimReceipt => ({
    id, month: "2026-12", docDate, sentOn, payee: `ร้าน ${id}`, taxId: "", address: "", phone: "", company: "GLORY VITAL", taxKind: "wht", items: [{ name: "ก", amount: 100, tax: 0 }], images: [], updatedBy: "", sender: "",
  });
  const d: ClaimsResponse = {
    ready: true, month: "2026-12", manage: true, mine: null, buy: true, people, payees: [], travel: { ...travel, docDate: "2026-12-28" },
    rides: [ride(1, 1, "เอ", "2026-12-25", 100), ride(2, 1, "เอ", "2026-12-26", 200), { ...ride(3, 1, "เอ", "2026-12-20", 300), sentOn: "2026-12-27" }],
    receipts: [receipt(1, "2026-11-30", "2026-12-10"), receipt(2, "2026-12-24", "2026-12-26")],
    mornings: [morning(1, "2026-12-25"), morning(1, "2026-12-26")], lates: [{ staffId: 1, date: "2026-12-25" }, { staffId: 1, date: "2026-12-31" }],
  };
  test("บิลที่ส่งหลังวันตัดรอบไปอยู่รอบสอง · สองรอบรวมกันครบทั้งเดือน ไม่ซ้ำ", () => {
    const [a, b] = [claimRound(d, 1), claimRound(d, 2)];
    expect([a.rides.map((r) => r.id), b.rides.map((r) => r.id)]).toEqual([[1], [2, 3]]);
    expect([a.receipts.map((r) => r.id), b.receipts.map((r) => r.id)]).toEqual([[1], [2]]);
    expect([a.mornings.length, b.mornings.length, a.lates.length, b.lates.length]).toEqual([1, 1, 1, 1]);
  });
  test("วันที่ในใบค่ารถอยู่ในช่วงของรอบ · ชื่อไฟล์บอกรอบ · เดือนอื่นไม่แบ่ง", () => {
    expect([claimRound(d, 1).travel.docDate, claimRound(d, 2).travel.docDate]).toEqual(["2026-12-25", "2026-12-28"]);
    expect(claimFileName("2026-12", claimRound(d, 2).round)).toBe("เอกสารเบิก December2026 (26-31)");
    expect(claimRound({ ...d, month: "2026-11" }, 1).rides.length).toBe(3);
  });
});

describe("ยอดเงิน", () => {
  test("สุทธิ: หัก ณ ที่จ่าย = ลบ / VAT = บวก", () => {
    expect(netOf({ amount: 1000, tax: 30 }, "wht")).toBe(970);
    expect(receiptTotal({ taxKind: "vat", items: [{ name: "ก", amount: 523.36, tax: 36.64 }] })).toBe(560);
  });
  test("ถอด VAT แล้วรวมกลับได้ยอดเดิมพอดี", () => {
    expect(splitVat(560)).toEqual({ amount: 523.36, tax: 36.64 });
    for (const n of [1, 99.99, 359, 1234.5, 8901.23]) {
      const s = splitVat(n);
      expect(netOf(s, "vat")).toBe(n);
    }
  });
  test("อ่าน / แสดงตัวเลข", () => {
    expect([parseBaht("1,234.50"), parseBaht("฿ 99"), parseBaht(""), parseBaht("abc"), parseBaht("-5")]).toEqual([1234.5, 99, null, null, null]);
    expect([baht(2147), baht(523.36), baht(99.5)]).toEqual(["2,147", "523.36", "99.50"]);
  });
  test("วันที่ในฟอร์มเป็น พ.ศ. 2 หลัก + ชื่อไฟล์", () => {
    expect(formDate("2026-11-08")).toEqual({ d: "8", m: "11", y: "69" });
    expect(claimFileName("2026-12")).toBe("เอกสารเบิก December2026");
  });
});

describe("สิทธิ์ + ตรวจข้อมูลที่ส่งมา", () => {
  const admin = (isExtra: boolean) => ({ id: 7, name: "เอ", isExtra, platform: "tiktok" as const });
  const owner = (o: object) => ({ id: 1, name: "โอ", mc: true, admin: true, proofs: true, analytics: true, plan: true, see: { mc: true, admin: true, proofs: true, analytics: true, plan: true }, ...o }) as never;
  test("Owner จัดการได้ · Admin ประจำของตัวเอง · Admin เสริม / Owner ดูอย่างเดียว / เฉพาะ Shopee ไม่ได้", () => {
    const equipment = false;
    expect(claimAccess({ admin: null, owner: owner({}), equipment })).toEqual({ manage: true, mine: null, buy: true });
    expect(claimAccess({ admin: admin(false), owner: null, equipment })).toEqual({ manage: false, mine: 7, buy: false });
    expect(claimAccess({ admin: admin(true), owner: null, equipment })).toEqual({ manage: false, mine: null, buy: false });
    expect(claimAccess({ admin: null, owner: owner({ mc: false, admin: false }), equipment }).manage).toBe(false);
    expect(claimAccess({ admin: null, owner: owner({ platform: "shopee" }), equipment }).manage).toBe(false);
    expect(claimAccess(null)).toEqual({ manage: false, mine: null, buy: false });
  });
  test("คนดูแลพร็อพ / ชุด (ติ๊กจัดการอุปกรณ์) ส่งบิลของที่ซื้อได้ แต่ไม่ได้จัดการทั้งเดือน · ไม่ใช่ Admin ประจำ = ไม่ได้", () => {
    expect(claimAccess({ admin: admin(false), owner: null, equipment: true })).toEqual({ manage: false, mine: 7, buy: true });
    expect(claimAccess({ admin: admin(true), owner: null, equipment: true }).buy).toBe(false);
    expect(claimAccess({ admin: null, owner: owner({ platform: "shopee" }), equipment: true }).buy).toBe(false);
  });

  const base = { month: "2026-11", date: "2026-11-05", amount: "239", images: [P1] };
  test("บิลค่ารถ", () => {
    expect(cleanRide(base, "2026-12-11", true)).toEqual({ data: { month: "2026-11", date: "2026-11-05", amount: 239, note: "", images: [P1] } });
    expect(cleanRide({ ...base, images: [] }, "2026-12-11", true)).toHaveProperty("error");
    expect(cleanRide({ ...base, images: [] }, "2026-12-11", false)).toHaveProperty("data");
    for (const bad of [{ month: "2026-13" }, { date: "2026-02-30" }, { date: "2026-12-12" }, { amount: 0 }, { amount: "x" }, { images: ["../secret.jpg"] }, { images: "x" }]) {
      expect(cleanRide({ ...base, ...bad }, "2026-12-11", true)).toHaveProperty("error");
    }
  });
  test("ใบรับเงิน: ข้ามแถวว่าง · ไม่มีรายการ / ไม่มีชื่อ / ภาษีเกินยอด = ไม่ผ่าน", () => {
    const r = { month: "2026-11", docDate: "2026-11-12", payee: " ร้าน  ตัวอย่าง ", items: [{ name: "ชุด", amount: "440", tax: "" }, { name: "", amount: "", tax: "" }], images: [] };
    const c = cleanReceipt(r);
    expect("data" in c && [c.data.payee, c.data.company, c.data.taxKind, c.data.items]).toEqual(["ร้าน ตัวอย่าง", "GLORY VITAL", "wht", [{ name: "ชุด", amount: 440, tax: 0 }]]);
    // Admin ส่งเอง = ต้องมีรูปบิล
    expect(cleanReceipt(r, true)).toHaveProperty("error");
    expect(cleanReceipt({ ...r, images: [P1] }, true)).toHaveProperty("data");
    for (const bad of [{ payee: "" }, { docDate: "" }, { items: [] }, { items: [{ name: "", amount: 5 }] }, { items: [{ name: "ก", amount: "" }] }, { items: [{ name: "ก", amount: 5, tax: 6 }] }]) {
      expect(cleanReceipt({ ...r, ...bad })).toHaveProperty("error");
    }
  });
  test("หัวใบค่ารถ: เก็บเฉพาะวันที่เอาออกที่รูปแบบถูก · กดเอาวันออกอย่างเดียว = ไม่แตะหัวใบ", () => {
    const skip = ["1|2026-11-09", "1|2026-11-09", "x"];
    const c = cleanTravel({ month: "2026-11", docDate: "2026-11-30", rate: "50", skip });
    expect("data" in c && [c.data.head?.rate, c.data.head?.docDate, c.data.skip]).toEqual([50, "2026-11-30", ["1|2026-11-09"]]);
    expect(cleanTravel({ month: "2026-11", skip })).toEqual({ data: { month: "2026-11", skip: ["1|2026-11-09"], head: null } });
    expect(cleanTravel({ month: "2026-11", docDate: "2026-11-30", rate: "" })).toHaveProperty("error");
  });
});

describe("ไฟล์ Word", () => {
  // หัวไฟล์รูปพอให้อ่านขนาดได้ (ไม่ใช่รูปจริง)
  const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0x07, 0x5a, 0x03, 0x66, 1, 1, 0x11, 0]);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0xaa, 0, 0, 0, 0x6c, 8, 6]);

  test("อ่านขนาดรูปจากไฟล์ + ย่อให้พอดีกรอบโดยไม่เสียสัดส่วน", () => {
    expect(readImage(jpg)).toMatchObject({ w: 870, h: 1882, ext: "jpg" });
    expect(readImage(png)).toMatchObject({ w: 426, h: 108, ext: "png" });
    expect(readImage(new Uint8Array([1, 2, 3, 4]))).toBeNull();
    const s = fitCm({ w: 870, h: 1882 }, 7.4, 9.6);
    expect(s.cy).toBe(Math.round(9.6 * 360000));
    expect(s.cx / s.cy).toBeCloseTo(870 / 1882, 3);
  });

  test("จุดไข่ปลา: ข้อความยาวขึ้น = จุดน้อยลง แต่ไม่หมด", () => {
    expect(dotted("", 20)).toBe(".".repeat(20));
    expect(dotted("เอ", 20)).toBe(`......เอ${".".repeat(10)}`);
    expect(dotted("ก".repeat(50), 20).endsWith(".".repeat(6))).toBe(true);
  });

  test("ใบค่ารถมาก่อน ตามด้วยใบรับเงิน · XML ถูกต้อง รูปครบ ตัวอักษรพิเศษไม่ทำไฟล์เสีย", () => {
    const img: Record<string, DocxImage> = { [P1]: readImage(jpg)!, [P2]: readImage(png)! };
    const sections = claimSections({
      people, travel, rides: [ride(1, 1, "เอ", "2026-11-02", 102, [P1])], mornings: [morning(1, "2026-11-09")],
      receipts: [{
        id: 1, month: "2026-11", docDate: "2026-11-12", payee: "ร้าน <A&B>", taxId: "", address: "", phone: "", company: "GLORY VITAL", taxKind: "vat",
        items: [{ name: "การ์ด", amount: 523.36, tax: 36.64 }], images: [{ path: P2, url: "" }], updatedBy: "", sender: "", sentOn: "2026-11-12",
      }],
    }, (p) => img[p]);
    expect(sections.map((s) => [s.head.payee, receiptTotal(s)])).toEqual([["เอ", 152], ["ร้าน <A&B>", 560]]);
    const files = unzipSync(buildClaimDocx({ title: "ทดสอบ", logo: img[P2], sections }));
    // โลโก้ใช้รูปเดียวกันทุกใบ = เก็บไฟล์เดียว
    expect(Object.keys(files).filter((f) => f.startsWith("word/media/")).sort()).toEqual(["word/media/image1.png", "word/media/image2.jpg"]);
    const xml = strFromU8(files["word/document.xml"]);
    const words = xml.replace(/<[^>]+>/g, "");
    for (const t of ["ร้าน &lt;A&amp;B&gt;", "vat 7%", "ค่ารถเอ 102+50=152", "GLORY VITAL"]) expect(words).toContain(t);
    expect(words).not.toContain("GLORY MALL");
    // แท็กเปิด = แท็กปิด ทุกชนิด
    for (const tag of ["w:p", "w:r", "w:tbl", "w:tr", "w:tc", "w:drawing"]) {
      expect([tag, (xml.match(new RegExp(`<${tag}[ >]`, "g")) ?? []).length]).toEqual([tag, (xml.match(new RegExp(`</${tag}>`, "g")) ?? []).length]);
    }
    for (const id of new Set([...xml.matchAll(/r:embed="(\w+)"/g)].map((m) => m[1]))) expect(strFromU8(files["word/_rels/document.xml.rels"])).toContain(`Id="${id}"`);
  });
});