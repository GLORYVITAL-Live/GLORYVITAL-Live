// สีกราฟหน้า Analytics > Cost / ROI โทนส้มดำ (ผู้ใช้ขอ 2026-12-02) ทั้งเว็บและสไลด์ — ส้ม / ดำ / เทา / ส้มจาง
//   เว็บใช้ตัวแปร CSS ใน globals.css (โหมดมืด ดำ = ขาวนวล) · สไลด์ (พื้นขาว) ใช้ hex
//   สีตามสิ่งที่แทน (ไม่ตามยอด): ประเภทค่าใช้จ่าย / กลุ่ม Shopee / เดือนนี้-เดือนก่อน · แพลตฟอร์มใช้ src/lib/platform-colors.ts (TikTok ดำ · Shopee ส้ม)
//   เส้น "รวม" คู่กับเส้นแต่ละกลุ่ม = เทาเส้นประ (ทั้งเว็บและสไลด์)

export type CostTone = "orange" | "ink" | "gray" | "peach";

export const COST_VAR: Record<CostTone, string> = {
  orange: "var(--cost-orange)", ink: "var(--cost-ink)", gray: "var(--cost-gray)", peach: "var(--cost-peach)",
};
export const COST_HEX: Record<CostTone, string> = { orange: "EE4D2D", ink: "1A1A1A", gray: "8C8789", peach: "F6B3A2" };

/** ประเภทค่าใช้จ่าย (แท่งซ้อน Cost รายเดือน): Mc ส้ม · Admin + ค่ารถ ดำ · Agency เทา */
export const TYPE_TONE = { mc: "orange", admin: "ink", agency: "gray" } as const satisfies Record<string, CostTone>;
/** เทียบ MoM: เดือนนี้ ส้ม · เดือนก่อน ส้มจาง */
export const PERIOD_TONE = { cur: "orange", prev: "peach" } as const satisfies Record<string, CostTone>;

/** กลุ่ม Shopee (key = owner ในแถวของหน้า Cost): In house ส้ม · Infinite ดำ · MCN เทา · Vis ส้มจาง · กลุ่มอื่น = เทา */
const GROUP_TONE: Record<string, CostTone> = { "In house": "orange", Infinite: "ink", MCN: "gray", Vis: "peach" };
export const shopeeGroupVar = (key: string) => COST_VAR[GROUP_TONE[key] ?? "gray"];
export const shopeeGroupHex = (key: string) => COST_HEX[GROUP_TONE[key] ?? "gray"];

/** เส้น "รวม" ในกราฟที่มีเส้นแต่ละกลุ่ม: เทาเส้นประ */
export const TOTAL_LINE = { var: "var(--muted-foreground)", hex: COST_HEX.gray } as const;
