import "server-only";
import { assignCampaigns, instLabel } from "@/lib/campaign";
import { slotPlatformOf } from "@/lib/campaign-data";
import { bkkToday, fetchAll, getSettings, gmvSources, proofsBySlot, windowAlerts } from "@/lib/data";
import { monthKey } from "@/lib/format";
import { gmvCoverage } from "@/lib/gmv";
import { dataHealth } from "@/lib/health";
import { loadSessions } from "@/lib/live-stats-db";
import { platformLabel } from "@/lib/platform";
import { isFilteredError } from "@/lib/sheet-sync";
import { inGroup, type SlotGroup } from "@/lib/slot-scope";
import { isTestAccount } from "@/lib/staff-check";
import { docsOnly } from "@/lib/live-team";
import { createAdminClient } from "@/lib/supabase/server";
import type { HealthIssues, HomeData, HomeSlot } from "@/lib/types";
import { addDays } from "@/lib/window";

/**
 * หน้าแรกของเจ้าของ: งานที่ต้องทำ — ไลฟ์วันนี้ / slot ที่ยังไม่มีคน (7 วัน) / หลักฐาน + GMV ที่ค้าง (7 วัน)
 *   / แคมเปญถัดไป (30 วัน) / ข้อมูลที่ควรแก้ (ไม่มีอีเมลแต่มีคิว, เบอร์ซ้ำ, GMV ผิดปกติ + ตรวจสุขภาพข้อมูลใน health.ts) — เฉพาะฝั่งที่มีสิทธิ์
 */

type Row = {
  id: number; platform: string; live_date: string; start_time: string; end_time: string; starts_at: string; ends_at: string;
  confirmed: boolean | null;
};
type McRow = Row & {
  campaign: string | null; gmv: number | string | null; mc_id: number | null; person: { name: string; is_salaried: boolean | null } | null;
  /** 'shopee' = คิว Shopee (แท็บ MC Shopee) ยังไม่ต้องแนบหลักฐาน / GMV (ไม่มี Admin ของ slot ที่เป็นคนแนบ) */
  sheet_tab: string | null;
};
type AdminRow = Row & { admin_id: number | null; late_minutes: number | null; person: { name: string } | null };

const hm = (t: string) => t.slice(0, 5);
const ms = (s: string) => Date.parse(s);
const keyOf = (r: Row) => `${r.platform}|${ms(r.starts_at)}|${ms(r.ends_at)}`;
const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);

export async function ownerHome(scope: { mc: boolean; admin: boolean; proofs: boolean; platform?: SlotGroup | null }): Promise<HomeData> {
  const db = createAdminClient();
  const today = bkkToday(), now = Date.now();
  const from = addDays(today, -14), to = addDays(today, 45);
  const base = "id, platform, live_date, start_time, end_time, starts_at, ends_at, confirmed";
  // ตรวจสุขภาพข้อมูล (ดึงข้อมูลชุดของตัวเอง ต้นเดือน -> 60 วันข้างหน้า) ทำคู่กันไป พลาด = ไม่แสดงส่วนนี้
  const health = dataHealth(scope).catch((err) => {
    console.warn("ตรวจสุขภาพข้อมูลไม่สำเร็จ:", err);
    return { overlap: [], selfOverlap: [], dupRows: [], noPair: [], notFirm: [], noRate: [], noPhone: [], calendar: [] } satisfies HealthIssues;
  });
  // ช่วงเปิดจองที่ใกล้หมด / หมดแล้ว (การ์ดเตือนบนหน้าแรก) พลาด = ไม่แสดง · Owner ที่ดูแลแพลตฟอร์มเดียว = เฉพาะฝั่งของแพลตฟอร์มนั้น
  const seeTiktok = inGroup(scope.platform, "tiktok"), seeShopee = inGroup(scope.platform, "shopee");
  const windows = getSettings(db)
    .then((s) => windowAlerts(s, [
      ...(scope.mc && seeTiktok ? ["mc" as const] : []), ...(scope.mc && seeShopee ? ["shopee" as const] : []), ...(scope.admin && seeTiktok ? ["admin" as const] : []),
    ]))
    .catch(() => []);

  const [mcRows, adminRows, proofs, staff] = await Promise.all([
    fetchAll<McRow>((a, b) => db.from("mc_slots")
      .select(`${base}, campaign, gmv, mc_id, sheet_tab, person:staff!mc_id(name, is_salaried)`)
      .eq("is_cancelled", false).gte("live_date", from).lte("live_date", to).order("starts_at").range(a, b) as never),
    fetchAll<AdminRow>((a, b) => db.from("admin_slots")
      .select(`${base}, admin_id, late_minutes, person:staff!admin_id(name)`)
      .eq("is_cancelled", false).gte("live_date", from).lte("live_date", to).order("starts_at").range(a, b) as never),
    proofsBySlot(db, addDays(today, -8), today),
    fetchAll<{ id: number; role: string; name: string; email: string | null; phone: string | null }>((a, b) =>
      db.from("staff").select("id, role, name, email, phone").order("id").range(a, b) as never),
  ]);

  const adminOf = new Map(adminRows.map((r) => [keyOf(r), r]));
  const mcOf = new Map(mcRows.map((r) => [keyOf(r), r]));
  const slot = (r: Row, mc: string | null, admin: string | null): HomeSlot => ({
    id: Number(r.id), date: r.live_date, platform: r.platform, start: hm(r.start_time), end: hm(r.end_time), mc, admin,
  });
  const mcName = (r: McRow) => (r.mc_id && r.person ? `Mc ${r.person.name}` : null);
  const adminName = (r: Row) => adminOf.get(keyOf(r))?.person?.name ?? null;
  const week = addDays(today, 6), weekAgo = addDays(today, -6);

  // GMV ของ slot ก่อนหน้าที่รวมอยู่ใน slot ถัดไปของ Mc คนเดียวกัน = ถือว่ากรอกแล้ว
  const assigned = mcRows.filter((r) => r.mc_id && r.confirmed !== false);
  const shopee = (r: McRow) => r.sheet_tab === "shopee";
  const covered = gmvCoverage(assigned.map((r) => ({
    id: Number(r.id), platform: r.platform, startMs: ms(r.starts_at), endMs: ms(r.ends_at), gmv: r.gmv === null ? null : Number(r.gmv), who: r.mc_id,
  })));
  const hasGmv = (r: McRow) => r.gmv !== null || covered.has(Number(r.id));

  const out: HomeData = {
    today, scope, live: [], noMc: [], noAdmin: [], missingProof: [], missingGmv: [], campaigns: [],
    issues: { noEmail: [], noEmailTotal: 0, samePhone: [], gmvOver: [], gmvOdd: [] },
    health: await health,
    windows: await windows,
  };

  if (scope.mc || scope.proofs) {
    const yesterday = addDays(today, -1);
    for (const r of mcRows) {
      if (!(r.live_date === today || (r.live_date === yesterday && ms(r.ends_at) > now))) continue;
      const s0 = ms(r.starts_at), s1 = ms(r.ends_at);
      out.live.push({
        ...slot(r, mcName(r), adminName(r)),
        status: s1 <= now ? "done" : s0 <= now ? "live" : "next",
        proof: proofs.has(Number(r.id)), noProof: !!r.person?.is_salaried || shopee(r), gmv: hasGmv(r) || shopee(r),
        // slot ของ Admin คู่กัน (เจ้าของใส่สถานะมาสายได้ — /api/owner/admin-late)
        ...(() => { const a = adminOf.get(keyOf(r)); return a?.admin_id ? { adminSlot: { id: Number(a.id), late: a.late_minutes ?? null } } : {}; })(),
      });
    }
    // หลักฐานค้าง: slot ที่จบแล้วใน 7 วันล่าสุด มี Mc (ไม่ใช่ Mc ประจำ / ไม่ใช่คิว Shopee) แต่ยังไม่แนบรูป
    for (const r of assigned) {
      if (r.live_date < weekAgo || ms(r.ends_at) > now || r.person?.is_salaried || shopee(r) || proofs.has(Number(r.id))) continue;
      out.missingProof.push(slot(r, mcName(r), adminName(r)));
    }
  }

  if (scope.mc) {
    for (const r of mcRows) {
      if (!r.mc_id && r.live_date >= today && r.live_date <= week && ms(r.ends_at) > now) out.noMc.push(slot(r, null, adminName(r)));
    }
    for (const r of assigned) {
      if (r.live_date < weekAgo || ms(r.ends_at) > now || hasGmv(r) || shopee(r)) continue;
      out.missingGmv.push(slot(r, mcName(r), adminName(r)));
    }
    // แคมเปญ: กำลังดำเนินอยู่ + เริ่มภายใน 30 วัน
    const camps = assignCampaigns(mcRows.map((r) => ({ id: Number(r.id), date: r.live_date, campaign: r.campaign })));
    const byKey = new Map<string, HomeData["campaigns"][number]>();
    for (const r of mcRows) {
      const c = camps.get(Number(r.id));
      if (!c || c.end < today || c.start > addDays(today, 30)) continue;
      const x = byKey.get(c.key) ?? {
        key: c.key, label: instLabel(c), start: c.start, end: c.end, status: c.start <= today ? "live" as const : "upcoming" as const,
        daysUntil: Math.max(0, dayDiff(today, c.start)), slots: 0, noMc: 0,
      };
      x.slots++;
      if (!r.mc_id && r.live_date >= today) x.noMc++;
      byKey.set(c.key, x);
    }
    out.campaigns = [...byKey.values()].sort((a, b) => a.start.localeCompare(b.start));
    const fresh = await newMcLives(db, assigned, adminName, today, now, to).catch((err) => {
      console.warn("หา Mc ใหม่ไม่สำเร็จ:", err);
      return { lives: [], waiting: [] };
    });
    out.newMc = fresh.lives;
    out.newMcWaiting = fresh.waiting;
    const checks = await gmvSources(db, from, to).then((sources) => gmvChecks(assigned, now, sources)).catch(() => ({ over: [], odd: [] }));
    out.issues.gmvOver = checks.over;
    out.issues.gmvOdd = checks.odd;
  }

  if (scope.admin) {
    for (const r of adminRows) {
      // ยังไม่มี Admin: ทั้งแบบเปิดให้ Admin เสริมจอง (needs_extra_admin) และแบบที่เจ้าของต้องใส่เอง
      if (r.admin_id || r.live_date < today || r.live_date > week || ms(r.ends_at) <= now) continue;
      const m = mcOf.get(keyOf(r));
      out.noAdmin.push(slot(r, m ? mcName(m) : null, null));
    }
  }

  // ข้อมูลที่ควรแก้ (เฉพาะฝั่งที่มีสิทธิ์)
  const roles = new Set<string>([...(scope.mc ? ["mc"] : []), ...(scope.admin ? ["admin"] : [])]);
  const upcoming = new Map<string, number>();
  for (const r of mcRows) if (r.mc_id && r.live_date >= today) upcoming.set(`mc|${r.mc_id}`, (upcoming.get(`mc|${r.mc_id}`) ?? 0) + 1);
  for (const r of adminRows) if (r.admin_id && r.live_date >= today) upcoming.set(`admin|${r.admin_id}`, (upcoming.get(`admin|${r.admin_id}`) ?? 0) + 1);
  const phones = new Map<string, { role: "mc" | "admin"; phone: string; names: string[] }>();
  for (const p of staff) {
    if (!roles.has(p.role)) continue;
    const role = p.role as "mc" | "admin";
    const label = role === "mc" ? `Mc ${p.name}` : p.name;
    if (!p.email?.trim()) {
      out.issues.noEmailTotal++;
      const n = upcoming.get(`${role}|${p.id}`) ?? 0;
      if (n) out.issues.noEmail.push({ role, name: label, upcoming: n });
    }
    const digits = String(p.phone ?? "").replace(/\D/g, "");
    if (digits.length >= 9) {
      const g = phones.get(`${role}|${digits}`) ?? { role, phone: String(p.phone).trim(), names: [] };
      g.names.push(label);
      phones.set(`${role}|${digits}`, g);
    }
  }
  out.issues.noEmail.sort((a, b) => b.upcoming - a.upcoming);
  out.issues.samePhone = [...phones.values()].filter((g) => g.names.length > 1);
  out.health.sheetStuck = await sheetStuck(db, roles, now).catch(() => []);
  return out;
}

/**
 * Mc ใหม่ที่มีคิวไลฟ์ TikTok ถึงสิ้นเดือนหน้า → การ์ดเตือนให้ Owner เข้าไปดูไลฟ์เช็ก performance (ผู้ใช้ขอ 2026-11-23)
 *   เฉพาะคิว TikTok (ผู้ใช้: Shopee ช่วงนี้ไม่ต้อง)
 *   ใหม่ = ไลฟ์ TikTok ครั้งแรกตั้งแต่ต้นเดือนที่แล้ว (ผู้ใช้: "เช็คย้อนหลังแค่เดือนตุลาพอ" ตอนเดือน พ.ย.) / ยังไม่เคยไลฟ์
 *     + Owner ไม่ได้กด "ให้ผ่าน" เทรนนิ่ง (คนเก่าที่ประวัติไม่อยู่ในเว็บ) · ไม่รวมบัญชีทดสอบ
 *   assigned = คิวของ Mc ที่นับ (ไม่แคน + ไม่ติ๊กไม่นับ) ช่วง 14 วันก่อน → 45 วันข้างหน้า (horizon) เรียงตามเวลา
 *   waiting = Mc ที่ยังไม่เคยมีคิวเลย (ผู้ใช้ขอ 2026-12-09: ระบบต้องรู้จักคนกลุ่มนี้ · ได้คิวเมื่อไรเด้งเข้าการ์ดเอง)
 */
async function newMcLives(
  db: ReturnType<typeof createAdminClient>, assigned: McRow[], adminName: (r: Row) => string | null, today: string, now: number, horizon: string,
): Promise<{ lives: NonNullable<HomeData["newMc"]>; waiting: NonNullable<HomeData["newMcWaiting"]> }> {
  // ดูย้อนหลังถึงต้นเดือนที่แล้ว · เตือนคิวข้างหน้าถึงสิ้นเดือนหน้า (ผู้ใช้: "Alert Mc ใหม่เดือน ธันวาก็ได้" ตอนเดือน พ.ย.)
  const from = `${monthKey(-1, today.slice(0, 7))}-01`;
  const [ny, nm] = monthKey(1, today.slice(0, 7)).split("-").map(Number);
  const until = `${monthKey(1, today.slice(0, 7))}-${String(new Date(Date.UTC(ny, nm, 0)).getUTCDate()).padStart(2, "0")}`;
  const soon = (r: McRow) => r.live_date >= addDays(today, -1) && r.live_date <= until && ms(r.ends_at) > now;
  const counted = "confirmed.is.null,confirmed.eq.true";
  const [far, waitRes] = await Promise.all([
    // คิว TikTok ที่เลยช่วงที่หน้าแรกโหลด (45 วัน) แต่ยังไม่เกินสิ้นเดือนหน้า — คิวแรกที่ลงไว้ไกล ๆ ก็เด้งทันที
    until > horizon
      ? fetchAll<{ mc_id: number }>((a, b) => db.from("mc_slots").select("mc_id").eq("sheet_tab", "mc").eq("is_cancelled", false)
        .not("mc_id", "is", null).or(counted).gt("live_date", horizon).lte("live_date", until).order("id").range(a, b) as never)
      : Promise.resolve([]),
    // ยังไม่เคยมีคิวเลย (ทุกช่อง ไม่นับคิวที่แคน / ติ๊กไม่นับ) + ยังไม่ได้กด "ให้ผ่าน" — anti-join: ไม่มีแถว mc_slots ที่เข้าเงื่อนไข
    db.from("staff").select("id, name, email, created_at, live_platform, mc_slots!left(id)")
      .eq("role", "mc").or("training_passed.is.null,training_passed.eq.false")
      .eq("mc_slots.is_cancelled", false).or(counted, { referencedTable: "mc_slots" }).limit(1, { referencedTable: "mc_slots" })
      .is("mc_slots", null).order("created_at", { ascending: false }),
  ]);
  if (waitRes.error) throw waitRes.error;
  // ไม่มีอีเมล = ชื่อที่ sheet sync สร้างเองจากชื่อพิมพ์ผิดในชีต (การ์น / น้ำ้ำ / ลิงก์) ยังล็อกอินไม่ได้ ไม่ใช่ Mc ที่รอคิว
  //   (ผู้ใช้เลือก 2026-12-09: ซ่อนจากรายการ ไม่ลบแถว) · ชื่อที่เป็นลิงก์ = กรอกผิดช่อง
  const waiting = (waitRes.data ?? []).filter((p) => String(p.email ?? "").trim() && !isTestAccount(p.name) && !docsOnly(p.live_platform) && !/:\/\//.test(p.name))
    .map((p) => ({ name: `Mc ${p.name}`, added: p.created_at ? String(p.created_at).slice(0, 10) : null }));
  const ids = [...new Set([
    ...assigned.filter((r) => r.sheet_tab !== "shopee" && soon(r)).map((r) => Number(r.mc_id)),
    ...far.map((r) => Number(r.mc_id)),
  ])];
  if (!ids.length) return { lives: [], waiting };
  // เคยไลฟ์ TikTok ก่อนต้นเดือนที่แล้ว = คนเก่า · ถามทีละคน (แถวเดียวพอ) — ถามรวมทีเดียวโดนตัดที่ 1,000 แถว คนเก่าบางคนหลุดเป็น "ใหม่"
  const [olderRows, { data: people, error: peopleErr }] = await Promise.all([
    Promise.all(ids.map((id) => db.from("mc_slots").select("mc_id").eq("mc_id", id).eq("sheet_tab", "mc").lt("live_date", from)
      .eq("is_cancelled", false).or("confirmed.is.null,confirmed.eq.true").limit(1))),
    db.from("staff").select("id, name, created_at, training_passed").in("id", ids),
  ]);
  const olderErr = olderRows.find((x) => x.error)?.error;
  if (olderErr) throw olderErr;
  if (peopleErr) throw peopleErr;
  const veterans = new Set(olderRows.flatMap((x) => (x.data ?? []).map((y) => Number(y.mc_id))));
  const fresh = (people ?? []).filter((p) => !veterans.has(Number(p.id)) && p.training_passed !== true && !isTestAccount(p.name));
  if (!fresh.length) return { lives: [], waiting };
  // ไลฟ์ TikTok ทั้งหมดของ Mc ใหม่ตั้งแต่ต้นเดือนที่แล้ว (นับครั้งที่ / ไลฟ์ไปแล้วกี่ครั้ง / GMV)
  const rows = await fetchAll<McRow>((a, b) => db.from("mc_slots")
    .select("id, platform, live_date, start_time, end_time, starts_at, ends_at, confirmed, campaign, gmv, mc_id, sheet_tab, person:staff!mc_id(name, is_salaried)")
    .in("mc_id", fresh.map((p) => Number(p.id))).eq("sheet_tab", "mc").eq("is_cancelled", false)
    .gte("live_date", from).lte("live_date", until).order("starts_at").range(a, b) as never);
  const out: NonNullable<HomeData["newMc"]> = [];
  for (const p of fresh) {
    const mine = rows.filter((r) => Number(r.mc_id) === Number(p.id) && r.confirmed !== false);
    const done = mine.filter((r) => ms(r.ends_at) <= now);
    const gmv = done.filter((r) => r.gmv !== null);
    const lives = mine.flatMap((r, i) => (soon(r) ? [{
      id: Number(r.id), date: r.live_date, platform: platformLabel(r.platform), start: hm(r.start_time), end: hm(r.end_time),
      mc: `Mc ${p.name}`, admin: adminName(r), nth: i + 1, status: (ms(r.starts_at) <= now ? "live" : "next") as "live" | "next",
    }] : []));
    if (!lives.length) continue;
    out.push({
      name: `Mc ${p.name}`, added: p.created_at ? String(p.created_at).slice(0, 10) : null,
      past: done.length, pastGmv: gmv.length ? gmv.reduce((a, r) => a + Number(r.gmv), 0) : null,
      pastHours: Math.round(done.reduce((a, r) => a + (ms(r.ends_at) - ms(r.starts_at)) / 3600_000, 0) * 100) / 100,
      lives,
    });
  }
  // กำลังไลฟ์ก่อน แล้วตามเวลาไลฟ์ถัดไป
  return {
    lives: out.sort((a, b) => Number(b.lives[0].status === "live") - Number(a.lives[0].status === "live")
      || `${a.lives[0].date} ${a.lives[0].start}`.localeCompare(`${b.lives[0].date} ${b.lives[0].start}`)),
    waiting,
  };
}

/** งานเขียนชีตที่ค้างเกิน 15 นาที (slot ที่ยังมีอยู่) ของฝั่งที่มีสิทธิ์ — เว็บกับชีตไม่ตรงกันจนกว่าจะเขียนได้ */
async function sheetStuck(db: ReturnType<typeof createAdminClient>, roles: Set<string>, now: number) {
  const { data: jobs, error } = await db.from("sheet_jobs").select("slot_table, slot_id, last_error")
    .is("done_at", null).lt("created_at", new Date(now - 15 * 60_000).toISOString()).order("id").limit(200);
  if (error || !jobs?.length) return [];
  const out: NonNullable<HealthIssues["sheetStuck"]> = [];
  for (const table of ["mc_slots", "admin_slots"] as const) {
    const role = table === "mc_slots" ? "mc" : "admin";
    if (!roles.has(role)) continue;
    const mine = jobs.filter((j) => j.slot_table === table);
    if (!mine.length) continue;
    const { data: slots } = await db.from(table).select("id, platform, live_date, start_time, end_time")
      .in("id", [...new Set(mine.map((j) => j.slot_id))]);
    const errOf = new Map(mine.map((j) => [j.slot_id, String(j.last_error ?? "")]));
    for (const s of slots ?? []) {
      const err = errOf.get(s.id) ?? "";
      out.push({
        role, date: s.live_date, platform: platformLabel(s.platform), time: `${hm(s.start_time)}–${hm(s.end_time)}`,
        filtered: isFilteredError(err), error: err.slice(0, 200),
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
}

/**
 * ตรวจ GMV ที่กรอกเทียบไฟล์ Export (ไลฟ์ที่จบแล้วในช่วงที่หน้าแรกโหลด = 14 วันล่าสุด และมียอดไลฟ์ใน Export แล้ว)
 *   over = สายไลฟ์ (ช่องเดียวกัน slot ต่อเวลากัน) ที่กรอกรวมเกินยอดทั้งไลฟ์ > 30%
 *          = น่าจะกรอกยอดสะสมจากแดชบอร์ดโดยไม่ได้หัก (เช่น 9 ต.ค. 2026 กรอกรวม 2.39 ล้าน แต่ไลฟ์จริง 6.4 แสน)
 *   odd  = slot ที่ยอดที่กรอกสูงกว่า 3 เท่า หรือต่ำกว่า 1/4 ของยอดประมาณ (ยอดไลฟ์แบ่งตามนาทีที่ซ้อนกับ slot)
 *          เช่น พิมพ์เลขเกินหลัก (7 ต.ค. 293,769 แทน 193,769) / กรอกตัวเลขอื่นที่ไม่ใช่ GMV (10 ต.ค. 4,792 แต่ไลฟ์จริง 19,263)
 *          ยอดประมาณต่ำกว่า 8,000 = ไม่ตรวจ (ไลฟ์เล็ก ยอดแกว่งง่าย) · Mc คนเดียวไลฟ์ต่อกันแล้วกรอกที่ slot สุดท้าย = รวมเวลาทั้งช่วง
 *          ยอดที่มาจากไฟล์เจาะไลฟ์ = ไม่ตรวจ (ยอดจริงรายช่วง ช่วงเช้า / ไพรม์ต่างจากยอดเฉลี่ยได้หลายเท่า)
 *   ไฟล์ Export มีไลฟ์ไม่ถึง EXPORT_COVER ของเวลาที่ตรวจ = ไม่ตรวจ (ยังอัปโหลดไม่ครบ / ไฟล์ดึงตอนไลฟ์ยังไม่จบ — ผู้ใช้ขอ 2026-11-16
 *   เช่น 12 พ.ย. Shopee ไฟล์มีไลฟ์แค่ถึง 09:00 แต่ยอดที่กรอกทั้งวัน = เตือนผิด)
 */
const EXPORT_COVER = 0.8;
async function gmvChecks(rows: McRow[], now: number, sources: Awaited<ReturnType<typeof gmvSources>>): Promise<{ over: HomeData["issues"]["gmvOver"]; odd: HomeData["issues"]["gmvOdd"] }> {
  const done = rows.filter((r) => ms(r.ends_at) <= now).sort((a, b) => ms(a.starts_at) - ms(b.starts_at));
  const entered = done.filter((r) => r.gmv !== null);
  if (!entered.length) return { over: [], odd: [] };
  const a0 = Math.min(...done.map((r) => ms(r.starts_at))), b0 = Math.max(...done.map((r) => ms(r.ends_at)));
  const sessions = (await loadSessions(new Date(a0 - 20 * 3600_000).toISOString(), new Date(b0).toISOString()))
    .map((s) => ({ ...s, ch: (slotPlatformOf(s.platform, s.accountId) ?? "").toUpperCase(), s0: Date.parse(s.startedAt), s1: Date.parse(s.startedAt) + s.durationSec * 1000 }));
  const lives = (ch: string, a: number, b: number) => sessions.filter((s) => s.ch === ch && s.s0 < b && s.s1 > a);
  /** สัดส่วนเวลา a–b ที่มีไลฟ์ในไฟล์ Export (รวมช่วงที่ซ้อนกันครั้งเดียว) */
  const cover = (ch: string, a: number, b: number) => {
    let at = a, sum = 0;
    for (const s of lives(ch, a, b).sort((x, y) => x.s0 - y.s0)) {
      const from = Math.max(at, s.s0), to = Math.min(b, s.s1);
      if (to > from) { sum += to - from; at = to; }
    }
    return b > a ? sum / (b - a) : 0;
  };

  // สายไลฟ์
  const chains: McRow[][] = [];
  const open = new Map<string, McRow[]>();
  for (const r of done) {
    const key = r.platform.toUpperCase(), cur = open.get(key);
    if (cur && ms(cur[cur.length - 1].ends_at) === ms(r.starts_at)) cur.push(r);
    else { const c = [r]; chains.push(c); open.set(key, c); }
  }
  const over: HomeData["issues"]["gmvOver"] = [];
  for (const c of chains.filter((x) => x.some((r) => r.gmv !== null))) {
    const a = ms(c[0].starts_at), b = ms(c[c.length - 1].ends_at);
    if (cover(c[0].platform.toUpperCase(), a, b) < EXPORT_COVER) continue;
    const actual = lives(c[0].platform.toUpperCase(), a, b).reduce((sum, s) => sum + s.gmv, 0);
    const sum = c.reduce((t, r) => t + (r.gmv === null ? 0 : Number(r.gmv)), 0);
    if (!actual || sum <= actual * 1.3) continue;
    over.push({ date: c[0].live_date, platform: platformLabel(c[0].platform), entered: sum, actual, from: hm(c[0].start_time), to: hm(c[c.length - 1].end_time) });
  }

  // ราย slot: ช่วงของ slot ที่ยอดนี้ครอบ (รวม slot ว่างก่อนหน้าของ Mc คนเดียวกันที่ต่อกัน)
  const covered = gmvCoverage(done.map((r) => ({
    id: Number(r.id), platform: r.platform, startMs: ms(r.starts_at), endMs: ms(r.ends_at), gmv: r.gmv === null ? null : Number(r.gmv), who: r.mc_id,
  })));
  const startOf = new Map<number, number>();
  for (const r of done) {
    const by = covered.get(Number(r.id));
    if (by) startOf.set(by.id, Math.min(startOf.get(by.id) ?? Infinity, ms(r.starts_at)));
  }
  const odd: HomeData["issues"]["gmvOdd"] = [];
  for (const r of entered) {
    if (sources.get(Number(r.id)) === "trend") continue;
    const a = startOf.get(Number(r.id)) ?? ms(r.starts_at), b = ms(r.ends_at);
    if (cover(r.platform.toUpperCase(), a, b) < EXPORT_COVER) continue;
    const est = lives(r.platform.toUpperCase(), a, b)
      .reduce((sum, s) => sum + (s.durationSec ? ((Math.min(b, s.s1) - Math.max(a, s.s0)) / 1000 / s.durationSec) * s.gmv : 0), 0);
    const gmv = Number(r.gmv);
    if (est < 8000) continue;
    const ratio = gmv / est;
    if (ratio <= 3 && ratio >= 0.25) continue;
    odd.push({
      date: r.live_date, platform: platformLabel(r.platform), time: `${new Date(a + 7 * 3600_000).toISOString().slice(11, 16)}–${hm(r.end_time)}`,
      mc: mcLabel(r), gmv, est, high: ratio > 3,
    });
  }
  return { over, odd };
}
const mcLabel = (r: McRow) => (r.person ? `Mc ${r.person.name}` : "");
