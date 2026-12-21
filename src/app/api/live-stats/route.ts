import { analyticsOnly, ANALYTICS_ONLY, fail, inAnalytics, ok, requireAnalytics } from "@/lib/api";
import { cleanSession, monthWindow, PLATFORMS, type LiveSession } from "@/lib/live-stats";
import { curveFor, loadTrendShapes } from "@/lib/live-curve-db";
import { loadSessions } from "@/lib/live-stats-db";
import { createAdminClient } from "@/lib/supabase/server";

// สถิติไลฟ์ (หน้าเจ้าของ > สถิติไลฟ์) เฉพาะ Owner
//   GET    ?from=ISO&to=ISO   ไลฟ์ที่เริ่มในช่วง [from, to) (ไม่เกิน 800 วัน) · ไลฟ์ TikTok ที่มีไฟล์เจาะไลฟ์มี curve (รูปร่างราย 30 นาที)
//   GET    ?months=1          เดือนที่มีข้อมูลแล้ว แยกแพลตฟอร์ม
//   POST   { fileName, sessions }  บันทึกไลฟ์จากไฟล์ Export (บัญชี + เวลาเริ่มเดิม = อัปเดตแถวเดิม)
//   DELETE { platform, month, accountId? }  ลบข้อมูลทั้งเดือนของแพลตฟอร์มนั้น (อัปไฟล์ผิด) ส่ง accountId = เฉพาะบัญชีนั้น

const MAX_DAYS = 800;

const toRow = (s: LiveSession, fileName: string, by: string) => ({
  platform: s.platform,
  account_id: s.accountId,
  account_name: s.accountName,
  title: s.title,
  started_at: s.startedAt,
  duration_sec: s.durationSec,
  gmv: s.gmv,
  orders: s.orders,
  // ไม่รู้จำนวนชิ้น (ไฟล์ไม่มีคอลัมน์) = ไม่ส่งคอลัมน์นี้: ไลฟ์เดิมคงค่าเดิมไว้ (ไม่ทับยอดจากไฟล์ที่ครบ) · ไลฟ์ใหม่ = ค่าเริ่มต้นของตาราง
  ...(s.itemsSold === null ? {} : { items_sold: s.itemsSold }),
  customers: s.customers,
  viewers: s.viewers,
  views: s.views,
  engaged_viewers: s.engagedViewers,
  avg_view_sec: s.avgViewSec,
  comments: s.comments,
  shares: s.shares,
  likes: s.likes,
  new_followers: s.newFollowers,
  add_to_cart: s.addToCart,
  impressions: s.impressions,
  clicks: s.clicks,
  raw: s.raw ?? {},
  source_file: fileName,
  uploaded_by: by,
  updated_at: new Date().toISOString(),
});

export async function GET(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์ดูสถิติไลฟ์", "read");
  if ("res" in r) return r.res;
  const sp = new URL(request.url).searchParams;
  const db = createAdminClient();
  // ดูได้เฉพาะช่องทางเดียว = ส่งเฉพาะข้อมูลของช่องทางนั้น
  const only = analyticsOnly(r.me);

  if (sp.get("months")) {
    const { data, error } = await db.from("live_session_months").select("month, platform, lives, gmv").order("month", { ascending: false });
    if (error) return fail(error.message, 500);
    return ok({
      months: (data ?? []).filter((m) => inAnalytics(only, String(m.platform)))
        .map((m) => ({ month: String(m.month), platform: String(m.platform), lives: Number(m.lives), gmv: Number(m.gmv) })),
    });
  }

  const from = Date.parse(sp.get("from") ?? ""), to = Date.parse(sp.get("to") ?? "");
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return fail("ช่วงเวลาไม่ถูกต้อง");
  if (to - from > MAX_DAYS * 86400_000) return fail(`เลือกช่วงได้ไม่เกิน ${MAX_DAYS} วัน`);

  try {
    const fromIso = new Date(from).toISOString(), toIso = new Date(to).toISOString();
    const all = await loadSessions(fromIso, toIso);
    const sessions = only ? all.filter((s) => s.platform === only) : all;
    // ไลฟ์ TikTok ที่มีไฟล์เจาะไลฟ์: แนบรูปร่างราย 30 นาที (ช่วงเวลาไหนขายดีแบ่งยอดตามเวลาจริง · ผู้ใช้ขอ 2026-12-21) · โหลดไม่ได้ = ไม่แนบ (กระจายเท่า ๆ กันแบบเดิม)
    if (!sessions.some((s) => s.platform === "TikTok")) return ok({ sessions });
    const shapes = await loadTrendShapes(db, fromIso, toIso).catch((err) => { console.warn("โหลดไฟล์เจาะไลฟ์ไม่สำเร็จ:", err); return null; });
    if (!shapes?.size) return ok({ sessions });
    return ok({
      sessions: sessions.map((s) => {
        const curve = curveFor(shapes, s.platform, s.accountId, s.startedAt, s.durationSec);
        return curve ? { ...s, curve } : s;
      }),
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}

export async function POST(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์อัปโหลดสถิติไลฟ์");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const fileName = String(body?.fileName ?? "").slice(0, 200);
  const list = Array.isArray(body?.sessions) ? body.sessions : [];
  if (!list.length) return fail("ไม่มีข้อมูลไลฟ์ให้บันทึก");
  if (list.length > 2000) return fail("ส่งได้ครั้งละไม่เกิน 2,000 ไลฟ์");
  const sessions = list.map(cleanSession);
  const bad = sessions.findIndex((s: LiveSession | null) => !s);
  if (bad >= 0) return fail(`ข้อมูลไลฟ์ลำดับที่ ${bad + 1} ไม่ครบ (แพลตฟอร์ม / บัญชี / เวลาเริ่ม / GMV)`);
  const only = analyticsOnly(r.me);
  if (only && (sessions as LiveSession[]).some((s) => s.platform !== only)) return fail(`${ANALYTICS_ONLY(only)} อัปโหลดไฟล์ของช่องทางอื่นไม่ได้`, 403);
  // ไลฟ์ซ้ำในชุดเดียวกัน (บัญชี + เวลาเริ่ม) ใช้อันหลังสุด ไม่งั้น upsert ล้ม
  const clean = [...new Map((sessions as LiveSession[]).map((s) => [`${s.platform}|${s.accountId}|${s.startedAt}`, s])).values()];

  // นับว่าใหม่กี่ไลฟ์ อัปเดตกี่ไลฟ์ (เทียบกับที่มีอยู่แล้วในช่วงเวลาเดียวกัน)
  const db = createAdminClient();
  const times = clean.map((s) => s.startedAt).sort();
  const existing = new Set<string>();
  for (let page = 0; ; page++) {
    const { data, error } = await db.from("live_sessions").select("platform, account_id, started_at")
      .gte("started_at", times[0]).lte("started_at", times[times.length - 1])
      .order("id").range(page * 1000, page * 1000 + 999);
    if (error) return fail(error.message, 500);
    for (const x of data ?? []) existing.add(`${x.platform}|${x.account_id}|${new Date(String(x.started_at)).toISOString()}`);
    if (!data || data.length < 1000) break;
  }
  const updated = clean.filter((s) => existing.has(`${s.platform}|${s.accountId}|${s.startedAt}`)).length;

  const by = r.me.owner?.name || r.me.email;
  // แยกส่งตามว่ารู้จำนวนชิ้นไหม: ส่งรวมกัน = คอลัมน์ที่บางแถวไม่มีถูกตั้งเป็น null ทั้งแถว (ทับยอดเดิม)
  for (const part of [clean.filter((s) => s.itemsSold !== null), clean.filter((s) => s.itemsSold === null)]) {
    for (let i = 0; i < part.length; i += 500) {
      const { error } = await db.from("live_sessions")
        .upsert(part.slice(i, i + 500).map((s) => toRow(s, fileName, by)), { onConflict: "platform,account_id,started_at" });
      if (error) return fail(error.message, 500);
    }
  }
  const platforms = [...new Set(clean.map((s) => s.platform))].join(", ");
  await db.from("booking_logs").insert({
    email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "",
    action: `อัปโหลดสถิติไลฟ์ ${platforms}: ${fileName} (${clean.length} ไลฟ์ ใหม่ ${clean.length - updated} / อัปเดต ${updated})`,
    result: "สำเร็จ",
  });
  return ok({ inserted: clean.length - updated, updated });
}

export async function DELETE(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์ลบสถิติไลฟ์");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const platform = PLATFORMS.find((p) => p === body?.platform);
  const month = String(body?.month ?? "");
  if (!platform || !/^\d{4}-\d{2}$/.test(month)) return fail("ระบุแพลตฟอร์มและเดือนให้ถูกต้อง");
  const only = analyticsOnly(r.me);
  if (!inAnalytics(only, platform)) return fail(`${ANALYTICS_ONLY(only!)} ลบข้อมูลของช่องทางอื่นไม่ได้`, 403);
  // accountId (ไม่บังคับ) = ลบเฉพาะบัญชีนั้น / ไม่ส่ง = ทุกบัญชีของแพลตฟอร์ม
  const accountId = typeof body?.accountId === "string" ? body.accountId.trim().slice(0, 200) : "";
  const accountName = typeof body?.accountName === "string" ? body.accountName.slice(0, 200) : "";
  const { from, to } = monthWindow(month);
  const db = createAdminClient();
  let q = db.from("live_sessions").delete({ count: "exact" })
    .eq("platform", platform).gte("started_at", from).lt("started_at", to);
  if (accountId) q = q.eq("account_id", accountId);
  const { count, error } = await q;
  if (error) return fail(error.message, 500);
  await db.from("booking_logs").insert({
    email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "",
    action: `ลบสถิติไลฟ์ ${platform}${accountId ? ` บัญชี ${accountName || accountId}` : " ทุกบัญชี"} เดือน ${month} (${count ?? 0} ไลฟ์)`, result: "สำเร็จ",
  });
  return ok({ deleted: count ?? 0 });
}
