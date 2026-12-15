import { expect, test } from "bun:test";
import {
  READY_AT, SETUP_IDS, SETUP_NAME, SHELL, SHELL_END, TOURS, TOUR_IDS, addSeen, clipBox, coverTitle, pageSteps, parseSeen, pendingTours, placeTip, scrollDelta, setupLeft, setupStep, setupSteps, setupTasks, stepFor, tourOffKey, tourSeenKey,
  type SetupCtx, type TourStep,
} from "@/lib/tour";

test("pendingTours: หน้าใหม่ขึ้นเอง · \"ทำก่อน 1/2/3/4\" ครั้งเดียว · กดข้ามแล้วไม่ขึ้นอีกทุกหน้า", () => {
  expect(pendingTours(["home"], null, false)).toEqual({ ids: ["home"], setup: true, isNew: true });
  // เคยดูแบบเดิม (shell) แล้ว: ขึ้นเฉพาะส่วน "ทำก่อน" ไม่ต้องแนะนำส่วนกลางซ้ำ
  expect(pendingTours(["home"], "shell,home", false)).toEqual({ ids: [], setup: true, isNew: false });
  expect(pendingTours(["proof"], "setup,shell,home", false)).toEqual({ ids: ["proof"], setup: false, isNew: false });
  expect(pendingTours(["home"], "setup,shell,home", false)).toEqual({ ids: [], setup: false, isNew: false });
  // แท็บเจาะไลฟ์ในหน้า Analytics: ดูหน้า Analytics แล้ว เหลือแค่เจาะไลฟ์
  expect(pendingTours(["stats", "trend"], "setup,stats", false)).toEqual({ ids: ["trend"], setup: false, isNew: false });
  expect(pendingTours(["home"], null, true)).toEqual({ ids: [], setup: false, isNew: false });
  expect(pendingTours([], null, false)).toEqual({ ids: [], setup: false, isNew: false });
});

test("parseSeen / addSeen: ไม่ซ้ำ ตัดค่าแปลกปลอม", () => {
  expect(parseSeen(" home ,x,shell,home,setup,")).toEqual(["home", "shell", "setup"]);
  expect(addSeen("home", ["proof", "home", "setup"])).toBe("home,proof,setup");
  expect(addSeen(null, ["mc"])).toBe("mc");
});

test("คีย์ในเครื่องแยกตามอีเมล (ตัวพิมพ์ใหญ่เล็กเหมือนกัน)", () => {
  expect(tourOffKey("A@x.com")).toBe(tourOffKey("a@x.com"));
  expect(tourSeenKey("a@x.com")).not.toBe(tourOffKey("a@x.com"));
});

const iphone: SetupCtx = { device: "ios", installed: false, push: "needs-app", calendar: "needed", mine: true };

test("ทำก่อน 1/2/3/4: ลงหน้าจอโฮมมาก่อนเปิดแจ้งเตือน (iPhone รับแจ้งเตือนได้เฉพาะตอนเปิดจากไอคอน)", () => {
  expect(setupTasks(iphone)).toEqual([
    { id: "install", no: 1, done: false }, { id: "push", no: 2, done: false }, { id: "calendar", no: 3, done: false }, { id: "mine", no: 4, done: false },
  ]);
  expect(setupSteps(iphone).map((s) => s.task ?? "cover")).toEqual(["cover", "install", "push", "calendar", "mine"]);
  expect(setupSteps(iphone)[0].title).toContain("4");
  expect(setupStep("push", iphone).body).toContain("หน้าจอโฮม");
});

test("ทำก่อน: ไม่เกี่ยวกับเครื่อง / คนนี้ = ไม่มีในรายการ เลขไม่ข้าม · ทำแล้ว = ติ๊ก ไม่ต้องดูซ้ำ", () => {
  // คอม + Admin ประจำ (ไม่ต้องแชร์ปฏิทิน)
  expect(setupTasks({ device: "computer", installed: false, push: "off", calendar: "none", mine: true }).map((t) => `${t.no}${t.id}`)).toEqual(["1push", "2mine"]);
  // เปิดจากไอคอนแล้ว แจ้งเตือนเปิดแล้ว เหลือแชร์ปฏิทิน
  const app: SetupCtx = { device: "ios", installed: true, push: "on", calendar: "needed", mine: true };
  expect(setupTasks(app).map((t) => t.done)).toEqual([true, true, false, false]);
  expect(setupSteps(app).map((s) => s.task ?? "cover")).toEqual(["cover", "calendar", "mine"]);
  expect(setupLeft(setupTasks(app))).toBe(true);
  // ครบแล้ว: "ดูคิวของฉัน" อย่างเดียวไม่นับว่ายังค้าง
  expect(setupLeft(setupTasks({ ...app, calendar: "ok" }))).toBe(false);
  // Owner บนเบราว์เซอร์ที่ไม่รองรับแจ้งเตือน = ไม่มีอะไรต้องทำ
  expect(setupSteps({ device: "computer", installed: false, push: "none", calendar: "none", mine: false })).toEqual([]);
});

test("หน้าปก: ทำไปบ้างแล้ว = บอกเฉพาะที่เหลือ", () => {
  expect(coverTitle(setupTasks(iphone))).toBe("เริ่มใช้งาน ทำ 4 อย่างนี้ก่อน");
  expect(coverTitle(setupTasks({ ...iphone, calendar: "ok" }))).toBe("เหลืออีก 3 อย่าง");
  expect(setupSteps({ ...iphone, push: "on", calendar: "ok" })[0].title).toBe("เหลืออีก 2 อย่าง");
  expect(coverTitle([{ id: "push", no: 1, done: true }])).toBe("ทำครบแล้ว");
});

test("ข้อความตามจุดที่เจอ: ดูได้อย่างเดียว / ไม่มีงานค้าง ไม่ถูกบอกผิด", () => {
  const proof = TOURS.proof.find((s) => s.at?.includes("proof-slot-view"))!;
  expect(stepFor(proof, "proof-slot").title).toBe("แนบหลักฐาน");
  expect(stepFor(proof, "proof-slot-view").title).toBe("ดูหลักฐาน");
  const me = TOURS.me.find((s) => s.at?.includes("me-links"))!;
  expect(stepFor(me, "me-actions").body).toContain("สีส้ม");
  expect(stepFor(me, "me-links").body).not.toContain("สีส้ม");
  // ชื่อใน or ต้องเป็นจุดที่ขั้นนั้นชี้จริง
  for (const id of TOUR_IDS) for (const s of TOURS[id]) for (const name of Object.keys(s.or ?? {})) expect([s.at].flat()).toContain(name);
});

const CTXS: SetupCtx[] = (["ios", "android", "computer"] as const).flatMap((device) =>
  (["on", "off", "needs-app", "blocked", "none"] as const).map((push) => ({ device, installed: false, push, calendar: "needed" as const, mine: true })));
const everyStep: TourStep[] = [...SHELL, ...SHELL_END, ...TOUR_IDS.flatMap((id) => TOURS[id].flatMap((s) => [s, ...Object.keys(s.or ?? {}).map((hit) => stepFor(s, hit))])), ...CTXS.flatMap((c) => SETUP_IDS.map((id) => setupStep(id, c)))];

test("ทุกขั้นเป็นภาพ + คำสั้น (ผู้ใช้ขอ 2026-12-15)", () => {
  for (const s of everyStep) {
    expect(!!s.scene || !!s.list?.length).toBe(true);
    expect(s.title.length).toBeGreaterThan(0);
    expect(s.title.length).toBeLessThanOrEqual(26);
    for (const line of (s.body ?? "").split("\n")) expect(line.length).toBeLessThanOrEqual(56);
    expect((s.body ?? "").split("\n").length).toBeLessThanOrEqual(2);
    for (const i of s.list ?? []) expect(i.text.length).toBeLessThanOrEqual(22);
  }
  for (const id of SETUP_IDS) expect(SETUP_NAME[id].length).toBeLessThanOrEqual(16);
});

test("ขึ้นเองครั้งแรก 1–3 ขั้นต่อหน้า · กด \"วิธีใช้\" เห็นครบทุกขั้น", () => {
  for (const id of TOUR_IDS) {
    const auto = pageSteps([id], false).length;
    expect(auto).toBeGreaterThan(0);
    expect(auto).toBeLessThanOrEqual(3);
    expect(pageSteps([id], true)).toEqual(TOURS[id]);
  }
});

test("มีขั้นสถานที่ทำงานทั้งหน้าเว็บและตารางของฉัน · รอจุดที่มีในคำแนะนำ", () => {
  const names = new Set(TOURS.mine.flatMap((s) => (typeof s.at === "string" ? [s.at] : s.at ?? [])));
  for (const at of READY_AT.mine ?? []) expect(names.has(at)).toBe(true);
  expect(names.has("mine-location")).toBe(true);
  expect(SHELL.some((s) => s.at === "location" && s.key)).toBe(true);
});

// "ตารางของฉัน" บนมือถือ: หัว + ยอดเงินอยู่กับที่ รายการเลื่อนได้แค่ช่วง 470–720
const area = { top: 470, left: 14, width: 347, height: 250 };
const at = (top: number, height: number) => ({ top, left: 14, width: 347, height });

test("scrollDelta: จุดที่ซ่อนอยู่หลังส่วนที่อยู่กับที่ ต้องเลื่อนรายการให้เห็นครบ", () => {
  expect(scrollDelta(at(329, 120), area)).toBe(329 - 470 - 8); // เลื่อนขึ้น: เดิมคิดว่าอยู่ในจอแล้วเลยไม่เลื่อน
  expect(scrollDelta(at(700, 100), area)).toBe(800 - 720 + 8);
  expect(scrollDelta(at(500, 100), area)).toBe(0);
  expect(scrollDelta(at(500, 100), area, true)).toBe(500 - 470 - 8);
  expect(scrollDelta(at(600, 400), area)).toBe(600 - 470 - 8); // สูงกว่าที่เห็น = ชิดขอบบน
});

test("clipBox: กรอบไม่ล้นไปทับส่วนที่อยู่กับที่", () => {
  expect(clipBox(at(500, 100), area)).toEqual(at(500, 100));
  expect(clipBox(at(440, 100), area)).toEqual(at(470, 70));
  expect(clipBox(at(690, 100), area)).toEqual(at(690, 30));
  expect(clipBox(at(300, 100), area)).toEqual(at(470, 0));
  expect(clipBox(at(900, 100), area)).toEqual(at(720, 0));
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

test("placeTip: จุดอยู่นอกจอ (หน้ากำลังเลื่อนไปหา) = กล่องยังอยู่ในจอ", () => {
  expect(placeTip({ top: 1800, left: 20, width: 300, height: 60 }, tip, view).top).toBe(700 - 160 - 12);
  expect(placeTip({ top: -900, left: 20, width: 300, height: 60 }, tip, view).top).toBe(12);
});

test("placeTip: ไม่มีจุด = กลางจอ", () => {
  expect(placeTip(null, tip, view)).toEqual({ top: 270, left: 17.5 });
});
