import { expect, test } from "bun:test";
import { READY_AT, SHELL_END, SHELL_START, TOURS, TOUR_IDS, addSeen, parseSeen, pendingTours, placeTip, stepsOf, tourOffKey, tourSeenKey } from "@/lib/tour";

test("pendingTours: หน้าใหม่ขึ้นเอง · ส่วนกลางนำหน้าเฉพาะครั้งแรก · กดข้ามแล้วไม่ขึ้นอีกทุกหน้า", () => {
  expect(pendingTours(["home"], null, false)).toEqual({ ids: ["home"], shell: true });
  expect(pendingTours(["proof"], "shell,home", false)).toEqual({ ids: ["proof"], shell: false });
  expect(pendingTours(["home"], "shell,home", false)).toEqual({ ids: [], shell: false });
  // แท็บเจาะไลฟ์ในหน้า Analytics: ดูหน้า Analytics แล้ว เหลือแค่เจาะไลฟ์
  expect(pendingTours(["stats", "trend"], "shell,stats", false)).toEqual({ ids: ["trend"], shell: false });
  expect(pendingTours(["home"], null, true)).toEqual({ ids: [], shell: false });
  expect(pendingTours([], null, false)).toEqual({ ids: [], shell: false });
});

test("parseSeen / addSeen: ไม่ซ้ำ ตัดค่าแปลกปลอม", () => {
  expect(parseSeen(" home ,x,shell,home,")).toEqual(["home", "shell"]);
  expect(addSeen("home", ["proof", "home", "shell"])).toBe("home,proof,shell");
  expect(addSeen(null, ["mc"])).toBe("mc");
});

test("คีย์ในเครื่องแยกตามอีเมล (ตัวพิมพ์ใหญ่เล็กเหมือนกัน)", () => {
  expect(tourOffKey("A@x.com")).toBe(tourOffKey("a@x.com"));
  expect(tourSeenKey("a@x.com")).not.toBe(tourOffKey("a@x.com"));
});

test("stepsOf: ส่วนกลางนำหน้า + ปิดท้ายด้วยปุ่มวิธีใช้", () => {
  const steps = stepsOf(["proof"], true);
  expect(steps.length).toBe(SHELL_START.length + TOURS.proof.length + SHELL_END.length);
  expect(steps[0].at).toBeUndefined(); // ต้อนรับ = กลางจอ
  expect(steps.at(-1)!.at).toBe("help");
  expect(stepsOf(["proof"], false)).toEqual(TOURS.proof);
});

test("ทุกหน้ามีคำแนะนำ และทุกขั้นมีข้อความ", () => {
  for (const id of TOUR_IDS) {
    expect(TOURS[id].length).toBeGreaterThan(0);
    for (const s of TOURS[id]) {
      expect(s.title.length).toBeGreaterThan(0);
      expect(!!s.body || !!s.list?.length).toBe(true);
    }
  }
});

test("ตารางของฉัน: รอจุดที่มีในคำแนะนำ · มีขั้นสถานที่ทำงาน (ผู้ใช้ขอ)", () => {
  const names = new Set(TOURS.mine.flatMap((s) => (typeof s.at === "string" ? [s.at] : s.at ?? [])));
  for (const at of READY_AT.mine ?? []) expect(names.has(at)).toBe(true);
  expect(names.has("mine-location")).toBe(true);
  expect(SHELL_START.some((s) => s.at === "location")).toBe(true);
});

const view = { width: 375, height: 700 };
const tip = { width: 340, height: 160 };

test("placeTip: ใต้จุด แนวนอนไม่ล้นจอ", () => {
  const p = placeTip({ top: 100, left: 300, width: 60, height: 40 }, tip, view);
  expect(p.top).toBe(152);
  expect(p.left).toBe(375 - 340 - 12); // ชิดขวาสุดที่ไม่ล้น
});

test("placeTip: จุดอยู่ล่างจอ = เหนือจุด", () => {
  const p = placeTip({ top: 640, left: 0, width: 375, height: 56 }, tip, view);
  expect(p.top).toBe(640 - 12 - 160);
});

test("placeTip: จุดสูงเต็มจอ (เมนูซ้าย) = ด้านขวา · ไม่มีที่เลย = ชิดล่าง", () => {
  const wide = { width: 1280, height: 800 };
  expect(placeTip({ top: 64, left: 0, width: 240, height: 736 }, tip, wide)).toEqual({ top: (64 + 800) / 2 - 80, left: 252 });
  const p = placeTip({ top: 0, left: 0, width: 375, height: 700 }, tip, view);
  expect(p.top).toBe(700 - 160 - 12);
});

test("placeTip: ไม่มีจุด = กลางจอ", () => {
  expect(placeTip(null, tip, view)).toEqual({ top: 270, left: 17.5 });
});
