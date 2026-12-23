"use client";

import { useEffect, useState } from "react";
import { McnReceipts } from "@/components/McnReceipts";
import { MySlips } from "@/components/MySlips";
import { MyTawi } from "@/components/MyTawi";
import { LoadingBlock, StateBox, api } from "@/components/shared";
import { Button } from "@/components/ui/button";
import type { MySlip } from "@/lib/types";

/** หน้า "เอกสารของฉัน" ของบัญชีดูเอกสารอย่างเดียว: ใบ 50 ทวิ + สลิปโอนเงิน (กล่องเดียวกับในตารางของฉัน) + ส่งใบเสร็จของ MCN */
export function MyDocsPage() {
  const [slips, setSlips] = useState<MySlip[] | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api<{ slips: MySlip[] }>("/api/my/slips")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setSlips(res.slips); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [tick]);

  return (
    <div className="space-y-3 pb-10">
      <div className="rounded-xl bg-card empty:hidden"><MyTawi open company /></div>
      {error ? (
        <StateBox title="โหลดสลิปโอนเงินไม่สำเร็จ" action={<Button variant="outline" onClick={() => setTick((n) => n + 1)}>ลองใหม่</Button>}>{error}</StateBox>
      ) : !slips ? <LoadingBlock />
        : slips.length ? <div className="rounded-xl bg-card"><MySlips slips={slips} /></div>
          : <StateBox title="ยังไม่มีสลิปโอนเงิน">เมื่อทีมงานอัปโหลดสลิปของคุณ จะขึ้นที่หน้านี้</StateBox>}
      <div className="rounded-xl bg-card empty:hidden"><McnReceipts /></div>
    </div>
  );
}
