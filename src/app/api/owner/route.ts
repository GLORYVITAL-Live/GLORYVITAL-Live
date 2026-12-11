import { NextResponse } from "next/server";
import { monthRange, requireOwner } from "@/lib/api";
import { ownerSummary } from "@/lib/data";
import { payDocsScope } from "@/lib/pay-docs-db";
import { PAY_SYNC_SQL, paymentsOf } from "@/lib/pay-months";
import { loadDrops } from "@/lib/drops-db";
import { mcnAccess, mcnClaim } from "@/lib/mcn";
import { payRounds, roundSummary } from "@/lib/pay-rounds";
import { applyPeriods, canClosePeriods } from "@/lib/periods";
import { platformLabel, withPlatformLabels } from "@/lib/platform";

// สรุปรายเดือนสำหรับเจ้าของ (?month=YYYY-MM) — แทน action "ownerSummary"
//   &round=1|2 = เฉพาะรอบเบิกนั้น (เดือนที่เบิก 2 รอบ — src/lib/pay-rounds.ts) ไฟล์เบิกใช้ชุดนี้ · บันทึกโอนทำที่มุมมองทั้งเดือน
// ส่งเฉพาะฝั่งที่ Owner คนนี้มีสิทธิ์ (Mc / Admin) · ฝั่งที่ดูได้อย่างเดียว = ไม่ส่งค่าจ้าง (อัตรา / Commit)
// ฝั่งที่ปิดงวดแล้ว = ตัวเลขตอนปิด (ไฟล์เบิกใช้ชุดเดียวกัน) + ส่วนต่างของข้อมูลจริง · + การโอนค่าจ้างรายคน (ฝั่งที่จัดการได้)
// docs = ฝั่งที่ดูใบ 50 ทวิ / เอกสารรับเงินได้ (แผงในหน้าสรุปรายเดือน)
export async function GET(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์ดูหน้าสรุป", "read");
  if ("res" in r) return r.res;
  const params = new URL(request.url).searchParams;
  const { key, first, last } = monthRange(params.get("month"));
  const rounds = payRounds(key), round = rounds.find((x) => String(x.no) === params.get("round"));
  let s = await ownerSummary(key, first, last);
  const { mc, admin, edit } = r.scope;
  // id ของแต่ละคน (ตัวเลขตอนปิดงวดเก่าไม่มี id → เติมจากชื่อ)
  const ids = new Map([...s.mc.map((p) => [`Mc|${p.name}`, p.staffId] as const), ...s.admin.map((p) => [`Admin|${p.name}`, p.staffId] as const)]);
  // ฝั่งที่ปิดงวดแล้ว: ใช้ตัวเลขตอนปิด + ส่วนต่างของข้อมูลจริง
  const sides = [...(mc ? ["mc" as const] : []), ...(admin ? ["admin" as const] : [])];
  const [month, canClose, paid, docs, drops, mcnClaimData] = await Promise.all([
    applyPeriods(s, key, sides),
    canClosePeriods(r.me),
    paymentsOf(key),
    payDocsScope(r.me).catch(() => ({ mc: false, admin: false })),
    // คิวหลุด + ใครรับต่อ (ฝั่ง Mc · โหลดไม่ได้ = ไม่แสดง ส่วนอื่นของหน้าใช้ได้ตามปกติ)
    mc ? loadDrops(round?.from ?? first, round?.to ?? last).catch(() => undefined) : Promise.resolve(undefined),
    // ไฟล์เบิก MCN: เฉพาะคนที่ติ๊ก "ดู Cost MCN" และเห็นค่าจ้างฝั่ง Mc (โหลดไม่ได้ = ไม่มีปุ่ม)
    mc && edit.mc
      ? mcnAccess(r.me).then((yes) => (yes ? mcnClaim(key, round?.from ?? first, round?.to ?? last) : undefined)).catch(() => undefined)
      : Promise.resolve(undefined),
  ]);
  // ดูเฉพาะรอบ: รอบแรกที่ปิดแล้ว = ตัวเลขตอนปิดรอบ · รอบ 2 = ส่วนต่างของรอบแรกหลังปิด (ไว้ปรับในรอบนี้)
  let { periods, changes, periodLog } = month;
  if (round) {
    const one = roundSummary(s, rounds[0]);
    const closed = await applyPeriods(one, key, sides, rounds[0].to);
    changes = closed.changes;
    if (round.no === 1) { s = one; periods = closed.periods; periodLog = closed.periodLog; } else s = roundSummary(s, round);
  }
  for (const [type, list] of [["Mc", s.mc], ["Admin", s.admin]] as const) {
    for (const p of list) p.staffId ??= ids.get(`${type}|${p.name}`);
  }
  const hide = { mc: !edit.mc, admin: !edit.admin };
  // การโอน: เฉพาะคนฝั่งที่จัดการได้ (เห็นค่าจ้าง)
  const payIds = new Set([...(mc && edit.mc ? s.mc : []), ...(admin && edit.admin ? s.admin : [])].map((p) => p.staffId));
  const payments = Object.fromEntries([...(round ? [] : paid.map)].filter(([id]) => payIds.has(id)));
  const people = (list: typeof s.mc, hidden: boolean) => (hidden ? list.map((p) => ({ ...p, commit: null })) : list);
  return NextResponse.json({
    ...s,
    scope: { mc, admin },
    periods, periodLog, canClose, docs,
    ...(round ? { round } : {}),
    payments, paySides: { mc: !round && mc && edit.mc, admin: !round && admin && edit.admin },
    ...(paid.ready ? {} : { paySql: PAY_SYNC_SQL }),
    // ส่วนต่างมีค่าจ้าง/ชม. ด้วย: ฝั่งที่ดูได้อย่างเดียวไม่ส่ง
    changes: Object.fromEntries(Object.entries(changes).filter(([side]) => !hide[side as "mc" | "admin"])),
    payHidden: hide,
    ...(drops ? { drops: drops.map((d) => ({ ...d, platform: platformLabel(d.platform) })) } : {}),
    ...(mcnClaimData ? { mcn: mcnClaimData } : {}),
    mc: mc ? people(s.mc, hide.mc) : [],
    admin: admin ? people(s.admin, hide.admin) : [],
    // ชื่อช่องที่แสดง (ชีตยังใช้ชื่อเดิม) ไฟล์ส่งออกใช้ข้อมูลชุดนี้ · ค่ารถเป็นเงิน: ฝั่งที่ดูได้อย่างเดียวไม่ส่ง
    details: withPlatformLabels(s.details.filter((d) => (d.type === "Mc" ? mc : admin))
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      .map(({ travel, ...d }) => (travel && !hide[d.type === "Mc" ? "mc" : "admin"] ? { ...d, travel } : d))),
    rates: {
      mc: mc && !hide.mc ? s.rates.mc : {}, admin: admin && !hide.admin ? s.rates.admin : {},
      shopee: mc && !hide.mc ? s.rates.shopee ?? {} : {},
      defaultMc: hide.mc ? 0 : s.rates.defaultMc, defaultAdmin: hide.admin ? 0 : s.rates.defaultAdmin,
    },
  });
}
