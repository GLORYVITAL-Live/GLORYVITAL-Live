import { fail, ok, requireTrend } from "@/lib/api";
import { fetchAll } from "@/lib/data";
import { sessionSlots } from "@/lib/live-crew";
import { TREND_FILES_FROM, cleanTrend, locateTrend, missingTrends, trendEnd, trendTotal, type TrendRow } from "@/lib/live-trend";
import { createAdminClient } from "@/lib/supabase/server";
import { trendOwner } from "@/lib/trend-access";
import { syncTrendGmv } from "@/lib/trend-gmv-db";
import type { Me } from "@/lib/types";

// ข้อมูลราย 30 นาทีของไลฟ์ TikTok (Analytics > เจาะไลฟ์ · หน้า "เจาะไลฟ์" ของ Admin) — ไฟล์ <บัญชี>_<room id>_trend_stats.xlsx
//   สิทธิ์: src/lib/trend-access.ts (Owner ที่เข้า Data analytics ได้ · Admin ทุกคนดู + อัปโหลดได้ ลบไม่ได้)
//   GET                                  ไลฟ์ที่มีข้อมูลรายช่วงแล้ว (ล่าสุดก่อน) + ไลฟ์ในไฟล์ Export ที่ยังขาดไฟล์ (ตั้งแต่ TREND_FILES_FROM)
//   GET  ?account=<id>&started=<ISO>      ข้อมูลรายช่วงของไลฟ์นั้น + ยอดจากไฟล์ Export + คิว Mc / Admin ในช่วงไลฟ์
//   GET  ?account=<id>&started=<ISO>&slots=1  คิว Mc / Admin ของไลฟ์ที่ยังขาดไฟล์ (ช่วงไลฟ์จากไฟล์ Export)
//   POST { fileName, handle, roomId, columns, rows }  หาไลฟ์จากชื่อบัญชี + เลขไลฟ์ในชื่อไฟล์ แล้วบันทึก (ไลฟ์เดิม = แทนที่ · ยังไม่มีไฟล์ Export ก็ได้)
//   DELETE { account, started }          ลบข้อมูลรายช่วงของไลฟ์นั้น (ไลฟ์ในไฟล์ Export ไม่แตะ)
//   อัปโหลด / ลบ = GMV ของคิว Mc ในไลฟ์นั้นเปลี่ยนตาม (src/lib/trend-gmv-db.ts) หน้าหลักฐานไลฟ์ไม่ต้องกรอกเอง

const PLATFORM = "TikTok";
type SessionRow = { account_id: string; account_name: string; started_at: string; duration_sec: number; gmv: number | string; orders: number; views: number | null };
const SESSION_COLS = "account_id, account_name, started_at, duration_sec, gmv, orders, views";
const sessionOut = (s: SessionRow) => ({
  accountId: String(s.account_id), accountName: s.account_name, startedAt: new Date(s.started_at).toISOString(),
  durationSec: Number(s.duration_sec), gmv: Number(s.gmv), orders: Number(s.orders), views: s.views === null ? null : Number(s.views),
});
const iso = (v: string | null) => {
  const t = Date.parse(v ?? "");
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
/** ความยาว + GMV จากข้อมูลรายช่วง (ไลฟ์ที่ยังไม่มีในไฟล์ Export) */
const fromTrend = (startedAt: string, columns: string[], rows: TrendRow[]) => ({
  durationSec: Math.round((trendEnd(startedAt, columns, rows) - Date.parse(startedAt)) / 1000), gmv: trendTotal(columns, rows, "Attributed GMV"),
});
/** คนที่อัปโหลด / ลบ (log + "อัปโหลดโดย") · ใช้สิทธิ์ Data analytics = ชื่อ Owner · นอกนั้น = ชื่อ Admin */
const byOf = (me: Me) => (trendOwner(me) ? { role: "Owner", name: me.owner?.name || me.email } : { role: "Admin", name: me.admin?.name || me.email });

/** เติม GMV ของคิว Mc ในช่วงไลฟ์นี้ตามไฟล์ที่มีตอนนี้ คืนจำนวนคิวที่ยอดเปลี่ยน · พลาด = 0 (ข้อมูลรายช่วงบันทึกแล้ว รอบทุกชั่วโมงเติมให้อีกที) */
const fillSlots = (db: ReturnType<typeof createAdminClient>, startedAt: string, columns: string[], rows: TrendRow[], me: Me) =>
  syncTrendGmv(db, Date.parse(startedAt), trendEnd(startedAt, columns, rows), { email: me.email, ...byOf(me) })
    .then((x) => x?.length ?? 0)
    .catch((err) => { console.warn("เติม GMV จากเจาะไลฟ์ไม่สำเร็จ:", err); return 0; });

export async function GET(request: Request) {
  const r = await requireTrend("view", "บัญชีนี้ไม่มีสิทธิ์ดูหน้าเจาะไลฟ์");
  if ("res" in r) return r.res;
  const sp = new URL(request.url).searchParams;
  const db = createAdminClient();

  const account = sp.get("account"), started = iso(sp.get("started"));
  // ไลฟ์ที่ขาดไฟล์: คิว Mc / Admin ในช่วงไลฟ์ (ความยาวจากไฟล์ Export) ให้รู้ว่าไลฟ์ของใคร ต้องโหลดไฟล์ไหน
  if (account && started && sp.get("slots") === "1") {
    const { data: s, error } = await db.from("live_sessions").select("duration_sec")
      .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle();
    if (error) return fail(error.message, 500);
    if (!s) return fail("ไม่พบไลฟ์นี้ในไฟล์ Export", 404);
    const startMs = Date.parse(started);
    return ok({ slots: await sessionSlots(PLATFORM, account, startMs, startMs + Number(s.duration_sec) * 1000).catch(() => []) });
  }
  if (account && started) {
    const [{ data: t, error }, { data: s }] = await Promise.all([
      db.from("live_trends").select("room_id, columns, rows, source_file, uploaded_by, updated_at")
        .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle(),
      db.from("live_sessions").select(SESSION_COLS)
        .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle(),
    ]);
    if (error) return fail(error.message, 500);
    if (!t) return fail("ไม่พบข้อมูลรายช่วงของไลฟ์นี้ (อาจถูกลบไปแล้ว)", 404);
    const startMs = Date.parse(started);
    const rows = t.rows as TrendRow[], columns = t.columns as string[];
    // ยังไม่มีไลฟ์ในไฟล์ Export (ยังไม่อัปโหลด / ถูกลบ) = เวลาจบโดยประมาณจากข้อมูลรายช่วง
    const endMs = s ? startMs + Number(s.duration_sec) * 1000 : trendEnd(started, columns, rows);
    const slots = await sessionSlots(PLATFORM, account, startMs, endMs).catch(() => []);
    return ok({
      trend: {
        accountId: account, startedAt: started, roomId: t.room_id, columns, rows,
        sourceFile: t.source_file, uploadedBy: t.uploaded_by, updatedAt: t.updated_at,
      },
      session: s ? sessionOut(s as SessionRow) : null,
      slots,
    });
  }

  const { data, error } = await db.from("live_trends").select("account_id, started_at, room_id, updated_at")
    .eq("platform", PLATFORM).order("started_at", { ascending: false }).limit(500);
  if (error) return fail(error.message, 500);
  const list = (data ?? []).map((x) => ({ accountId: String(x.account_id), startedAt: new Date(String(x.started_at)).toISOString(), updatedAt: x.updated_at as string }));
  // ชื่อบัญชี / ความยาว / GMV จากไฟล์ Export
  const times = [...new Set(list.map((x) => x.startedAt))];
  const sessions = times.length ? await fetchAll<SessionRow>((a, b) => db.from("live_sessions")
    .select(SESSION_COLS).eq("platform", PLATFORM)
    .in("started_at", times).order("id").range(a, b) as never) : [];
  const keyOf = (accountId: string, startedAt: string) => `${accountId}|${startedAt}`;
  const byKey = new Map(sessions.map((s) => { const o = sessionOut(s); return [keyOf(o.accountId, o.startedAt), o]; }));
  // ยังไม่มีในไฟล์ Export: ความยาว / GMV จากข้อมูลรายช่วง + ชื่อบัญชีจากไลฟ์ล่าสุดของบัญชีนั้น
  const pending = list.filter((x) => !byKey.has(keyOf(x.accountId, x.startedAt)));
  const [pendingRows, names] = pending.length ? await Promise.all([
    db.from("live_trends").select("account_id, started_at, columns, rows").eq("platform", PLATFORM).in("started_at", [...new Set(pending.map((x) => x.startedAt))]),
    Promise.all([...new Set(pending.map((x) => x.accountId))].map(async (id) => {
      const { data: n } = await db.from("live_sessions").select("account_name").eq("platform", PLATFORM).eq("account_id", id)
        .order("started_at", { ascending: false }).limit(1).maybeSingle();
      return [id, n?.account_name as string | undefined] as const;
    })),
  ]) : [null, []];
  const nameOf = new Map(names);
  // ขาดไฟล์ (ผู้ใช้ขอ 2026-12-21: สีเตือนในปฏิทิน): ไลฟ์ในไฟล์ Export ตั้งแต่ TREND_FILES_FROM ที่ยังไม่มีข้อมูลรายช่วง
  //   เทียบกับไฟล์ทั้งหมดตั้งแต่วันนั้น (ไม่ใช้ list ที่ตัด 500 รายการ ไลฟ์เก่าจะได้ไม่ขึ้นว่าขาดผิด ๆ)
  const fromIso = new Date(`${TREND_FILES_FROM}T00:00:00+07:00`).toISOString();
  const [recent, haveRows] = await Promise.all([
    fetchAll<SessionRow>((a, b) => db.from("live_sessions").select(SESSION_COLS).eq("platform", PLATFORM)
      .gte("started_at", fromIso).order("id").range(a, b) as never),
    fetchAll<{ account_id: string; started_at: string }>((a, b) => db.from("live_trends").select("account_id, started_at")
      .eq("platform", PLATFORM).gte("started_at", fromIso).order("started_at").range(a, b) as never),
  ]);
  const missing = missingTrends(recent.map(sessionOut), haveRows.map((x) => ({ accountId: String(x.account_id), startedAt: String(x.started_at) })))
    .map((s) => ({ accountId: s.accountId, accountName: s.accountName, startedAt: s.startedAt, durationSec: s.durationSec, gmv: s.gmv }));
  const own = new Map((pendingRows?.data ?? []).map((x) => {
    const startedAt = new Date(String(x.started_at)).toISOString();
    return [keyOf(String(x.account_id), startedAt), fromTrend(startedAt, x.columns as string[], x.rows as TrendRow[])];
  }));
  return ok({
    lives: list.map((x) => {
      const key = keyOf(x.accountId, x.startedAt);
      const s = byKey.get(key), o = own.get(key);
      return {
        ...x, accountName: s?.accountName ?? nameOf.get(x.accountId) ?? x.accountId,
        durationSec: s?.durationSec ?? o?.durationSec ?? null, gmv: s?.gmv ?? o?.gmv ?? null,
        /** มีไลฟ์นี้ในไฟล์ Export แล้ว */
        exported: !!s,
      };
    }),
    missing,
  });
}

export async function POST(request: Request) {
  const r = await requireTrend("upload", "บัญชีนี้ไม่มีสิทธิ์อัปโหลดข้อมูลเจาะไลฟ์");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const fileName = String(body?.fileName ?? "").slice(0, 200);
  const trend = cleanTrend(body);
  if (!trend) return fail("ข้อมูลในไฟล์ไม่ครบ / รูปแบบไม่ถูกต้อง");
  // ชื่อบัญชีจากชื่อไฟล์ (ตามที่ TikTok ตั้ง) ใช้หาไลฟ์ · ตัดอักขระพิเศษกันคำค้นเพี้ยน
  const handle = trend.handle.replace(/[^A-Za-z0-9._-]/g, "");
  if (!handle) return fail("ชื่อไฟล์ต้องเป็นแบบที่ดาวน์โหลดจาก TikTok (<ชื่อบัญชี>_<เลขไลฟ์>_trend_stats.xlsx) อย่าเปลี่ยนชื่อไฟล์ จะได้รู้ว่าเป็นไลฟ์ไหน");

  const db = createAdminClient();
  const { data: acc, error: nameErr } = await db.from("live_sessions").select("account_id, account_name")
    .eq("platform", PLATFORM).or(`raw->>Nickname.eq.${handle},account_name.eq.${handle}`).order("started_at", { ascending: false }).limit(1).maybeSingle();
  if (nameErr) return fail(nameErr.message, 500);
  if (!acc) return fail(`ระบบยังไม่รู้จักบัญชี ${handle} — ให้ Owner อัปโหลดไฟล์ Export ของ TikTok ที่มีบัญชีนี้ก่อน (ครั้งเดียว)`);
  const accountId = String(acc.account_id);
  const cands = (await fetchAll<SessionRow>((a, b) => db.from("live_sessions")
    .select(SESSION_COLS).eq("platform", PLATFORM).eq("account_id", accountId)
    .order("id").range(a, b) as never)).map(sessionOut);
  const hit = locateTrend(cands, trend);
  if (!hit) return fail(`ไม่รู้ว่าไฟล์นี้เป็นไลฟ์วันไหน (${handle} เริ่ม ${trend.rows[0].t}) — ใช้ชื่อไฟล์เดิมจาก TikTok หรือให้ Owner อัปโหลดไฟล์ Export ที่มีไลฟ์นี้ก่อน`);
  const { startedAt, session } = hit;
  const accountName = session?.accountName ?? String(acc.account_name);

  const { data: had } = await db.from("live_trends").select("account_id")
    .eq("platform", PLATFORM).eq("account_id", accountId).eq("started_at", startedAt).maybeSingle();
  const by = byOf(r.me);
  const { error } = await db.from("live_trends").upsert({
    platform: PLATFORM, account_id: accountId, started_at: startedAt, room_id: trend.roomId,
    columns: trend.columns, rows: trend.rows, source_file: fileName, uploaded_by: by.name, updated_at: new Date().toISOString(),
  }, { onConflict: "platform,account_id,started_at" });
  if (error) return fail(error.message, 500);
  await db.from("booking_logs").insert({
    email: r.me.email, role: by.role, name: by.name,
    action: `อัปโหลดข้อมูลราย 30 นาที ${accountName} ไลฟ์ ${startedAt}: ${fileName} (${trend.rows.length} ช่วง${had ? " · แทนที่ของเดิม" : ""}${session ? "" : " · ยังไม่มีในไฟล์ Export"})`,
    result: "สำเร็จ",
  });
  const own = fromTrend(startedAt, trend.columns, trend.rows);
  const gmvSlots = await fillSlots(db, startedAt, trend.columns, trend.rows, r.me);
  return ok({
    live: { accountId, accountName, startedAt, durationSec: session?.durationSec ?? own.durationSec, gmv: session?.gmv ?? own.gmv, exported: !!session },
    replaced: !!had, rows: trend.rows.length, gmvSlots,
  });
}

export async function DELETE(request: Request) {
  const r = await requireTrend("remove", "บัญชีนี้ไม่มีสิทธิ์ลบข้อมูลเจาะไลฟ์");
  if ("res" in r) return r.res;
  const body = await request.json().catch(() => null);
  const account = typeof body?.account === "string" ? body.account.trim().slice(0, 100) : "";
  const started = iso(typeof body?.started === "string" ? body.started : null);
  if (!account || !started) return fail("ระบุไลฟ์ที่จะลบให้ถูกต้อง");
  const db = createAdminClient();
  const { data: old } = await db.from("live_trends").select("columns, rows")
    .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started).maybeSingle();
  const { count, error } = await db.from("live_trends").delete({ count: "exact" })
    .eq("platform", PLATFORM).eq("account_id", account).eq("started_at", started);
  if (error) return fail(error.message, 500);
  const by = byOf(r.me);
  await db.from("booking_logs").insert({
    email: r.me.email, role: by.role, name: by.name,
    action: `ลบข้อมูลราย 30 นาที ไลฟ์ ${started} บัญชี ${account}`, result: count ? "สำเร็จ" : "ไม่พบข้อมูล",
  });
  // คิวที่เคยดึงยอดจากไฟล์นี้ กลับไปใช้ยอดที่กรอกไว้เดิม (ไม่เคยกรอก = ว่าง)
  const gmvSlots = old && count ? await fillSlots(db, started, old.columns as string[], old.rows as TrendRow[], r.me) : 0;
  return ok({ deleted: count ?? 0, gmvSlots });
}
