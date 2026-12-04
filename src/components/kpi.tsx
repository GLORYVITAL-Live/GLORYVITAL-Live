"use client";

import { type CSSProperties, type ReactNode } from "react";
import { CountUp, RollingNumber } from "@/components/motion";
import { cn } from "@/lib/utils";

/**
 * ตัวเลขหลักของหน้าที่มีข้อมูล (หน้าแรก / สถิติไลฟ์ / Cost / ผลงาน Mc)
 *   2026-12-03 เปลี่ยนจากการ์ดแยกใบ (ไอคอนวงกลม + กราฟเล็ก) เป็นแถบเดียวแบ่งช่อง ตาม design-taste-frontend
 */

export type KpiChange = { cur: number | null; prev: number | null; neutral?: boolean; goodDown?: boolean };

/** ช่องหนึ่งในแถบตัวชี้วัด (StatStrip) */
export type StatCell = {
  key?: string;
  label: ReactNode;
  /** ใต้ชื่อ เช่น "เฉพาะ TikTok" */
  note?: ReactNode;
  /** ตัวเลขที่จัดรูปแล้ว หรือ <StatNumber /> (นับขึ้น / หมุน) */
  value: ReactNode;
  /** ใต้ตัวเลข: % เปลี่ยน (ChangeText) / หมายเหตุ */
  sub?: ReactNode;
  /** สีของตัวเลข เช่น text-success (ไม่ใส่ = สีตัวอักษร) */
  tone?: string;
};

/** ช่องว่างท้ายแถว: ช่องสุดท้ายยืดให้เต็มแถว (ไม่มีช่องโหว่) */
const fill = (total: number, cols: number) => (total % cols ? cols - (total % cols) + 1 : 1);
/** ช่องแรกกว้าง 2 ช่องถ้าทำให้ทุกแถวเต็มพอดี ไม่งั้นกว้าง 1 แล้วยืดช่องสุดท้ายแทน */
function stripLayout(n: number, cols: number) {
  if (cols > 2 && n > 1 && (n + 1) % cols === 0) return { lead: 2, last: 1 };
  if (cols === 2 && n % 2 === 1) return { lead: 2, last: 1 };
  return { lead: 1, last: fill(n, cols) };
}

/**
 * แถบตัวชี้วัด: ทุกตัวอยู่ในกล่องเดียว แบ่งช่องด้วยเส้น 1px (แทนการ์ดแยกใบที่มีไอคอนวงกลม + กราฟเล็ก · design-taste-frontend 2026-12-03)
 *   ช่องแรก = ตัวเลขนำ ใหญ่กว่าช่องอื่น · head = บรรทัดหัวกล่อง (ช่วงข้อมูล / เทียบกับอะไร) · aside = ข้อความชิดขวาของหัวกล่อง
 *   คอลัมน์ตามความกว้างกล่อง: มือถือ 2 · กลาง (≥ 42rem) ไม่เกิน 4 · กว้าง (≥ 56rem) ไม่เกิน 6 — ทุกแถวเต็ม ไม่มีช่องโหว่
 */
export function StatStrip({ cells, head, aside, lead = true, className }: {
  cells: StatCell[]; head?: ReactNode; aside?: ReactNode; lead?: boolean; className?: string;
}) {
  const n = cells.length;
  const c2 = n <= 4 ? n : n === 6 ? 3 : n % 4 === 0 ? 4 : 3;
  const c4 = n <= 6 ? n : n % 4 === 0 ? 4 : 6;
  const l0 = stripLayout(n, 2), l2 = stripLayout(n, c2), l4 = stripLayout(n, c4);
  const span = (i: number) => {
    const last = i === n - 1 && i > 0;
    const pick = (l: { lead: number; last: number }) => (i === 0 ? l.lead : last ? l.last : 1);
    return { "--s0": pick(l0), "--s2": pick(l2), "--s4": pick(l4) } as CSSProperties;
  };
  return (
    <section
      aria-label="ตัวชี้วัด"
      className={cn("@container overflow-hidden rounded-2xl border bg-card", className)}
      style={{ "--c2": `repeat(${c2}, minmax(0, 1fr))`, "--c4": `repeat(${c4}, minmax(0, 1fr))` } as CSSProperties}
    >
      {head || aside ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b px-4 py-2.5 text-xs text-muted-foreground">
          <span className="min-w-0">{head}</span>
          {aside ? <span>{aside}</span> : null}
        </div>
      ) : null}
      <div className="grid grid-cols-2 gap-px bg-border @2xl:grid-cols-(--c2) @4xl:grid-cols-(--c4)">
        {cells.map((c, i) => {
          const big = lead && i === 0;
          return (
            <div
              key={c.key ?? i} style={span(i)}
              className="flex min-w-0 flex-col items-start bg-card px-4 py-3 col-span-(--s0) @2xl:col-span-(--s2) @4xl:col-span-(--s4)"
            >
              <span className="text-xs leading-snug text-muted-foreground">
                {c.label}
                {c.note ? <span className="block text-[11px]">{c.note}</span> : null}
              </span>
              <span className={cn("leading-tight tabular-nums", big ? "mt-1 text-[26px] font-bold @4xl:text-[28px]" : "mt-0.5 text-xl font-semibold", c.tone)}>
                {c.value}
              </span>
              {c.sub ? <span className="mt-0.5 text-xs leading-snug text-muted-foreground">{c.sub}</span> : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** ตัวเลขในแถบตัวชี้วัด: นับขึ้น (CountUp) หรือหมุนทีละหลัก (roll) · ไม่มีค่า = ขีดเทา */
export function StatNumber({ value, format, roll = false, unit, empty = "–" }: {
  value: number | null; format: (n: number) => string; roll?: boolean; unit?: string; empty?: ReactNode;
}) {
  if (value === null) return <span className="text-muted-foreground">{empty}</span>;
  const Num = roll ? RollingNumber : CountUp;
  return <><Num value={value} format={format} />{unit ? <span className="ml-1 text-xs font-normal text-muted-foreground">{unit}</span> : null}</>;
}

