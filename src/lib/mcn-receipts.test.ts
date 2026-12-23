import { describe, expect, test } from "bun:test";
import { findMcnFolder, mcnFileName, mcnFolderName, mcnMonths } from "@/lib/mcn-receipts";

describe("โฟลเดอร์เดือนของ MCN", () => {
  const list = ["01Jan", "02Feb", "03Mar", "04Apr", "06June", "07July", "08Aug", "09 Sep", "0์5May", "10 Oct", "11 Nov", "12 Dec"].map((name) => ({ name }));
  test("หาโฟลเดอร์ที่ทีมสร้างไว้ได้ครบทุกเดือน แม้ชื่อเขียนไม่เหมือนกัน", () => {
    const got = Array.from({ length: 12 }, (_, i) => findMcnFolder(list, `2026-${String(i + 1).padStart(2, "0")}`)?.name);
    expect(got).toEqual(["01Jan", "02Feb", "03Mar", "04Apr", "0์5May", "06June", "07July", "08Aug", "09 Sep", "10 Oct", "11 Nov", "12 Dec"]);
  });
  test("ไม่มี = null แล้วสร้างด้วยชื่อแบบเดิม", () => {
    expect(findMcnFolder([{ name: "เซ็นอนุมัติเรียบร้อย" }, { name: "12 Dec" }], "2027-01")).toBeNull();
    expect(mcnFolderName("2027-01")).toBe("01 Jan");
  });
});

test("เดือนที่ส่งได้: รอบสลิป + ที่ส่งแล้ว + เดือนนี้ ใหม่ก่อน ไม่รับอนาคต", () => {
  const now = Date.parse("2026-12-23T05:00:00Z");
  expect(mcnMonths(["2026-10", "2026-10", "2026-11", "2027-01"], ["2026-09"], now)).toEqual(["2026-12", "2026-11", "2026-10", "2026-09"]);
  // สิ้นเดือนตามเวลาไทย
  expect(mcnMonths([], [], Date.parse("2026-12-31T18:00:00Z"))).toEqual(["2027-01"]);
});

test("ชื่อไฟล์: ต่อท้ายชื่อเดิม ตัดอักขระที่ใช้ไม่ได้", () => {
  expect(mcnFileName("Mc ก", "2026-12", "RE202612020002.pdf", "pdf")).toBe("ใบเสร็จ Mc ก 2026-12 - RE202612020002.pdf");
  expect(mcnFileName("Mc ก", "2026-12", "a/b:c\n.PNG", "jpg")).toBe("ใบเสร็จ Mc ก 2026-12 - a b c.jpg");
  expect(mcnFileName("Mc ก", "2026-12", "", "pdf")).toBe("ใบเสร็จ Mc ก 2026-12.pdf");
});
