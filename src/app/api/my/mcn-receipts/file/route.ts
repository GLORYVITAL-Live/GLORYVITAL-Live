import { fail, requireMe } from "@/lib/api";
import { DRIVE_FILE_GONE, driveError, driveNotFound } from "@/lib/drive";
import { MCN_SQL, mcnReceiptOf } from "@/lib/mcn-receipts-db";
import { RECEIPT_TYPES, receiptExt } from "@/lib/receipts";
import { downloadReceipt } from "@/lib/receipts-db";

// เปิดดูใบเสร็จ MCN ที่ตัวเองส่ง: ?id=<mcn_receipts.id> (ส่งไฟล์ผ่านเซิร์ฟเวอร์ ไม่เปิดลิงก์ Drive)
export const maxDuration = 30;

export async function GET(request: Request) {
  const r = await requireMe();
  if ("res" in r) return r.res;
  const id = Number(new URL(request.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id <= 0) return fail("ไม่พบไฟล์นี้", 404);
  let row: Awaited<ReturnType<typeof mcnReceiptOf>>;
  try {
    row = r.me.docs?.length ? await mcnReceiptOf(r.me.email, id) : null;
  } catch (err) {
    const msg = (err as Error).message;
    return fail(msg, msg === MCN_SQL ? 409 : 500);
  }
  if (!row) return fail("ไม่มีสิทธิ์เปิดไฟล์นี้", 403);
  let bytes: Uint8Array;
  try {
    bytes = await downloadReceipt(row.drive_file_id);
  } catch (err) {
    return driveNotFound(err) ? fail(DRIVE_FILE_GONE, 404) : fail(driveError(err), 502);
  }
  const type = RECEIPT_TYPES.includes(row.mime) ? row.mime : "application/octet-stream";
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `inline; filename="receipt-${row.month}.${receiptExt(type)}"; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
