import { after } from "next/server";
import { fail, ok, requireOwner } from "@/lib/api";
import { decideSwap, ownerSwaps } from "@/lib/swaps-db";
import { processSyncJobs } from "@/lib/sync";

// คำขอให้คนอื่นไลฟ์แทน ฝั่ง Owner (การ์ดในหน้าแรก) — ดูได้อย่างเดียวก็เห็น · อนุมัติ = Owner ที่จัดการฝั่ง Mc ได้

export async function GET() {
  const r = await requireOwner(undefined, "read");
  if ("res" in r) return r.res;
  if (!r.scope.mc) return ok({ swaps: null, canEdit: false });
  try {
    return ok({ swaps: await ownerSwaps(r.scope.platform), canEdit: r.scope.edit.mc });
  } catch (err) {
    return fail("โหลดคำขอให้ไลฟ์แทนไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}

/** { id, approve } */
export async function POST(request: Request) {
  const r = await requireOwner();
  if ("res" in r) return r.res;
  if (!r.scope.mc) return fail("บัญชีนี้ไม่มีสิทธิ์จัดการฝั่ง Mc", 403);
  const body = await request.json().catch(() => null);
  const id = Number(body?.id);
  if (!Number.isInteger(id) || id < 1 || typeof body?.approve !== "boolean") return fail("ข้อมูลไม่ถูกต้อง");
  try {
    const res = await decideSwap(r.me, r.scope.platform, id, body.approve);
    if (!res.ok) return fail(res.message);
    // ย้ายคิวแล้ว: ลงปฏิทินของทั้งสองคน + เขียนชีต (DB trigger จดงานเขียนชีตไว้ให้แล้ว)
    if (body.approve) after(() => processSyncJobs().then(() => undefined));
    return ok({ message: res.message });
  } catch (err) {
    return fail("ทำรายการไม่สำเร็จ: " + ((err as Error)?.message ?? err), 500);
  }
}
