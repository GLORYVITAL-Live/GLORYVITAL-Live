"use client";

import { useEffect, useState, type ReactNode } from "react";
import type { MyItem, MyResponse, MySlip, MySubItem } from "@/lib/types";
import { fmtDayFull, fmtDayLong, fmtDayMonth, fmtDayShort, fmtHours, monthKey, monthLabel, money, parseKey, platformOf, relLabel, todayKey } from "@/lib/format";
import { bonusPaidMinutes, lateCut, paidHours, platformRates, slotPay, tiersLabel } from "@/lib/pay";
import { payOnText, payRounds, roundText } from "@/lib/pay-rounds";
import { NIGHT_CANCEL_TEXT, UNDO_MINUTES, cancelContact, inUndoWindow, isNightCancel } from "@/lib/cancel-rule";
import Link from "next/link";
import {
  BookOpenIcon, CalendarIcon, ChartColumnIcon, ChevronRightIcon, CircleHelpIcon, ClipboardListIcon, ClockIcon, IdCardIcon, MapPinIcon, PhoneIcon, ReceiptTextIcon, ShirtIcon, SparklesIcon, UserIcon,
  WalletIcon,
} from "lucide-react";
import { FrameMedia } from "@/components/FrameMedia";
import { LookDialog } from "@/components/LookGuide";
import {
  AppDialog, DayBadge, DialogActions, DialogBody, MonthNav, PlatformBadge, Stats, api, useToast,
} from "@/components/shared";
import { MyGmv } from "@/components/MyGmv";
import { MyRank, RankChip, useMyRank } from "@/components/MyRank";
import { MyTawi } from "@/components/MyTawi";
import { MyWorkRules } from "@/components/MyWorkRules";
import { SwapRequestDialog, useMySwaps } from "@/components/Swaps";
import { PageTour } from "@/components/Tour";
import type { TourId } from "@/lib/tour";
import { WorkLocationLink, useWorkLocation } from "@/components/WorkLocation";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

/** "ตารางของฉัน" (กดที่โปรไฟล์มุมขวาบน) + รายละเอียด slot + ยกเลิกคิว */
export function MySchedule({ open, onClose, role, who, onOpenRules, onOpenPayDocs, canBook = true, tourEmail }: {
  open: boolean;
  onClose: () => void;
  role: "mc" | "admin";
  who: string;
  onOpenRules: () => void;
  /** เอกสารทำเบิก (บัตรประชาชน / สมุดบัญชี) */
  onOpenPayDocs: () => void;
  /** จองคิวผ่านเว็บได้ (ทีม Shopee = ไม่ได้ ไม่ชวนให้ไปจอง) */
  canBook?: boolean;
  /** อีเมลที่เข้าสู่ระบบ: คำแนะนำการใช้เว็บของหน้าต่างนี้ (จำว่าดูแล้วต่ออีเมล) · ไม่มี = ไม่มีคำแนะนำ */
  tourEmail?: string;
}) {
  const toast = useToast();
  const [month, setMonth] = useState(() => monthKey());
  const [data, setData] = useState<MyResponse | null>(null);
  const [failed, setFailed] = useState<{ month: string; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [cancelItem, setCancelItem] = useState<MyItem | null>(null);
  const [detail, setDetail] = useState<MyItem | null>(null);
  // ขอให้คนอื่นไลฟ์แทน (คิว Mc)
  const [swapItem, setSwapItem] = useState<MyItem | null>(null);
  const { swaps, reload: reloadSwaps } = useMySwaps(open && role === "mc");
  const swapOf = (i: MyItem) => swaps?.mine.find((s) => s.slotId === i.id) ?? null;
  // Look แต่งหน้า/แต่งตัว (รูป Ref ผู้หญิง / ผู้ชาย)
  const [look, setLook] = useState(false);
  // ยอดขายของฉัน (เฉพาะ Mc ประจำ · profile.ownGmv)
  const [gmv, setGmv] = useState(false);
  // แร็งค์ของ Mc (ป้ายข้างชื่อ + กล่องท้ายรายการคิว)
  const rank = useMyRank(open && role === "mc");

  const [tick, setTick] = useState(0);
  const reload = () => setTick((n) => n + 1);
  // ปุ่ม "วิธีใช้" ที่หัวหน้าต่าง (เปลี่ยนค่า = เปิดคำแนะนำซ้ำ)
  const [tourReplay, setTourReplay] = useState(0);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api<MyResponse>(`/api/my?role=${role}&month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setFailed(null); }
      })
      .catch((err) => { if (alive) setFailed({ month, message: (err as Error).message }); })
      .finally(() => { if (alive) setNow(Date.now()); });
    return () => { alive = false; };
  }, [open, month, role, tick]);

  const items = data?.month === month ? data.items : null;
  const error = failed?.month === month ? failed.message : "";
  const active = items?.filter((i) => !i.cancelled) ?? [];
  const hours = active.reduce((a, i) => a + i.hours, 0);
  const days = new Set(active.map((i) => i.date)).size;
  const byDate = new Map<string, MyItem[]>();
  for (const i of items ?? []) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);

  // ค่าจ้าง = ชั่วโมงที่ได้เงิน (หักมาสายแล้ว) x ค่าจ้างต่อชั่วโมง (สูตรเดียวกับหน้าสรุปของเจ้าของ) ไม่นับคิวที่ยกเลิก
  const profile = data?.profile;
  // Commit แบบเทียร์: จองในเดือนนี้ถึงเทียร์ไหน -> ทุกชั่วโมงของเดือนคิดราคาเทียร์นั้น
  //   ตั้งค่าจ้าง Shopee แยก = คิว Shopee คิดเรท Shopee คงที่ · Commit นับเฉพาะชั่วโมง TikTok (สูตรเดียวกับสรุปของเจ้าของ)
  const shopeeHours = active.filter((i) => i.shopee).reduce((a, i) => a + i.hours, 0);
  const commit = platformRates(profile?.rate ?? 0, profile?.commitTiers, profile?.shopeeRate, hours - shopeeHours, shopeeHours);
  const rate = commit.rate;
  const rateOf = (i: MyItem) => (i.shopee ? commit.shopeeRate : rate);
  const hasShopeeRate = commit.split && shopeeHours > 0;
  const hoursText = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
  // ชั่วโมงที่ได้เงิน = หลังหักมาสาย + ไลฟ์ชดเชย (ปัดขึ้นทีละ 15 นาที)
  // เงินปัดทีละคิวแล้วรวม (ตัวเลขเดียวกับสรุปของเจ้าของ / ไฟล์เบิก) + ค่ารถ (Admin · คิวเลิก 23:30 วันละครั้ง)
  const itemPay = (i: MyItem) => slotPay(i.hours, i.lateMinutes, i.bonusMinutes, rateOf(i)) + (i.travel ?? 0);
  const payOf = (list: MyItem[]) => list.reduce((a, i) => a + itemPay(i), 0);
  const total = payOf(active);
  const travelDays = active.filter((i) => i.travel);
  const travelMoney = travelDays.reduce((a, i) => a + (i.travel ?? 0), 0);
  const earned = payOf(active.filter((i) => i.endMs <= now));
  const lateCutMoney = Math.round(active.reduce((a, i) => a + (i.hours - paidHours(i.hours, i.lateMinutes)) * rateOf(i), 0));
  const bonusMin = active.reduce((a, i) => a + bonusPaidMinutes(i.bonusMinutes), 0);
  const bonusMoney = Math.round(active.reduce((a, i) => a + (bonusPaidMinutes(i.bonusMinutes) / 60) * rateOf(i), 0));
  const commitHours = commit.commitHours;
  // Mc ในเครือที่จ่ายค่าตัวผ่านคุณ: ยอดรวมอยู่ในยอดที่ต้องได้ (ทีมงานโอนรวมมาที่คุณ)
  const subs = data?.month === month ? data.subs ?? [] : [];
  const subTotal = subs.reduce((a, s) => a + s.pay, 0);
  // โอนแล้ว (Owner บันทึกที่หน้าสรุป) · ค้างจ่าย = ยอดรวมทั้งเดือน (+ Mc ในเครือ) − ที่โอนแล้ว
  const payments = data?.month === month ? data.payments ?? [] : [];
  const paid = payments.reduce((a, p) => a + p.amount, 0);
  const due = total + subTotal;
  // เดือนที่เบิก 2 รอบ: ยอดของแต่ละรอบ (รอบแรก = ที่เหลือจากรอบสอง รวมแล้วเท่ายอดทั้งเดือนพอดี)
  const rounds = payRounds(month);
  const secondPay = rounds.length
    ? payOf(active.filter((i) => i.date >= rounds[1].from)) + subs.reduce((a, s) => a + (s.items ?? []).reduce((b, i) => b + (i.date >= rounds[1].from ? i.pay : 0), 0), 0)
    : 0;
  // รอบแรกได้ครบแล้ว ที่เหลือเป็นเงินของรอบสองที่ยังไม่ถึงวันออก = ไม่เรียกว่าค้างจ่าย
  const waitNext = !!rounds[1]?.payOn && todayKey() <= rounds[1].payOn && due - paid > 0 && due - paid <= secondPay + 0.5;

  const minH = data?.cancelMinHours ?? 6;
  // ช่วง 22:00–08:00 ยกเลิกผ่านเว็บไม่ได้: ปุ่มยกเลิกเปลี่ยนเป็นทัก LINE คนดูแลฝ่ายนั้น (เซิร์ฟเวอร์ตรวจซ้ำ — src/lib/cancel-rule.ts)
  const night = isNightCancel(now);
  const contactOf = (i: MyItem) => cancelContact(role, !!i.shopee, data?.cancelLines, data?.adminChatUrl ?? "");
  const cancelOf = (i: MyItem) => {
    const allowed = !!data?.canCancel && !i.cancelled && i.startMs - now >= minH * 3600_000;
    // กลางคืนแต่เพิ่งจอง / รับเองไม่เกิน 15 นาที = ยกเลิกเองได้ (กดพลาด) · undoUntil = ยกเลิกได้ถึงกี่โมง
    const bookedAt = data?.undo?.[i.id];
    const undo = night && inUndoWindow(bookedAt, now);
    // ยังไม่เริ่มแต่เหลือไม่ถึง N ชม. = ไม่มีปุ่มยกเลิก บอกเหตุผล + ทางติดต่อ
    return {
      canCancel: allowed && (!night || undo), night: allowed && night && !undo,
      tooLate: !!data?.canCancel && !i.cancelled && !allowed && i.startMs > now,
      undoUntil: allowed && undo && bookedAt ? bookedAt + UNDO_MINUTES * 60_000 : null,
    };
  };

  // หน้าต่างหลักเปิดอยู่ (ไม่ได้สลับไปหน้าต่างย่อย: รายละเอียด / ยกเลิก / Look / ยอดขาย)
  const shown = open && !cancelItem && !detail && !swapItem && !look && !gmv;

  return (
    <>
      <AppDialog
        open={shown} onClose={onClose} title="ตารางของฉัน"
        headerAction={tourEmail ? (
          <Button data-tour="mine-help" variant="outline" size="sm" className="shrink-0 rounded-full text-muted-foreground" onClick={() => setTourReplay((n) => n + 1)}>
            <CircleHelpIcon />วิธีใช้
          </Button>
        ) : null}
      >
        <div data-tour="mine-profile" className="flex items-center gap-3 rounded-xl border px-3 py-2">
          <Avatar size="lg" aria-hidden>
            <AvatarFallback className="bg-primary text-base font-bold text-primary-foreground">
              {(who.replace(/^Mc\s*/, "").match(/[ก-ฮA-Za-z0-9]/) ?? ["?"])[0]}
            </AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 leading-tight">
            {/* ป้ายแร็งค์อยู่นอกส่วนที่ตัดคำ (มือถือ: ชื่อยาว / ค่าจ้างยาว ป้ายเคยถูกตัดหาย) */}
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-semibold">{profile?.name ?? who}</span>
              {rank ? <RankChip data={rank} /> : null}
            </span>
            <span className="block truncate text-xs text-muted-foreground">
              {profile ? [profile.email, profile.phone].filter(Boolean).join(" · ") : " "}
            </span>
          </span>
          <span className="shrink-0 text-right text-xs leading-tight text-muted-foreground">
            ค่าจ้าง
            <span className="block text-sm font-semibold text-foreground">{profile ? (rate ? `${money(rate)} บาท/ชม.` : "ยังไม่ได้ตั้ง") : "–"}</span>
            {hasShopeeRate ? <span className="block text-[11px]">Shopee {money(commit.shopeeRate)} บาท/ชม.</span> : null}
            {commit.hasCommit ? (
              <span className={cn("block text-[11px]", commit.tier && "text-success")}>
                {commit.tier ? `Commit ${commit.tier.hours}+ ชม. ✓` : "มี Commit"}
              </span>
            ) : null}
          </span>
        </div>
        <MonthNav tour="mine-month" label={monthLabel(month)} onPrev={() => setMonth(monthKey(-1, month))} onNext={() => setMonth(monthKey(1, month))} />
        <Stats tour="mine-stats" items={items
          ? [[String(active.length), "slot"], [Number.isInteger(hours) ? String(hours) : hours.toFixed(1), "ชั่วโมง"], [String(days), "วันที่มีคิว"]]
          : [["–", "slot"], ["–", "ชั่วโมง"], ["–", "วันที่มีคิว"]]} />
        {items && profile ? (
          rate || hasShopeeRate || subTotal ? (
            <div data-tour="mine-pay" className="rounded-xl bg-secondary px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-sm text-muted-foreground">ยอดรวมทั้งเดือน</span>
                <span className="text-xl font-bold text-primary tabular-nums">{money(due)} บาท</span>
              </div>
              <div className="mt-0.5 flex justify-between gap-2 text-xs text-muted-foreground tabular-nums">
                <span>ไลฟ์แล้ว {money(earned)} บาท</span>
                <span>รอไลฟ์ {money(total - earned)} บาท</span>
              </div>
              {subs.length ? (
                <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {subs.map((s) => (
                    <span key={s.name} className="block">
                      รวมค่าตัว {s.name} (จ่ายผ่านคุณ) {s.slots} คิว · {hoursText(s.hours)} ชม. · <b className="text-foreground">{money(s.pay)} บาท</b>
                      {s.items?.length ? " · ดูคิวด้านล่าง" : ""}
                    </span>
                  ))}
                </div>
              ) : null}
              {rounds.length && due > 0 ? (
                <div className="mt-1.5 border-t pt-1.5 text-xs tabular-nums">
                  <span className="text-muted-foreground">เดือนนี้เบิก 2 รอบ</span>
                  {rounds.map((r) => (
                    <span key={r.no} className="mt-0.5 flex justify-between gap-2">
                      <span>คิว {roundText(r)}{payOnText(r) ? <b className="ml-1.5 font-semibold text-primary">{payOnText(r)}</b> : null}</span>
                      <b className="font-semibold">{money(r.no === 2 ? secondPay : due - secondPay)} บาท</b>
                    </span>
                  ))}
                </div>
              ) : null}
              {paid > 0 ? (
                <div className="mt-1.5 border-t pt-1.5 text-xs tabular-nums">
                  <div className="flex justify-between gap-2 font-semibold">
                    <span className="text-success">จ่ายแล้ว {money(paid)} บาท</span>
                    <span className={due - paid > 0 ? "text-foreground" : "text-muted-foreground"}>
                      {waitNext ? `${payOnText(rounds[1])} ${money(due - paid)} บาท` : due - paid > 0 ? `ค้างจ่าย ${money(due - paid)} บาท` : due - paid < 0 ? `รับเกิน ${money(paid - due)} บาท` : "ครบแล้ว ✓"}
                    </span>
                  </div>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    โอน {payments.map((p) => `${fmtDayMonth.format(parseKey(p.paidOn))} ${money(p.amount)}`).join(" · ")}
                  </span>
                </div>
              ) : null}
              {lateCutMoney > 0 ? (
                <div className="mt-1 text-xs font-semibold text-destructive tabular-nums">หักมาสายแล้ว {money(lateCutMoney)} บาท (ดูกฎการทำงาน)</div>
              ) : null}
              {bonusMoney > 0 ? (
                <div className="mt-1 text-xs font-semibold text-success tabular-nums">รวมไลฟ์ชดเชย {bonusMin} นาที +{money(bonusMoney)} บาท</div>
              ) : null}
              {travelMoney > 0 ? (
                <div className="mt-1 text-xs font-semibold text-success tabular-nums">รวมค่ารถ {travelDays.length} วัน (คิวเลิก 23:30) +{money(travelMoney)} บาท</div>
              ) : null}
              {commit.hasCommit ? (
                <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                  {commit.tier
                    ? `จอง${commit.split ? " TikTok " : ""}เดือนนี้ ${hoursText(commitHours)} ชม. ถึงเทียร์ ${commit.tier.hours}+ ชม. ทุกชั่วโมงคิด ${money(commit.tier.rate)} บาท/ชม.`
                    : `จอง${commit.split ? " TikTok " : ""}เดือนนี้ ${hoursText(commitHours)} ชม. ยังไม่ถึงเทียร์แรก คิดราคาปกติ ${money(profile.rate)} บาท/ชม.`}
                  {commit.next ? ` · อีก ${hoursText(commit.next.hours - commitHours)} ชม. ถึงเทียร์ ${commit.next.hours}+ (${money(commit.next.rate)} บาท/ชม.)` : ""}
                  {commit.split ? " · คิว Shopee คิดเรท Shopee ไม่นับ Commit" : ""}
                  <span className="mt-0.5 block text-[11px]">Commit: {tiersLabel(profile.rate, commit.tiers)}</span>
                </div>
              ) : null}
            </div>
          ) : profile.workRule ? null : (
            // พนักงานประจำ (เงินเดือน) ไม่มีค่าจ้างรายชั่วโมง = ไม่ต้องเตือน
            <p className="rounded-xl border border-warning-border bg-warning px-3 py-2 text-xs text-warning-foreground">ยังไม่ได้ตั้งค่าจ้างต่อชั่วโมง ติดต่อทีมงานเพื่อดูยอดเงิน</p>
          )
        ) : null}
        <DialogBody>
          {/* ลิงก์ + ใบ 50 ทวิ อยู่ในส่วนที่เลื่อนได้: กล่อง 50 ทวิสูงขึ้นได้ (ฟอร์มยืนยัน / เดือนอื่น) ถ้าอยู่ส่วนบนจะดันรายการคิวจนเลื่อนดูวันอื่นไม่ได้ */}
          <div data-tour="mine-links" className="flex flex-wrap gap-x-4">
            {profile?.ownGmv ? (
              <Button data-tour="mine-link-gmv" variant="link" onClick={() => setGmv(true)} className="h-auto px-0 font-semibold">
                <ChartColumnIcon />ยอดขายของฉัน (GMV)
              </Button>
            ) : null}
            <Button data-tour="mine-link-rules" variant="link" onClick={onOpenRules} className="h-auto px-0 font-semibold">
              <ClipboardListIcon />กฎการทำงาน
            </Button>
            <Button data-tour="mine-link-docs" variant="link" onClick={onOpenPayDocs} className="h-auto px-0 font-semibold">
              <IdCardIcon />เอกสารทำเบิก
            </Button>
            <Button data-tour="mine-link-look" variant="link" onClick={() => setLook(true)} className="h-auto px-0 font-semibold">
              <SparklesIcon />Look แต่งหน้า/แต่งตัว Mc
            </Button>
            {/* หน้าวิธีใช้ (/guide): วิดีโอเพิ่มเว็บไว้หน้าจอโฮม + แชร์ปฏิทิน */}
            <Button variant="link" className="h-auto px-0 font-semibold" asChild>
              <Link href="/guide" data-tour="mine-link-guide"><BookOpenIcon />วิธีใช้ / ลงแอปไว้หน้าจอโฮม</Link>
            </Button>
            <WorkLocationLink />
          </div>
          {/* เกณฑ์การทำงานของ Mc / Admin ประจำ (เดือนที่เลือก) */}
          {profile?.workRule ? <div data-tour="mine-work"><MyWorkRules open={open} role={role} month={month} /></div> : null}
          <div data-tour="mine-tawi" className="mb-3 empty:hidden"><MyTawi open={open} /></div>
          {/* สลิปโอนเงินจากฝ่ายบัญชี (ทุกรอบ ไม่ขึ้นกับเดือนที่เลือก) */}
          {data?.slips?.length ? <MySlips slips={data.slips} /> : null}
          {error && !items ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              <strong className="block text-foreground">โหลดข้อมูลไม่สำเร็จ</strong>
              {error}
              <br />
              <Button variant="outline" className="mt-3" onClick={reload}>ลองใหม่</Button>
            </div>
          ) : !items ? (
            <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Spinner />กำลังโหลด...</div>
          ) : !items.length ? (
            <div data-tour="mine-empty" className="py-6 text-center text-sm text-muted-foreground">
              <strong className="block text-foreground">เดือนนี้ยังไม่มีคิว</strong>
              {!canBook ? null : role === "admin" ? "เลือก slot ที่รอ Admin แล้วกดรับคิวได้เลย" : "เลือก slot ที่ว่างแล้วกดจองได้เลย"}
            </div>
          ) : (
            [...byDate.entries()].map(([k, list]) => (
              <section key={k} className="mb-3">
                <h3 className="mb-1 flex items-center gap-2 text-sm font-bold">
                  {fmtDayLong.format(parseKey(k))}
                  <DayBadge label={relLabel(k)} />
                </h3>
                {list.map((i) => {
                  const { canCancel, night: nightOnly, tooLate, undoUntil } = cancelOf(i);
                  return (
                    <div
                      key={i.id}
                      // คำแนะนำการใช้เว็บชี้การ์ดคิวแรกของเดือน
                      data-tour={i.id === items[0].id ? "mine-slot" : undefined}
                      className={cn("relative mb-1.5 rounded-xl border px-3 py-2", i.cancelled && "opacity-60", i.endMs < now ? "bg-muted" : "bg-card")}
                    >
                      {/* กดตรงไหนของการ์ดก็ได้ = ดูรายละเอียด slot · ลิงก์โทร / ปุ่มยกเลิกอยู่ชั้นบน (z-10) กดแยกได้ */}
                      <button
                        type="button"
                        aria-label={`ดูรายละเอียด ${i.start}–${i.end} ${platformOf(i)}`}
                        className="absolute inset-0 rounded-xl outline-none hover:bg-primary/5 focus-visible:ring-[3px] focus-visible:ring-ring/50"
                        onClick={() => setDetail(i)}
                      />
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={cn("font-semibold tabular-nums", i.cancelled && "line-through")}>{i.start} – {i.end}</span>
                        <PlatformBadge name={platformOf(i)} index={0} />
                        <span className="ml-auto text-right text-sm text-muted-foreground">
                          {i.cancelled
                            ? <Badge variant="destructive" className="font-semibold">{i.status || "ยกเลิก"}</Badge>
                            : <>
                                {lateCut(i.lateMinutes) > 0 ? (
                                  <Badge variant="destructive" className="mr-1.5 font-semibold">
                                    สาย {i.lateMinutes} นาที −{Math.round(lateCut(i.lateMinutes) * 100)}%{i.lateFromProof ? " (จากหลักฐานไลฟ์)" : ""}
                                  </Badge>
                                ) : null}
                                {i.checkIn ? (
                                  <Badge variant="outline" className="mr-1.5 font-semibold" title="เวลาเข้างานจริงที่ทีมงานบันทึก ชั่วโมงและเงินคิดจากเวลานี้">
                                    เข้า {i.checkIn.time}
                                  </Badge>
                                ) : null}
                                {fmtHours(i.hours)}
                                {bonusPaidMinutes(i.bonusMinutes) > 0 ? (
                                  <Badge className="mx-1.5 bg-success/15 font-semibold text-success">
                                    ชดเชย +{i.bonusMinutes} นาที{i.bonusFromProof ? " (จากหลักฐานไลฟ์)" : ""}
                                  </Badge>
                                ) : null}
                                {i.travel ? <Badge className="mx-1.5 bg-success/15 font-semibold text-success">ค่ารถ +{money(i.travel)}</Badge> : null}
                                {rateOf(i) ? <span className="ml-1.5 font-semibold text-foreground tabular-nums">{money(itemPay(i))} บาท</span> : null}
                              </>}
                          <ChevronRightIcon aria-hidden className="-mr-1 ml-0.5 inline size-4 align-[-3px]" />
                        </span>
                      </div>
                      {!i.cancelled ? (
                        <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>
                            {i.pairName
                              ? <>{role === "admin" ? `ไลฟ์กับ ${i.pairName}` : `Admin: ${i.pairName}`}
                                {i.pairPhone ? <> · <a className="relative z-10 text-primary underline" href={`tel:${telOf(i.pairPhone)}`}>{i.pairPhone}</a></> : null}</>
                              : role === "admin" ? "Mc: ยังไม่มี Mc จอง" : "Admin: ยังไม่มี Admin"}
                          </span>
                          {canCancel ? (
                            <span className="relative z-10 shrink-0 text-right text-[11px] leading-tight">
                              <Button variant="destructive" size="xs" className="rounded-full font-semibold" onClick={() => setCancelItem(i)}>
                                ยกเลิกคิว
                              </Button>
                              {undoUntil ? <span className="mt-0.5 block">เพิ่งกด{role === "mc" ? "จอง" : "รับ"} · ยกเลิกเองได้ถึง {hmText(undoUntil)}</span> : null}
                            </span>
                          ) : nightOnly ? (
                            <NightCancel contact={contactOf(i)} className="relative z-10 text-right" />
                          ) : tooLate ? (
                            <span className="relative z-10 shrink-0 text-right text-[11px] leading-tight">
                              ยกเลิกผ่านเว็บไม่ได้แล้ว (เหลือไม่ถึง {minH} ชม.)
                              <span className="block">
                                {data?.adminChatUrl
                                  ? <a className="font-semibold text-primary underline" href={data.adminChatUrl} target="_blank" rel="noopener">ติดต่อแอดมิน</a>
                                  : "ติดต่อแอดมิน"}
                              </span>
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </section>
            ))
          )}
          {/* คิวของ Mc ในเครือที่จ่ายผ่านคุณ ใต้คิวของตัวเอง — ดูได้อย่างเดียว */}
          {items ? subs.map((s) => (s.items?.length ? <SubQueues key={s.name} sub={s} now={now} /> : null)) : null}
          {/* แร็งค์อยู่ในส่วนที่เลื่อนได้ (กาง "แร็งค์คิดยังไง?" แล้วยาว) · ป้ายข้างชื่อกดแล้วเลื่อนมาที่นี่ */}
          {rank ? <div data-tour="mine-rank" className="mt-3"><MyRank data={rank} /></div> : null}
        </DialogBody>
      </AppDialog>
      {/* คำแนะนำการใช้เว็บของหน้าต่างนี้: ขึ้นเองครั้งแรก (ข้ามคำแนะนำแล้วไม่ขึ้น) · ปุ่ม "วิธีใช้" เปิดดูซ้ำ */}
      {tourEmail && shown ? (
        <PageTour
          email={tourEmail} ids={MINE_TOUR} replay={tourReplay} inDialog
          fallback={{ title: "ตารางของฉัน", body: "คิวทั้งเดือน ยอดเงิน สลิป และใบ 50 ทวิของคุณ" }}
        />
      ) : null}

      <LookDialog open={open && look} onClose={() => setLook(false)} />
      {profile?.ownGmv ? <MyGmv open={open && gmv} onClose={() => setGmv(false)} /> : null}

      <SlotDetail
        item={detail}
        role={role}
        rate={detail ? rateOf(detail) : rate}
        now={now}
        minH={minH}
        adminChatUrl={data?.adminChatUrl ?? ""}
        contact={detail ? contactOf(detail) : null}
        swap={detail ? swapOf(detail) : null}
        onSwap={swaps?.ready && detail && !detail.cancelled && detail.startMs > now && !swapOf(detail) ? () => { setSwapItem(detail); setDetail(null); } : undefined}
        onCancel={() => { setCancelItem(detail); setDetail(null); }}
        onClose={() => setDetail(null)}
        {...(detail ? cancelOf(detail) : { canCancel: false, night: false, tooLate: false, undoUntil: null })}
      />

      <SwapRequestDialog key={`swap-${swapItem?.id ?? 0}`} item={swapItem} onClose={(changed) => { setSwapItem(null); if (changed) reloadSwaps(); }} />

      <CancelDialog
        key={cancelItem?.id ?? 0}
        item={cancelItem}
        role={role}
        cancelMinHours={data?.cancelMinHours ?? 6}
        adminChatUrl={data?.adminChatUrl ?? ""}
        onClose={(changed) => {
          setCancelItem(null);
          if (changed) { reload(); toast("ยกเลิกคิวแล้ว"); }
        }}
      />
    </>
  );
}

const MINE_TOUR: TourId[] = ["mine"];
const telOf = (phone: string) => phone.replace(/[^0-9+]/g, "");
const hmFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
/** เวลา (ms) -> "01:38" เวลาไทย */
const hmText = (ms: number) => hmFmt.format(new Date(ms));

/**
 * คิวของ Mc ในเครือที่จ่ายค่าตัวผ่านคุณ (staff.pay_to_id) เรียงตามวัน — ดูได้อย่างเดียว ไม่มีปุ่มยกเลิก / รายละเอียด
 *   ผู้ใช้ขอ 2026-11-16: Mc ในเครือที่ไม่มีอีเมลล็อกอินดูคิวเองไม่ได้ คนรับเงินดูคิวให้
 */
export function SubQueues({ sub, now }: { sub: { name: string; slots: number; hours: number; pay: number; items?: MySubItem[] }; now: number }) {
  const byDate = new Map<string, MySubItem[]>();
  for (const i of sub.items ?? []) byDate.set(i.date, [...(byDate.get(i.date) ?? []), i]);
  const hours = Number.isInteger(sub.hours) ? String(sub.hours) : sub.hours.toFixed(1);
  return (
    <section className="mt-4 mb-3 rounded-xl border border-dashed px-3 py-2.5">
      <h3 className="flex items-center gap-1.5 text-sm font-bold"><UserIcon aria-hidden className="size-4 text-muted-foreground" />คิวของ {sub.name} (จ่ายผ่านคุณ)</h3>
      <p className="mb-2 text-xs text-muted-foreground tabular-nums">
        {sub.slots} คิว · {hours} ชม. · {money(sub.pay)} บาท — รวมอยู่ในยอดรวมทั้งเดือนของคุณแล้ว
      </p>
      {[...byDate.entries()].map(([k, list]) => (
        <div key={k} className="mb-2">
          <div className="mb-1 flex items-center gap-2 text-xs font-semibold">
            {fmtDayLong.format(parseKey(k))}
            <DayBadge label={relLabel(k)} />
          </div>
          {list.map((i) => (
            <div key={i.id} className={cn("mb-1 flex flex-wrap items-center gap-2 rounded-lg border px-2.5 py-1.5 text-sm", i.endMs < now ? "bg-muted" : "bg-card")}>
              <span className="font-semibold tabular-nums">{i.start} – {i.end}</span>
              <PlatformBadge name={platformOf(i)} index={0} />
              <span className="ml-auto text-muted-foreground tabular-nums">
                {fmtHours(i.hours)}
                {i.pay ? <span className="ml-1.5 font-semibold text-foreground">{money(i.pay)} บาท</span> : null}
              </span>
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}

/** ช่วงกลางคืน: แทนปุ่มยกเลิก — ทัก LINE คนดูแลฝ่ายนั้น (ยังไม่ได้ตั้งลิงก์ = บอกให้ติดต่อเอง) */
function NightCancel({ contact, className }: { contact: { url: string; who: string }; className?: string }) {
  return (
    <span className={cn("shrink-0 text-[11px] leading-tight", className)}>
      {contact.url ? (
        <Button variant="destructive" size="xs" className="rounded-full font-semibold" asChild>
          <a href={contact.url} target="_blank" rel="noopener">ยกเลิกคิว: ทัก LINE</a>
        </Button>
      ) : <b className="text-foreground">ยกเลิกต้องทัก {contact.who}</b>}
      <span className="mt-0.5 block">ช่วง {NIGHT_CANCEL_TEXT} ยกเลิกผ่านเว็บไม่ได้ · ทัก {contact.who}</span>
    </span>
  );
}

/** สลิปโอนเงินของฉัน: 3 รอบล่าสุด (กดดูทั้งหมดได้) · เปิดดู / ดาวน์โหลด (ไฟล์ส่งผ่านเซิร์ฟเวอร์ ไม่ต้องมีสิทธิ์ Drive) */
function MySlips({ slips }: { slips: MySlip[] }) {
  const [all, setAll] = useState(false);
  const list = all ? slips : slips.slice(0, 3);
  return (
    <div data-tour="mine-slips" className="mb-3 rounded-xl border px-3 py-2">
      <span className="flex items-center gap-1.5 text-sm font-semibold">
        <ReceiptTextIcon aria-hidden className="size-4 text-muted-foreground" />สลิปโอนเงิน
      </span>
      <ul className="mt-1 divide-y text-sm">
        {list.map((s) => (
          <li key={s.id} className="flex items-center justify-between gap-2 py-1.5">
            <span className="min-w-0">
              <span className="font-semibold">{s.label}</span>
              {s.group ? <span className="block truncate text-xs text-muted-foreground">{s.group}</span> : null}
            </span>
            <span className="flex shrink-0 gap-3 text-[13px]">
              <a href={`/api/slips/file?id=${s.id}&inline=1`} target="_blank" rel="noopener" className="font-semibold text-primary underline pointer-coarse:py-1.5">เปิดดู</a>
              <a href={`/api/slips/file?id=${s.id}`} download className="font-semibold text-primary underline pointer-coarse:py-1.5">ดาวน์โหลด</a>
            </span>
          </li>
        ))}
      </ul>
      {slips.length > 3 ? (
        <Button variant="link" size="xs" className="h-auto px-0 font-semibold" onClick={() => setAll(!all)}>
          {all ? "ย่อ" : `ดูทั้งหมด ${slips.length} รอบ`}
        </Button>
      ) : null}
    </div>
  );
}

/** แถวในรายละเอียด slot: ไอคอน + หัวข้อ + ค่า */
function DetailRow({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 px-3 py-2.5">
      <span aria-hidden className="mt-0.5 text-muted-foreground [&_svg]:size-4">{icon}</span>
      <dt className="w-16 shrink-0 text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 flex-1 font-medium break-words">{children}</dd>
    </div>
  );
}

const Note = ({ className, children }: { className?: string; children: ReactNode }) =>
  <span className={cn("mt-0.5 block text-xs font-normal text-muted-foreground", className)}>{children}</span>;

/** รายละเอียด slot ของฉัน (กดที่การ์ด): ช่อง · วันเวลา · ค่าจ้าง · สถานที่ · คู่ไลฟ์ (Admin ของ Mc / Mc ของ Admin) + เบอร์ */
function SlotDetail({ item, role, rate, now, canCancel, night, tooLate, undoUntil, minH, adminChatUrl, contact, swap, onSwap, onCancel, onClose }: {
  item: MyItem | null;
  role: "mc" | "admin";
  rate: number;
  now: number;
  canCancel: boolean;
  /** ช่วงกลางคืน: ยกเลิกได้ทางทัก LINE คนดูแลเท่านั้น */
  night: boolean;
  tooLate: boolean;
  /** กลางคืนแต่เพิ่งจอง / รับเอง: ยกเลิกเองได้ถึงเวลานี้ (ms) */
  undoUntil: number | null;
  minH: number;
  adminChatUrl: string;
  contact: { url: string; who: string } | null;
  /** คำขอให้คนอื่นไลฟ์แทนที่ค้างอยู่ของคิวนี้ */
  swap: { to: string | null } | null;
  /** ขอให้คนอื่นไลฟ์แทน (ไม่มี = ขอไม่ได้ / ขอไว้แล้ว) */
  onSwap?: () => void;
  onCancel: () => void;
  onClose: () => void;
}) {
  const mapUrl = useWorkLocation(!!item);
  const i = item;
  const status = !i ? null
    : i.cancelled ? { text: i.status || "ยกเลิก", className: "bg-destructive/10 text-destructive" }
    : i.endMs <= now ? { text: "ไลฟ์แล้ว", className: "bg-muted text-muted-foreground" }
    : i.startMs <= now ? { text: "กำลังไลฟ์", className: "bg-success/15 text-success" }
    : { text: "รอไลฟ์", className: "bg-primary/10 text-primary" };
  const late = i && !i.cancelled ? lateCut(i.lateMinutes) : 0;

  return (
    <AppDialog open={!!i} onClose={onClose} title={i ? platformOf(i) : "รายละเอียด slot"}>
      {i && status ? (
        <DialogBody>
          <div className="mb-3 flex flex-wrap gap-1.5">
            <Badge className={cn("font-semibold", status.className)}>{status.text}</Badge>
            <DayBadge label={relLabel(i.date)} />
            {i.campaign ? <Badge variant="outline" className="font-semibold">แคมเปญ {i.campaign}</Badge> : null}
          </div>
          <dl className="divide-y rounded-xl border bg-card">
            <DetailRow icon={<CalendarIcon />} label="วันที่">{fmtDayFull.format(parseKey(i.date))}</DetailRow>
            <DetailRow icon={<ClockIcon />} label="เวลา">
              <span className="tabular-nums">{i.start} – {i.end}</span>
              <span className="font-normal text-muted-foreground"> ({fmtHours(i.checkIn?.slotHours ?? i.hours)})</span>
              {i.checkIn ? <Note>เข้างาน {i.checkIn.time} คิดเงิน {fmtHours(i.hours)}</Note> : null}
            </DetailRow>
            {/* Mc / Admin ประจำ (เงินเดือน) หรือยังไม่ตั้งค่าจ้าง = ไม่มีแถวนี้ */}
            {rate ? (
              <DetailRow icon={<WalletIcon />} label="ค่าจ้าง">
                {i.cancelled ? "ไม่คิดเงิน (ยกเลิกแล้ว)" : (
                  <>
                    <span className="text-lg font-bold text-primary tabular-nums">{money(slotPay(i.hours, i.lateMinutes, i.bonusMinutes, rate) + (i.travel ?? 0))} บาท</span>
                    <Note className="tabular-nums">{fmtHours(i.hours)} × {money(rate)} บาท/ชม.</Note>
                    {i.travel ? <Note className="font-semibold text-success">รวมค่ารถ +{money(i.travel)} บาท (คิวเลิก 23:30)</Note> : null}
                    {late > 0 ? (
                      <Note className="font-semibold text-destructive">
                        สาย {i.lateMinutes} นาที หัก {Math.round(late * 100)}%{i.lateFromProof ? " (จากหลักฐานไลฟ์)" : ""}
                      </Note>
                    ) : null}
                    {bonusPaidMinutes(i.bonusMinutes) > 0 ? (
                      <Note className="font-semibold text-success">
                        ไลฟ์ชดเชย +{i.bonusMinutes} นาที +{money((bonusPaidMinutes(i.bonusMinutes) / 60) * rate)} บาท{i.bonusFromProof ? " (จากหลักฐานไลฟ์)" : ""}
                      </Note>
                    ) : null}
                  </>
                )}
              </DetailRow>
            ) : null}
            <DetailRow icon={<MapPinIcon />} label="สถานที่">
              {i.room ?? "สถานที่ทำงาน"}
              {mapUrl ? (
                <a className="mt-0.5 block text-sm font-semibold text-primary underline" href={mapUrl} target="_blank" rel="noopener noreferrer">
                  เปิด Google Maps
                </a>
              ) : null}
            </DetailRow>
            {/* คิวที่ยกเลิกแล้วไม่บอกคู่ไลฟ์ (เหมือนการ์ดในรายการ) */}
            {!i.cancelled ? (
              <DetailRow icon={<UserIcon />} label={role === "mc" ? "Admin" : "Mc"}>
                {i.pairName || <span className="font-normal text-muted-foreground">{role === "mc" ? "ยังไม่มี Admin" : "ยังไม่มี Mc จอง"}</span>}
              </DetailRow>
            ) : null}
            {i.pairPhone && !i.cancelled ? (
              <DetailRow icon={<PhoneIcon />} label="เบอร์โทร">
                <a className="font-semibold text-primary underline tabular-nums" href={`tel:${telOf(i.pairPhone)}`}>{i.pairPhone}</a>
              </DetailRow>
            ) : null}
          </dl>
          {/* เฟรมไลฟ์ของช่อง + วันนี้ (ชีตเฟรม) + บรีฟการแต่งตัวที่ทีมงานแนบไว้ */}
          {!i.cancelled && (i.frame || i.brief) ? (
            <section className="mt-3 rounded-xl border bg-card p-3">
              <h3 className="mb-2 flex items-center gap-1.5 text-sm font-bold"><ShirtIcon className="size-4 text-primary" />เฟรมไลฟ์ & การแต่งตัว</h3>
              {i.frame ? <FrameMedia file={i.frame} /> : null}
              {i.brief?.note ? <p className="mt-2 text-sm leading-relaxed whitespace-pre-line">{i.brief.note}</p> : null}
              {i.brief?.images.length ? (
                <div className="mt-2 grid grid-cols-3 gap-1.5">
                  {i.brief.images.map((img) => (
                    <a key={img.path} href={img.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border">
                      {/* eslint-disable-next-line @next/next/no-img-element -- ลิงก์ชั่วคราวจาก Supabase Storage */}
                      <img src={img.url} alt="ชุดตัวอย่าง" loading="lazy" className="aspect-square w-full object-cover" />
                    </a>
                  ))}
                </div>
              ) : null}
              {!i.brief?.note && !i.brief?.images.length ? <p className="mt-2 text-xs text-muted-foreground">ยังไม่มีบรีฟการแต่งตัวสำหรับช่วงนี้</p> : null}
            </section>
          ) : null}
          {swap ? (
            <p className="mt-3 rounded-lg bg-secondary px-3 py-2 text-xs text-secondary-foreground">
              {swap.to ? `${swap.to} รับไลฟ์แทนแล้ว รอ Owner อนุมัติ` : "ขอให้คนอื่นไลฟ์แทนไว้ ยังไม่มีคนรับ"} · คิวนี้ยังเป็นของคุณ (เลิกขอได้ที่หน้าแรก)
            </p>
          ) : null}
          {tooLate ? (
            <p className="mt-3 text-xs text-muted-foreground">
              ยกเลิกผ่านเว็บไม่ได้แล้ว (เหลือไม่ถึง {minH} ชม.){" "}
              {adminChatUrl
                ? <a className="font-semibold text-primary underline" href={adminChatUrl} target="_blank" rel="noopener">ติดต่อแอดมิน</a>
                : "ติดต่อแอดมิน"}
            </p>
          ) : null}
          {night && contact ? (
            <p className="mt-3 text-xs text-muted-foreground">
              ช่วง {NIGHT_CANCEL_TEXT} ยกเลิกคิวผ่านเว็บไม่ได้ ต้องทัก LINE {contact.who} เพื่อยกเลิก{contact.url ? "" : " (ยังไม่ได้ตั้งลิงก์ ติดต่อทีมงาน)"}
            </p>
          ) : null}
          {undoUntil ? (
            <p className="mt-3 text-xs text-muted-foreground">
              ช่วง {NIGHT_CANCEL_TEXT} ปกติยกเลิกผ่านเว็บไม่ได้ แต่คิวนี้เพิ่งกด{role === "mc" ? "จอง" : "รับ"} ยกเลิกเองได้ภายใน {UNDO_MINUTES} นาที (ถึง {hmText(undoUntil)})
            </p>
          ) : null}
        </DialogBody>
      ) : null}
      <DialogActions>
        {onSwap ? <Button variant="outline" size="lg" onClick={onSwap}>ขอให้คนอื่นไลฟ์แทน</Button> : null}
        {canCancel ? (
          <Button variant="outline" size="lg" className="font-semibold text-destructive hover:text-destructive" onClick={onCancel}>ยกเลิกคิว</Button>
        ) : night && contact?.url ? (
          <Button variant="outline" size="lg" className="font-semibold text-destructive hover:text-destructive" asChild>
            <a href={contact.url} target="_blank" rel="noopener">ยกเลิกคิว: ทัก LINE</a>
          </Button>
        ) : null}
        <Button size="lg" onClick={onClose}>ปิด</Button>
      </DialogActions>
    </AppDialog>
  );
}

function CancelDialog({ item, role, cancelMinHours, adminChatUrl, onClose }: {
  item: MyItem | null;
  role: "mc" | "admin";
  cancelMinHours: number;
  adminChatUrl: string;
  onClose: (changed: boolean) => void;
}) {
  const toast = useToast();
  // เปลี่ยน item = mount ใหม่ (ใช้ key) state จึงเริ่มจากค่าตั้งต้นทุกครั้ง
  const [state, setState] = useState<"confirm" | "busy" | "done">("confirm");
  const [note, setNote] = useState(() => {
    const who = role === "admin" ? "Admin เสริมคนอื่นรับ" : "Mc คนอื่นจอง";
    return `ยกเลิกผ่านเว็บได้ก่อนเวลาไลฟ์อย่างน้อย ${cancelMinHours} ชั่วโมง ระบบจะลบ event ในปฏิทินและเปิด slot นี้ให้ ${who}ทันที หลังยกเลิกกรุณาทักแชทแจ้งแอดมินด้วย`;
  });
  const [chatUrl, setChatUrl] = useState(adminChatUrl);
  // ยกเลิกช่วงกลางคืนไม่ได้: ลิงก์ LINE ที่เซิร์ฟเวอร์ส่งมา (มี = ปุ่มยืนยันเปลี่ยนเป็นทัก LINE)
  const [nightUrl, setNightUrl] = useState("");

  async function submit() {
    if (!item) return;
    setState("busy");
    try {
      // ไม่ลองซ้ำอัตโนมัติ: ถ้าคำขอแรกสำเร็จแล้ว ครั้งที่สองจะขึ้นว่าไม่ใช่คิวของคุณ
      const res = await api<{ adminChatUrl: string; chatUrl?: string }>("/api/cancel", { role, id: item.id });
      if (!res.ok) {
        // เลยเวลา 22:00 ระหว่างเปิดหน้าต่างนี้ = เซิร์ฟเวอร์ส่งลิงก์ LINE คนดูแลมาให้ทักแทน
        if (res.chatUrl) { setChatUrl(res.chatUrl); setNightUrl(res.chatUrl); }
        setState("confirm"); setNote(res.message ?? ""); toast(res.message ?? "ยกเลิกไม่สำเร็จ", "error"); return;
      }
      if (res.adminChatUrl) setChatUrl(res.adminChatUrl);
      setNote("⚠️ อย่าลืมทักแชทแจ้งแอดมินว่ายกเลิกคิวนี้ เพื่อให้ทีมหาคนแทนได้ทัน");
    } catch {
      setNote('ไม่ได้รับคำตอบจากระบบ ปิดหน้าต่างนี้แล้วเปิด "ตารางของฉัน" ใหม่ ถ้าคิวหายไปแปลว่ายกเลิกสำเร็จแล้ว');
    }
    setState("done");
  }

  return (
    <AppDialog
      open={!!item}
      onClose={() => onClose(state === "done")}
      busy={state === "busy"}
      title={state === "done" ? "ยกเลิกคิวแล้ว" : "ยกเลิกคิวนี้?"}
      description={note}
    >
      {item ? (
        <div className="flex items-center justify-between border-y py-2.5">
          <div>
            <div className="font-semibold tabular-nums">{item.start} – {item.end}</div>
            <div className="text-xs text-muted-foreground">{fmtDayShort.format(parseKey(item.date))} | {platformOf(item)}</div>
          </div>
          <div className="text-sm text-muted-foreground">{fmtHours(item.hours)}</div>
        </div>
      ) : null}
      <DialogActions>
        {state === "done" ? (
          <>
            {chatUrl ? (
              <Button variant="outline" size="lg" asChild>
                <a href={chatUrl} target="_blank" rel="noopener">ทักแชทแอดมิน</a>
              </Button>
            ) : null}
            <Button size="lg" onClick={() => onClose(true)}>ปิด</Button>
          </>
        ) : (
          <>
            <Button variant="outline" size="lg" disabled={state === "busy"} onClick={() => onClose(false)}>ไม่ยกเลิก</Button>
            {nightUrl ? (
              <Button variant="danger" size="lg" asChild>
                <a href={nightUrl} target="_blank" rel="noopener">ทัก LINE เพื่อยกเลิก</a>
              </Button>
            ) : (
              <Button variant="danger" size="lg" disabled={state === "busy"} onClick={submit}>
                {state === "busy" ? <><Spinner />กำลังยกเลิก...</> : "ยืนยันยกเลิก"}
              </Button>
            )}
          </>
        )}
      </DialogActions>
    </AppDialog>
  );
}
