import { fail, ok, requireMe } from "@/lib/api";
import { livesMonth, myGmvData, myLiveStats, ownGmvMc } from "@/lib/my-gmv-db";

// ยอดขาย (GMV) ของตัวเอง (ตารางของฉัน > ยอดขายของฉัน) — เฉพาะ Mc ประจำ · เห็นแค่ slot ของตัวเอง
//   ?lives=YYYY-MM = ออเดอร์ / ผู้ชม ต่อคิวของเดือน (ไฟล์ "ยอดรายคิว")
export async function GET(request: Request) {
  const r = await requireMe();
  if ("res" in r) return r.res;
  const mc = await ownGmvMc(r.me);
  if (!mc) return fail("ยอดขายของตัวเองเปิดให้เฉพาะ Mc ประจำ", 403);
  try {
    const month = livesMonth(request);
    return ok(month ? await myLiveStats(mc.id, month) : await myGmvData(mc));
  } catch (err) {
    return fail(`โหลดยอดขายไม่สำเร็จ: ${(err as Error).message}`, 500);
  }
}
