// ปิดงวด: ตัวเลขของฝั่งหนึ่ง (snapshot) + ส่วนต่างรายคนของข้อมูลจริงเทียบตอนปิด — ไม่แตะ DB (เทสได้)
import { money, num } from "@/lib/format";
import { payOfItems } from "@/lib/owner-pay";
import type { OwnerDetail, OwnerPerson, OwnerSummary, PeriodChange } from "@/lib/types";

export type Side = "mc" | "admin";
/**
 * shopeeRates = ค่าจ้าง Shopee ของ Mc (ฝั่ง Mc · งวดที่ปิดก่อนมีค่าจ้าง Shopee แยก = ไม่มี)
 * travel = ฝั่ง Admin ที่ปิดหลังมีค่ารถ (ค่ารถอยู่ใน details[].travel · งวดที่ปิดก่อนหน้านั้น = ไม่มี ไม่เทียบค่ารถ)
 */
export type PeriodSnapshot = {
  people: OwnerPerson[]; details: OwnerDetail[]; rates: Record<string, number>; defaultRate: number; shopeeRates?: Record<string, number>; travel?: true;
};
const TYPE: Record<Side, "Mc" | "Admin"> = { mc: "Mc", admin: "Admin" };

/** ตัวเลขของฝั่งนี้จากสรุปรายเดือน (เก็บตอนปิด / ใช้เทียบส่วนต่าง) */
export const snapshotOf = (s: Pick<OwnerSummary, "mc" | "admin" | "details" | "rates">, side: Side): PeriodSnapshot => ({
  people: s[side],
  details: s.details.filter((d) => d.type === TYPE[side]),
  rates: s.rates[side],
  defaultRate: side === "mc" ? s.rates.defaultMc : s.rates.defaultAdmin,
  ...(side === "mc" && s.rates.shopee && Object.keys(s.rates.shopee).length ? { shopeeRates: s.rates.shopee } : {}),
  ...(side === "admin" ? { travel: true as const } : {}),
});

/** ค่ารถรวมของคนนี้ในตัวเลขชุดนี้ */
const travelSum = (s: PeriodSnapshot, name: string) => s.details.reduce((a, d) => a + (d.name === name && !d.cancelled ? d.travel ?? 0 : 0), 0);

/** ยอดเงินของคนนี้ในตัวเลขชุดนี้ (สูตรเดียวกับไฟล์เบิก) */
function paySum(s: PeriodSnapshot, side: Side, name: string) {
  const mc = side === "mc";
  const data = {
    mc: mc ? s.people : [], admin: mc ? [] : s.people,
    rates: { mc: mc ? s.rates : {}, admin: mc ? {} : s.rates, shopee: s.shopeeRates, defaultMc: mc ? s.defaultRate : 0, defaultAdmin: mc ? 0 : s.defaultRate },
  };
  return payOfItems(data, TYPE[side], s.details.filter((d) => d.name === name && !d.cancelled));
}

/**
 * ส่วนต่างรายคน: ข้อมูลตอนนี้ (live) เทียบตัวเลขตอนปิด (closed) — ไม่ต่าง = ไม่อยู่ในรายการ
 *   paySide = ปิดรอบเบิก: เฉพาะคนที่ยอดเงินเปลี่ยน พร้อมยอดก่อน / หลัง (ไว้ปรับในรอบถัดไป)
 */
export function periodChanges(closed: PeriodSnapshot, live: PeriodSnapshot, paySide?: Side): PeriodChange[] {
  if (!paySide) return diffs(closed, live);
  const items = new Map(diffs(closed, live).map((c) => [c.name, c.items]));
  const names = [...new Set([...closed.people, ...live.people].map((p) => p.name))];
  return names.flatMap((name) => {
    const before = paySum(closed, paySide, name), after = paySum(live, paySide, name);
    if (before === after) return [];
    const pay = { label: "ยอดเงิน (บาท)", before: money(before), after: `${money(after)} (${after > before ? "+" : "−"}${money(Math.abs(after - before))})` };
    return [{ name, items: [...(items.get(name) ?? []), pay] }];
  });
}

function diffs(closed: PeriodSnapshot, live: PeriodSnapshot): PeriodChange[] {
  const rate = (s: PeriodSnapshot, p: OwnerPerson) => (p.salaried ? 0 : s.rates[p.name] || s.defaultRate || 0);
  const queue = (p: OwnerPerson | undefined, none: string) => (p ? `${p.slots} slot (${num(p.paidHours)} ชม.)` : none);
  const names = [...new Set([...closed.people.map((p) => p.name), ...live.people.map((p) => p.name)])];
  const out: PeriodChange[] = [];
  for (const name of names) {
    const a = closed.people.find((p) => p.name === name), b = live.people.find((p) => p.name === name);
    if (!a || !b) {
      out.push({ name, items: [{ label: "คิว", before: queue(a, "ไม่มี"), after: queue(b, "ไม่มีแล้ว") }] });
      continue;
    }
    const items: PeriodChange["items"] = [];
    const cmp = (label: string, x: number, y: number, fmt: (n: number) => string = num) => {
      if (Math.abs(x - y) > 0.001) items.push({ label, before: fmt(x), after: fmt(y) });
    };
    cmp("slot", a.slots, b.slots, String);
    cmp("ชม. ที่ได้เงิน", a.paidHours, b.paidHours);
    cmp("ยกเลิก", a.cancelled, b.cancelled, String);
    cmp("ไลฟ์ชดเชย (นาที)", a.bonusMinutes, b.bonusMinutes, String);
    cmp("ค่าจ้าง/ชม.", rate(closed, a), rate(live, b));
    // ค่าจ้าง Shopee: เทียบเฉพาะงวดที่ปิดหลังมีค่าจ้าง Shopee แยก (งวดเก่าไม่มีข้อมูลนี้ = ไม่ขึ้นส่วนต่างปลอม)
    if (closed.shopeeRates) cmp("ค่าจ้าง Shopee/ชม.", closed.shopeeRates[name] ?? 0, live.shopeeRates?.[name] ?? 0);
    // ค่ารถ (Admin): เทียบเฉพาะงวดที่ปิดหลังมีค่ารถ
    if (closed.travel) cmp("ค่ารถ (บาท)", travelSum(closed, name), travelSum(live, name));
    if (!!a.salaried !== !!b.salaried) items.push({ label: "พนักงานประจำ", before: a.salaried ? "ใช่" : "ไม่ใช่", after: b.salaried ? "ใช่" : "ไม่ใช่" });
    if (items.length) out.push({ name, items });
  }
  return out;
}
