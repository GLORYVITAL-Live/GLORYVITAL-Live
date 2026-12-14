/**
 * คำแนะนำการใช้เว็บแบบป๊อปอัปชี้ทีละจุด (ผู้ใช้ขอ 2026-12-14)
 *   เปิดหน้าไหนครั้งแรก = ขึ้นคำแนะนำของหน้านั้น (ครั้งแรกของบัญชีนี้ในเครื่องนี้ มีคำแนะนำส่วนกลางของเว็บนำหน้า)
 *   กด "ข้ามคำแนะนำ" ครั้งเดียว = ไม่ขึ้นเองอีกเลยทุกหน้า · ดูจนจบ = หน้านั้นไม่ขึ้นอีก · เปิดดูเองได้ที่ปุ่ม "วิธีใช้" ข้างชื่อหน้า
 *   จุดที่ชี้ = data-tour="<ชื่อ>" ในหน้า (ขึ้นต้นด้วย # = id) · จุดที่ไม่มีบนจอ (ไม่มีสิทธิ์ / ไม่มีข้อมูล) ข้ามไปเอง
 *   จำไว้ในเครื่อง (localStorage) แยกตามอีเมล
 */

export type TourItem = { at?: string; text: string };
export type TourStep = {
  /** จุดที่ชี้: ชื่อใน data-tour หรือ #id · หลายค่า = ใช้อันแรกที่เห็นบนจอ · ไม่ใส่ = กล่องกลางจอ */
  at?: string | string[];
  title: string;
  body?: string;
  /** รายการย่อย (เช่น แท็บ) · ใส่ at = แสดงเฉพาะที่มีบนจอ */
  list?: TourItem[];
};

/** mine = หน้าต่าง "ตารางของฉัน" (ไม่ใช่หน้า · ขึ้นตอนเปิดหน้าต่างครั้งแรก) */
export const TOUR_IDS = ["home", "me", "mc", "admin", "owner", "proof", "stats", "trend", "claim", "plan", "ceo", "equipment", "training", "frames", "borrow", "mine"] as const;
export type TourId = (typeof TOUR_IDS)[number];
export const isTourId = (v: string): v is TourId => (TOUR_IDS as readonly string[]).includes(v);

/** ส่วนกลางของเว็บ: ขึ้นครั้งเดียว ก่อนคำแนะนำของหน้าแรกที่เปิด */
export const SHELL_START: TourStep[] = [
  {
    title: "ยินดีต้อนรับสู่ GLORY VITAL Live",
    body: "คำแนะนำนี้จะพาดูจุดสำคัญของเว็บทีละจุด กด \"ถัดไป\" เพื่อดูต่อ\nไม่อยากดู กด \"ข้ามคำแนะนำ\" ได้เลย ข้ามแล้วจะไม่ขึ้นมาอีก",
  },
  {
    at: ["nav-side", "nav-top", "nav-bottom"], title: "เมนูหน้า",
    body: "สลับไปหน้าอื่นที่บัญชีของคุณใช้ได้ · ตัวเลขสีชมพูบนเมนู = งานที่ยังค้าง",
  },
  {
    at: "bell", title: "แจ้งเตือน",
    body: "เรื่องที่ต้องทำและการเปลี่ยนแปลงของคิวขึ้นที่กระดิ่งนี้ · กดเปิด \"แจ้งเตือนเด้ง\" ในนี้ ให้เด้งเข้ามือถือ / คอมแม้ไม่ได้เปิดเว็บ",
  },
  {
    at: "location", title: "สถานที่ทำงาน",
    body: "กดหมุดนี้เพื่อเปิด Google Maps นำทางไปที่ทำงาน (สตูดิโอไลฟ์)",
  },
  {
    at: "profile-mine", title: "ตารางของฉัน",
    body: "กดที่ชื่อของคุณเพื่อดูคิวทั้งเดือนและรายละเอียด (ยอดเงิน สลิป ใบ 50 ทวิ) · ปุ่มข้างๆ คือออกจากระบบ",
  },
  {
    at: "profile", title: "บัญชีของคุณ",
    body: "ชื่อและอีเมลที่เข้าสู่ระบบอยู่ · ปุ่มข้างๆ คือออกจากระบบ (ออกเฉพาะเครื่องนี้)",
  },
  { at: "theme", title: "ธีมสว่าง / มืด", body: "สลับสีหน้าเว็บ เว็บจำไว้ในเครื่องนี้" },
];
/** ปิดท้ายรอบแรก: บอกที่เปิดดูคำแนะนำอีกครั้ง */
export const SHELL_END: TourStep[] = [
  { at: "help", title: "ดูคำแนะนำอีกครั้ง", body: "กด \"วิธีใช้\" ข้างชื่อหน้า เพื่อเปิดคำแนะนำของหน้านั้นได้ทุกเมื่อ" },
];

const SLOT_STEPS = (verb: "จอง" | "รับคิว"): TourStep[] => [
  { at: "board-switch", title: "คิว TikTok / Shopee", body: `บัญชีนี้${verb}ได้ทั้งสองทีม กดสลับหน้าตรงนี้` },
  { at: "slot-limits", title: "โควต้าต่อวัน", body: `${verb}ได้ไม่เกินจำนวน slot / ชั่วโมงต่อวันตามบรรทัดนี้ (นับรวมคิวที่มีอยู่แล้ว) · ข้อมูลอัปเดตเองอัตโนมัติ` },
  {
    at: "slot-days", title: "เลือกวัน",
    body: `แถบนี้มีเฉพาะวันที่มี slot · ปุ่มปฏิทินด้านขวาดูทั้งเดือน · "ครบแล้ว" = วันนั้นคุณ${verb}ครบโควต้าแล้ว`,
  },
  { at: "slot-tools", title: "กรองและมุมมอง", body: "เลือกดูเฉพาะช่อง และสลับแบบการ์ด / ตาราง" },
  verb === "จอง"
    ? {
      at: "slot-first", title: "เลือก slot",
      body: "แตะ slot ที่ต้องการ (เลือกได้หลาย slot) แล้วกด \"จอง\" ที่แถบด้านล่าง ระบบลงปฏิทิน Google ให้เอง\nslot สีจาง = จองไม่ได้ เหตุผลเขียนไว้ใต้เวลา",
    }
    : {
      at: "slot-first", title: "เลือก slot",
      body: "แตะ slot ที่จะรับ (เลือกได้หลาย slot) แล้วกด \"รับคิว\" ที่แถบด้านล่าง ระบบใส่ชื่อและเบอร์ของคุณในปฏิทินของ Mc ให้เอง\nslot สีจาง = รับไม่ได้ เหตุผลเขียนไว้ใต้เวลา",
    },
];

export const TOURS: Record<TourId, TourStep[]> = {
  home: [
    { at: "home-kpis", title: "สรุปงานค้าง", body: "ตัวเลขของแต่ละเรื่อง กดช่องไหนจะเลื่อนลงไปที่หัวข้อนั้น · สีส้ม = ต้องจัดการ · สีเขียว = ครบแล้ว" },
    { at: "#home-month", title: "ภาพรวมเดือน", body: "ตัวเลขเดือนนี้ถึงวันนี้ เทียบเดือนก่อนช่วงเดียวกัน · ชั่วโมงไลฟ์รายวัน · Mc ที่ไลฟ์มากที่สุด · TikTok กับ Shopee" },
    { at: "#home-live", title: "ไลฟ์วันนี้", body: "คิวของวันนี้ ใครไลฟ์ และแนบหลักฐาน / มี GMV แล้วหรือยัง" },
    { at: ["#home-nomc", "#home-noadmin"], title: "ต้องหา Mc / Admin", body: "slot 7 วันข้างหน้าที่ยังไม่มีคน · กด \"จัดการ slot\" เพื่อใส่คน" },
    { at: "#home-pending", title: "งานค้าง 7 วันล่าสุด", body: "slot ที่ยังไม่แนบหลักฐานไลฟ์ หรือยังไม่มี GMV · กดไปหน้าหลักฐานไลฟ์ได้จากหัวข้อ" },
    { at: "#home-issues", title: "ข้อมูลที่ควรแก้", body: "ข้อมูลในชีต / หน้าพนักงานที่ผิดหรือขาด แต่ละเรื่องบอกวิธีแก้ไว้" },
  ],
  me: [
    { at: "me-roles", title: "สลับบทบาท", body: "บัญชีนี้เป็นทั้ง Mc และ Admin · กดเพื่อดูหน้าแรกของแต่ละบทบาท" },
    { at: "me-queue", title: "คิวของฉัน", body: "คิววันนี้และพรุ่งนี้ (ไม่มี = แสดงคิวถัดไป) พร้อมเวลาและช่อง" },
    { at: "me-month", title: "เดือนนี้", body: "จำนวน slot ชั่วโมง และวันที่มีคิวของเดือนนี้ · ไลฟ์ไปแล้วกี่ slot" },
    { at: "me-actions", title: "ทางลัด", body: "งานที่ต้องทำและเมนูที่ใช้บ่อย เช่น จอง / รับคิว · แนบหลักฐาน · ส่งบิลค่ารถ · ตารางของฉัน · กฎการทำงาน" },
  ],
  mc: SLOT_STEPS("จอง"),
  admin: SLOT_STEPS("รับคิว"),
  owner: [
    {
      at: "owner-tabs", title: "เมนูของหน้าเจ้าของ",
      list: [
        { at: "owner-tab-summary", text: "สรุปรายเดือน: ชั่วโมงและค่าจ้างของ Mc / Admin แต่ละเดือน ใช้ทำเบิก" },
        { at: "owner-tab-claims", text: "ใบเบิก: บิลค่ารถ / ของที่ซื้อ ที่ทีมส่งเข้ามา + ดาวน์โหลดไฟล์ Word" },
        { at: "owner-tab-performance", text: "ผลงาน Mc: อันดับ แคมเปญ ยอดขายราย Mc" },
        { at: "owner-tab-slots", text: "ตาราง slot: ใส่คน / สถานะรายวัน · แพลนทั้งเดือน · ดูหน้าจองแบบที่ Mc / Admin เห็น" },
        { at: "owner-tab-staff", text: "พนักงาน: รายชื่อ อีเมล เบอร์ ค่าจ้าง และสิทธิ์ของแต่ละคน" },
        { at: "owner-tab-rules", text: "กฎการทำงาน: ข้อความกฎที่ Mc / Admin เห็น" },
      ],
    },
  ],
  proof: [
    { at: "proof-view", title: "มุมมอง", body: "\"รายวัน\" = ทุก slot ของวันที่เลือก · \"ราย Mc · Shopee\" = ไล่แนบหลักฐาน / กรอก GMV ของ Mc Shopee ทีละคน" },
    { at: "proof-date", title: "เลือกวัน", body: "ลูกศรเลื่อนทีละวัน หรือกดวันที่เพื่อเลือกจากปฏิทิน · \"วันนี้\" = กลับมาวันนี้" },
    { at: "proof-missing", title: "วันที่ยังขาด", body: "วันในเดือนนี้ที่ยังขาดหลักฐาน / รอไฟล์เจาะไลฟ์ / ยังไม่กรอก GMV · กดวันที่เพื่อไปที่วันนั้น" },
    { at: "proof-filter", title: "กรอง slot", body: "ดูทั้งหมด หรือเฉพาะ slot ที่ยังไม่มีหลักฐาน / ยังไม่มี GMV" },
    {
      at: "proof-slot", title: "แนบหลักฐาน",
      body: "ติ๊ก slot ที่ไลฟ์ (ไลฟ์ต่อกันหลาย slot ติ๊กทุก slot) แล้วกด \"แนบหลักฐาน\" ที่แถบด้านล่าง ใส่รูปแดชบอร์ดที่มีเวลาเริ่ม–จบไลฟ์\nลืมติ๊กรวม: กด \"รวบเข้าหลักฐาน\" บนการ์ดที่ยังไม่มีหลักฐาน ใช้รูปเดิมได้ ไม่ต้องอัปใหม่\nGMV ของ TikTok ขึ้นเองจากไฟล์เจาะไลฟ์ · Shopee / Facebook Live กด \"กรอก GMV\"",
    },
  ],
  stats: [
    {
      at: "stats-tabs", title: "แท็บของหน้า Analytics",
      list: [
        { at: "stats-tab-overview", text: "ภาพรวม / เทียบ: ยอดไลฟ์ TikTok / Shopee รายเดือน รายปี เทียบเป้าและช่วงก่อน" },
        { at: "stats-tab-trend", text: "เจาะไลฟ์: ข้อมูลราย 30 นาทีของไลฟ์ TikTok และ GMV ของ Mc แต่ละคิว" },
        { at: "stats-tab-cost", text: "Cost / ROI: ค่าใช้จ่ายทีมไลฟ์เทียบยอดขาย" },
        { at: "stats-tab-campaign", text: "แคมเปญ: ยอดของวันแคมเปญแต่ละรอบ" },
        { at: "stats-tab-ceo", text: "CEO Live: ยอดวันที่ CEO ไลฟ์ เทียบวันก่อน" },
        { at: "stats-tab-upload", text: "อัปโหลด: อัปไฟล์ Export จาก TikTok / Shopee ให้ตัวเลขอัปเดต" },
      ],
    },
  ],
  trend: [
    { at: "trend-channel", title: "เลือกช่อง", body: "GLORY VITAL / GLORY LOVE / Cherry Glory · ตัวเลข = จำนวนไลฟ์ที่มีไฟล์แล้ว" },
    {
      at: "trend-upload", title: "อัปโหลดไฟล์",
      body: "ดาวน์โหลดไฟล์ที่ชื่อลงท้าย _trend_stats.xlsx จาก TikTok แล้วอัปที่นี่ (เลือกได้หลายไฟล์ อย่าเปลี่ยนชื่อไฟล์) · GMV ของ Mc ในหน้าหลักฐานไลฟ์ขึ้นเอง",
    },
    { at: "trend-day", title: "วันและช่วงเวลา", body: "ปฏิทินกดได้เฉพาะวันที่มีไฟล์ของช่องนี้ · ปุ่มเวลา = ไลฟ์แต่ละรอบในวันนั้น พร้อม GMV" },
    { at: "trend-compare", title: "เทียบกับ", body: "เทียบกับวันก่อน / สัปดาห์ก่อน / เดือนก่อน หรือเลือกเอง · นับเฉพาะช่วงเวลาเดียวกันของวัน" },
    { at: "trend-range", title: "ดูบางช่วง", body: "เลือกช่วงเวลาในไลฟ์ (ทีละ 30 นาที) หรือกดปุ่มคิวของ Mc · กราฟ ตาราง และไฟล์ส่งออกใช้ช่วงนี้ทั้งหมด" },
  ],
  claim: [
    { at: "claim-month", title: "เลือกเดือน", body: "ดูบิลที่ส่งไปแล้วของแต่ละเดือน" },
    {
      at: "claim-rides", title: "ส่งบิลค่ารถ",
      body: "กด \"ส่งบิล\" แนบแคปหน้าจอ Grab / Bolt ใส่วันที่กับยอดเงินตามบิล · ค่ารถช่วงเช้าของคิว 07:30 เว็บคิดให้เอง ไม่ต้องส่ง",
    },
    { at: "claim-buy", title: "บิลของที่ซื้อ", body: "ชุด / พร็อพ / ของที่ซื้อมาใช้ไลฟ์ กด \"ส่งบิล\" แล้วแนบรูปบิล" },
  ],
  plan: [
    { at: "plan-bar", title: "เดือนและมุมมอง", body: "เลือก TikTok / Shopee และเดือนที่จะแพลน · สลับ \"ติ๊กเลือก slot\" / \"แบบชีต\" · ส่งออกไฟล์ได้" },
    { at: "plan-pattern", title: "เติมทั้งเดือน", body: "เลือกช่อง วัน และเวลา แล้วเติม slot ทั้งเดือนทีเดียว หรือคัดลอกรูปแบบจากเดือนก่อน" },
    {
      at: "plan-summary", title: "ร่างแล้วค่อยบันทึก",
      body: "ติ๊กช่องในตารางด้านล่างเพื่อเพิ่ม / ลบ slot เป็นร่าง แล้วกดบันทึกที่แถบด้านล่าง ระบบจะเขียนลงชีตให้ · บรรทัดนี้สรุปจำนวน slot และชั่วโมงของเดือน",
    },
  ],
  ceo: [
    { at: "ceo-range", title: "เลือกวัน CEO Live", body: "ตั้งช่วงวันที่ แล้วกดวันเพื่อเอาออก / ใส่กลับ · เลือกว่ายอดทั้งวันนับช่องไหน · ส่งออกไฟล์ / สไลด์ได้" },
    { at: "ceo-chart", title: "GMV ทั้งวัน", body: "วัน CEO Live เทียบวันก่อน กดวันในกราฟ / ตารางเพื่อดูรายละเอียด" },
    { at: "#ceo-detail", title: "รายละเอียดทีละวัน", body: "ตัวเลขรอบที่ CEO ไลฟ์ และทั้งวันเทียบวันก่อน · เลือกวันได้จากปุ่มด้านบน" },
  ],
  equipment: [
    { at: "equip-tabs", title: "อุปกรณ์ / คำขอยืม", body: "\"รายการอุปกรณ์\" = ทะเบียนของทั้งหมด · \"คำขอยืม\" = คำขอจากทีมอื่นที่รออนุมัติ" },
    { at: "equip-search", title: "ค้นหาและเพิ่ม", body: "พิมพ์รหัส ชื่อ ยี่ห้อ รุ่น หรือสเปคเพื่อค้นหา · \"เพิ่มอุปกรณ์\" ลงทะเบียนของใหม่" },
    { at: "equip-filter", title: "ตัวกรอง", body: "กรองตามหมวด สถานะ และที่เก็บ ตัวเลข = จำนวนรายการ" },
  ],
  training: [
    {
      at: "training-tabs", title: "หมวดของหน้าเทรนนิ่ง",
      list: [
        { at: "training-tab-video", text: "วิดีโอเทรนนิ่ง: กดเล่นในหน้านี้ · คลิปที่มีป้าย \"บังคับ\" Mc ใหม่ต้องดูจบก่อนจองคิว" },
        { at: "training-tab-slides", text: "สไลด์บรีฟโปรดักต์: เปิดอ่านทีละหน้า" },
        { at: "training-tab-views", text: "ผู้เข้าชม: ใครดูคลิปไหนแล้วบ้าง" },
      ],
    },
  ],
  // หน้าเฟรมไลฟ์ (ผู้ใช้ขอ 2026-12-14 ย้ายออกจากเทรนนิ่ง)
  frames: [
    {
      at: "frames-tabs", title: "เฟรมไลฟ์ & การแต่งตัว",
      list: [
        { at: "frames-tab-frames", text: "เฟรม + บรีฟ: เฟรมของแต่ละช่องในช่วงนี้ และชุดที่ต้องใส่" },
        { at: "frames-tab-look", text: "Look: แต่งหน้า / แต่งตัว ผู้หญิง / ผู้ชาย ใช้ทุกไลฟ์ (รูป Ref)" },
      ],
    },
    { at: "frames-filter", title: "เลือกช่อง", body: "ดูเฉพาะช่องที่คุณไลฟ์ · \"ดูช่วงที่ผ่านมา\" = เฟรมของช่วงก่อนหน้า" },
    {
      at: "frames-list", title: "ดูก่อนไปไลฟ์",
      body: "ช่วงที่มีป้าย \"ตอนนี้\" คือเฟรมที่ใช้อยู่ กดที่เฟรมเพื่อเล่นวิดีโอ · บรีฟการแต่งตัวอยู่ด้านบนของแต่ละช่วง\nรายละเอียดคิวในตารางของฉันก็มีเฟรมของคิวนั้นด้วย",
    },
  ],
  borrow: [
    { at: "borrow-when", title: "วันเวลายืม / คืน", body: "เลือกวันเวลาก่อน ระบบจะบอกว่าแต่ละรายการว่างกี่ชิ้นในช่วงนั้น" },
    { at: "borrow-items", title: "เลือกของ", body: "ค้นหาแล้วใส่จำนวนที่จะยืม ใส่สถานที่ใช้งาน แล้วกด \"ส่งคำขอยืม\" ทีมงานจะอนุมัติและแจ้งเตือนกลับ" },
    { at: "borrow-mine", title: "คำขอของฉัน", body: "สถานะคำขอที่ส่งไปแล้ว ยกเลิกได้ถ้ายังไม่อนุมัติ" },
  ],
  // หน้าต่าง "ตารางของฉัน" (ผู้ใช้ขอ 2026-12-14 + แนะนำสถานที่ทำงาน)
  mine: [
    { at: "mine-profile", title: "ข้อมูลของคุณ", body: "ชื่อ อีเมล เบอร์โทร และค่าจ้างต่อชั่วโมง · Mc มีป้ายแร็งค์ข้างชื่อ กดแล้วเลื่อนไปดูแร็งค์" },
    { at: "mine-month", title: "เลือกเดือน", body: "กดลูกศรเพื่อดูเดือนก่อน / เดือนหน้า ตัวเลขและคิวด้านล่างเปลี่ยนตามเดือนที่เลือก" },
    { at: "mine-stats", title: "สรุปเดือน", body: "จำนวน slot ชั่วโมง และวันที่มีคิวของเดือนนี้ (ไม่นับคิวที่ยกเลิก)" },
    {
      at: "mine-pay", title: "ยอดเงิน",
      body: "ยอดรวมทั้งเดือน แยกไลฟ์แล้ว / รอไลฟ์ · หักมาสาย ไลฟ์ชดเชย ค่ารถ และยอดที่โอนแล้ว / ค้างจ่าย บอกไว้ในกล่องนี้",
    },
    {
      at: "mine-links", title: "ลิงก์ลัด",
      list: [
        { at: "mine-link-gmv", text: "ยอดขายของฉัน (GMV): ยอดขายจากคิวของคุณ" },
        { at: "mine-link-rules", text: "กฎการทำงาน: มาสาย ยกเลิกคิว ไลฟ์ชดเชย" },
        { at: "mine-link-docs", text: "เอกสารทำเบิก: ส่งบัตรประชาชนและสมุดบัญชีสำหรับรับเงิน" },
        { at: "mine-link-look", text: "Look แต่งหน้า/แต่งตัว Mc: รูปตัวอย่าง" },
        { at: "mine-link-guide", text: "วิธีใช้ / ลงแอปไว้หน้าจอโฮม: วิดีโอเพิ่มเว็บไว้หน้าจอมือถือ + แชร์ปฏิทิน" },
      ],
    },
    {
      at: "mine-location", title: "สถานที่ทำงาน",
      body: "กดเพื่อเปิด Google Maps นำทางไปที่ทำงาน (สตูดิโอไลฟ์) · ที่หัวเว็บมีปุ่มหมุดแผนที่ ใช้ได้เหมือนกัน",
    },
    { at: "mine-work", title: "เกณฑ์การทำงานของฉัน", body: "พนักงานประจำ: ทำงานไปเท่าไรแล้ว เทียบกับเกณฑ์ของเดือนที่เลือก" },
    { at: "mine-tawi", title: "ใบ 50 ทวิ", body: "ครั้งแรกกรอกชื่อ-นามสกุลจริงเพื่อยืนยันตัวตน หลังจากนั้นดาวน์โหลดได้เลย" },
    { at: "mine-slips", title: "สลิปโอนเงิน", body: "สลิปที่ฝ่ายบัญชีโอนให้ กดเพื่อดาวน์โหลด" },
    {
      at: ["mine-slot", "mine-empty"], title: "คิวของคุณ",
      body: "คิวเรียงตามวัน กดที่การ์ดเพื่อดูรายละเอียดของคิวนั้น · ปุ่ม \"ยกเลิกคิว\" ขึ้นเฉพาะคิวที่ยังยกเลิกผ่านเว็บได้",
    },
    { at: "mine-rank", title: "แร็งค์ของคุณ", body: "แร็งค์ Mc ของคุณ กด \"แร็งค์คิดยังไง?\" เพื่อดูวิธีคิด" },
    { at: "mine-help", title: "ดูคำแนะนำอีกครั้ง", body: "กด \"วิธีใช้\" ที่หัวหน้าต่างนี้ได้ทุกเมื่อ" },
  ],
};

/** หน้าที่ข้อมูลโหลดทีหลัง: รอจุดนี้ขึ้นก่อนเริ่มแนะนำ (ไม่มี = จุดไหนก็ได้ของหน้านั้น) */
export const READY_AT: Partial<Record<TourId, string[]>> = {
  mine: ["mine-slot", "mine-empty"],
  frames: ["frames-list"],
};

// ---------- ที่จำไว้ในเครื่อง ----------

export const tourOffKey = (email: string) => `glory_tour_off:${email.toLowerCase()}`;
export const tourSeenKey = (email: string) => `glory_tour_seen:${email.toLowerCase()}`;
/** "shell,home,proof" -> รายการ (ตัดค่าที่ไม่รู้จักออก) */
export function parseSeen(raw: string | null): string[] {
  return [...new Set((raw ?? "").split(",").map((s) => s.trim()).filter((s) => s === "shell" || isTourId(s)))];
}
export const addSeen = (raw: string | null, ids: string[]) => [...new Set([...parseSeen(raw), ...ids])].join(",");

/**
 * รอบที่ต้องขึ้นเอง: ปิดคำแนะนำแล้ว / ไม่มีหน้า = ไม่ขึ้น · ยังไม่เคยเห็นส่วนกลาง = ส่วนกลางนำหน้า + ปิดท้าย
 *   ids = หน้าที่เปิดอยู่ (+ แท็บย่อยที่มีคำแนะนำของตัวเอง เช่น เจาะไลฟ์ในหน้า Analytics)
 */
export function pendingTours(ids: TourId[], seenRaw: string | null, off: boolean): { ids: TourId[]; shell: boolean } {
  if (off || !ids.length) return { ids: [], shell: false };
  const seen = new Set(parseSeen(seenRaw));
  const pages = ids.filter((id) => !seen.has(id));
  return { ids: pages, shell: !!pages.length && !seen.has("shell") };
}

/** ขั้นทั้งหมดของรอบนี้ (ส่วนกลางนำหน้า → หน้าที่เปิด → ปิดท้าย) */
export function stepsOf(ids: TourId[], shell: boolean): TourStep[] {
  return [...(shell ? SHELL_START : []), ...ids.flatMap((id) => TOURS[id]), ...(shell ? SHELL_END : [])];
}

// ---------- ตำแหน่งกล่องคำแนะนำ ----------

export type Box = { top: number; left: number; width: number; height: number };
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
  if (above >= margin) return { top: above, left };
  // ด้านข้าง: กึ่งกลางของส่วนที่เห็นบนจอ
  const midY = clampY((Math.max(0, target.top) + Math.min(view.height, target.top + target.height)) / 2 - tip.height / 2);
  const right = target.left + target.width + gap;
  if (right + tip.width <= view.width - margin) return { top: midY, left: right };
  const leftSide = target.left - gap - tip.width;
  if (leftSide >= margin) return { top: midY, left: leftSide };
  return { top: clampY(view.height - tip.height - margin), left };
}
