import { analyticsOnly, fail, inAnalytics, monthRange, ok, requireAnalytics } from "@/lib/api";
import { fetchAll } from "@/lib/data";
import { ownerSpanOf } from "@/lib/live-owners";
import { isShopeePlatform } from "@/lib/platform";
import { createAdminClient } from "@/lib/supabase/server";

// แพลนของกลุ่ม (Agency TDH / Shopee In house / Infinite / MCN) ไว้แยกยอดไลฟ์ในหน้าสถิติไลฟ์ (src/lib/live-owners.ts)
//   GET ?month=YYYY-MM หรือ ?from=YYYY-MM&to=YYYY-MM -> { spans: [{ channel, owner, startMs, endMs }] }
//       รวมคืนก่อนต้นเดือน (ไลฟ์หลังเที่ยงคืนของวันที่ 1 นับเป็นแพลนของวันก่อน)

export async function GET(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์ดูสถิติไลฟ์", "read");
  if ("res" in r) return r.res;
  const sp = new URL(request.url).searchParams;
  const { first } = monthRange(sp.get("from") ?? sp.get("month"));
  const { last } = monthRange(sp.get("to") ?? sp.get("month"));
  const dayBefore = new Date(Date.parse(`${first}T00:00:00Z`) - 86400_000).toISOString().slice(0, 10);
  const db = createAdminClient();
  try {
    const rows = await fetchAll<{ agency: string; platform: string; live_date: string; start_time: string; end_time: string }>((a, b) =>
      db.from("agency_slots").select("agency, platform, live_date, start_time, end_time")
        .gte("live_date", dayBefore).lte("live_date", last).order("id").range(a, b) as never);
    // ดูได้เฉพาะช่องทางเดียว = เฉพาะแพลนของช่องทางนั้น (ช่องใน slot: Shopee = Shopee · อื่นๆ เช่น GLORY MALL = TikTok)
    const only = analyticsOnly(r.me);
    return ok({ spans: rows.filter((x) => inAnalytics(only, isShopeePlatform(x.platform) ? "Shopee" : "TikTok")).map(ownerSpanOf) });
  } catch (err) {
    return fail((err as { message?: string }).message ?? "โหลดแพลนไม่สำเร็จ", 500);
  }
}
