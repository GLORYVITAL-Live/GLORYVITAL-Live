"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent } from "react";
import { useRouter } from "next/navigation";
import {
  ActivityIcon, ArrowUpIcon, BriefcaseIcon, CalendarDaysIcon, CalendarRangeIcon, CameraIcon, ChartColumnIcon, CircleHelpIcon, ClockAlertIcon, CrownIcon, HeadsetIcon, HouseIcon, LogOutIcon, MicIcon, MoonIcon,
  CarTaxiFrontIcon, FileTextIcon, GraduationCapIcon, PackageIcon, PackageOpenIcon, ShirtIcon, ShoppingBagIcon, SunIcon, VideoIcon, type LucideIcon,
} from "lucide-react";
import { boardsOf, type Board } from "@/lib/live-team";
import { claimAccess } from "@/lib/claims";
import { trendAccess } from "@/lib/trend-access";
import { v2lAccess } from "@/lib/v2l";
import type { Badges, Me, OwnerScope, Role } from "@/lib/types";
import dynamic from "next/dynamic";
import { BrandLogo } from "@/components/BrandLogo";
import type { Go } from "@/components/HomeView";
import { NotificationBell } from "@/components/Notifications";
import { SlotBoard } from "@/components/SlotBoard";
import { WorkLocationButton } from "@/components/WorkLocation";
import { AppProviders, IconButton, LoadingBlock, Notice, StateBox, api, useToast } from "@/components/shared";
import { CountBadge, SIDE_W, SideNav } from "@/components/SideNav";
import { LivePill } from "@/components/LivePill";
import { PageTour } from "@/components/Tour";
import { isTourId, type TourId } from "@/lib/tour";

// หน้าอื่นโหลดแยกเมื่อเปิดใช้ (แต่ละคนใช้แค่ 1–2 หน้า ไม่ต้องโหลดทั้งเว็บตอนเปิดครั้งแรก)
// หน้าจองคิว (SlotBoard) โหลดมาเลย เพราะเป็นหน้าหลักของ Mc / Admin
const Loading = () => <LoadingBlock />;
const Nothing = () => null;
const CeoLive = dynamic(() => import("@/components/CeoLive").then((m) => m.CeoLive), { loading: Loading });
const ClaimPage = dynamic(() => import("@/components/ClaimPage").then((m) => m.ClaimPage), { loading: Loading });
const EquipmentPage = dynamic(() => import("@/components/EquipmentPage").then((m) => m.EquipmentPage), { loading: Loading });
const HomeView = dynamic(() => import("@/components/HomeView").then((m) => m.HomeView), { loading: Loading });
const StaffHome = dynamic(() => import("@/components/StaffHome").then((m) => m.StaffHome), { loading: Loading });
const LiveStats = dynamic(() => import("@/components/LiveStats").then((m) => m.LiveStats), { loading: Loading });
const LiveTrend = dynamic(() => import("@/components/LiveTrend").then((m) => m.LiveTrend), { loading: Loading });
const OwnerView = dynamic(() => import("@/components/OwnerView").then((m) => m.OwnerView), { loading: Loading });
const PerformanceView = dynamic(() => import("@/components/PerformanceView").then((m) => m.PerformanceView), { loading: Loading });
const PlanSlots = dynamic(() => import("@/components/PlanSlots").then((m) => m.PlanSlots), { loading: Loading });
const ProofPage = dynamic(() => import("@/components/ProofPage").then((m) => m.ProofPage), { loading: Loading });
const RulesEditor = dynamic(() => import("@/components/RulesEditor").then((m) => m.RulesEditor), { loading: Loading });
const SlotWorkspace = dynamic(() => import("@/components/SlotWorkspace").then((m) => m.SlotWorkspace), { loading: Loading });
const StaffManager = dynamic(() => import("@/components/StaffManager").then((m) => m.StaffManager), { loading: Loading });
const TrainingPage = dynamic(() => import("@/components/TrainingPage").then((m) => m.TrainingPage), { loading: Loading });
const FramesPage = dynamic(() => import("@/components/LiveFrames").then((m) => m.FramesPage), { loading: Loading });
const BorrowPage = dynamic(() => import("@/components/Loans").then((m) => m.BorrowPage), { loading: Loading });
const MyDocsPage = dynamic(() => import("@/components/MyDocs").then((m) => m.MyDocsPage), { loading: Loading });
const V2LPage = dynamic(() => import("@/components/V2LPage").then((m) => m.V2LPage), { loading: Loading });
const WorkRulesPage = dynamic(() => import("@/components/WorkRules").then((m) => m.WorkRulesPage), { loading: Loading });
// หน้าต่าง / ป้ายในหน้าจอง (ไม่ต้องมีตัวโหลด)
const MySchedule = dynamic(() => import("@/components/MySchedule").then((m) => m.MySchedule), { loading: Nothing });
const PayDocs = dynamic(() => import("@/components/PayDocs").then((m) => m.PayDocs), { loading: Nothing });
const RulesDialog = dynamic(() => import("@/components/RulesDialog").then((m) => m.RulesDialog), { loading: Nothing });
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { todayKey } from "@/lib/format";
import { landOnFrames } from "@/lib/landing";
import { PAGE_KEY, SLOT_VIEW_KEY, useIsDark, useIsHydrated, useLocal, writeLocal } from "@/lib/hooks";
import { cn } from "@/lib/utils";

export const MODES = {
  mc: {
    sub: "Live booking", title: "จองคิวไลฟ์", label: "Booking Mc",
    hint: "แตะเลือก slot ที่ต้องการ แล้วกดจองที่แถบด้านล่าง ระบบจะลงปฏิทินให้อัตโนมัติ",
    rule: "",
  },
  admin: {
    sub: "Admin", title: "จัดคิว Admin", label: "Booking Admin",
    hint: "แตะเลือก slot ที่ต้องการรับ ระบบจะใส่ชื่อและเบอร์โทรของคุณในปฏิทินของ Mc ให้อัตโนมัติ",
    // โควต้าต่อวันแสดงในหน้าจองจากค่าใน settings แล้ว (SlotBoard) ไม่เขียนตัวเลขตายตัวไว้ที่นี่
    rule: "",
  },
  owner: {
    sub: "Owner", title: "หน้าเจ้าของ", label: "Owner",
    hint: "สรุปค่าจ้างรายเดือน · ใบเบิก · ผลงาน Mc · ตาราง slot (แพลนทั้งเดือน / ใส่คนรายวัน) · พนักงาน · กฎการทำงาน",
    rule: "",
  },
  home: {
    sub: "Home", title: "หน้าแรก", label: "หน้าแรก",
    hint: "งานที่ต้องทำในหน้าเดียว: ไลฟ์วันนี้ · slot ที่ยังไม่มีคน · หลักฐานและ GMV ที่ค้าง · แคมเปญถัดไป · ข้อมูลที่ควรแก้",
    rule: "",
  },
  // หน้าแรกของ Mc / Admin (StaffHome · ผู้ใช้ขอ 2026-12-04)
  me: {
    sub: "Home", title: "หน้าแรก", label: "หน้าแรก",
    hint: "คิวของฉันวันนี้ / พรุ่งนี้ · สรุปเดือนนี้ · งานที่ต้องทำ",
    rule: "",
  },
  proof: {
    sub: "Live proof", title: "หลักฐานไลฟ์", label: "หลักฐานไลฟ์",
    hint: "แนบรูปแดชบอร์ด TikTok LIVE พร้อมเวลาเริ่ม–จบไลฟ์จริงของแต่ละ slot ใช้เป็นหลักฐานทำเบิก",
    rule: "",
  },
  stats: {
    sub: "Analytics", title: "Analytics", label: "Analytics",
    hint: "ยอดไลฟ์ TikTok / Shopee จากไฟล์ Export เทียบเป้า เดือนก่อน และปีก่อน · Cost / ROI ของทีมไลฟ์",
    rule: "",
  },
  // เจาะไลฟ์ของ Admin (ผู้ใช้ขอ 2026-12-10): หน้าเดียวกับแท็บเจาะไลฟ์ใน Analytics · คนที่มีหน้า Analytics อยู่แล้วดูที่แท็บนั้นแทน
  trend: {
    sub: "Live data", title: "เจาะไลฟ์", label: "เจาะไลฟ์",
    hint: "ข้อมูลราย 30 นาทีของไลฟ์ TikTok · ดาวน์โหลดไฟล์ที่ชื่อลงท้าย _trend_stats.xlsx จาก TikTok แล้วอัปโหลดที่นี่ เลือกได้หลายไฟล์ (อย่าเปลี่ยนชื่อไฟล์)",
    rule: "",
  },
  // ค่ารถของ Admin ประจำ (ผู้ใช้ขอ 2026-12-11): ส่งบิลเอง · Owner ดู / ทำใบเบิกทั้งเดือนที่หน้าเจ้าของ > ใบเบิก
  claim: {
    sub: "Claim", title: "ค่ารถ", label: "ค่ารถ",
    hint: "ส่งบิลค่ารถกลับบ้านหลังไลฟ์ดึก (แคปหน้าจอ Grab / Bolt) · ค่ารถช่วงเช้าของคิว 07:30 เว็บคิดให้เอง",
    rule: "",
  },
  equipment: {
    sub: "Equipment", title: "อุปกรณ์โปรดักชั่น", label: "อุปกรณ์",
    hint: "ทะเบียนอุปกรณ์ไลฟ์ / โปรดักชั่น: มีอะไรบ้าง อยู่ที่ไหน สถานะ ยี่ห้อ รุ่น Serial วันที่ซื้อ ราคา และรูป",
    rule: "",
  },
  ceo: {
    sub: "CEO Live", title: "CEO Live", label: "CEO Live",
    hint: "ยอดทั้งวันของวันที่มี CEO Live เทียบวันก่อน ทั้งช่องที่ CEO ไลฟ์และทุกบัญชี (TikTok / Shopee จากไฟล์ Export)",
    rule: "",
  },
  training: {
    sub: "Training", title: "เทรนนิ่ง", label: "เทรนนิ่ง",
    hint: "วิดีโอ product training และสไลด์บรีฟโปรดักต์ กดเล่นในหน้านี้ได้เลย",
    rule: "",
  },
  // เฟรมไลฟ์ (ผู้ใช้ขอ 2026-12-14): ย้ายออกจากหน้าเทรนนิ่งมาเป็นเมนูหลัก ให้ Mc เห็นง่าย
  frames: {
    sub: "Live frame", title: "เฟรมไลฟ์/แต่งตัว", label: "เฟรมไลฟ์/แต่งตัว",
    hint: "เฟรมของแต่ละช่องในช่วงนี้ + บรีฟการแต่งตัว และ Look แต่งหน้า / แต่งตัว Mc · ดูก่อนไปไลฟ์ทุกครั้ง",
    rule: "",
  },
  // เกณฑ์ทำงานพนักงานประจำ แบบดูอย่างเดียว (ผู้ใช้ขอ 2026-12-21 ให้ HR ดูได้ · Owner ดูที่การ์ดในหน้าแรก)
  work: {
    sub: "Work rules", title: "เกณฑ์ทำงาน", label: "เกณฑ์ทำงาน",
    hint: "เกณฑ์ทำงานของ Mc / Admin ประจำ: ชั่วโมง / slot ต่อเดือน · วันทำงานต่อสัปดาห์ · ลาป่วย / Holiday · เลิกดึก · เรื่องที่ไม่ตามเกณฑ์ (ดูอย่างเดียว)",
    rule: "",
  },
  // บัญชีดูเอกสารอย่างเดียว (ผู้ใช้ขอ 2026-12-23): Mc / Admin ที่ไม่มีคิวไลฟ์ เช่น คนรับเงินของ MCN
  docs: {
    sub: "Documents", title: "เอกสารของฉัน", label: "เอกสารของฉัน",
    hint: "ดาวน์โหลดสลิปโอนเงินและใบ 50 ทวิ · อัปโหลดใบเสร็จรับเงิน",
    rule: "",
  },
  // Video to Live (ผู้ใช้ขอ 2026-12-25): Admin ที่ติ๊กสิทธิ์อัปวิดีโอ · Owner เพิ่มแคมเปญ
  v2l: {
    sub: "Video to Live", title: "Video to Live", label: "Video to Live",
    hint: "อัปวิดีโอเข้าแคมเปญของเดือน ระบบเก็บลง Google Drive ให้เองตาม ปี > เดือน > แคมเปญ",
    rule: "",
  },
  borrow: {
    sub: "Borrow", title: "ขอยืมอุปกรณ์", label: "ขอยืมอุปกรณ์",
    hint: "ยืมอุปกรณ์โปรดักชั่นของทีมไลฟ์: เลือกวันเวลายืม / คืน แล้วเลือกของที่ว่าง ใส่สถานที่ใช้งาน ส่งคำขอให้ทีมงานอนุมัติ",
    rule: "",
  },
  plan: {
    sub: "Plan slot", title: "Plan Slot Live", label: "Plan Slot Live",
    hint: "แพลน slot ไลฟ์ทั้งเดือนเป็นร่างก่อน แล้วกดบันทึก ระบบจะเขียนลงชีตทั้งแท็บ \"ลงตาราง Deal Mc\" และ \"ลงตาราง Admin เสริม\" (กำหนด Mc / Admin ต่อที่หน้าจัดการ slot)",
    rule: "",
  },
} as const;

/**
 * หน้าที่เลือกได้จากเมนู = บทบาท + หน้าหลักฐานไลฟ์ (Admin ทุกคน / Owner ฝั่ง Mc) + สถิติไลฟ์ / Plan Slot Live (Owner ที่ติ๊กสิทธิ์)
 *   + CEO Live (บัญชี Marketing — Owner ดูได้ที่แท็บ CEO Live ในหน้าสถิติไลฟ์) + เทรนนิ่ง (ทุกคน)
 */
type Page = Role | "home" | "me" | "proof" | "stats" | "trend" | "claim" | "plan" | "ceo" | "equipment" | "training" | "frames" | "borrow" | "work" | "docs" | "v2l";
/** หน้า "ค่ารถ" ของคนดูแลพร็อพ / ชุด (ติ๊กจัดการอุปกรณ์): ส่งบิลของที่ซื้อได้ด้วย จึงใช้ชื่อ "ใบเบิก" */
const CLAIM_BUY = {
  sub: "Claim", title: "ใบเบิก", label: "ใบเบิก",
  hint: "ส่งบิลค่ารถกลับบ้านหลังไลฟ์ดึก และบิลชุด / พร็อพ / ของที่ซื้อมาใช้ไลฟ์ · ค่ารถช่วงเช้าของคิว 07:30 เว็บคิดให้เอง",
  rule: "",
};
/** ลำดับในเมนูเลือกหน้า */
const PAGE_ORDER: Page[] = ["home", "me", "docs", "owner", "work", "stats", "ceo", "plan", "mc", "admin", "frames", "proof", "v2l", "trend", "claim", "equipment", "borrow", "training"];
/** ชื่อสั้น + ไอคอนในแถบเมนู */
const PAGE_SHORT: Record<Page, string> = {
  home: "หน้าแรก", me: "หน้าแรก", owner: "เจ้าของ", stats: "Analytics", trend: "เจาะไลฟ์", ceo: "CEO Live", plan: "แพลน slot", mc: "Mc", admin: "Admin", proof: "หลักฐานไลฟ์", equipment: "อุปกรณ์",
  training: "เทรนนิ่ง", frames: "เฟรมไลฟ์/แต่งตัว", borrow: "ขอยืม", claim: "ค่ารถ", work: "เกณฑ์ทำงาน", docs: "เอกสาร", v2l: "Video to Live",
};
const PAGE_ICON: Record<Page, LucideIcon> = {
  home: HouseIcon, me: HouseIcon, owner: BriefcaseIcon, stats: ChartColumnIcon, trend: ActivityIcon, ceo: CrownIcon, plan: CalendarRangeIcon, mc: MicIcon, admin: HeadsetIcon, proof: CameraIcon, equipment: PackageIcon,
  training: GraduationCapIcon, frames: ShirtIcon, borrow: PackageOpenIcon, claim: CarTaxiFrontIcon, work: ClockAlertIcon, docs: FileTextIcon, v2l: VideoIcon,
};
/** กลุ่มในเมนูด้านซ้าย (จอคอม) */
const PAGE_GROUP: Record<Page, string> = {
  home: "ภาพรวม", me: "ภาพรวม", stats: "ภาพรวม", ceo: "ภาพรวม", work: "ภาพรวม", docs: "ภาพรวม",
  owner: "งานไลฟ์", plan: "งานไลฟ์", mc: "งานไลฟ์", admin: "งานไลฟ์", frames: "งานไลฟ์", proof: "งานไลฟ์", v2l: "งานไลฟ์", trend: "งานไลฟ์", claim: "งานไลฟ์",
  equipment: "อื่นๆ", borrow: "อื่นๆ", training: "อื่นๆ",
};
/** ความหมายของป้ายตัวเลขบนเมนู (src/lib/badges.ts) */
const BADGE_TITLE: Record<keyof Badges, string> = {
  home: "slot ที่ยังไม่มีคน (7 วันข้างหน้า)", proof: "slot ที่ยังไม่แนบหลักฐาน (7 วันล่าสุด)", equipment: "คำขอยืมรออนุมัติ",
};
const badgeOf = (badges: Badges, p: Page) => (p in BADGE_TITLE ? badges[p as keyof Badges] ?? 0 : 0);
const SIDE_KEY = "glory_side_collapsed";

/**
 * ป้ายตัวเลขงานค้าง: โหลดตอนเปิด / เปลี่ยนหน้า / กลับมาที่แท็บ / ทุก 5 นาที · โหลดไม่ได้ = ใช้ค่าเดิม (ไม่มีป้าย)
 *   live = ช่วงเวลาคิวไลฟ์ที่ยังไม่จบ (เฉพาะ Owner) ใช้นับป้าย "กำลังไลฟ์" (useLiveCount)
 */
function useBadges(on: boolean, page: Page | null) {
  const [badges, setBadges] = useState<{ badges: Badges; live?: [number, number][] }>({ badges: {} });
  useEffect(() => {
    if (!on) return;
    let alive = true;
    const load = () => api<{ badges: Badges; live?: [number, number][] }>("/api/badges")
      .then((r) => { if (alive && r.ok) setBadges({ badges: r.badges, live: r.live }); })
      .catch(() => {});
    load();
    const timer = setInterval(load, 5 * 60_000);
    const onVisible = () => { if (document.visibilityState === "visible") load(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { alive = false; clearInterval(timer); document.removeEventListener("visibilitychange", onVisible); };
  }, [on, page]);
  return badges;
}

/** ตอนนี้กำลังไลฟ์กี่ช่อง (นับใหม่ทุก 30 วินาทีจากช่วงเวลาคิว ไม่ต้องรอโหลดป้ายรอบถัดไป) */
function useLiveCount(live: [number, number][] | undefined) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const tick = () => { const now = Date.now(); setCount(live ? live.filter(([a, b]) => a <= now && now < b).length : 0); };
    const first = setTimeout(tick, 0);
    const timer = setInterval(tick, 30_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [live]);
  return count;
}

/** หน้าที่เป็นข้อมูล / กราฟ: เปลี่ยนหน้าแล้วเบลอแล้วค่อยชัด (globals.css .page-blur) */
const DATA_PAGES: Page[] = ["home", "me", "stats", "trend", "ceo"];

const ROLE_KEY = PAGE_KEY;
/** หน้าแรกของ Mc / Admin: บทบาทที่ดูอยู่ (บัญชีที่เป็นทั้งสองบทบาท) + พาไปหน้าแรกครั้งแรกหลังมีหน้านี้ (ครั้งเดียวต่อเครื่อง) */
const HOME_ROLE_KEY = "glory_home_role";
const HOME_INTRO_KEY = "glory_home_intro";
const THEME_KEY = "glory_booking_theme";
/** แท็บที่เปิดค้างในหน้า Analytics (คีย์เดียวกับ TAB_KEY ใน LiveStats) */
const STATS_TAB_KEY = "glory_live_stats_tab";

/**
 * หน้าที่บัญชีนี้เปิดได้: บทบาทจริงก่อน แล้วต่อด้วยหน้าที่ Owner เปิดดูได้ตามสิทธิ์ (ดูอย่างเดียว)
 * เช่น Owner ที่ติ๊ก Mc + Admin = [owner, mc (ดู), admin (ดู)]
 */
export function rolesOf(me: Me | null): Role[] {
  if (!me) return [];
  // หน้าเจ้าของ: Owner ที่จัดการหรือดูฝั่ง Mc / Admin ได้ (ติ๊กแค่ Data analytics / หลักฐานไลฟ์ = ไม่เห็นหน้าเจ้าของ)
  const real = (["mc", "admin", "owner"] as const).filter((r) => (r === "owner" ? !!me.owner && (me.owner.see.mc || me.owner.see.admin) : me[r]));
  const view = (["mc", "admin"] as const).filter((r) => !me[r] && me.owner?.see[r]);
  return [...real, ...view];
}

/** Owner เปิดหน้า Mc / Admin โดยไม่ได้เป็น Mc / Admin เอง = ดูอย่างเดียว จองไม่ได้ */
export const isPreview = (me: Me | null, role: Role | null) => !!me && (role === "mc" || role === "admin") && !me[role];

export function displayName(me: Me, role: Role) {
  if (role === "owner" || isPreview(me, role)) return me.owner!.name;
  return role === "admin" ? me.admin!.name : `Mc ${me.mc!.name}`;
}

/** ชื่อบนหัวเว็บของหน้าเอกสารของฉัน */
const docsName = (me: Me) => { const d = me.docs?.[0]; return !d ? "" : d.role === "mc" ? `Mc ${d.name}` : d.name; };

export function App({ me }: { me: Me | null }) {
  return (
    <AppProviders>
      <Shell me={me} />
    </AppProviders>
  );
}

function Shell({ me }: { me: Me | null }) {
  const router = useRouter();
  const toast = useToast();
  // Owner ที่เปิดหน้าเจ้าของได้: Plan Slot Live และหน้าจองแบบดูอย่างเดียว ย้ายไปอยู่ในหน้าเจ้าของ > ตาราง slot
  const ownerPage = !!me?.owner && (me.owner.see.mc || me.owner.see.admin);
  // Cost / ROI: Owner ที่เห็นตัวเลขเงินอย่างน้อยหนึ่งส่วน (จัดการ Mc / Admin / แพลนได้ · ดูอย่างเดียวไม่เห็นเงิน)
  const costAccess = !!me?.owner && (me.owner.mc || me.owner.admin || me.owner.plan);
  const trend = trendAccess(me);
  const claim = claimAccess(me);
  const roles = rolesOf(me).filter((r) => !(ownerPage && isPreview(me, r)));
  const pages: Page[] = [
    // หน้าแรก (งานค้าง): Owner ที่จัดการ Mc หรือ Admin · หน้าแรกของตัวเอง: Mc / Admin (เป็น Owner ด้วย = เมนู "งานของฉัน")
    ...(ownerPage ? ["home" as const] : []),
    ...(me?.mc || me?.admin ? ["me" as const] : []),
    ...roles,
    ...(me && (me.admin || me.owner?.see.mc || me.owner?.see.proofs) ? ["proof" as const] : []),
    // Analytics = สถิติไลฟ์ (Owner ที่ติ๊ก Data analytics) + แท็บ Cost / ROI (Owner ที่เห็นตัวเลขเงินอย่างน้อยหนึ่งส่วน) — มีอย่างใดอย่างหนึ่งก็เข้าได้
    ...(me?.owner?.see.analytics || costAccess ? ["stats" as const] : []),
    // เจาะไลฟ์: Admin ทุกคน (มีหน้า Analytics อยู่แล้ว = ดูที่แท็บเจาะไลฟ์ในหน้านั้น)
    ...(trend.view && !me?.owner?.see.analytics && !costAccess ? ["trend" as const] : []),
    // ค่ารถ: Admin ประจำส่งบิลเอง (เป็น Owner ที่ทำใบเบิกได้ด้วย = ใช้ที่หน้าเจ้าของ > ใบเบิก)
    ...(claim.mine !== null && !claim.manage ? ["claim" as const] : []),
    // CEO Live: บัญชี Marketing (Owner ที่เข้าสถิติไลฟ์ได้ ดูที่แท็บ CEO Live ในหน้านั้นแทน)
    ...(me?.marketing && !me.owner?.see.analytics ? ["ceo" as const] : []),
    // Plan Slot Live: Owner ที่มีสิทธิ์นี้แต่ไม่มีหน้าเจ้าของ (คนอื่นใช้ที่หน้าเจ้าของ > ตาราง slot)
    ...(me?.owner?.see.plan && !ownerPage ? ["plan" as const] : []),
    // อุปกรณ์โปรดักชั่น: Owner ที่จัดการ Mc หรือ Admin ได้ + Admin ที่ติ๊กในหน้าพนักงาน
    ...(me?.equipment ? ["equipment" as const] : []),
    // ขอยืมอุปกรณ์: บัญชีทีมอื่นในบริษัท + Marketing (ทีมเราจัดการคำขอที่หน้าอุปกรณ์ > คำขอยืม)
    ...(me?.borrower ? ["borrow" as const] : []),
    // เกณฑ์ทำงาน (ดูอย่างเดียว): ทีมอื่นที่ติ๊กในหน้าพนักงาน เช่น HR (Owner ดูที่การ์ดในหน้าแรก)
    ...(me?.workRules ? ["work" as const] : []),
    // เอกสารของฉัน: Mc / Admin ที่ตั้งทีมไลฟ์เป็น "ไม่มีคิวไลฟ์" (สลิป + ใบ 50 ทวิ อย่างเดียว)
    ...(me?.docs?.length ? ["docs" as const] : []),
    // เฟรมไลฟ์ + บรีฟการแต่งตัว + Look: Mc / Admin (ดู) · คนที่แก้บรีฟได้ · Owner ฝั่ง Mc (ผู้ใช้ขอ 2026-12-14 ย้ายออกจากเทรนนิ่ง)
    ...(me && (me.mc || me.admin || me.briefs || me.owner?.see.mc) ? ["frames" as const] : []),
    // Video to Live: Admin ที่ติ๊กสิทธิ์อัปวิดีโอ + Owner ที่จัดการ Mc หรือ Admin ได้ (เพิ่มแคมเปญ)
    ...(v2lAccess(me).view ? ["v2l" as const] : []),
    // เทรนนิ่ง (วิดีโอ product training + สไลด์บรีฟ): ทุกคนในทีมไลฟ์ (ไม่รวมบัญชีทีมอื่น)
    ...(me && (me.mc || me.admin || me.owner || me.marketing) ? ["training" as const] : []),
  ].sort((a, b) => PAGE_ORDER.indexOf(a) - PAGE_ORDER.indexOf(b));
  // หน้าที่ใช้ล่าสุด (จำไว้ในเครื่อง) ไม่เคยใช้ = บทบาทแรก · หน้า Cost เดิม = แท็บ Cost ในหน้า Analytics
  const storedPage = useLocal(ROLE_KEY);
  const savedPage = (storedPage === "cost" ? "stats" : storedPage) as Page | null;
  // Mc (ที่ไม่ได้เป็นเจ้าของด้วย): เปิดเว็บมาเจอเฟรมไลฟ์/แต่งตัวก่อน (src/lib/landing.ts) · Admin / Owner = หน้าที่ใช้ล่าสุดตามเดิม
  const framesFirst = !!me?.mc && !pages.includes("home");
  const page: Page | null = savedPage && pages.includes(savedPage) ? savedPage : framesFirst ? "frames" : pages[0] ?? null;
  const myEmail = me?.email ?? "";
  // layout effect = เปลี่ยนก่อนวาดจอ ไม่เห็นหน้าที่ใช้ล่าสุดแวบขึ้นมาก่อน
  useLayoutEffect(() => {
    if (framesFirst && landOnFrames(myEmail, todayKey(), location.search)) writeLocal(ROLE_KEY, "frames");
  }, [framesFirst, myEmail]);
  useEffect(() => {
    if (storedPage !== "cost") return;
    writeLocal(STATS_TAB_KEY, "cost");
    writeLocal(ROLE_KEY, "stats");
  }, [storedPage]);
  // หน้าเดิมที่ย้ายไปอยู่ในหน้าเจ้าของแล้ว (Plan Slot Live / ดูหน้าจองของ Mc, Admin) -> เปิดแท็บนั้นให้
  const pageKey = pages.join(",");
  useEffect(() => {
    if (!savedPage || pageKey.split(",").includes(savedPage) || !pageKey.split(",").includes("owner")) return;
    if (savedPage !== "plan" && savedPage !== "mc" && savedPage !== "admin") return;
    writeLocal(OWNER_TAB_KEY, "slots");
    writeLocal(SLOT_VIEW_KEY, savedPage === "plan" ? "plan" : "view");
    writeLocal(ROLE_KEY, "owner");
  }, [savedPage, pageKey]);
  const ownerTab = useLocal(OWNER_TAB_KEY), slotView = useLocal(SLOT_VIEW_KEY);
  // แพลนทั้งเดือนเป็นตารางกว้าง ใช้หน้าจอกว้างกว่า · Analytics (สถิติไลฟ์) ใช้ความกว้างเต็มเหมือนกัน กราฟ / ตัวเลขไม่ต้องอัดในคอลัมน์ 760px
  const wide = page === "plan" || page === "stats" || page === "trend" || (page === "owner" && ownerTab === "slots" && slotView === "plan");
  const role: Role | null = page === "mc" || page === "admin" || page === "owner" ? page : null;
  const preview = isPreview(me, role);
  // หน้าจองตามทีมไลฟ์: Mc ทีม TikTok / Shopee / TikTok + Shopee (สลับได้ จำหน้าล่าสุดไว้ในเครื่อง) · Owner ที่เปิดดูเห็นทั้งสองหน้า
  //   ไม่มีหน้าจองเลย (Admin ทีม Shopee อย่างเดียว — คิว Shopee ไม่มีแถว Admin) = ใช้ได้แค่ตารางของฉัน
  const boards = boardsOf(me, role);
  const savedBoard = useLocal(BOARD_KEY);
  const board: Board | null = boards.find((b) => b === savedBoard) ?? boards[0] ?? null;
  const noBoard = (role === "mc" || role === "admin") && !board;
  // หน้าแรกของ Mc / Admin: บทบาทที่ดูอยู่ (บัญชีที่เป็นทั้งสองบทบาท = สลับได้ จำไว้ในเครื่อง)
  const homeRoles = (["mc", "admin"] as const).filter((r) => !!me?.[r]);
  const savedHomeRole = useLocal(HOME_ROLE_KEY);
  const homeRole = homeRoles.find((r) => r === savedHomeRole) ?? homeRoles[0] ?? null;
  // ตารางของฉัน / เอกสารทำเบิก / กฎ ใช้บทบาทของหน้าที่เปิดอยู่ (หน้าแรกของตัวเอง = บทบาทที่ดูอยู่)
  const mineRole: "mc" | "admin" | null = (role === "mc" || role === "admin") && !preview ? role : page === "me" ? homeRole : null;
  // จอง / รับคิวผ่านเว็บได้: มีหน้าจอง และ (Mc หรือ Admin เสริม — Admin ประจำคิวจัดโดยทีมงาน)
  const homeCanBook = !!homeRole && boardsOf(me, homeRole).length > 0 && (homeRole === "mc" || !!me?.admin?.isExtra);
  useEffect(() => {
    // ครั้งแรกหลังมีหน้าแรกของ Admin: พาไปหน้าแรกหนึ่งครั้ง (ต่อจากนั้นเปิดหน้าที่ใช้ล่าสุดตามเดิม)
    // เป็น Owner ด้วย (มีหน้าแรกของเจ้าของ) = เปิดหน้าเดิมตามปกติ · Mc = เปิดที่เฟรมไลฟ์/แต่งตัว (framesFirst)
    if (framesFirst || !pageKey.split(",").includes("me") || pageKey.split(",").includes("home")) return;
    try {
      if (localStorage.getItem(HOME_INTRO_KEY)) return;
      localStorage.setItem(HOME_INTRO_KEY, "1");
    } catch {
      return;
    }
    writeLocal(ROLE_KEY, "me");
  }, [pageKey, framesFirst]);
  const [myOpen, setMyOpen] = useState(false);
  const [docsOpen, setDocsOpen] = useState(false);
  const [rulesManual, setRulesManual] = useState(false);
  const dark = useIsDark();

  // กฎการทำงาน: เด้งวันละครั้งต่อบทบาท (ไม่มีหน้าจอง TikTok = ไม่เด้ง — เป็นกฎของคิวไลฟ์ TikTok · ยังเปิดเองได้จากตารางของฉัน)
  const rulesKey = me && role ? `glory_rules_seen_${me.email}_${role}` : "";
  const rulesSeen = useLocal(rulesKey);
  const hydrated = useIsHydrated();
  const rulesAuto = hydrated && !!rulesKey && role !== "owner" && !preview && boards.includes("tiktok") && rulesSeen !== todayKey();
  const rulesOpen = rulesManual || rulesAuto;
  function closeRules() {
    setRulesManual(false);
    if (rulesKey) writeLocal(rulesKey, todayKey());
  }

  useEffect(() => {
    if (new URLSearchParams(location.search).has("authError")) toast("เข้าสู่ระบบไม่สำเร็จ กรุณาลองใหม่", "error");
  }, [toast]);

  // กดแจ้งเตือนเด้ง (public/sw.js) เปิด /?go=<หน้า> → ไปหน้านั้น แล้วล้างพารามิเตอร์ออกจากลิงก์
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const go = params.get("go");
    if (!go) return;
    if (pageKey.split(",").includes(go)) writeLocal(ROLE_KEY, go);
    else if (go === "trend" && pageKey.split(",").includes("stats")) { writeLocal(STATS_TAB_KEY, "trend"); writeLocal(ROLE_KEY, "stats"); }
    params.delete("go");
    history.replaceState(null, "", location.pathname + (params.size ? `?${params}` : "") + location.hash);
  }, [pageKey]);

  const modeOf = (p: Page) => (p === "claim" && claim.buy ? CLAIM_BUY : MODES[p]);
  const mode = page ? modeOf(page) : null;
  useEffect(() => {
    document.title = mode ? `${mode.title} | GLORY VITAL` : "GLORY VITAL Live";
  }, [mode]);

  function setRole(next: Page) {
    writeLocal(ROLE_KEY, next);
    toast(`ไปที่ ${next === "me" ? mineTitle : modeOf(next).label} แล้ว`);
  }

  // จากหน้าแรก: ไปหน้าที่เกี่ยวข้อง (หน้าเจ้าของ เปิดแท็บที่ต้องการ)
  const goTo: Go = (next, ownerTab) => {
    if (ownerTab) writeLocal(OWNER_TAB_KEY, ownerTab);
    writeLocal(ROLE_KEY, next);
    window.scrollTo({ top: 0 });
  };
  // ส่งบิลค่ารถ (Admin ประจำ): หน้าแยก หรือแท็บใบเบิกในหน้าเจ้าของถ้าเป็น Owner ด้วย
  const openClaim = claim.mine === null ? undefined : () => {
    if (claim.manage) writeLocal(OWNER_TAB_KEY, "claims");
    writeLocal(ROLE_KEY, claim.manage ? "owner" : "claim");
    window.scrollTo({ top: 0 });
  };
  // หน้าเจาะไลฟ์ (อัปโหลดไฟล์ = GMV ของ Mc ขึ้นเอง): Admin = หน้าแยก · คนที่มีหน้า Analytics = แท็บในหน้านั้น · ไม่มีสิทธิ์ = ไม่มีปุ่ม
  const openTrend = !trend.view ? undefined : () => {
    const own = pages.includes("trend");
    if (!own) writeLocal(STATS_TAB_KEY, "trend");
    writeLocal(ROLE_KEY, own ? "trend" : "stats");
    window.scrollTo({ top: 0 });
  };

  /**
   * สลับธีม: ธีมใหม่ขยายเป็นวงกลมจากปุ่ม (ผู้ใช้ขอ 2026-11-23 ตามโค้ดในคลิป · View Transitions)
   *   เบราว์เซอร์ที่ไม่รองรับ / ตั้งลดการเคลื่อนไหว = สลับทันทีแบบเดิม
   */
  function toggleTheme(e: ReactMouseEvent<HTMLElement>) {
    const next = !dark;
    const apply = () => {
      document.documentElement.classList.toggle("dark", next);
      writeLocal(THEME_KEY, next ? "dark" : "light");
    };
    const start = (document as Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void> } }).startViewTransition?.bind(document);
    if (!start || matchMedia("(prefers-reduced-motion: reduce)").matches) return apply();
    const r = e.currentTarget.getBoundingClientRect();
    const x = r.left + r.width / 2, y = r.top + r.height / 2;
    const end = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    start(apply).ready.then(() => {
      document.documentElement.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${end}px at ${x}px ${y}px)`] },
        { duration: 560, easing: "cubic-bezier(0.22, 1, 0.36, 1)", pseudoElement: "::view-transition-new(root)" },
      );
    }).catch(() => {});
  }

  async function signIn() {
    // ไลบรารี Supabase โหลดตอนกดเท่านั้น (ไม่ต้องโหลดทุกครั้งที่เปิดเว็บ)
    const { createClient } = await import("@/lib/supabase/client");
    await createClient().auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${location.origin}/auth/callback`, queryParams: { prompt: "select_account" } },
    });
  }

  async function signOut() {
    const { createClient } = await import("@/lib/supabase/client");
    // local = ออกเฉพาะเครื่องนี้ (ค่าเริ่มต้นของ Supabase คือ global = เด้งออกทุกเครื่องของบัญชีนี้ เช่น มือถือ + คอม)
    await createClient().auth.signOut({ scope: "local" });
    toast("ออกจากระบบแล้ว");
    router.refresh();
  }

  // ลงทะเบียนแล้ว = มีหน้าที่เปิดได้อย่างน้อยหนึ่งหน้า (รวม Owner ที่ติ๊กแค่ Data analytics / หลักฐานไลฟ์ ซึ่งไม่มีหน้าเจ้าของ)
  const registered = pages.length > 0;
  // บัญชีดูเอกสารอย่างเดียว: ไม่มีปุ่มสถานที่ทำงาน
  const docsAccount = pages.length === 1 && pages[0] === "docs";
  const name = me && role ? displayName(me, role)
    : me && page === "me" && homeRole ? displayName(me, homeRole)
    : me && (page === "proof" || page === "trend" || page === "claim" || page === "v2l") ? me.owner?.name || me.admin?.name || ""
      : me && (page === "home" || page === "stats" || page === "plan") ? me.owner?.name || ""
        : me && page === "ceo" ? me.marketing?.name || ""
          : me && page === "equipment" ? me.owner?.name || me.admin?.name || ""
            : me && (page === "training" || page === "frames") ? me.owner?.name || (me.mc ? `Mc ${me.mc.name}` : "") || me.admin?.name || me.marketing?.name || ""
              : me && page === "docs" ? docsName(me) : me && (page === "borrow" || page === "work") ? me.borrower?.name || me.owner?.name || "" : "";

  // เมนูหน้า: จอกว้าง = แถบปุ่มใต้หัวเว็บ / มือถือ = แถบล่าง (หน้าจองคิวมีแถบจองอยู่ล่างแล้ว จึงใช้แถบบนแทน)
  const showNav = pages.length > 1 && !!page;
  const bottomNav = showNav && role !== "mc" && role !== "admin";
  // หน้าแรกของ Mc / Admin ที่เป็น Owner ด้วย (มีหน้าแรกของเจ้าของอยู่แล้ว) = "งานของฉัน"
  const mineTitle = pages.includes("home") ? "งานของฉัน" : MODES.me.title;
  const navLabel = (p: Page) => p === "me" ? mineTitle : p === "claim" ? modeOf(p).label : `${PAGE_SHORT[p]}${(p === "mc" || p === "admin") && isPreview(me, p) ? " (ดู)" : ""}`;

  // ป้ายตัวเลขงานค้างบนเมนู + เมนูด้านซ้ายบนจอคอม (ตั้งแต่ 1024px · ย่อได้ จำไว้ในเครื่อง)
  const { badges, live } = useBadges(registered && showNav, page);
  const liveCount = useLiveCount(live);
  // กดป้าย: อยู่หน้าแรก = เลื่อนไปที่ "ไลฟ์วันนี้" · หน้าอื่น = ไปหน้าแรก (ไม่มีหน้าแรก = กดไม่ได้)
  const openLive = pages.includes("home") ? () => {
    if (page === "home") document.getElementById("home-live")?.scrollIntoView({ behavior: "smooth", block: "start" });
    else { writeLocal(ROLE_KEY, "home"); window.scrollTo({ top: 0 }); }
  } : undefined;
  const sideCollapsed = useLocal(SIDE_KEY) === "1";
  const sideW = showNav ? (sideCollapsed ? SIDE_W.closed : SIDE_W.open) : 0;

  // หน้าหลักฐานไลฟ์ไม่มีบทบาท (role = null) จึงเปิดตารางของฉันไม่ได้ · หน้าแรกของตัวเอง = บทบาทที่ดูอยู่
  const canOpenMine = registered && !!mineRole;
  // คำอธิบายใต้ชื่อหน้า (ใช้เป็นกล่องคำแนะนำกลางจอด้วย ถ้าหน้านั้นไม่มีจุดให้ชี้)
  const hint = noBoard
    ? "ทีม Shopee — คิว Shopee มีแต่ Mc จึงไม่มี slot ให้รับคิวในหน้านี้"
    : page === "frames" && me?.briefs ? `${MODES.frames.hint} · คุณแก้บรีฟการแต่งตัว / Look ได้ในหน้านี้ (เฟรมแก้ที่แท็บ "Frame live" ในชีต)`
      : mode?.hint ?? "เข้าสู่ระบบด้วยอีเมลที่ลงทะเบียนไว้ ระบบจะพาไปหน้าของ Mc หรือ Admin ให้อัตโนมัติ";
  // ป๊อปอัปแนะนำการใช้เว็บ (ผู้ใช้ขอ 2026-12-14): หน้าที่เปิด + แท็บเจาะไลฟ์ในหน้า Analytics (มีคำแนะนำของตัวเอง)
  const statsTab = useLocal(STATS_TAB_KEY);
  const tourIds: TourId[] = me && registered && page
    ? [page, ...(page === "stats" && trend.view && statsTab === "trend" ? ["trend"] : [])].filter(isTourId) : [];
  const [tourReplay, setTourReplay] = useState(0);
  return (
    // --side-w = ความกว้างเมนูด้านซ้าย: เนื้อหาเว้นที่ให้ + แถบล่างที่ fixed (globals.css .app-bar) ไม่ไปทับเมนู
    <div
      className={cn(showNav && "transition-[padding] duration-300 ease-out motion-reduce:transition-none lg:pl-(--side-w)")}
      style={{ "--side-w": `${sideW}px` } as CSSProperties}
    >
    {showNav ? (
      <SideNav
        items={pages.map((p) => ({ id: p, label: navLabel(p), icon: PAGE_ICON[p], group: PAGE_GROUP[p], badge: badgeOf(badges, p), badgeTitle: BADGE_TITLE[p as keyof Badges] }))}
        active={page} onPick={(id) => setRole(id as Page)}
        collapsed={sideCollapsed} onToggle={() => writeLocal(SIDE_KEY, sideCollapsed ? "0" : "1")}
      />
    ) : null}
    <div className={cn("mx-auto px-4", wide ? "max-w-[1200px]" : "max-w-[760px]", bottomNav && "pb-20 sm:pb-0")}>
      {/* มือถือ: ปุ่มหัวเว็บเล็กลง (36px) + ช่องไฟแคบลง ให้โลโก้กับปุ่มอยู่แถวเดียวกันได้ถึงจอ 360px */}
      <header className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 pt-[calc(14px+env(safe-area-inset-top))] pb-2 sm:gap-x-3">
        {/* จอคอมที่มีเมนูด้านซ้าย: โลโก้อยู่บนเมนูแล้ว (เว้นที่ไว้ ปุ่มด้านขวาไม่ขยับ) */}
        <div className={cn("flex min-w-0 items-center gap-2 whitespace-nowrap", showNav && "lg:invisible")}>
          <BrandLogo />
          <span className="hidden text-[13px] font-medium text-muted-foreground sm:inline">{mode?.sub ?? "Live booking"}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          {/* กำลังไลฟ์ตามตารางคิว (Owner) · มือถือแสดงแค่จุด + ตัวเลข */}
          {liveCount ? (
            <>
              <LivePill n={liveCount} onClick={openLive} className="max-sm:hidden" />
              <LivePill n={liveCount} onClick={openLive} compact className="sm:hidden" />
            </>
          ) : null}
          {registered ? (
            <span data-tour="bell" className="inline-flex rounded-full">
              <NotificationBell onGo={(p) => {
                if (p === "guide") router.push("/guide"); // วิธีแชร์ปฏิทิน
                else if (p === "trend") openTrend?.();
                else if (pages.includes(p as Page)) { writeLocal(ROLE_KEY, p); window.scrollTo({ top: 0 }); }
              }} />
            </span>
          ) : null}
          {/* โลเคชั่นที่ทำงาน: เฉพาะคนที่มีบัญชี (ตั้งลิงก์ไว้แล้วถึงแสดง) */}
          {registered && !docsAccount ? <WorkLocationButton /> : null}
          <IconButton data-tour="theme" label={dark ? "เปลี่ยนเป็นธีมสว่าง" : "เปลี่ยนเป็นธีมมืด"} onClick={toggleTheme} className="bg-card shadow-card max-sm:size-9">
            {dark ? <SunIcon /> : <MoonIcon />}
          </IconButton>
          {me ? (
            <div data-tour={canOpenMine ? "profile-mine" : "profile"} className="flex shrink-0 items-center gap-1 rounded-full border bg-card p-1 shadow-card">
              <Button
                variant="ghost"
                disabled={!canOpenMine}
                onClick={() => setMyOpen(true)}
                title={canOpenMine ? "ดูตารางของฉัน" : ""}
                aria-label={canOpenMine ? "ดูตารางของฉัน" : name}
                className="h-auto min-w-0 gap-2 rounded-full p-0.5 text-left disabled:opacity-100 sm:pr-2"
              >
                <Avatar aria-hidden>
                  <AvatarFallback className="bg-primary font-bold text-primary-foreground">
                    {((name || me.email).match(/[ก-ฮA-Za-z0-9]/) ?? ["?"])[0]}
                  </AvatarFallback>
                </Avatar>
                <span className="hidden min-w-0 flex-col leading-tight sm:flex">
                  <span className="truncate text-sm font-semibold">{name || "ยังไม่ได้ลงทะเบียน"}</span>
                  <span className="truncate text-xs font-normal text-muted-foreground">{me.email}</span>
                </span>
              </Button>
              <Button variant="ghost" size="icon" onClick={signOut} aria-label="ออกจากระบบ" title="ออกจากระบบ" className="rounded-full text-muted-foreground max-sm:size-8">
                <LogOutIcon />
              </Button>
            </div>
          ) : null}
        </div>
      </header>

      {showNav ? (
        // จอคอม (ตั้งแต่ 1024px) ใช้เมนูด้านซ้ายแทน
        <nav aria-label="เมนูหน้า" data-tour="nav-top" className={cn("no-scrollbar -mx-1 mt-1 overflow-x-auto px-1 lg:hidden", bottomNav && "max-sm:hidden")}>
          <TopNav page={page} pages={pages} onPick={setRole} label={navLabel} badges={badges} />
        </nav>
      ) : null}
      {bottomNav ? (
        <nav data-bottom-nav data-tour="nav-bottom" aria-label="เมนูหน้า" className="fixed inset-x-0 bottom-0 z-40 border-t bg-card/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden">
          <div className="relative mx-auto flex max-w-[760px]">
            {/* เส้นชมพูด้านบนเลื่อนตามหน้าที่เลือก */}
            {page && pages.includes(page) ? (
              <span
                aria-hidden className="absolute top-0 left-0 h-0.5 rounded-full bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
                style={{ width: `${100 / pages.length}%`, transform: `translateX(${pages.indexOf(page) * 100}%)` }}
              />
            ) : null}
            {pages.map((p) => {
              const Icon = PAGE_ICON[p];
              const on = p === page;
              return (
                <button
                  key={p} type="button" onClick={() => setRole(p)} aria-current={on ? "page" : undefined}
                  className={cn("press flex min-w-0 flex-1 cursor-pointer flex-col items-center gap-0.5 py-1.5 text-[11px] font-semibold [&_svg]:size-5", on ? "text-primary" : "text-muted-foreground")}
                >
                  {/* หน้าที่เลือก: พื้นชมพูอ่อนรอบไอคอน · ป้ายตัวเลขงานค้างมุมขวาบนของไอคอน */}
                  <span className={cn("relative rounded-full py-0.5 transition-colors duration-300", pages.length >= 8 ? "px-2.5" : "px-3.5", on && "bg-tint")}>
                    <Icon />
                    {badgeOf(badges, p) ? <CountBadge n={badgeOf(badges, p)} className="absolute -top-1 right-0.5 h-4 min-w-4 text-[10px]" /> : null}
                  </span>
                  {/* ชื่อที่มี "/" (เฟรมไลฟ์/แต่งตัว) = 2 บรรทัด ไม่ถูกตัดท้าย · ระยะติดลบ = แถบสูงเท่าเดิม (globals.css .app-bar อ้าง 55px) */}
                  {navLabel(p).includes("/") || p === "v2l" ? (
                    <span className="-my-[3.75px] w-max text-center text-[10px] leading-[12px] whitespace-nowrap">
                      {(p === "v2l" ? ["Video", "to Live"] : navLabel(p).split(/(?<=\/)/)).map((line) => <span key={line} className="block">{line}</span>)}
                    </span>
                  ) : <span className="max-w-full truncate px-0.5">{navLabel(p)}</span>}
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      <section className="pt-4 pb-3">
        <div className="flex items-start gap-2">
          <h1 className="min-w-0 flex-1 text-2xl font-bold sm:text-[28px]">{page === "me" ? mineTitle : mode?.title ?? "ตารางไลฟ์ GLORY VITAL"}</h1>
          {/* เปิดคำแนะนำของหน้านี้อีกครั้ง (ขึ้นได้แม้เคยกดข้าม) */}
          {tourIds.length ? (
            <Button data-tour="help" variant="outline" size="sm" className="mt-0.5 shrink-0 rounded-full bg-card text-muted-foreground sm:mt-1.5" onClick={() => setTourReplay((n) => n + 1)}>
              <CircleHelpIcon />วิธีใช้
            </Button>
          ) : null}
        </div>
        {/* หน้าจอง (Mc / Admin) บนมือถือ: ซ่อนคำอธิบายวิธีใช้ ให้ slot ขึ้นมาในจอแรก (กฎดูได้ที่ "กฎการทำงาน") */}
        <p className={cn("mt-1 text-sm text-muted-foreground", (role === "mc" || role === "admin") && !noBoard && "max-sm:hidden")}>
          {hint}
        </p>
      </section>

      {!me ? (
        <Card className="my-3 shadow-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-sm">
              <strong className="block text-base">เข้าสู่ระบบ</strong>
              <span className="text-muted-foreground">ใช้อีเมลที่ลงทะเบียนไว้กับทีมงาน</span>
            </div>
            <Button size="lg" className="rounded-full px-4" onClick={signIn}>เข้าสู่ระบบด้วย Google</Button>
          </CardContent>
        </Card>
      ) : !registered ? (
        <Notice variant="warning" icon title={`อีเมล ${me.email} ยังไม่ได้ลงทะเบียน`}>
          กรุณาติดต่อแอดมินให้เพิ่มอีเมลนี้ในระบบ หรือออกจากระบบแล้วเข้าด้วยอีเมลอื่น
        </Notice>
      ) : null}

      {mode?.rule ? <Notice>{mode.rule}</Notice> : null}

      {/* เอกสารทำเบิก: ป้ายเตือนถ้ายังไม่ส่ง + หน้าต่างส่ง / แก้ (เปิดจาก "ตารางของฉัน" ได้ด้วย) · อยู่นอกกล่องเปลี่ยนหน้า สลับ Mc ↔ Admin ไม่ต้องโหลดใหม่ */}
      {me && mineRole ? <PayDocs open={docsOpen} onOpenChange={setDocsOpen} /> : null}
      {/* เปลี่ยนหน้า = เนื้อหาจางเข้า (globals.css .page-in) */}
      <div key={page ?? "none"} className={cn("page-in", page && DATA_PAGES.includes(page) && "page-blur")}>
      {me?.owner && role === "owner" ? <OwnerTabs me={me} /> : null}
      {me && noBoard ? <NoBoard onOpenMine={() => setMyOpen(true)} /> : null}
      {me && (role === "mc" || role === "admin") && board ? (
        <>
          {boards.length > 1 ? <BoardSwitch value={board} onChange={(b) => writeLocal(BOARD_KEY, b)} /> : null}
          <SlotBoard key={`${role}-${board}`} me={me} role={role} board={board} preview={preview} />
        </>
      ) : null}
      {me && registered && page === "home" ? <HomeView go={goTo} onTrend={openTrend} /> : null}
      {me && registered && page === "me" && homeRole ? (
        <StaffHome
          role={homeRole} roles={homeRoles} onRole={(r) => writeLocal(HOME_ROLE_KEY, r)}
          onOpenMine={() => setMyOpen(true)} onOpenRules={() => setRulesManual(true)}
          onGo={(p) => { writeLocal(ROLE_KEY, p); window.scrollTo({ top: 0 }); }}
          canBook={homeCanBook} proofCount={badges.proof ?? 0} onClaim={homeRole === "admin" ? openClaim : undefined} claimBuy={claim.buy}
        />
      ) : null}
      {me && registered && page === "proof" ? <ProofPage onTrend={openTrend} /> : null}
      {me && registered && page === "stats" ? <LiveStats readOnly={!me.owner?.analytics} analytics={!!me.owner?.see.analytics} cost={costAccess} only={me.owner?.analyticsPlatform ?? null} trend={trend} /> : null}
      {me && registered && page === "trend" ? <div className="pb-10"><LiveTrend access={trend} /></div> : null}
      {me && registered && page === "claim" ? <ClaimPage /> : null}
      {me && registered && page === "plan" ? <PlanSlots readOnly={!me.owner?.plan} release={{ mc: !!me.owner?.mc, admin: !!me.owner?.admin }} only={me.owner?.platform ?? null} /> : null}
      {me && registered && page === "ceo" ? <CeoLive /> : null}
      {me && registered && page === "equipment" ? <EquipmentPage /> : null}
      {me && registered && page === "training" ? <TrainingPage /> : null}
      {me && registered && page === "frames" ? <FramesPage /> : null}
      {me && registered && page === "v2l" ? <V2LPage /> : null}
      {me && registered && page === "borrow" ? <BorrowPage /> : null}
      {me && registered && page === "work" ? <WorkRulesPage /> : null}
      {me && registered && page === "docs" ? <MyDocsPage /> : null}
      {!me || !registered ? (
        <StateBox title="เข้าสู่ระบบเพื่อดูตาราง">Mc จะเห็น slot ที่เปิดให้จอง ส่วน Admin จะเห็น slot ที่รอ Admin</StateBox>
      ) : null}
      </div>

      {me && mineRole ? (
        <>
          <MySchedule
            open={myOpen}
            onClose={() => setMyOpen(false)}
            role={mineRole}
            who={displayName(me, mineRole)}
            onOpenRules={() => setRulesManual(true)}
            onOpenPayDocs={() => { setMyOpen(false); setDocsOpen(true); }}
            canBook={page === "me" ? homeCanBook : !noBoard}
            tourEmail={me.email}
          />
          <RulesDialog open={rulesOpen} onClose={closeRules} role={mineRole} who={displayName(me, mineRole)} />
        </>
      ) : null}
      <ToTop raised={bottomNav} />
      {me && tourIds.length ? (
        <PageTour
          email={me.email} ids={tourIds} replay={tourReplay} mine={canOpenMine}
          // หน้าแรก / งานของฉัน (บัญชีที่ไม่มีสองหน้านี้ = หน้าแรกในเมนู)
          first={page === "home" || page === "me" || (page === pages[0] && !pages.includes("me"))}
          // แชร์ปฏิทินให้ระบบ: Mc / Admin เสริม (Admin ประจำไม่ต้อง)
          calendar={me.mc ? "mc" : me.admin?.isExtra ? "admin" : null}
          fallback={{ title: page === "me" ? mineTitle : mode?.title ?? "GLORY VITAL Live", body: hint }}
        />
      ) : null}
    </div>
    </div>
  );
}

/**
 * แถบเมนูบน: พื้นชมพูอ่อนเลื่อนตามหน้าที่เลือก (แบบคลิปตัวอย่าง 2026-11-12)
 *   วัดตำแหน่งปุ่มที่เลือกด้วย ResizeObserver (เรียกครั้งแรกทันทีที่เริ่มดู + ทุกครั้งที่แถบเปลี่ยนขนาด เช่น ฟอนต์โหลดเสร็จ)
 *   ยังวัดไม่ได้ = ปุ่มที่เลือกมีพื้นของตัวเองแบบเดิม
 */
function TopNav({ page, pages, onPick, label, badges }: {
  page: Page | null; pages: Page[]; onPick: (p: Page) => void; label: (p: Page) => string; badges: Badges;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pill, setPill] = useState<{ left: number; width: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const on = el.querySelector<HTMLElement>('[aria-current="page"]');
      setPill(on ? { left: on.offsetLeft, width: on.offsetWidth } : null);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [page, pages.length]);
  return (
    <div ref={box} className="relative flex w-max gap-1 rounded-full border bg-card p-1 shadow-card">
      {pill ? (
        <span
          aria-hidden className="absolute inset-y-1 rounded-full bg-tint transition-[left,width] duration-300 ease-out motion-reduce:transition-none"
          style={{ left: pill.left, width: pill.width }}
        />
      ) : null}
      {pages.map((p) => {
        const Icon = PAGE_ICON[p];
        const on = p === page;
        return (
          <button
            key={p} type="button" onClick={() => onPick(p)} aria-current={on ? "page" : undefined}
            className={cn(
              // มือถือ: ช่องไฟแคบลง (Mc + Admin + หลักฐานไลฟ์ + เทรนนิ่ง พอดีจอ 375px ไม่ต้องเลื่อน)
              "press relative flex cursor-pointer items-center gap-1 rounded-full px-2 py-1.5 text-[13px] font-semibold whitespace-nowrap transition-colors duration-300 sm:gap-1.5 sm:px-3 [&_svg]:size-4",
              // หน้าที่เปิดอยู่: พื้นชมพูอ่อน (แถบที่เลื่อนได้) + ตัวหนังสือชมพูเข้ม (ชมพูเต็มเก็บไว้ให้ปุ่มหลัก)
              on ? cn("text-tint-foreground", !pill && "bg-tint") : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon />{label(p)}
            {badgeOf(badges, p) ? <CountBadge n={badgeOf(badges, p)} className="ml-0.5" /> : null}
          </button>
        );
      })}
    </div>
  );
}

const OWNER_TAB_KEY = "glory_owner_tab";

/** หน้าเจ้าของ: สรุปรายเดือน | ใบเบิก | ผลงาน Mc | ตาราง slot | พนักงาน | กฎ (จำแท็บล่าสุดไว้ในเครื่อง) — เห็นเฉพาะฝั่งที่มีสิทธิ์ */
function OwnerTabs({ me }: { me: Me }) {
  const o = me.owner!;
  // scope = ฝั่งที่เปิดดูได้ / edit = ฝั่งที่จัดการได้ (ดูได้อย่างเดียว = ไม่มีปุ่มแก้ และไม่เห็นค่าจ้าง)
  const scope: OwnerScope = { mc: o.see.mc, admin: o.see.admin };
  const edit: OwnerScope = { mc: o.mc, admin: o.admin };
  const canGrantPlan = o.plan;
  const claims = claimAccess(me).manage;
  const saved = useLocal(OWNER_TAB_KEY);
  // ผลงาน Mc (อันดับ + แคมเปญ) ใช้ยอด GMV ราย Mc จึงเห็นเฉพาะ Owner ที่จัดการ Mc ได้
  // [id, ชื่อเต็ม, ชื่อสั้นบนมือถือ (5 แท็บชื่อเต็มยาวเกินจอ 375px)]
  const tabs = [
    ["summary", "สรุปรายเดือน", "สรุป"],
    ...(claims ? [["claims", "ใบเบิก", "ใบเบิก"] as const] : []),
    ...(scope.mc ? [["performance", "ผลงาน Mc", "ผลงาน Mc"] as const] : []),
    ["slots", "ตาราง slot", "ตาราง slot"], ["staff", "พนักงาน", "พนักงาน"], ["rules", "กฎการทำงาน", "กฎ"],
  ] as const;
  // แท็บเดิม "campaign" ย้ายไปอยู่ใน "ผลงาน Mc"
  const wanted = saved === "campaign" ? "performance" : saved;
  const tab = tabs.some(([id]) => id === wanted) ? wanted! : "summary";
  if (!scope.mc && !scope.admin) {
    return (
      <Notice variant="warning" icon title="ยังไม่ได้รับสิทธิ์จัดการ" className="my-6">
        ติดต่อเจ้าของคนอื่นให้ติ๊กสิทธิ์ Mc หรือ Admin ในหน้าพนักงาน
      </Notice>
    );
  }
  return (
    <Tabs value={tab} onValueChange={(v) => writeLocal(OWNER_TAB_KEY, v)} className="gap-0">
      <TabsList aria-label="เมนูเจ้าของ" data-tour="owner-tabs" className="no-scrollbar my-3 h-auto! w-full justify-start overflow-x-auto rounded-full border bg-card p-1 sm:justify-center">
        {tabs.map(([id, label, short]) => (
          <TabsTrigger
            key={id}
            value={id}
            data-tour={`owner-tab-${id}`}
            aria-label={label}
            className="rounded-full py-1.5 text-[13px] font-semibold data-active:bg-tint! data-active:text-tint-foreground! sm:text-sm"
          >
            <span className="sm:hidden">{short}</span><span className="max-sm:hidden">{label}</span>
          </TabsTrigger>
        ))}
      </TabsList>
      {!(scope.mc && scope.admin) || !(edit.mc && edit.admin) ? (
        <Notice>
          {(["mc", "admin"] as const).filter((s) => scope[s]).map((s, i) => (
            <span key={s}>
              {i ? " · " : ""}ฝั่ง {s === "mc" ? "Mc" : "Admin"}: <strong>{edit[s] ? "จัดการได้" : "ดูได้อย่างเดียว (ไม่เห็นค่าจ้าง)"}</strong>
            </span>
          ))}
        </Notice>
      ) : null}
      <TabsContent value="summary"><OwnerView requester={o.name} /></TabsContent>
      {claims ? <TabsContent value="claims"><ClaimPage /></TabsContent> : null}
      {scope.mc ? <TabsContent value="performance"><PerformanceView /></TabsContent> : null}
      <TabsContent value="slots">
        <SlotWorkspace me={me} scope={scope} edit={edit} plan={o.see.plan ? (o.plan ? "edit" : "view") : null} />
      </TabsContent>
      <TabsContent value="staff"><StaffManager scope={scope} canGrantPlan={canGrantPlan} /></TabsContent>
      <TabsContent value="rules"><RulesEditor scope={scope} edit={edit} /></TabsContent>
    </Tabs>
  );
}

/** หน้าจองที่เลือกไว้ (Mc ทีม TikTok + Shopee / Owner ที่เปิดดู) จำไว้ในเครื่อง */
const BOARD_KEY = "glory_board";

/** สลับหน้าจองคิว TikTok / Shopee (เฉพาะคนที่ใช้ได้ทั้งสองหน้า) */
function BoardSwitch({ value, onChange }: { value: Board; onChange: (b: Board) => void }) {
  return (
    <div role="tablist" aria-label="เลือกหน้าจองคิว" data-tour="board-switch" className="mb-2 flex w-full gap-1 rounded-full border bg-card p-1 shadow-card sm:w-max">
      {([["tiktok", "คิว TikTok"], ["shopee", "คิว Shopee"]] as const).map(([id, text]) => (
        <button
          key={id} type="button" role="tab" aria-selected={value === id} onClick={() => onChange(id)}
          className={cn(
            "flex-1 cursor-pointer rounded-full px-4 py-1.5 text-[13px] font-semibold whitespace-nowrap transition-colors pointer-coarse:min-h-10",
            value === id ? "bg-tint text-tint-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

/** Admin ทีม Shopee อย่างเดียว: คิว Shopee มีแต่ Mc จึงไม่มีหน้ารับคิว ใช้ได้แค่ตารางของฉัน */
function NoBoard({ onOpenMine }: { onOpenMine: () => void }) {
  return (
    <Card className="my-3 shadow-card">
      <CardContent className="flex flex-col items-center gap-3 py-2 text-center">
        <span aria-hidden className="grid size-12 place-items-center rounded-full bg-p1/15 text-p1 [&_svg]:size-6"><ShoppingBagIcon /></span>
        <div>
          <strong className="block text-base">ไม่มีคิวให้รับในหน้านี้</strong>
          <span className="mt-1 block text-sm text-muted-foreground">
            คิว Shopee มีแต่ฝั่ง Mc · ดูคิวของคุณ ดาวน์โหลดใบ 50 ทวิ และส่งเอกสารทำเบิกได้ที่ &quot;ตารางของฉัน&quot;
          </span>
        </div>
        <Button size="lg" className="rounded-full px-5 pointer-coarse:min-h-11" onClick={onOpenMine}>
          <CalendarDaysIcon />ตารางของฉัน
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * raised = มือถือมีแถบเมนูล่าง ยกปุ่มขึ้นเหนือแถบ
 *   จอสัมผัส: ขึ้นเฉพาะตอนเลื่อนขึ้น แล้วหายเมื่อเลื่อนลง / หยุดเลื่อน 2.5 วินาที — ปุ่มลอยเคยทับวงกลมติ๊กของการ์ด slot
 *   และปุ่มในหน้า (ย้ายมุมก็ไปทับปุ่มอื่นแทน) · คอม: ขึ้นเมื่อเลื่อนลงมาเกิน 250px เหมือนเดิม (มุมขวาอยู่นอกเนื้อหา)
 */
function ToTop({ raised = false }: { raised?: boolean }) {
  const [show, setShow] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let timer = 0;
    const onScroll = () => {
      const y = window.scrollY;
      if (!matchMedia("(pointer: coarse)").matches) setShow(y > 250);
      else if (Math.abs(y - last) > 2) {
        // ตำแหน่งเดิม (ท้ายการเลื่อนแบบนุ่ม) = ไม่เปลี่ยน
        setShow(y > 250 && y < last);
        window.clearTimeout(timer);
        timer = window.setTimeout(() => setShow(false), 2500);
      }
      last = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => { window.removeEventListener("scroll", onScroll); window.clearTimeout(timer); };
  }, []);
  return (
    <IconButton
      label="กลับขึ้นบนสุด"
      tabIndex={show ? 0 : -1}
      onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })}
      className={cn(
        "fixed right-4 bottom-[calc(20px+env(safe-area-inset-bottom))] z-30 size-11 bg-card shadow-card [&_svg]:size-5",
        show ? "opacity-100" : "pointer-events-none translate-y-2 opacity-0",
        "[body:has(.slot-bar-open)_&]:bottom-[calc(104px+env(safe-area-inset-bottom))]",
        raised && "max-sm:bottom-[calc(76px+env(safe-area-inset-bottom))]",
        // แถบล่างของหน้าถูกยกขึ้นเหนือเมนูล่าง (globals.css) → ปุ่มนี้ต้องอยู่เหนือทั้งสองแถบ
        raised && "max-sm:[body:has(.slot-bar-open)_&]:bottom-[calc(160px+env(safe-area-inset-bottom))]",
      )}
    >
      <ArrowUpIcon />
    </IconButton>
  );
}
