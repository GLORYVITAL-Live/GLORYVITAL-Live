import { fail, ok, requireMe } from "@/lib/api";
import { cancelSwap, claimSwap, mySwaps, requestSwap, unclaimSwap } from "@/lib/swaps-db";

// ขอให้คนอื่นไลฟ์แทน ฝั่ง Mc (src/lib/swaps-db.ts) — คนที่กดมาจากบัญชีที่ login เท่านั้น
//   GET  คำขอของฉัน / คิวที่ขอให้แทน / ที่รับไว้
//   POST { action: "request", slotId, note } · { action: "cancel" | "claim" | "unclaim", id }

const NOT_MC = "ใช้ได้เฉพาะบัญชี Mc";

export async function GET() {
  const r = await requireMe();
  if ("res" in r) return r.res;
  if (!r.me.mc) return fail(NOT_MC, 403);
  try {
    return ok({ swaps: await mySwaps(r.me.mc) });
  } catch (err) {
    return fail("โหลดคำขอให้ไลฟ์แทนไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}

export async function POST(request: Request) {
  const r = await requireMe();
  if ("res" in r) return r.res;
  if (!r.me.mc) return fail(NOT_MC, 403);
  const body = await request.json().catch(() => null);
  const id = Number(body?.action === "request" ? body?.slotId : body?.id);
  if (!Number.isInteger(id) || id < 1) return fail("ข้อมูลไม่ถูกต้อง");
  try {
    const res = body.action === "request" ? await requestSwap(r.me, id, body.note)
      : body.action === "cancel" ? await cancelSwap(r.me, id)
        : body.action === "claim" ? await claimSwap(r.me, id)
          : body.action === "unclaim" ? await unclaimSwap(r.me, id) : null;
    if (!res) return fail("ไม่รู้จักคำสั่งนี้");
    return res.ok ? ok({ message: res.message }) : fail(res.message);
  } catch (err) {
    return fail("ทำรายการไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}
