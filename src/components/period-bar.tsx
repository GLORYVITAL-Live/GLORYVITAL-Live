"use client";

import type { ReactNode } from "react";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { IconButton } from "@/components/shared";

/**
 * แถวควบคุมของหน้าข้อมูล: มุมมอง + ‹ เดือน / ปี › ชิดซ้าย · ปุ่มส่งออกชิดขวา (design-taste-frontend 2026-12-04)
 *   เดิมปุ่มมุมมองแยกแถว และลูกศรเดือนอยู่สุดขอบซ้าย-ขวาของจอ (ต้องลากเมาส์ไกล · จอกว้างดูหลุดจากชื่อเดือน)
 *   prev / next = ลูกศรเลื่อนช่วง (ไม่ใส่ = ไม่มีปุ่ม) · picker = ตัวเลือกเดือน / ปี / ข้อความปี
 */
export function PeriodBar({ modes, picker, prev, next, actions, tour }: {
  modes?: ReactNode; picker?: ReactNode;
  prev?: { label: string; onClick: () => void; disabled?: boolean }; next?: { label: string; onClick: () => void; disabled?: boolean };
  actions?: ReactNode;
  /** ชื่อจุดสำหรับคำแนะนำการใช้เว็บ (data-tour · src/lib/tour.ts) */
  tour?: string;
}) {
  return (
    <div data-tour={tour} className="my-2 flex flex-wrap items-center gap-2">
      {modes}
      {picker ? (
        <div className="flex items-center gap-1">
          {prev ? <IconButton label={prev.label} disabled={prev.disabled} onClick={prev.onClick}><ChevronLeftIcon /></IconButton> : null}
          {picker}
          {next ? <IconButton label={next.label} disabled={next.disabled} onClick={next.onClick}><ChevronRightIcon /></IconButton> : null}
        </div>
      ) : null}
      {actions ? <div className="ml-auto flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}
