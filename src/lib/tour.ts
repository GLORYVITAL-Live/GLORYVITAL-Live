/**
 * คำแนะนำการใช้เว็บแบบป๊อปอัปชี้ทีละจุด (ผู้ใช้ขอ 2026-12-14 · ทำใหม่เป็นภาพเคลื่อนไหว + คำน้อยลง 2026-12-15)
 *   1 ขั้น = ภาพเคลื่อนไหว (scene · src/components/TourScenes.tsx) + หัวข้อ + ข้อความบรรทัดเดียว
 *   ครั้งแรก = "ทำ 4 อย่างนี้ก่อน" (ลงหน้าจอโฮม → เปิดแจ้งเตือน → แชร์ปฏิทิน → ดูคิวของฉัน · ทำแล้วติ๊กให้ ไม่ต้องทำซ้ำ)
 *     แล้วต่อด้วยขั้นสำคัญของหน้าที่เปิด (key = true ไม่เกิน 3 ขั้น) · ขั้นที่เหลือดูได้จากปุ่ม "วิธีใช้" ข้างชื่อหน้า
 *   กด "ข้าม" ครั้งเดียว = ไม่ขึ้นเองอีกเลยทุกหน้า · ดูจนจบ = หน้านั้นไม่ขึ้นอีก
 *   จุดที่ชี้ = data-tour="<ชื่อ>" ในหน้า (ขึ้นต้นด้วย # = id) · จุดที่ไม่มีบนจอ (ไม่มีสิทธิ์ / ไม่มีข้อมูล) ข้ามไปเอง
 *   จำไว้ในเครื่อง (localStorage) แยกตามอีเมล
 */

/** ภาพเคลื่อนไหวที่มี (วาดใน TourScenes.tsx ครบทุกชื่อ — TypeScript ตรวจให้) */
export type SceneId =
  | "install-ios" | "install-android" | "push" | "calendar" | "my-queue" | "pin" | "menu" | "theme" | "replay"
  | "kpi" | "person" | "live" | "fix" | "bars" | "compare" | "tap" | "days" | "filter" | "swap" | "quota"
  | "photo" | "merge" | "gmv" | "upload" | "range" | "grid-fill" | "save" | "search" | "play" | "money" | "doc" | "rank" | "bill";

/** ไอคอนของรายการย่อย (แท็บ / ลิงก์ลัด) */
export type TourIcon =
  | "summary" | "bill" | "trophy" | "table" | "people" | "rules" | "chart" | "activity" | "wallet" | "flag" | "crown" | "upload"
  | "video" | "slides" | "eye" | "shirt" | "sparkles" | "id" | "phone";

/** รายการย่อย: ไอคอน + ชื่อ + คำสั้นๆ · ใส่ at = แสดงเฉพาะที่มีบนจอ */
export type TourItem = { at?: string; icon: TourIcon; name: string; text: string };
export type TourStep = {
  /** จุดที่ชี้: ชื่อใน data-tour หรือ #id · หลายค่า = ใช้อันแรกที่เห็นบนจอ · ไม่ใส่ = กล่องกลางจอ */
  at?: string | string[];
  title: string;
  body?: string;
  /** ภาพเคลื่อนไหวด้านบนของกล่อง */
  scene?: SceneId;
  /** คำในภาพ (ปุ่มสลับ 2 ปุ่ม / ชื่อปุ่มที่กด) */
  labels?: string[];
  /** รายการไอคอน (เช่น แท็บของหน้า) ใช้แทนภาพ */
  list?: TourItem[];
  /** ขั้นสำคัญ: ขึ้นเองครั้งแรก · ไม่ใส่ = เห็นเฉพาะตอนกด "วิธีใช้" */
  key?: true;
  /** ขั้นของ "ทำก่อน 1/2/3/4" (มีเลขลำดับ ปุ่มลงมือทำ และเครื่องหมายว่าทำแล้ว) */
  task?: SetupId;
  /** หน้าปก "ทำ N อย่างนี้ก่อน" */
  checklist?: true;
  /** at มีหลายชื่อ: เจอจุดชื่อนี้ = ใช้ข้อความนี้แทน (หน้าเดียวกันแต่คนละสิทธิ์ / คนละสถานะ) */
  or?: Record<string, { title: string; body?: string; scene?: SceneId }>;
};
/** ข้อความของขั้นตามจุดที่เจอบนจอ (ไม่มีแบบเฉพาะ = ข้อความเดิม) */
export const stepFor = (step: TourStep, hit: string): TourStep => (step.or?.[hit] ? { ...step, ...step.or[hit] } : step);

/** mine = หน้าต่าง "ตารางของฉัน" (ไม่ใช่หน้า · ขึ้นตอนเปิดหน้าต่างครั้งแรก) */
export const TOUR_IDS = ["home", "me", "mc", "admin", "owner", "proof", "stats", "trend", "claim", "plan", "ceo", "equipment", "training", "frames", "borrow", "v2l", "mine"] as const;
export type TourId = (typeof TOUR_IDS)[number];
export const isTourId = (v: string): v is TourId => (TOUR_IDS as readonly string[]).includes(v);

// ---------- ทำก่อน 1 / 2 / 3 / 4 ----------

/**
 * ลำดับตั้งใจไว้: iPhone รับแจ้งเตือนเด้งได้ก็ต่อเมื่อเปิดเว็บจากไอคอนบนหน้าจอโฮม จึงต้องลงหน้าจอโฮมก่อนเปิดแจ้งเตือน
 *   (ธ.ค. 2026 เครื่องที่เปิดแจ้งเตือนไว้เกือบทั้งหมดเป็น iPhone)
 */
export const SETUP_IDS = ["install", "push", "calendar", "mine"] as const;
export type SetupId = (typeof SETUP_IDS)[number];

export type SetupCtx = {
  device: "ios" | "android" | "computer";
  /** เปิดจากไอคอนบนหน้าจอโฮมอยู่ / เพิ่งติดตั้ง */
  installed: boolean;
  /** on = เปิดแล้ว · off = กดเปิดได้เลย · needs-app = iPhone ต้องเปิดจากไอคอนก่อน · blocked = เครื่องบล็อกไว้ · none = เครื่องนี้ใช้ไม่ได้ */
  push: "on" | "off" | "needs-app" | "blocked" | "none";
  /** none = ไม่ต้องแชร์ (อีเมลในองค์กร / ไม่ใช่ Mc, Admin เสริม) หรือยังตรวจไม่ได้ */
  calendar: "ok" | "needed" | "none";
  /** มี "ตารางของฉัน" */
  mine: boolean;
};
export type SetupTask = { id: SetupId; no: number; done: boolean };

/** สิ่งที่เครื่อง / บัญชีนี้ต้องทำ เรียงตามลำดับ (ไม่เกี่ยว = ไม่มีในรายการ เลขลำดับจึงไม่ข้าม) */
export function setupTasks(c: SetupCtx): SetupTask[] {
  const list: [SetupId, boolean, boolean][] = [
    ["install", c.device !== "computer", c.installed],
    ["push", c.push !== "none", c.push === "on"],
    ["calendar", c.calendar !== "none", c.calendar === "ok"],
    ["mine", c.mine, false],
  ];
  return list.filter(([, show]) => show).map(([id, , done], i) => ({ id, no: i + 1, done }));
}
/** ยังมีอะไรให้ลงมือทำไหม ("ดูคิวของฉัน" เป็นการแนะนำ ไม่นับ) */
export const setupLeft = (tasks: SetupTask[]) => tasks.some((t) => !t.done && t.id !== "mine");

/** ชื่อสั้นในหน้าปก */
export const SETUP_NAME: Record<SetupId, string> = {
  install: "ลงไว้หน้าจอโฮม", push: "เปิดแจ้งเตือน", calendar: "แชร์ปฏิทิน", mine: "ดูคิวของฉัน",
};
export function setupStep(id: SetupId, c: SetupCtx): TourStep {
  if (id === "install") {
    return c.device === "android"
      ? { task: id, scene: "install-android", title: SETUP_NAME.install, body: "กด ⋮ แล้วเลือก \"เพิ่มลงในหน้าจอหลัก\"" }
      : { task: id, scene: "install-ios", title: SETUP_NAME.install, body: "กด แชร์ แล้วเลือก \"เพิ่มไปยังหน้าจอโฮม\"\nไม่เห็นปุ่มแชร์? กด ⋯ ก่อน" };
  }
  if (id === "push") {
    return {
      task: id, at: "bell", scene: "push", title: SETUP_NAME.push,
      body: c.push === "needs-app" ? "เปิดเว็บจากไอคอนที่หน้าจอโฮมก่อน แล้วกดกระดิ่งนี้"
        : c.push === "blocked" ? "เครื่องนี้บล็อกไว้ เปิดที่ ตั้งค่าเครื่อง > การแจ้งเตือน"
          : "คิวเปลี่ยน / ใกล้ไลฟ์ มือถือเด้งบอกทันที",
    };
  }
  if (id === "calendar") return { task: id, scene: "calendar", title: SETUP_NAME.calendar, body: "ทำครั้งเดียว คิวขึ้น Google Calendar เอง" };
  return { task: id, at: "profile-mine", scene: "my-queue", title: SETUP_NAME.mine, body: "กดชื่อคุณ = คิวทั้งเดือน + ยอดเงิน" };
}
/** ชื่อหน้าปก: ทำไปบ้างแล้ว = บอกเฉพาะที่เหลือ */
export function coverTitle(tasks: SetupTask[]): string {
  const left = tasks.filter((t) => !t.done).length;
  return left === tasks.length ? `เริ่มใช้งาน ทำ ${left} อย่างนี้ก่อน` : left ? `เหลืออีก ${left} อย่าง` : "ทำครบแล้ว";
}
/** หน้าปก + ขั้นที่ยังไม่ได้ทำ (ทำแล้ว = ติ๊กไว้ในหน้าปก ไม่ต้องดูซ้ำ) */
export function setupSteps(c: SetupCtx): TourStep[] {
  const tasks = setupTasks(c);
  if (!tasks.length) return [];
  return [
    ...(tasks.length > 1 ? [{ checklist: true, title: coverTitle(tasks) } satisfies TourStep] : []),
    ...tasks.filter((t) => !t.done).map((t) => setupStep(t.id, c)),
  ];
}

// ---------- ส่วนกลางของเว็บ ----------

/** ส่วนกลาง: ครั้งแรกเห็นเฉพาะ key · ที่เหลือต่อท้ายตอนกด "วิธีใช้" ในหน้าแรกเท่านั้น (ทุกหน้าซ้ำกัน = ยาวเกิน) */
export const SHELL: TourStep[] = [
  { key: true, at: "location", scene: "pin", title: "สถานที่ทำงาน", body: "กดหมุด เปิด Google Maps นำทางเลย" },
  { at: ["nav-side", "nav-top", "nav-bottom"], scene: "menu", title: "เมนู", body: "เลขสีชมพู = งานที่ยังค้าง" },
  { at: "bell", scene: "push", title: "กระดิ่ง", body: "งานที่ต้องทำ + คิวที่เปลี่ยน อยู่ในนี้" },
  { at: "profile-mine", scene: "my-queue", title: "ตารางของฉัน", body: "กดชื่อคุณ = คิวทั้งเดือน + ยอดเงิน" },
  { at: "theme", scene: "theme", title: "สว่าง / มืด", body: "กดสลับสีหน้าเว็บ" },
];
/** ปิดท้ายรอบแรก: บอกที่เปิดดูคำแนะนำอีกครั้ง */
export const SHELL_END: TourStep[] = [
  { at: "help", scene: "replay", title: "อยากดูอีก กดตรงนี้", body: "ทุกหน้ามีปุ่ม \"วิธีใช้\"" },
];

// ---------- แต่ละหน้า ----------

const SLOT_STEPS = (verb: "จอง" | "รับคิว"): TourStep[] => [
  { at: "board-switch", scene: "swap", labels: ["TikTok", "Shopee"], title: "สลับคิว TikTok / Shopee", body: `คุณ${verb}ได้ทั้งสองทีม` },
  { at: "slot-empty", scene: "days", title: "ยังไม่มี slot ว่าง", body: "ทีมงานเปิดเพิ่มเมื่อไร จะขึ้นที่หน้านี้" },
  { at: "slot-limits", scene: "quota", title: "โควต้าต่อวัน", body: "ครบแล้ว เลือกวันนั้นเพิ่มไม่ได้" },
  { key: true, at: "slot-days", scene: "days", title: "เลือกวัน", body: "ปุ่มปฏิทินด้านขวา = ดูทั้งเดือน" },
  { at: "slot-tools", scene: "filter", title: "กรองช่อง", body: "ดูเฉพาะช่องที่ต้องการ" },
  { key: true, at: "slot-first", scene: "tap", labels: [verb], title: `แตะ slot แล้วกด${verb}`, body: "เลือกได้หลาย slot · สีจาง = เลือกไม่ได้" },
];

export const TOURS: Record<TourId, TourStep[]> = {
  home: [
    { key: true, at: "home-kpis", scene: "kpi", title: "งานค้างทั้งหมด", body: "กดช่องไหน เลื่อนไปเรื่องนั้น" },
    { at: "#home-month", scene: "bars", title: "ภาพรวมเดือน", body: "เดือนนี้ เทียบเดือนก่อนช่วงเดียวกัน" },
    { key: true, at: "#home-live", scene: "live", title: "ไลฟ์วันนี้", body: "ใครไลฟ์ แนบหลักฐานแล้วหรือยัง" },
    { key: true, at: ["#home-nomc", "#home-noadmin"], scene: "person", title: "ต้องหา Mc / Admin", body: "กด \"จัดการ slot\" เพื่อใส่คน" },
    { at: "#home-pending", scene: "photo", title: "งานค้าง 7 วัน", body: "slot ที่ยังขาดหลักฐาน หรือ GMV" },
    { at: "#home-issues", scene: "fix", title: "ข้อมูลที่ควรแก้", body: "แต่ละเรื่องบอกวิธีแก้ไว้" },
  ],
  me: [
    { at: "me-roles", scene: "swap", labels: ["Mc", "Admin"], title: "สลับบทบาท", body: "กดเพื่อดูคิวและงานของอีกบทบาท" },
    { key: true, at: "me-queue", scene: "live", title: "คิวของฉัน", body: "คิววันนี้ + พรุ่งนี้ อยู่บนสุด" },
    { at: "me-month", scene: "kpi", title: "เดือนนี้", body: "ไลฟ์ไปแล้วกี่ slot กี่ชั่วโมง" },
    {
      key: true, at: ["me-actions", "me-links"], scene: "fix", title: "งานที่ต้องทำ", body: "แถวสีส้ม = ยังค้าง กดเพื่อทำได้เลย",
      or: { "me-links": { scene: "menu", title: "ทางลัด", body: "กดไปหน้าที่ใช้บ่อยได้เลย" } },
    },
  ],
  mc: SLOT_STEPS("จอง"),
  admin: SLOT_STEPS("รับคิว"),
  owner: [
    {
      key: true, at: "owner-tabs", title: "แต่ละแท็บทำอะไร",
      list: [
        { at: "owner-tab-summary", icon: "summary", name: "สรุปรายเดือน", text: "ชั่วโมง + ค่าจ้าง" },
        { at: "owner-tab-claims", icon: "bill", name: "ใบเบิก", text: "บิล + ไฟล์ Word" },
        { at: "owner-tab-performance", icon: "trophy", name: "ผลงาน Mc", text: "อันดับ + ยอดขาย" },
        { at: "owner-tab-slots", icon: "table", name: "ตาราง slot", text: "ใส่คน + แพลน" },
        { at: "owner-tab-staff", icon: "people", name: "พนักงาน", text: "ข้อมูล + สิทธิ์" },
        { at: "owner-tab-rules", icon: "rules", name: "กฎการทำงาน", text: "ที่ทีมเห็น" },
      ],
    },
  ],
  proof: [
    { at: "proof-view", scene: "swap", labels: ["รายวัน", "ราย Mc"], title: "สลับมุมมอง", body: "ราย Mc = ไล่แนบของ Shopee ทีละคน" },
    { at: "proof-date", scene: "days", title: "เลือกวัน", body: "กดลูกศร หรือกดวันที่" },
    { key: true, at: "proof-missing", scene: "fix", title: "วันที่ยังขาด", body: "กดวันที่ ไปดู slot ที่ยังขาด" },
    { at: "proof-filter", scene: "filter", title: "กรอง slot", body: "ดูเฉพาะที่ยังไม่ครบ" },
    {
      key: true, at: ["proof-slot", "proof-slot-view"], scene: "photo", title: "แนบหลักฐาน", body: "ติ๊ก slot แล้วแนบรูปแดชบอร์ด",
      // ดูได้อย่างเดียว / วันนั้นไม่มี slot ที่แก้ได้
      or: { "proof-slot-view": { scene: "search", title: "ดูหลักฐาน", body: "กด \"ดูรูป\" ใน slot ที่แนบแล้ว" } },
    },
    { at: "proof-slot", scene: "merge", title: "ไลฟ์ต่อกันหลาย slot", body: "ติ๊กทุก slot · ลืมติ๊ก = \"รวบเข้าหลักฐาน\"" },
    { at: "proof-slot", scene: "gmv", title: "GMV", body: "TikTok ขึ้นเอง · Shopee / Facebook กรอกเอง" },
  ],
  stats: [
    {
      key: true, at: "stats-tabs", title: "แต่ละแท็บดูอะไร",
      list: [
        { at: "stats-tab-overview", icon: "chart", name: "ภาพรวม", text: "ยอด เทียบเป้า" },
        { at: "stats-tab-trend", icon: "activity", name: "เจาะไลฟ์", text: "ราย 30 นาที" },
        { at: "stats-tab-cost", icon: "wallet", name: "Cost / ROI", text: "ค่าใช้จ่าย" },
        { at: "stats-tab-campaign", icon: "flag", name: "แคมเปญ", text: "ยอดวันแคมเปญ" },
        { at: "stats-tab-ceo", icon: "crown", name: "CEO Live", text: "เทียบวันก่อน" },
        { at: "stats-tab-upload", icon: "upload", name: "อัปโหลด", text: "ไฟล์ Export" },
      ],
    },
  ],
  trend: [
    { at: "trend-channel", scene: "filter", title: "เลือกช่อง", body: "ตัวเลข = จำนวนไลฟ์ที่มีไฟล์แล้ว" },
    { key: true, at: "trend-upload", scene: "upload", title: "อัปไฟล์จาก TikTok", body: "ไฟล์ _trend_stats.xlsx · อย่าเปลี่ยนชื่อไฟล์" },
    { key: true, at: "trend-day", scene: "days", title: "เลือกวัน / รอบไลฟ์", body: "กดได้เฉพาะวันที่มีไฟล์" },
    { at: "trend-compare", scene: "compare", title: "เทียบไลฟ์อื่น", body: "เทียบเฉพาะเวลาเดียวกันของวัน" },
    { at: "trend-range", scene: "range", title: "ดูบางช่วง", body: "เลือกช่วงเวลา หรือกดคิวของ Mc" },
  ],
  claim: [
    { at: "claim-month", scene: "days", title: "เลือกเดือน", body: "ดูบิลที่ส่งไปแล้ว" },
    { key: true, at: "claim-rides", scene: "bill", title: "ส่งบิลค่ารถ", body: "แนบรูป Grab / Bolt + วันที่ + ยอดเงิน\nคิวเช้า 07:30 เว็บคิดให้ ไม่ต้องส่ง" },
    { key: true, at: "claim-buy", scene: "photo", title: "บิลของที่ซื้อ", body: "ชุด / พร็อพ แนบรูปบิลได้เลย" },
  ],
  plan: [
    { at: "plan-bar", scene: "swap", labels: ["TikTok", "Shopee"], title: "เลือกทีมและเดือน", body: "ส่งออกไฟล์ก็อยู่แถวนี้" },
    { key: true, at: "plan-pattern", scene: "grid-fill", title: "เติมทั้งเดือน", body: "เลือกช่อง วัน เวลา แล้วเติมทีเดียว" },
    { key: true, at: "plan-summary", scene: "save", title: "ร่างก่อน แล้วค่อยบันทึก", body: "กดบันทึกแล้ว ลงชีตให้เอง" },
  ],
  ceo: [
    { key: true, at: "ceo-range", scene: "days", title: "เลือกวัน CEO Live", body: "กดวันเพื่อเอาออก / ใส่กลับ" },
    { key: true, at: "ceo-chart", scene: "bars", title: "GMV ทั้งวัน", body: "กดวันในกราฟ = ดูรายละเอียด" },
    { at: "#ceo-detail", scene: "compare", title: "รายละเอียดทีละวัน", body: "เทียบกับวันก่อนหน้า" },
  ],
  equipment: [
    { key: true, at: "equip-tabs", scene: "swap", labels: ["อุปกรณ์", "คำขอยืม"], title: "อุปกรณ์ / คำขอยืม", body: "คำขอที่รออนุมัติ อยู่แท็บขวา" },
    { key: true, at: "equip-search", scene: "search", title: "ค้นหา / เพิ่มของ", body: "พิมพ์รหัส ชื่อ หรือรุ่น" },
    { at: "equip-filter", scene: "filter", title: "ตัวกรอง", body: "หมวด · สถานะ · ที่เก็บ" },
  ],
  training: [
    {
      key: true, at: "training-tabs", title: "มีอะไรในหน้านี้",
      list: [
        { at: "training-tab-video", icon: "video", name: "วิดีโอ", text: "ป้าย \"บังคับ\" ดูให้จบ" },
        { at: "training-tab-slides", icon: "slides", name: "สไลด์บรีฟ", text: "เปิดอ่านทีละหน้า" },
        { at: "training-tab-views", icon: "eye", name: "ผู้เข้าชม", text: "ใครดูแล้วบ้าง" },
      ],
    },
  ],
  // หน้าเฟรมไลฟ์ (ผู้ใช้ขอ 2026-12-14 ย้ายออกจากเทรนนิ่ง)
  frames: [
    {
      at: "frames-tabs", title: "มี 2 แท็บ",
      list: [
        { at: "frames-tab-frames", icon: "shirt", name: "เฟรม + บรีฟ", text: "ชุดที่ต้องใส่" },
        { at: "frames-tab-look", icon: "sparkles", name: "Look", text: "ตัวอย่างแต่งหน้า" },
      ],
    },
    { at: "frames-filter", scene: "filter", title: "เลือกช่อง", body: "ดูเฉพาะช่องที่คุณไลฟ์" },
    { key: true, at: "frames-list", scene: "play", title: "ดูก่อนไปไลฟ์ทุกครั้ง", body: "ป้าย \"ตอนนี้\" = เฟรมที่ใช้อยู่ กดเล่นได้" },
  ],
  borrow: [
    { key: true, at: "borrow-when", scene: "days", title: "เลือกวันยืม / คืน", body: "ระบบบอกว่าว่างกี่ชิ้น" },
    { key: true, at: "borrow-items", scene: "tap", labels: ["ส่งคำขอยืม"], title: "เลือกของ แล้วส่งคำขอ", body: "ทีมงานอนุมัติแล้ว แจ้งเตือนกลับ" },
    { at: "borrow-mine", scene: "fix", title: "คำขอของฉัน", body: "ยังไม่อนุมัติ ยกเลิกได้" },
  ],
  // Video to Live (ผู้ใช้ขอ 2026-12-25)
  v2l: [
    { key: true, at: "v2l-month", scene: "days", title: "เลือกเดือนของแคมเปญ", body: "กดลูกศร ดูเดือนก่อน / เดือนหน้า" },
    { key: true, at: "v2l-upload", scene: "upload", title: "อัปวิดีโอเข้าแคมเปญ", body: "เลือกได้หลายไฟล์ · ระหว่างอัปอย่าปิดหน้าเว็บ" },
  ],
  // หน้าต่าง "ตารางของฉัน" (ผู้ใช้ขอ 2026-12-14 + แนะนำสถานที่ทำงาน)
  mine: [
    { at: "mine-profile", scene: "my-queue", title: "ข้อมูลของคุณ", body: "เบอร์ อีเมล และค่าจ้างต่อชั่วโมง" },
    { at: "mine-month", scene: "days", title: "เลือกเดือน", body: "กดลูกศร ดูเดือนก่อน / เดือนหน้า" },
    { at: "mine-stats", scene: "kpi", title: "สรุปเดือน", body: "ไม่นับคิวที่ยกเลิก" },
    { key: true, at: "mine-pay", scene: "money", title: "ยอดเงิน", body: "ไลฟ์แล้ว · รอไลฟ์ · โอนแล้ว" },
    {
      at: "mine-links", title: "ลิงก์ลัด",
      list: [
        { at: "mine-link-gmv", icon: "chart", name: "ยอดขายของฉัน", text: "GMV จากคิวคุณ" },
        { at: "mine-link-rules", icon: "rules", name: "กฎการทำงาน", text: "สาย / ยกเลิก" },
        { at: "mine-link-docs", icon: "id", name: "เอกสารทำเบิก", text: "บัตร + สมุดบัญชี" },
        { at: "mine-link-look", icon: "sparkles", name: "Look", text: "แต่งหน้า / ชุด" },
        { at: "mine-link-guide", icon: "phone", name: "วิธีใช้", text: "ลงหน้าจอโฮม" },
      ],
    },
    { key: true, at: "mine-location", scene: "pin", title: "สถานที่ทำงาน", body: "กดเพื่อเปิดแผนที่นำทาง" },
    { at: "mine-work", scene: "quota", title: "เกณฑ์การทำงาน", body: "เดือนนี้ทำไปเท่าไรแล้ว" },
    { at: "mine-tawi", scene: "doc", title: "ใบ 50 ทวิ", body: "ครั้งแรกกรอกชื่อจริง แล้วโหลดได้เลย" },
    { at: "mine-slips", scene: "doc", title: "สลิปโอนเงิน", body: "กดเพื่อดาวน์โหลด" },
    { key: true, at: ["mine-slot", "mine-empty"], scene: "live", title: "คิวของคุณ", body: "กดการ์ดดูรายละเอียด · ยกเลิกคิวได้ที่การ์ด" },
    { at: "mine-rank", scene: "rank", title: "แร็งค์ของคุณ", body: "กด \"แร็งค์คิดยังไง?\" ดูวิธีคิด" },
    { at: "mine-help", scene: "replay", title: "อยากดูอีก กดตรงนี้", body: "ปุ่ม \"วิธีใช้\" ที่หัวหน้าต่าง" },
  ],
};

/** หน้าที่ข้อมูลโหลดทีหลัง: รอจุดนี้ขึ้นก่อนเริ่มแนะนำ (ไม่มี = ดูจากขั้นสำคัญของหน้านั้น) */
export const READY_AT: Partial<Record<TourId, string[]>> = {
  mine: ["mine-slot", "mine-empty"],
  frames: ["frames-list"],
  v2l: ["v2l-list"],
  equipment: ["equip-search"],
};

// ---------- ที่จำไว้ในเครื่อง ----------

export const tourOffKey = (email: string) => `glory_tour_off:${email.toLowerCase()}`;
export const tourSeenKey = (email: string) => `glory_tour_seen:${email.toLowerCase()}`;
/** shell = ส่วนกลางแบบเดิม (ก่อน 2026-12-15) · setup = "ทำก่อน 1/2/3/4" */
const EXTRA_SEEN = ["shell", "setup"];
/** "setup,home,proof" -> รายการ (ตัดค่าที่ไม่รู้จักออก) */
export function parseSeen(raw: string | null): string[] {
  return [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter((s) => EXTRA_SEEN.includes(s) || isTourId(s)))];
}
export const addSeen = (raw: string | null, ids: string[]) => [...new Set([...parseSeen(raw), ...ids])].join(",");

/**
 * รอบที่ต้องขึ้นเอง: กดข้ามแล้ว / ไม่มีหน้า = ไม่ขึ้น
 *   setup = ยังไม่เคยเห็น "ทำก่อน 1/2/3/4" (นำหน้ารอบนั้น แม้หน้าที่เปิดจะเคยดูแล้ว) · isNew = ไม่เคยเห็นส่วนกลางแบบเดิมด้วย
 *   ids = หน้าที่เปิดอยู่ที่ยังไม่เคยดู (+ แท็บย่อยที่มีคำแนะนำของตัวเอง เช่น เจาะไลฟ์ในหน้า Analytics)
 */
export function pendingTours(ids: TourId[], seenRaw: string | null, off: boolean): { ids: TourId[]; setup: boolean; isNew: boolean } {
  if (off || !ids.length) return { ids: [], setup: false, isNew: false };
  const seen = new Set(parseSeen(seenRaw));
  return { ids: ids.filter((id) => !seen.has(id)), setup: !seen.has("setup"), isNew: !seen.has("setup") && !seen.has("shell") };
}

/** ขั้นของหน้าที่เปิด: ขึ้นเอง = เฉพาะขั้นสำคัญ · กด "วิธีใช้" (all) = ทุกขั้น */
export const pageSteps = (ids: TourId[], all: boolean): TourStep[] => ids.flatMap((id) => TOURS[id].filter((s) => all || s.key));

// ---------- ตำแหน่งกล่องคำแนะนำ ----------

export type Box = { top: number; left: number; width: number; height: number };
/**
 * จุดอยู่ในส่วนที่เลื่อนได้ของหน้าต่าง (เช่น รายการใน "ตารางของฉัน"): ต้องเลื่อนส่วนนั้นเท่าไรจุดถึงจะเห็นครบ (0 = เห็นครบแล้ว)
 *   area = ส่วนที่เห็นของรายการ · เลื่อนน้อยที่สุด · จุดสูงกว่าที่เห็น หรือ toTop (ไม่มีที่วางกล่อง) = ชิดขอบบน
 */
export function scrollDelta(target: Box, area: Box, toTop = false, gap = 8): number {
  const up = target.top - area.top - gap;
  const down = target.top + target.height - (area.top + area.height) + gap;
  if (toTop || target.height + gap * 2 > area.height) return up;
  return up < 0 ? up : down > 0 ? down : 0;
}
/** ตัดกรอบให้เหลือเฉพาะส่วนที่เห็นในรายการ (ไม่ล้นไปทับหัวหน้าต่างที่อยู่กับที่) */
export function clipBox(b: Box, area: Box): Box {
  const top = Math.min(Math.max(b.top, area.top), area.top + area.height);
  return { ...b, top, height: Math.max(0, Math.min(b.top + b.height, area.top + area.height) - top) };
}

/**
 * วางกล่องคำแนะนำ (ขนาด tip) ใกล้จุดที่ชี้ (target · พิกัดบนจอ) ไม่ให้ล้นจอ (view)
 *   ใต้จุดก่อน → เหนือจุด → ขวา → ซ้าย (จุดสูงเกือบเต็มจอ เช่น เมนูด้านซ้าย) → ไม่พอเลย = ชิดล่างของจอ ทับจุดได้
 *   ไม่มีจุด = กลางจอ · แนวนอน = กึ่งกลางจุด แต่ไม่เกินขอบจอ (เว้น margin)
 */
export function placeTip(target: Box | null, tip: { width: number; height: number }, view: { width: number; height: number }, gap = 12, margin = 12): { top: number; left: number } {
  const clampX = (x: number) => Math.min(Math.max(margin, x), Math.max(margin, view.width - tip.width - margin));
  const clampY = (y: number) => Math.min(Math.max(margin, y), Math.max(margin, view.height - tip.height - margin));
  if (!target) return { top: clampY((view.height - tip.height) / 2), left: clampX((view.width - tip.width) / 2) };
  const left = clampX(target.left + target.width / 2 - tip.width / 2);
  const below = target.top + target.height + gap;
  if (below + tip.height <= view.height - margin) return { top: Math.max(margin, below), left };
  const above = target.top - gap - tip.height;
  // จุดยังเลื่อนเข้ามาไม่ถึงจอ (หน้ากำลังเลื่อน): กล่องรออยู่ขอบล่าง ไม่หลุดจอตามไป
  if (above >= margin) return { top: clampY(above), left };
  // ด้านข้าง: กึ่งกลางของส่วนที่เห็นบนจอ
  const midY = clampY((Math.max(0, target.top) + Math.min(view.height, target.top + target.height)) / 2 - tip.height / 2);
  const right = target.left + target.width + gap;
  if (right + tip.width <= view.width - margin) return { top: midY, left: right };
  const leftSide = target.left - gap - tip.width;
  if (leftSide >= margin) return { top: midY, left: leftSide };
  return { top: clampY(view.height - tip.height - margin), left };
}
