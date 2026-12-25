import "server-only";
import { createAdminClient, createClient } from "@/lib/supabase/server";
import { LIVE_PLATFORM_RE, docsOnly, liveTeamOf } from "@/lib/live-team";
import { slotGroupOf } from "@/lib/slot-scope";
import type { Me } from "@/lib/types";

/** คอลัมน์สิทธิ์ "ดูได้อย่างเดียว" (SQL 20261018000000_view_only) */
export const VIEW_COLS = "can_view_mc, can_view_admin, can_view_proofs, can_view_plan, analytics_readonly";
export const VIEW_COL_RE = /can_view_mc|can_view_admin|can_view_proofs|can_view_plan|analytics_readonly/;

/**
 * ผู้ใช้ที่ login อยู่ + บทบาทจากตาราง staff (อีเมลเดียวมีได้หลายบทบาท)
 * คืน { email, ... } ถ้า login แล้วแต่อีเมลยังไม่ได้ลงทะเบียน ทุกบทบาทจะเป็น null
 * คืน null ถ้ายังไม่ได้ login
 */
export async function getMe(): Promise<Me | null> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.trim().toLowerCase();
  if (!email) return null;

  const base = "id, role, name, is_extra_admin, can_manage_mc, can_manage_admin, can_manage_proofs, can_view_analytics";
  let live = ", live_platform";
  const query = async (cols: string) => {
    const run = () => createAdminClient().from("staff").select(cols + live).eq("email", email);
    let res = await run();
    // ยังไม่ได้รัน SQL 20261031000000_live_platform: ทุกคนเป็นทีม TikTok ตามเดิม
    if (res.error && LIVE_PLATFORM_RE.test(res.error.message)) { live = ""; res = await run(); }
    return res;
  };
  let { data: rows, error } = await query(`${base}, can_plan_slots, ${VIEW_COLS}`);
  // ยังไม่ได้รัน SQL 20261018000000_view_only / 20261017000000_plan_slots: login ได้ตามเดิม (แค่ยังไม่มีสิทธิ์แบบดูอย่างเดียว / หน้า Plan)
  if (error && VIEW_COL_RE.test(error.message)) ({ data: rows, error } = await query(`${base}, can_plan_slots`));
  if (error && /can_plan_slots/.test(error.message)) ({ data: rows, error } = await query(base));
  if (error) throw error;

  const me: Me = { email, mc: null, admin: null, owner: null, marketing: null, equipment: false };
  type Row = {
    id: number; role: string; name: string; is_extra_admin: boolean; can_manage_mc: boolean | null; can_manage_admin: boolean | null;
    can_manage_proofs: boolean | null; can_view_analytics: boolean | null; can_plan_slots?: boolean | null;
    can_view_mc?: boolean | null; can_view_admin?: boolean | null; can_view_proofs?: boolean | null; can_view_plan?: boolean | null;
    analytics_readonly?: boolean | null; live_platform?: string | null;
  };
  for (const r of (rows ?? []) as unknown as Row[]) {
    // ไม่มีคิวไลฟ์ = ดูเอกสารอย่างเดียว ไม่นับเป็น Mc / Admin
    if ((r.role === "mc" || r.role === "admin") && docsOnly(r.live_platform)) {
      me.docs = [...(me.docs ?? []), { id: r.id, name: r.name, role: r.role }];
      continue;
    }
    if (r.role === "mc") me.mc = { id: r.id, name: r.name, platform: liveTeamOf(r.live_platform) };
    if (r.role === "admin") me.admin = { id: r.id, name: r.name, isExtra: r.is_extra_admin, platform: liveTeamOf(r.live_platform) };
    if (r.role === "marketing") me.marketing = { id: r.id, name: r.name };
    if (r.role === "borrower") me.borrower = { id: r.id, name: r.name, team: "" };
    if (r.role === "owner") {
      // สิทธิ์เดิม = จัดการได้ / can_view_* = ดูได้อย่างเดียว / Data analytics: ติ๊กแล้วดูได้ จัดการได้ถ้าไม่ได้ตั้งเป็นดูอย่างเดียว
      const mc = r.can_manage_mc !== false, admin = r.can_manage_admin !== false, proofs = r.can_manage_proofs === true;
      const analyticsAccess = r.can_view_analytics === true, plan = r.can_plan_slots === true;
      me.owner = {
        id: r.id, name: r.name, mc, admin, proofs, analytics: analyticsAccess && r.analytics_readonly !== true, plan,
        see: {
          mc: mc || r.can_view_mc === true, admin: admin || r.can_view_admin === true, proofs: proofs || r.can_view_proofs === true,
          analytics: analyticsAccess, plan: plan || r.can_view_plan === true,
        },
      };
      if (mc || admin) me.equipment = true; // Owner ที่จัดการ Mc หรือ Admin ได้ ใช้หน้าอุปกรณ์ได้เสมอ
      if (mc) me.briefs = true; // Owner ที่จัดการ Mc ได้ จัดการบรีฟการแต่งตัวได้เสมอ
    }
  }
  // แพลตฟอร์มที่ดูแล (TikTok / Shopee · ยังไม่ได้รัน SQL 20261209000000_platform_split = ทั้งหมดตามเดิม)
  //   ดูแลเฉพาะ Shopee = ไม่มีฝั่ง Admin (คิว Shopee ไม่มี Admin เสริม)
  if (me.owner) {
    const { data: op, error: opErr } = await createAdminClient().from("staff").select("owner_platform").eq("id", me.owner.id).maybeSingle();
    const platform = opErr ? null : slotGroupOf(op?.owner_platform);
    me.owner.platform = platform;
    if (platform === "shopee") {
      me.owner.admin = false;
      me.owner.see.admin = false;
    }
  }
  // Data analytics เฉพาะช่องทาง (ถามเฉพาะ Owner ที่เข้า Data analytics ได้ · ยังไม่ได้รัน SQL 20261206000000_analytics_platform = ทุกช่องทางตามเดิม)
  if (me.owner?.see.analytics) {
    const { data: ap } = await createAdminClient().from("staff").select("analytics_platform").eq("id", me.owner.id).maybeSingle();
    me.owner.analyticsPlatform = analyticsPlatformOf(ap?.analytics_platform);
    // ทดสอบในเครื่องเท่านั้น: ดูหน้า Analytics แบบคนที่เห็นเฉพาะช่องทางเดียว (ตั้งใน .env.local · เว็บจริงไม่อ่านค่านี้)
    if (process.env.NODE_ENV === "development" && process.env.DEV_ANALYTICS_PLATFORM) {
      me.owner.analyticsPlatform = analyticsPlatformOf(process.env.DEV_ANALYTICS_PLATFORM);
    }
  }
  // Admin ที่ติ๊ก "จัดการบรีฟการแต่งตัว" (หน้าเฟรมไลฟ์ · ยังไม่ได้รัน SQL 20261113000000_live_frames = ไม่ได้ ไม่กระทบการ login)
  if (me.admin && !me.briefs) {
    const { data: b } = await createAdminClient().from("staff").select("can_manage_briefs").eq("id", me.admin.id).maybeSingle();
    me.briefs = b?.can_manage_briefs === true;
  }
  // Admin ที่ติ๊ก "จัดการอุปกรณ์โปรดักชั่น" (ถามเฉพาะคนที่เป็น Admin · ยังไม่ได้รัน SQL 20261025000000_equipment = ไม่ได้ ไม่กระทบการ login)
  if (me.admin && !me.equipment) {
    const { data: equip } = await createAdminClient().from("staff").select("can_manage_equipment").eq("id", me.admin.id).maybeSingle();
    me.equipment = equip?.can_manage_equipment === true;
  }
  // Admin ที่ติ๊ก "อัปโหลด Video to Live" (ยังไม่ได้รัน SQL 20261225000000_v2l = ไม่ได้ ไม่กระทบการ login)
  if (me.admin) {
    const { data: v } = await createAdminClient().from("staff").select("can_upload_v2l").eq("id", me.admin.id).maybeSingle();
    me.v2l = v?.can_upload_v2l === true;
  }
  // Marketing ขอยืมอุปกรณ์ได้ด้วย (ในนามทีม Marketing · ใช้ id รายชื่อ Marketing เป็นผู้ขอ)
  const fromMarketing = !me.borrower && !!me.marketing;
  if (fromMarketing) me.borrower = { id: me.marketing!.id, name: me.marketing!.name, team: "" };
  // ทีม / แผนก (ยังไม่ได้รัน SQL = ว่าง · Marketing ที่ไม่ได้ใส่ = "Marketing")
  if (me.borrower) {
    const { data: t } = await createAdminClient().from("staff").select("team_name").eq("id", me.borrower.id).maybeSingle();
    me.borrower.team = String(t?.team_name ?? "") || (fromMarketing ? "Marketing" : "");
  }
  // ทีมอื่นที่ติ๊ก "ดูเกณฑ์ทำงานพนักงานประจำ" เช่น HR (ยังไม่ได้รัน SQL 20261221000000_work_rules_view = ไม่ได้ ไม่กระทบการ login)
  if (me.borrower && !fromMarketing) {
    const { data: w, error: wErr } = await createAdminClient().from("staff").select("can_view_work_rules").eq("id", me.borrower.id).maybeSingle();
    me.workRules = !wErr && w?.can_view_work_rules === true;
  }
  return me;
}

/** ค่าช่องทาง Data analytics จากฐานข้อมูล ("TikTok" / "Shopee") · อย่างอื่น = null (ทุกช่องทาง) */
export const analyticsPlatformOf = (v: unknown): "TikTok" | "Shopee" | null => (v === "TikTok" || v === "Shopee" ? v : null);

export function isRegistered(me: Me) {
  return !!(me.mc || me.admin || me.owner || me.marketing || me.borrower || me.docs?.length);
}

/** รายชื่อ Mc / Admin ที่ใช้ดูเอกสารของตัวเอง (สลิป / ใบ 50 ทวิ / เอกสารรับเงิน) รวมบัญชีดูเอกสารอย่างเดียว · ไม่มี = null */
export function docsPerson(me: Me): { ids: number[]; role: "Mc" | "Admin"; name: string } | null {
  const rows = [
    ...(me.mc ? [{ id: me.mc.id, name: me.mc.name, role: "mc" }] : []),
    ...(me.admin ? [{ id: me.admin.id, name: me.admin.name, role: "admin" }] : []),
    ...(me.docs ?? []),
  ];
  const p = rows.find((r) => r.role === "mc") ?? rows[0];
  return p ? { ids: rows.map((r) => r.id), role: p.role === "mc" ? "Mc" : "Admin", name: p.role === "mc" ? `Mc ${p.name}` : p.name } : null;
}

/** คนในทีมไลฟ์ (ไม่ใช่บัญชีทีมอื่นที่มาขอยืมอุปกรณ์อย่างเดียว) — ใช้กับหน้าที่ "ทุกคนที่ลงทะเบียน" เห็น เช่น เทรนนิ่ง */
export const isStaff = (me: Me) => !!(me.mc || me.admin || me.owner || me.marketing);
