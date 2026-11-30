import { analyticsOnly, fail, ok, requireOwner } from "@/lib/api";
import { mcCostReport } from "@/lib/mc-cost";

// ความคุ้มค่า Mc ในหน้า Cost (?month=YYYY-MM): ค่าจ้าง Mc เทียบยอดขายของคิวเดียวกัน — เฉพาะคนที่จัดการฝั่ง Mc ได้ (เห็นค่าจ้าง) + ดูสถิติไลฟ์ได้ (มี GMV จากไฟล์ Export)
export const maxDuration = 60;

export async function GET(request: Request) {
  const r = await requireOwner("บัญชีนี้ไม่มีสิทธิ์ดูค่าจ้าง Mc", "read");
  if ("res" in r) return r.res;
  if (!r.scope.edit.mc || !r.me.owner?.see.analytics) return fail("ดูความคุ้มค่า Mc ได้เฉพาะคนที่จัดการฝั่ง Mc (เห็นค่าจ้าง) และดูสถิติไลฟ์ได้", 403);
  try {
    const report = await mcCostReport(new URL(request.url).searchParams.get("month"));
    // ดู Data analytics ได้เฉพาะช่องทางเดียว = เฉพาะคิวของช่องทางนั้น · ตัวเลขรวม = ของช่องทางนั้น (อีกช่องทางเป็นศูนย์)
    const only = analyticsOnly(r.me);
    if (!only) return ok({ report });
    const part = report.byApp[only];
    const zero = { prev: { slots: 0, hours: 0, cost: 0, gmv: 0 }, unknown: { slots: 0, cost: 0 }, salaried: 0 };
    return ok({
      report: {
        ...report, cells: report.cells.filter((c) => c.app === only), prev: part.prev, unknown: part.unknown, salaried: part.salaried,
        byApp: { TikTok: only === "TikTok" ? part : zero, Shopee: only === "Shopee" ? part : zero },
      },
    });
  } catch (err) {
    return fail((err as Error).message, 500);
  }
}
