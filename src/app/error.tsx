"use client";

import Link from "next/link";
import { useEffect } from "react";
import { BrandLogo } from "@/components/BrandLogo";
import { Button } from "@/components/ui/button";
import { UPDATE_TITLE, isChunkError, reloadForUpdate } from "@/lib/chunk-reload";

/**
 * หน้าเว็บพังระหว่างแสดงผล: บอกเป็นภาษาไทย + ลองใหม่ / กลับหน้าแรก (error ฝั่งเซิร์ฟเวอร์แจ้งทีมทางอีเมลอยู่แล้ว)
 *   โหลดไฟล์ของเว็บไม่ได้เพราะเว็บเพิ่งอัปเดต (เปิดหน้าค้างไว้แล้วกดเมนู) = รีเฟรชหน้าเองครั้งเดียว (src/lib/chunk-reload.ts)
 */
export default function Error({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const update = isChunkError(error);
  useEffect(() => {
    if (update) reloadForUpdate();
    else console.error(error);
  }, [error, update]);

  if (update) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-[520px] flex-col justify-center gap-3 px-4 py-10">
        <BrandLogo className="self-start" />
        <h1 className="text-2xl font-bold">{UPDATE_TITLE}</h1>
        <p className="text-sm text-muted-foreground">กำลังโหลดหน้าใหม่ให้ ถ้าหน้ายังไม่เปลี่ยนภายในไม่กี่วินาที กด &quot;โหลดหน้าใหม่&quot;</p>
        <div className="flex flex-wrap gap-2">
          <Button size="lg" onClick={() => location.reload()}>โหลดหน้าใหม่</Button>
        </div>
      </main>
    );
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-[520px] flex-col justify-center gap-3 px-4 py-10">
      <BrandLogo className="self-start" />
      <h1 className="text-2xl font-bold">ขออภัย หน้านี้ทำงานผิดพลาด</h1>
      <p className="text-sm text-muted-foreground">
        ลองกด &quot;ลองใหม่&quot; ก่อน ถ้ายังไม่ได้ ให้กลับหน้าแรกแล้วเข้าใหม่อีกครั้ง ถ้าเป็นซ้ำ แจ้งทีมงานพร้อมรหัสด้านล่าง
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="lg" onClick={() => retry()}>ลองใหม่</Button>
        <Button size="lg" variant="outline" asChild><Link href="/">กลับหน้าแรก</Link></Button>
      </div>
      {error.digest ? <p className="text-xs text-muted-foreground">รหัส: {error.digest}</p> : null}
    </main>
  );
}
