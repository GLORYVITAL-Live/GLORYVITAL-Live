import "server-only";
import { fetchAll } from "@/lib/data";
import { CURVE_COLUMNS, CURVE_MATCH_MS, curveOf, nearestTrend, type LiveCurve } from "@/lib/live-curve";
import { colAt, type TrendRow } from "@/lib/live-trend";
import type { createAdminClient } from "@/lib/supabase/server";

// โหลดไฟล์เจาะไลฟ์มาเป็นรูปร่างของไลฟ์ (src/lib/live-curve.ts) — ใช้ใน /api/live-stats (ช่วงเวลาไหนขายดี) และ campaign-data (ค่าที่คาดหวังของอันดับ Mc)

type Db = ReturnType<typeof createAdminClient>;
export type TrendShape = { startMs: number; columns: string[]; rows: TrendRow[] };

/** ไฟล์เจาะไลฟ์ (TikTok) ที่เริ่มในช่วง [fromIso, toIso) เผื่อ 15 นาที แยกตามบัญชี */
export async function loadTrendShapes(db: Db, fromIso: string, toIso: string): Promise<Map<string, TrendShape[]>> {
  const from = new Date(Date.parse(fromIso) - CURVE_MATCH_MS).toISOString(), to = new Date(Date.parse(toIso) + CURVE_MATCH_MS).toISOString();
  const rows = await fetchAll<{ account_id: string; started_at: string; columns: string[]; rows: TrendRow[] }>((a, b) => db.from("live_trends")
    .select("account_id, started_at, columns, rows").eq("platform", "TikTok").gte("started_at", from).lt("started_at", to)
    .order("started_at").order("account_id").range(a, b) as never);
  const byAccount = new Map<string, TrendShape[]>();
  for (const r of rows) {
    const k = String(r.account_id);
    // เก็บแค่ 4 คอลัมน์ที่ใช้ (ไฟล์มี ~27 คอลัมน์) ประหยัดหน่วยความจำเวลาเปิดทั้งปี
    const idx = CURVE_COLUMNS.map((c) => colAt(r.columns ?? [], c));
    const slim = (r.rows ?? []).map((x) => ({ t: x.t, v: idx.map((i) => (i < 0 ? 0 : Number(x.v[i]) || 0)) }));
    byAccount.set(k, [...(byAccount.get(k) ?? []), { startMs: Date.parse(String(r.started_at)), columns: [...CURVE_COLUMNS], rows: slim }]);
  }
  return byAccount;
}

/** รูปร่างของไลฟ์นี้จากไฟล์เจาะไลฟ์ · ไม่ใช่ TikTok / ไม่มีไฟล์ = null (ใช้การกระจายเท่า ๆ กันแบบเดิม) */
export function curveFor(shapes: Map<string, TrendShape[]>, platform: string, accountId: string, startedAt: string, durationSec: number): LiveCurve | null {
  if (platform !== "TikTok") return null;
  const t = nearestTrend(shapes.get(accountId), Date.parse(startedAt));
  return t ? curveOf(startedAt, durationSec, t.columns, t.rows) : null;
}
