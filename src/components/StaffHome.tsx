"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  CalendarCheckIcon, CameraIcon, CarTaxiFrontIcon, ChevronRightIcon, ClipboardListIcon, ClockIcon, HeadsetIcon, MapPinIcon, MicIcon, ShirtIcon, WalletIcon,
} from "lucide-react";
import type { MyItem, MyResponse } from "@/lib/types";
import { fmtDayShort, fmtHours, monthKey, parseKey, todayKey } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MyRank, useMyRank } from "@/components/MyRank";
import { MyWorkRules } from "@/components/MyWorkRules";
import { LoadError, PlatformBadge, Stats, api } from "@/components/shared";
import { SwapPanel } from "@/components/Swaps";

/**
 * หน้าแรกของ Mc / Admin (ผู้ใช้ขอ 2026-12-04 — ก่อนหน้านี้น้องๆ ไม่มีหน้าสรุปงานของตัวเอง · Admin ประจำเปิดเว็บมาเจอหน้าเกือบว่าง)
 *   คิววันนี้ / พรุ่งนี้ (ไม่มี = คิวถัดไป) · เดือนนี้ (slot / ชม. / วัน / ไลฟ์แล้ว) · เกณฑ์การทำงานของฉัน (พนักงานประจำ)
 *   · งานที่ต้องทำ (หลักฐานค้าง / จองคิว / ตารางของฉัน / กฎ) · แร็งค์ (Mc)
 *   ข้อมูลจาก /api/my (ตัวเดียวกับตารางของฉัน) · ยอดเงินดูในตารางของฉัน (สูตรค่าจ้างอยู่ที่นั่นที่เดียว)
 */
export function StaffHome({ role, roles, onRole, onOpenMine, onOpenRules, onGo, onClaim, claimBuy, canBook, proofCount }: {
  role: "mc" | "admin";
  /** บัญชีที่เป็นทั้ง Mc และ Admin = สลับได้ */
  roles: ("mc" | "admin")[];
  onRole: (r: "mc" | "admin") => void;
  onOpenMine: () => void;
  onOpenRules: () => void;
  onGo: (page: "mc" | "admin" | "proof" | "frames") => void;
  /** ส่งบิลค่ารถ (Admin ประจำ) */
  onClaim?: () => void;
  /** ส่งบิลของที่ซื้อได้ด้วย (คนดูแลพร็อพ / ชุด) */
  claimBuy?: boolean;
  /** มีหน้าจอง / รับคิวผ่านเว็บ (Mc ทุกคน · Admin เสริม) */
  canBook: boolean;
  /** slot ที่ยังไม่แนบหลักฐาน (ป้ายเมนูหลักฐานไลฟ์ · Admin) */
  proofCount: number;
}) {
  const thisMonth = monthKey();
  const today = todayKey(), tomorrow = todayKey(1);
  const [data, setData] = useState<{ key: string; months: Record<string, MyResponse> } | null>(null);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const rank = useMyRank(role === "mc");

  useEffect(() => {
    let alive = true;
    const load = (m: string) => api<MyResponse>(`/api/my?role=${role}&month=${m}`).then((res) => {
      if (!res.ok) throw new Error(res.message);
      return res;
    });
    (async () => {
      const cur = await load(thisMonth);
      const months: Record<string, MyResponse> = { [thisMonth]: cur };
      // พรุ่งนี้อยู่เดือนหน้า / เดือนนี้ไม่มีคิวเหลือแล้ว = โหลดเดือนหน้าด้วย (หาคิวถัดไป)
      const left = cur.items.some((i) => !i.cancelled && i.endMs > Date.now());
      if (tomorrow.slice(0, 7) !== thisMonth || !left) {
        const next = monthKey(1);
        months[next] = await load(next).catch(() => ({ ...cur, month: next, items: [] }));
      }
      if (alive) { setData({ key: `${role}`, months }); setError(""); setNow(Date.now()); }
    })().catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [role, thisMonth, tomorrow, retry]);

  // ป้าย "กำลังไลฟ์" / "อีก X ชม." เดินเองทุกนาที
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const ready = data?.key === role ? data.months : null;
  if (!ready) {
    return error ? <LoadError title="โหลดหน้าแรกไม่สำเร็จ" message={error} onRetry={() => setRetry((n) => n + 1)} />
      : (
        <div aria-busy className="space-y-3">
          {[0, 1, 2].map((i) => <div key={i} className="h-24 rounded-xl bg-muted/60" />)}
        </div>
      );
  }

  const cur = ready[thisMonth];
  const all = Object.values(ready).flatMap((r) => r.items).filter((i) => !i.cancelled).sort((a, b) => a.startMs - b.startMs);
  const todays = all.filter((i) => i.date === today), tomorrows = all.filter((i) => i.date === tomorrow);
  const next = !todays.length && !tomorrows.length ? all.find((i) => i.endMs > now) ?? null : null;
  const platforms = [...new Set(all.map((i) => i.platform))];
  const active = cur.items.filter((i) => !i.cancelled);
  const hours = active.reduce((a, i) => a + i.hours, 0);
  const days = new Set(active.map((i) => i.date)).size;
  const done = active.filter((i) => i.endMs <= now).length;
  const hrs = (h: number) => (Number.isInteger(h) ? String(h) : h.toFixed(1));
  const isAdmin = role === "admin";

  return (
    <div className="space-y-3 pb-6">
      {roles.length > 1 ? (
        <div role="tablist" aria-label="ดูในบทบาท" data-tour="me-roles" className="inline-flex rounded-full border bg-card p-1">
          {roles.map((r) => (
            <button
              key={r} type="button" role="tab" aria-selected={r === role} onClick={() => onRole(r)}
              className={cn("cursor-pointer rounded-full px-3 py-1 text-sm font-semibold", r === role ? "bg-tint text-tint-foreground" : "text-muted-foreground")}
            >
              {r === "mc" ? "Mc" : "Admin"}
            </button>
          ))}
        </div>
      ) : null}

      {/* คิววันนี้ / พรุ่งนี้ */}
      <section data-tour="me-queue" className="rounded-xl border bg-card px-3 py-2.5">
        <h2 className="flex items-center gap-1.5 text-sm font-bold"><CalendarCheckIcon className="size-4 text-primary" aria-hidden />คิวของฉัน</h2>
        {todays.length || tomorrows.length ? (
          <>
            <DayBlock label="วันนี้" date={today} items={todays} now={now} role={role} platforms={platforms} />
            <DayBlock label="พรุ่งนี้" date={tomorrow} items={tomorrows} now={now} role={role} platforms={platforms} />
          </>
        ) : next ? (
          <DayBlock label="คิวถัดไป" date={next.date} items={all.filter((i) => i.date === next.date)} now={now} role={role} platforms={platforms} />
        ) : (
          <p className="py-2 text-sm text-muted-foreground">
            ยังไม่มีคิวที่จะถึง{canBook ? (isAdmin ? " · เลือก slot ที่รอ Admin แล้วกดรับคิวได้เลย" : " · เลือก slot ที่ว่างแล้วกดจองได้เลย") : ""}
          </p>
        )}
      </section>

      {/* คิวที่ขอให้ไลฟ์แทน (ไม่มี = ไม่แสดง) */}
      {isAdmin ? null : <SwapPanel />}

      {/* เดือนนี้ */}
      <div data-tour="me-month">
        <Stats items={[[String(active.length), "slot เดือนนี้"], [hrs(hours), "ชั่วโมง"], [String(days), "วันที่มีคิว"]]} />
        <p className="-mt-1.5 px-1 text-xs text-muted-foreground">
          ไลฟ์แล้ว {done} จาก {active.length} slot{active.length - done ? ` · รอไลฟ์อีก ${active.length - done} slot` : ""}
        </p>
      </div>

      {/* เกณฑ์การทำงานของฉัน (พนักงานประจำ) */}
      {cur.profile.workRule ? <MyWorkRules open role={role} month={thisMonth} className="mb-0" /> : null}

      {/* งานที่ต้องทำ / ทางลัด */}
      <section data-tour={isAdmin && proofCount > 0 ? "me-actions" : "me-links"} className="divide-y rounded-xl border bg-card">
        {isAdmin && proofCount > 0 ? (
          <Row icon={<CameraIcon />} warn title={`แนบหลักฐานไลฟ์ค้าง ${proofCount} slot`} sub="แนบรูปแดชบอร์ด + เวลาเริ่ม–จบจริง (ใช้ทำเบิก)" onClick={() => onGo("proof")} />
        ) : null}
        {canBook ? (
          <Row
            icon={isAdmin ? <HeadsetIcon /> : <MicIcon />} title={isAdmin ? "รับคิว Admin" : "จองคิวไลฟ์"}
            sub={isAdmin ? "slot ที่ยังรอ Admin" : "slot ที่เปิดให้จอง"} onClick={() => onGo(role)}
          />
        ) : null}
        {isAdmin && proofCount === 0 ? (
          <Row icon={<CameraIcon />} title="หลักฐานไลฟ์" sub="ไม่มีงานค้าง" onClick={() => onGo("proof")} />
        ) : null}
        {/* เฟรมไลฟ์ (ผู้ใช้ขอ 2026-12-14 ย้ายออกจากเทรนนิ่งให้เห็นง่าย) */}
        <Row icon={<ShirtIcon />} title="เฟรมไลฟ์/แต่งตัว" sub="เฟรมของแต่ละช่องช่วงนี้ · บรีฟชุด · Look แต่งหน้า" onClick={() => onGo("frames")} />
        {onClaim ? <Row icon={<CarTaxiFrontIcon />} title={claimBuy ? "ส่งบิลค่ารถ / ของที่ซื้อ" : "ส่งบิลค่ารถ"} sub={claimBuy ? "บิลกลับบ้านหลังไลฟ์ดึก · ชุด / พร็อพที่ซื้อมา" : "แนบรูปบิลกลับบ้านหลังไลฟ์ดึก · ค่ารถช่วงเช้าเว็บคิดให้"} onClick={onClaim} /> : null}
        <Row
          icon={<WalletIcon />} title="ตารางของฉัน" onClick={onOpenMine}
          sub={cur.profile.workRule ? "คิวทั้งเดือน · รายละเอียดแต่ละคิว" : "คิวทั้งเดือน · ยอดเงิน · สลิป · ใบ 50 ทวิ"}
        />
        <Row icon={<ClipboardListIcon />} title="กฎการทำงาน" sub="มาสาย · ยกเลิกคิว · ไลฟ์ชดเชย" onClick={onOpenRules} />
      </section>

      {rank ? <MyRank data={rank} /> : null}
    </div>
  );
}

function DayBlock({ label, date, items, now, role, platforms }: {
  label: string; date: string; items: MyItem[]; now: number; role: "mc" | "admin"; platforms: string[];
}) {
  return (
    <div className="mt-2">
      <h3 className="text-xs font-semibold text-muted-foreground">{label} · {fmtDayShort.format(parseKey(date))}</h3>
      {items.length ? (
        <ul className="mt-1 divide-y">
          {items.map((i) => {
            const live = i.startMs <= now && now < i.endMs, ended = i.endMs <= now;
            const left = i.startMs - now;
            return (
              <li key={i.id} className={cn("flex items-start gap-3 py-2", ended && "opacity-60")}>
                <span className="w-24 shrink-0 font-semibold tabular-nums">{i.start}–{i.end}</span>
                <span className="min-w-0 flex-1 text-xs text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-1.5">
                    <PlatformBadge name={i.platform} index={platforms.indexOf(i.platform)} />
                    <span>{fmtHours(i.hours)}</span>
                    {i.campaign ? <span className="font-medium text-foreground">{i.campaign}</span> : null}
                  </span>
                  <span className="mt-0.5 flex flex-wrap gap-x-3">
                    {i.room ? <span className="inline-flex items-center gap-1"><MapPinIcon className="size-3" aria-hidden />{i.room}</span> : null}
                    <span>{role === "mc" ? "Admin" : "Mc"}: {i.pairName || "ยังไม่มี"}</span>
                  </span>
                </span>
                <span className="shrink-0 text-xs">
                  {live ? <span className="rounded-full bg-primary px-2 py-0.5 font-semibold text-primary-foreground">กำลังไลฟ์</span>
                    : ended ? <span className="text-muted-foreground">จบแล้ว</span>
                      : left < 12 * 3600_000 ? (
                        <span className="inline-flex items-center gap-1 text-muted-foreground"><ClockIcon className="size-3" aria-hidden />อีก {leftText(left)}</span>
                      ) : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : <p className="py-1.5 text-sm text-muted-foreground">ไม่มีคิว</p>}
    </div>
  );
}

const leftText = (ms: number) => {
  const m = Math.max(1, Math.round(ms / 60_000));
  return m < 60 ? `${m} นาที` : `${Math.floor(m / 60)} ชม.${m % 60 ? ` ${m % 60} นาที` : ""}`;
};

function Row({ icon, title, sub, onClick, warn }: { icon: ReactNode; title: string; sub: string; onClick: () => void; warn?: boolean }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/60">
      <span className={cn("grid size-8 shrink-0 place-items-center rounded-full [&_svg]:size-4", warn ? "bg-warning text-warning-foreground" : "bg-secondary text-foreground")}>{icon}</span>
      <span className="min-w-0 flex-1 leading-tight">
        <span className={cn("block text-sm font-semibold", warn && "text-warning-foreground")}>{title}</span>
        <span className="block truncate text-xs text-muted-foreground">{sub}</span>
      </span>
      <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
