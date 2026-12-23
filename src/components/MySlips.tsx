"use client";

import { useState } from "react";
import { ReceiptTextIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MySlip } from "@/lib/types";

/** สลิปโอนเงินของฉัน: 3 รอบล่าสุด (กดดูทั้งหมดได้) · เปิดดู / ดาวน์โหลด (ไฟล์ส่งผ่านเซิร์ฟเวอร์ ไม่ต้องมีสิทธิ์ Drive) */
export function MySlips({ slips }: { slips: MySlip[] }) {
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
