import { after } from "next/server";
import { fail, ok, requireOwner } from "@/lib/api";
import { notifyWindowOpened } from "@/lib/notifications";
import { bkkToday, bookWindow, bookingLimits, cutoffDate, cutoffMonthOf, getSettings, type BookSide } from "@/lib/data";
import { quotaOn } from "@/lib/mc-quota-db";
import { shopeeCrew, tiktokOnly, withLiveTeam } from "@/lib/live-team";
import { GROUP_LABEL, SLOT_GROUPS, inGroup, outsideGroup, slotGroupDenied, slotGroupOf, type SlotGroup } from "@/lib/slot-scope";
import { createAdminClient } from "@/lib/supabase/server";
import { cleanWindow, isDate, rangeText, type Period } from "@/lib/window";

// ช่วงเปิดจอง (หน้าเจ้าของ > จัดการ slot)
//   GET  ช่วงเปิดจองของฝั่งที่มีสิทธิ์ + รายชื่อคนที่เลือกให้จองก่อนได้ + เดือนสุดท้ายที่เปิดจอง
//        + gates = ข้อจำกัดการจองอื่นที่เปิดอยู่ (สิทธิ์จอง Mc ต่อเดือน · บังคับดูคลิปเทรนนิ่ง) แสดงใต้ช่วงเปิดจอง
//        + หน้าจองคิว Shopee (ฝั่ง Mc): ช่วงเปิดจอง + โควต้าต่อวันของ Shopee
//   PUT  { role, window }  ตั้งช่วง / รายชื่อจองก่อน ของฝั่งนั้น (mc / admin / shopee — Owner ที่มีสิทธิ์ฝั่งนั้น) window = null คือไม่จำกัด
//        { shopeeLimits: { slots, hours } }  โควต้าต่อวันของคิว Shopee (Owner ที่จัดการ Mc ได้)
//        { cutoffMonth, group }   เดือนสุดท้ายที่เปิดจอง "YYYY-MM" / "" = ไม่จำกัด แยกกลุ่ม
//          tiktok = Mc + Admin เสริม (ต้องจัดการได้ทั้ง Mc และ Admin) · shopee = Mc Shopee (จัดการ Mc ได้)

const LABEL: Record<BookSide, string> = { mc: "Mc", admin: "Admin", shopee: "Mc Shopee" };

/** คนที่จองผ่านเว็บได้ของฝั่งนั้น (Admin = เฉพาะ Admin เสริม · Mc ตามทีมไลฟ์ของคิว TikTok / Shopee) */
async function people(side: BookSide) {
  type Row = { id: number; name: string; live_platform?: string | null };
  const role = side === "admin" ? "admin" : "mc";
  const { data, error } = await withLiveTeam((extra) => {
    let q = createAdminClient().from("staff").select(`id, name${extra}`).eq("role", role);
    if (role === "admin") q = q.eq("is_extra_admin", true);
    return q.order("name").overrideTypes<Row[], { merge: false }>();
  });
  if (error) throw error;
  return (side === "shopee" ? shopeeCrew(data ?? []) : tiktokOnly(data ?? [])).map((p) => ({ id: Number(p.id), name: String(p.name) }));
}

export async function GET() {
  const r = await requireOwner(undefined, "read");
  if ("res" in r) return r.res;
  const s = await getSettings();
  // ฝั่งที่เห็น = ตามสิทธิ์ Mc / Admin + แพลตฟอร์มที่ดูแล (TikTok = Mc + Admin เสริม · Shopee = Mc Shopee)
  const sees = {
    mc: r.scope.mc && inGroup(r.scope.platform, "tiktok"),
    admin: r.scope.admin && inGroup(r.scope.platform, "tiktok"),
    shopee: r.scope.mc && inGroup(r.scope.platform, "shopee"),
  };
  const [mcPeople, adminPeople, shopeePeople] = await Promise.all([
    sees.mc ? people("mc") : [],
    sees.admin ? people("admin") : [],
    sees.shopee ? people("shopee") : [],
  ]);
  const limits = bookingLimits(s, "shopee");
  // เดือนสุดท้ายที่เปิดจอง แยกกลุ่ม: TikTok (Mc + Admin เสริม) / Shopee (Mc Shopee) · can = ตั้งได้ไหม
  const cutoff = Object.fromEntries(SLOT_GROUPS.map((g) => {
    const side = g === "shopee" ? "shopee" : "mc";
    return [g, { month: cutoffMonthOf(s, side) ?? "", date: cutoffDate(s, side), can: !slotGroupDenied(r.scope, g, "") }];
  })) as Record<SlotGroup, { month: string; date: string | null; can: boolean }>;
  return ok({
    today: bkkToday(),
    cutoff,
    // Shopee ยังใช้เดือนเดียวกับ TikTok (ยังไม่ได้รัน SQL 20261209000000_platform_split)
    cutoffSplit: s.schedule_cutoff_month_shopee !== undefined,
    // ฝั่งที่แก้ช่วงเปิดจองได้ (ดูได้อย่างเดียว = เห็นแต่แก้ไม่ได้)
    canEdit: r.scope.edit,
    mc: sees.mc ? bookWindow(s, "mc") : undefined,
    admin: sees.admin ? bookWindow(s, "admin") : undefined,
    shopee: sees.shopee ? bookWindow(s, "shopee") : undefined,
    // โควต้าต่อวันของคิว Shopee (ยังไม่ได้รัน SQL 20261114000000_shopee_slots = ไม่มีคอลัมน์ ใช้ค่าเริ่มต้น)
    shopeeLimits: sees.shopee ? { slots: limits.slotsPerDay, hours: limits.hoursPerDay, ready: s.shopee_max_slots_per_day !== undefined } : undefined,
    people: { mc: mcPeople, admin: adminPeople, shopee: shopeePeople },
    // quota null = ไม่เห็นฝั่ง Mc TikTok (สิทธิ์จองมีแค่ Mc TikTok)
    gates: { quota: sees.mc ? quotaOn(s) : null, training: s.training_required === true },
  });
}

export async function PUT(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์ตั้งช่วงเปิดจอง");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const db = createAdminClient();
  const writeLog = (action: string) => db.from("booking_logs").insert({
    email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "", action, result: "สำเร็จ",
  });

  // เดือนสุดท้ายที่เปิดจอง แยก TikTok (Mc + Admin เสริม) / Shopee (Mc Shopee) — ผู้ใช้ขอ 2026-12-08
  if (body && "cutoffMonth" in body) {
    const group = slotGroupOf(body.group) ?? "tiktok";
    const denied = slotGroupDenied(r.scope, group, "ตั้งเดือนสุดท้ายที่เปิดจอง");
    if (denied) return fail(denied, 403);
    const month = String(body.cutoffMonth ?? "").trim();
    if (month && !/^\d{4}-\d{2}$/.test(month)) return fail("รูปแบบเดือนไม่ถูกต้อง");
    const before = await getSettings();
    if (group === "shopee" && before.schedule_cutoff_month_shopee === undefined) {
      return fail("ต้องรัน SQL 20261209000000_platform_split ใน Supabase ก่อน (แยกเดือนสุดท้ายของ Shopee)", 500);
    }
    const col = group === "shopee" ? "schedule_cutoff_month_shopee" : "schedule_cutoff_month";
    const { error } = await db.from("settings").update({ [col]: month || null }).eq("id", 1);
    if (error) return fail(error.message, 500);
    await writeLog(`ตั้งเดือนสุดท้ายที่เปิดจอง ${GROUP_LABEL[group]}: ${month || "ไม่จำกัด"}`);
    // เปิดเดือนเพิ่ม → แจ้งคนของกลุ่มนั้นที่มี slot ว่างให้จองเพิ่ม (TikTok = Mc + Admin เสริม · Shopee = Mc Shopee)
    after(async () => {
      const now = await getSettings();
      for (const side of group === "shopee" ? (["shopee"] as const) : (["mc", "admin"] as const)) {
        await notifyWindowOpened(side, before, now, r.me.email);
      }
    });
    return ok({ message: "บันทึกแล้ว" });
  }

  if (body && "shopeeLimits" in body) {
    if (!r.scope.mc) return fail("บัญชีนี้ไม่มีสิทธิ์ตั้งโควต้าของฝั่ง Mc", 403);
    const outside = outsideGroup(r.scope.platform, "shopee", "ตั้งโควต้า");
    if (outside) return fail(outside, 403);
    const slots = Number(body.shopeeLimits?.slots), hours = Number(body.shopeeLimits?.hours);
    if (!Number.isInteger(slots) || slots < 1 || slots > 10) return fail("จำนวน slot ต่อวันต้องเป็น 1–10");
    if (!(hours > 0 && hours <= 24) || Math.round(hours * 2) !== hours * 2) return fail("ชั่วโมงต่อวันต้องเป็น 0.5–24 (ทีละครึ่งชั่วโมง)");
    const { error } = await db.from("settings").update({ shopee_max_slots_per_day: slots, shopee_max_hours_per_day: hours }).eq("id", 1);
    if (error) return fail(/shopee_max/.test(error.message) ? "ต้องรัน SQL 20261114000000_shopee_slots ใน Supabase ก่อน" : error.message, 500);
    await writeLog(`ตั้งโควต้าคิว Shopee: ${slots} slot / ${hours} ชม. ต่อวัน`);
    return ok({ message: "บันทึกแล้ว" });
  }

  const role = body?.role as BookSide;
  if (role !== "mc" && role !== "admin" && role !== "shopee") return fail("ไม่รู้จักบทบาทนี้");
  const label = LABEL[role];
  if (!r.scope[role === "admin" ? "admin" : "mc"]) return fail(`บัญชีนี้ไม่มีสิทธิ์ตั้งช่วงเปิดจองของฝั่ง ${label}`, 403);
  const outside = outsideGroup(r.scope.platform, role === "shopee" ? "shopee" : "tiktok", "ตั้งช่วงเปิดจองของ");
  if (outside) return fail(outside, 403);
  const raw = body.window;
  const hasOnly = Array.isArray(raw?.only) && raw.only.length > 0;
  for (const [p, who] of [[raw, "คนทั่วไป"], [hasOnly ? raw?.early : null, "คนที่จองก่อน"]] as const) {
    if (p?.mode === "range" && !isDate(p.from) && !isDate(p.to)) return fail(`ช่วงของ${who}: กรุณาใส่วันที่อย่างน้อยหนึ่งช่อง`);
  }
  const w = cleanWindow(raw);
  for (const [p, who] of [[w, "คนทั่วไป"], [w?.early, "คนที่จองก่อน"]] as const) {
    if (p && p.mode === "range" && p.from && p.to && p.from > p.to) return fail(`ช่วงของ${who}: วันเริ่มต้องไม่เกินวันสุดท้าย`);
  }

  // รายชื่อจองก่อน: เก็บเฉพาะคนที่มีอยู่จริงในฝั่งนั้น
  let names: string[] = [];
  if (w && w.only.length) {
    const list = await people(role);
    const valid = w.only.filter((id) => list.some((p) => p.id === id));
    if (!valid.length) return fail("ไม่พบรายชื่อที่เลือก ลองรีเฟรชหน้าแล้วเลือกใหม่");
    w.only = valid;
    names = valid.map((id) => list.find((p) => p.id === id)!.name);
  }

  const before = await getSettings();
  const { error } = await db.from("settings").update({ [`book_window_${role}`]: w }).eq("id", 1);
  if (error) return fail(error.message, 500);
  // เปิดช่วงจองเพิ่ม → แจ้งคนที่ได้จองวันเพิ่ม และวันนั้นมี slot ว่าง
  after(async () => notifyWindowOpened(role, before, await getSettings(), r.me.email).then(() => undefined));
  const when = (p: Period | null | undefined) =>
    !p || p.mode === "off" ? "ไม่จำกัดวัน" : p.mode === "closed" ? "ปิดจอง" : p.mode === "week" ? "สัปดาห์นี้ (อัตโนมัติ)"
      : p.from ? rangeText({ from: p.from, to: p.to }) : `ถึง ${rangeText({ from: p.to!, to: p.to })}`;
  const early = names.length ? ` · จองก่อน (${names.join(", ")}): ${when(w?.early)}` : "";
  await writeLog(`ตั้งช่วงเปิดจอง ${label}: ${when(w)}${early}`);
  return ok({ message: "บันทึกแล้ว" });
}
