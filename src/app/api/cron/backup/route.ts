import { NextResponse } from "next/server";
import { alertError } from "@/lib/alert";
import { backupToDrive } from "@/lib/backup";
import { onceDaily } from "@/lib/lock";

export const maxDuration = 60;

// สำรองข้อมูลลง Google Drive ทุกวัน ~04:00 เวลาไทย — เว็บเรียกเอง (src/lib/cron-timer.ts) · GitHub Actions เป็นตัวสำรอง
//   ต้องส่ง header  Authorization: Bearer <CRON_SECRET> · วันนี้ทำไปแล้ว = ข้าม (?force=1 = ทำเลย)
//   ไม่สำเร็จ / บางตารางอ่านไม่ได้ = ส่งเมลแจ้ง (alert.ts)
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  try {
    const res = await (new URL(request.url).searchParams.has("force") ? backupToDrive() : onceDaily("backup", backupToDrive));
    if (!res) return NextResponse.json({ ok: true, skipped: "ยังไม่ถึงเวลา หรือวันนี้ทำไปแล้ว" });
    const problems = [...res.skipped, ...("error" in res.images ? [`รูป: ${res.images.error}`] : [])];
    if (problems.length) await alertError({ where: "สำรองข้อมูล (ไม่ครบ)", message: problems.join(" · ") }).catch(() => undefined);
    return NextResponse.json({ ok: true, ...res });
  } catch (err) {
    const message = String((err as Error)?.message ?? err);
    await alertError({ where: "สำรองข้อมูล", message }).catch(() => undefined);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
