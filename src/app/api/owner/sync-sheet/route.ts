import { after } from "next/server";
import { fail, ok, requireOwner } from "@/lib/api";
import { diffLines } from "@/lib/sheet-diff";
import { applySheetEdits, previewSheetSync, processSheetJobs, reportSyncChanges } from "@/lib/sheet-sync";
import type { TabKey } from "@/lib/sheet";
import { groupsFor, slotGroupDenied, slotGroupOf, type SlotGroup } from "@/lib/slot-scope";
import { processSyncJobs } from "@/lib/sync";

export const maxDuration = 60;

/** ปุ่มแยกตามทีมไลฟ์ (ผู้ใช้ขอ 2026-12-07) · ไม่ระบุ = ทุกกลุ่มที่บัญชีนี้ดูแล */
const TABS: Record<SlotGroup, TabKey[]> = { tiktok: ["mc", "admin"], shopee: ["shopee"] };

// ปุ่ม "ซิงค์จากชีต TikTok" (แท็บ Deal Mc + Admin เสริม) / "ซิงค์จากชีต Shopee" (แท็บ MC Shopee) ในหน้าเจ้าของ > ตาราง slot:
//   เขียนงานค้างจากเว็บลงชีตก่อน แล้วอ่านทุกแถวในแท็บนั้นมาอัปเดตเว็บ
//   เฉพาะ Owner ที่จัดการ Mc หรือ Admin (คนที่เห็นปุ่มนี้) — ติ๊กแค่ Data analytics / หลักฐานไลฟ์ สั่งซิงค์ไม่ได้
//   { preview: true } = ดูก่อนว่าคิวไหนจะเปลี่ยนคน (ไม่เขียนอะไรลงเว็บ) → หน้าเว็บให้ยืนยันก่อนซิงค์จริง
//   ซิงค์จริง = บันทึกประวัติ + แจ้งคนที่ได้ / เสียคิว (เดิมเปลี่ยนเงียบๆ: Mc ทีโน่หลุด 8 คิวโดยไม่รู้ตัว ผู้ใช้เจอ 2026-12-07)
//   แพลตฟอร์มที่ Owner ดูแล (staff.owner_platform): ซิงค์ได้เฉพาะกลุ่มนั้น
export async function POST(req: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์ซิงค์ชีต");
  if ("res" in r) return r.res;
  const owner = r.me.owner!;
  const body = (await req.json().catch(() => ({}))) as { preview?: boolean; group?: string };
  const group = slotGroupOf(body.group);
  if (group) {
    const denied = slotGroupDenied(r.scope, group, "ซิงค์จากชีต", true);
    if (denied) return fail(denied, 403);
  }
  const tabs = (group ? [group] : groupsFor(r.scope, true)).flatMap((g) => TABS[g]);
  if (!tabs.length) return fail("บัญชีนี้ไม่มีสิทธิ์ซิงค์ชีต", 403);
  try {
    await processSheetJobs();
    if (body.preview) {
      const out = await Promise.all(tabs.map(async (tab) => {
        const { diffs, error } = await previewSheetSync(tab);
        return { tab, count: diffs.length, lines: diffLines(diffs, 150), error };
      }));
      return ok({ tabs: out });
    }
    const by = { email: r.me.email, role: "Owner", name: owner.name ?? "" };
    const out: Partial<Record<TabKey, { updated: number; created: number; removed: number; moved: number; notified: number }>> = {};
    for (const tab of tabs) {
      const x = await applySheetEdits(tab);
      const rep = await reportSyncChanges(tab, x.changes, by);
      out[tab] = { updated: x.updated, created: x.created, removed: x.removed, moved: rep.moved, notified: rep.notified };
    }
    after(() => processSyncJobs().then(() => undefined));
    return ok(out);
  } catch (err) {
    return fail("ซิงค์ไม่สำเร็จ: " + String((err as Error)?.message ?? err), 500);
  }
}
