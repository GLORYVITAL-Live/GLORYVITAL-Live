import { analyticsOnly, ANALYTICS_ONLY, fail, inAnalytics, ok, requireAnalytics } from "@/lib/api";
import { fetchAll } from "@/lib/data";
import { sessionSlots } from "@/lib/live-crew";
import { cleanTrend, pickSession, type TrendRow } from "@/lib/live-trend";
import { createAdminClient } from "@/lib/supabase/server";

// ข้อมูลราย 30 นาทีของไลฟ์ TikTok (Analytics > เจาะไลฟ์) — ไฟล์ <บัญชี>_<room id>_trend_stats.xlsx
//   GET                                  ไลฟ์ที่มีข้อมูลรายช่วงแล้ว (ล่าสุดก่อน)
//   GET  ?account=<id>&started=<ISO>      ข้อมูลรายช่วงของไลฟ์นั้น + ยอดจากไฟล์ Export + คิว Mc / Admin ในช่วงไลฟ์
//   POST { fileName, handle, roomId, columns, rows }  จับคู่กับไลฟ์ในไฟล์ Export (ชื่อบัญชี + เวลาเริ่ม + Views ใกล้สุด) แล้วบันทึก (ไลฟ์เดิม = แทนที่)
//   DELETE { account, started }          ลบข้อมูลรายช่วงของไลฟ์นั้น (ไลฟ์ในไฟล์ Export ไม่แตะ)

const PLATFORM = "TikTok";
type SessionRow = { account_id: string; account_name: string; started_at: string; duration_sec: number; gmv: number | string; orders: number; views: number | null; raw: Record<string, string> | null };
const sessionOut = (s: SessionRow) => ({
  accountId: String(s.account_id), accountName: s.account_name, startedAt: new Date(s.started_at).toISOString(),
  durationSec: Number(s.duration_sec), gmv: Number(s.gmv), orders: Number(s.orders), views: s.views === null ? null : Number(s.views),
});
const iso = (v: string | null) => {
  const t = Date.parse(v ?? "");
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

export async function GET(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์ดูสถิติไลฟ์", "read");
  if ("res" in r) return r.res;
  if (!inAnalytics(analyticsOnly(r.me), PLATFORM)) return ok({ lives: [] });
  const sp = new URL(request.url).searchParams;
  const db = createAdminClient();

  const account = sp.get("account"), started = iso(sp.get("started"));
  if (account && started) {
    const [{ data: t, error }, { data: s }] = await Promise.all([
      db.from("live_trends").select("room_id, columns, rows, source_file, uploaded_by, updated_at")
        .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle(),
      db.from("live_sessions").select("account_id, account_name, started_at, duration_sec, gmv, orders, views, raw")
        .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle(),
    ]);
    if (error) return fail(error.message, 500);
    if (!t) return fail("ไม่พบข้อมูลรายช่วงของไลฟ์นี้ (อาจถูกลบไปแล้ว)", 404);
    const startMs = Date.parse(started);
    const rows = t.rows as TrendRow[];
    // ไม่มีไลฟ์ในไฟล์ Export แล้ว (ถูกลบ) = ใช้ความยาวตามข้อมูลรายช่วง
    const endMs = s ? startMs + Number(s.duration_sec) * 1000 : startMs + rows.length * 30 * 60_000;
    const slots = await sessionSlots(PLATFORM, account, startMs, endMs).catch(() => []);
    return ok({
      trend: {
        accountId: account, startedAt: started, roomId: t.room_id, columns: t.columns as string[], rows,
        sourceFile: t.source_file, uploadedBy: t.uploaded_by, updatedAt: t.updated_at,
      },
      session: s ? sessionOut(s as SessionRow) : null,
      slots,
    });
  }

  const { data, error } = await db.from("live_trends").select("account_id, started_at, room_id, updated_at")
    .eq("platform", PLATFORM).order("started_at", { ascending: false }).limit(500);
  if (error) return fail(error.message, 500);
  const list = data ?? [];
  // ชื่อบัญชี / ความยาว / GMV จากไฟล์ Export (ไลฟ์ที่ถูกลบไปแล้ว = ไม่มี)
  const times = [...new Set(list.map((x) => String(x.started_at)))];
  const sessions = times.length ? await fetchAll<SessionRow>((a, b) => db.from("live_sessions")
    .select("account_id, account_name, started_at, duration_sec, gmv, orders, views, raw").eq("platform", PLATFORM)
    .in("started_at", times).order("id").range(a, b) as never) : [];
  const byKey = new Map(sessions.map((s) => [`${s.account_id}|${new Date(s.started_at).toISOString()}`, sessionOut(s)]));
  return ok({
    lives: list.map((x) => {
      const startedAt = new Date(String(x.started_at)).toISOString();
      const s = byKey.get(`${x.account_id}|${startedAt}`);
      return {
        accountId: String(x.account_id), startedAt, accountName: s?.accountName ?? String(x.account_id),
        durationSec: s?.durationSec ?? null, gmv: s?.gmv ?? null, updatedAt: x.updated_at,
      };
    }),
  });
}

export async function POST(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์อัปโหลดสถิติไลฟ์");
  if ("res" in r) return r.res;
  const only = analyticsOnly(r.me);
  if (!inAnalytics(only, PLATFORM)) return fail(`${ANALYTICS_ONLY(only!)} อัปโหลดไฟล์ของ TikTok ไม่ได้`, 403);
  const body = await request.json().catch(() => null);
  const fileName = String(body?.fileName ?? "").slice(0, 200);
  const trend = cleanTrend(body);
  if (!trend) return fail("ข้อมูลในไฟล์ไม่ครบ / รูปแบบไม่ถูกต้อง");
  // ชื่อบัญชีจากชื่อไฟล์ (ตามที่ TikTok ตั้ง) ใช้หาไลฟ์ · ตัดอักขระพิเศษกันคำค้นเพี้ยน
  const handle = trend.handle.replace(/[^A-Za-z0-9._-]/g, "");
  if (!handle) return fail("ชื่อไฟล์ต้องเป็นแบบที่ดาวน์โหลดจาก TikTok (<ชื่อบัญชี>_<เลขไลฟ์>_trend_stats.xlsx) จะได้รู้ว่าเป็นไลฟ์ของบัญชีไหน");

  const db = createAdminClient();
  const { data: names, error: nameErr } = await db.from("live_sessions").select("account_id")
    .eq("platform", PLATFORM).or(`raw->>Nickname.eq.${handle},account_name.eq.${handle}`).limit(1);
  if (nameErr) return fail(nameErr.message, 500);
  const accountId = names?.[0]?.account_id;
  if (!accountId) return fail(`ยังไม่มีไลฟ์ของบัญชี ${handle} ในไฟล์ Export — อัปโหลดไฟล์ Export ของ TikTok (แท็บอัปโหลด) ก่อน`);
  const cands = (await fetchAll<SessionRow>((a, b) => db.from("live_sessions")
    .select("account_id, account_name, started_at, duration_sec, gmv, orders, views, raw").eq("platform", PLATFORM).eq("account_id", accountId)
    .order("id").range(a, b) as never)).map(sessionOut);
  const hit = pickSession(cands, trend);
  if (!hit) return fail(`ไม่พบไลฟ์ของ ${handle} ที่เริ่ม ${trend.rows[0].t} ในไฟล์ Export — อัปโหลดไฟล์ Export ที่มีไลฟ์นี้ก่อน`);

  const { data: had } = await db.from("live_trends").select("account_id")
    .eq("platform", PLATFORM).eq("account_id", hit.accountId).eq("started_at", hit.startedAt).maybeSingle();
  const by = r.me.owner?.name || r.me.email;
  const { error } = await db.from("live_trends").upsert({
    platform: PLATFORM, account_id: hit.accountId, started_at: hit.startedAt, room_id: trend.roomId,
    columns: trend.columns, rows: trend.rows, source_file: fileName, uploaded_by: by, updated_at: new Date().toISOString(),
  }, { onConflict: "platform,account_id,started_at" });
  if (error) return fail(error.message, 500);
  await db.from("booking_logs").insert({
    email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "",
    action: `อัปโหลดข้อมูลราย 30 นาที ${hit.accountName} ไลฟ์ ${hit.startedAt}: ${fileName} (${trend.rows.length} ช่วง${had ? " · แทนที่ของเดิม" : ""})`,
    result: "สำเร็จ",
  });
  return ok({ live: { accountId: hit.accountId, accountName: hit.accountName, startedAt: hit.startedAt, durationSec: hit.durationSec, gmv: hit.gmv }, replaced: !!had, rows: trend.rows.length });
}

export async function DELETE(request: Request) {
  const r = await requireAnalytics("บัญชีนี้ไม่มีสิทธิ์ลบสถิติไลฟ์");
  if ("res" in r) return r.res;
  const only = analyticsOnly(r.me);
  if (!inAnalytics(only, PLATFORM)) return fail(`${ANALYTICS_ONLY(only!)} ลบข้อมูลของ TikTok ไม่ได้`, 403);
  const body = await request.json().catch(() => null);
  const account = typeof body?.account === "string" ? body.account.trim().slice(0, 100) : "";
  const started = iso(typeof body?.started === "string" ? body.started : null);
  if (!account || !started) return fail("ระบุไลฟ์ที่จะลบให้ถูกต้อง");
  const db = createAdminClient();
  const { count, error } = await db.from("live_trends").delete({ count: "exact" })
    .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started);
  if (error) return fail(error.message, 500);
  await db.from("booking_logs").insert({
    email: r.me.email, role: "Owner", name: r.me.owner?.name ?? "",
    action: `ลบข้อมูลราย 30 นาที ไลฟ์ ${started} บัญชี ${account}`, result: count ? "สำเร็จ" : "ไม่พบข้อมูล",
  });
  return ok({ deleted: count ?? 0 });
}
