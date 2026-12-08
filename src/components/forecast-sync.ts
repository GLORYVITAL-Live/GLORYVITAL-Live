import { api } from "@/components/shared";
import { monthLabel } from "@/lib/format";

type Toast = (message: string, kind?: "error") => void;
type Res = { written: number; filled: number; warnings: string[]; missing: string | null; skipped: string | null };

/**
 * หลังบันทึกแพลน / เรท Agency: เขียน Forecast ของเดือนนี้ในแท็บ Sum 2 ตามแพลนทันที (ผู้ใช้ขอ 2026-12-08)
 *   ไม่ต้องรอรอบ 23:00 · ล็อคแล้ว (เลยวันที่ 20 ของเดือนก่อน) = ไม่แตะ · ทำงานเบื้องหลัง ไม่บล็อกหน้าเว็บ
 */
export async function syncForecast(month: string, toast: Toast) {
  const name = monthLabel(month);
  try {
    const res = await api<Res>("/api/cost/forecast", { month, action: "plan" });
    if (!res.ok) throw new Error(res.message);
    if (res.skipped === "ล็อคแล้ว" || res.skipped === "เลยวันล็อคแล้ว") {
      toast(`Forecast ${name} ใน Sum 2 ล็อคแล้ว (หลังวันที่ 20 ของเดือนก่อน) จึงไม่แก้ตัวเลข — ส่วนที่เปลี่ยนไปใส่ใน Actual`);
      return;
    }
    if (res.skipped) throw new Error(res.skipped);
    if (res.missing) {
      toast(`${res.missing} — เพิ่มคอลัมน์ ${name} ในชีตก่อน แล้วบันทึกอีกครั้ง (หรือรอรอบ 23:00)`, "error");
      return;
    }
    toast(res.written ? `อัปเดต Forecast ${name} ใน Sum 2 แล้ว ${res.written} ช่อง` : `Forecast ${name} ใน Sum 2 ตรงกับแพลนอยู่แล้ว`);
    for (const w of res.warnings) toast(w, "error");
  } catch (err) {
    toast(`อัปเดต Sum 2 ไม่สำเร็จ: ${(err as Error).message} (ระบบลองใหม่เองตอน 23:00)`, "error");
  }
}
