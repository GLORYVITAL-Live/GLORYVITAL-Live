import { fmtDayShort, parseKey } from "@/lib/format";
import { platformLabel } from "@/lib/platform";

// ข้อความแจ้งเตือน "คิวของคุณเปลี่ยน" แบบเทียบก่อน / หลังทั้งวัน (ผู้ใช้ขอ 2026-12-22)
//   เช่น "คิว Mc วันนี้ (อ. 22 ธ.ค.) เพิ่มจาก 1 slot เป็น 2 slot" · เดิม 09:30–11:30 · ใหม่ 09:30–11:30, 11:30–13:30
//   ไฟล์นี้คิดเลข + ข้อความอย่างเดียว (เทสได้) · รวบการแก้ + ส่งจริง = notifySlotChanges ใน notifications.ts

export type DaySlot = { id: number; platform: string; live_date: string; start_time: string; end_time: string };
/** slot ที่ถูกแก้ของคนคนหนึ่ง: ก่อนแก้เป็นคิวของเขาที่วัน / เวลาไหน (null = ก่อนแก้ยังไม่ใช่คิวของเขา) */
export type Touched = Map<number, DaySlot | null>;
export type DayChange = { date: string; before: DaySlot[]; after: DaySlot[]; /** คิวที่หายไปเพราะถูกแคน */ cancelled: DaySlot[] };

const hm = (t: string) => String(t).slice(0, 5);
const startMs = (s: DaySlot) => Date.parse(`${s.live_date}T${hm(s.start_time)}:00+07:00`);
const byTime = (a: DaySlot, b: DaySlot) => hm(a.start_time).localeCompare(hm(b.start_time)) || a.platform.localeCompare(b.platform);
const same = (a: DaySlot[], b: DaySlot[]) => a.length === b.length
  && a.every((x, i) => hm(x.start_time) === hm(b[i].start_time) && hm(x.end_time) === hm(b[i].end_time) && x.platform === b[i].platform);

/**
 * วันที่คิวของคนนี้เปลี่ยนจริง เรียงตามวัน
 *   now = คิวทั้งหมดของเขาตอนนี้ (ไม่รวมที่ยกเลิก) ในวันที่เกี่ยวข้อง · คิวที่ไม่ได้แก้นับอยู่ทั้งก่อนและหลัง
 *   แก้ไปแล้วแก้กลับ = ไม่เปลี่ยน · คิวที่เริ่มไลฟ์ไปแล้วทั้งก่อนและหลังแก้ = ไม่นับว่าเปลี่ยน (แก้ย้อนหลัง)
 */
export function dayChanges(touched: Touched, now: DaySlot[], cancelledIds: ReadonlySet<number>, at: number): DayChange[] {
  const current = new Map(now.map((s) => [s.id, s]));
  const live = new Map<number, DaySlot | null>();
  for (const [id, before] of touched) {
    const after = current.get(id) ?? null;
    if ([before, after].some((s) => s && startMs(s) > at)) live.set(id, before);
  }
  const old = [...now.filter((s) => !live.has(s.id)), ...[...live.values()].filter((s): s is DaySlot => !!s)];
  const dates = new Set([...live].flatMap(([id, before]) => [before?.live_date, current.get(id)?.live_date]).filter((d): d is string => !!d));
  return [...dates].sort().flatMap((date) => {
    const before = old.filter((s) => s.live_date === date).sort(byTime), after = now.filter((s) => s.live_date === date).sort(byTime);
    if (same(before, after)) return [];
    return [{ date, before, after, cancelled: before.filter((s) => live.has(s.id) && cancelledIds.has(s.id)) }];
  });
}

/** "09:30–11:30, 11:30–13:30 GLORY VITAL · 20:00–22:00 Shopee" (ช่องเดียวกันติดกัน = บอกชื่อช่องครั้งเดียว) */
export function timesText(slots: DaySlot[]) {
  const groups: { platform: string; times: string[] }[] = [];
  for (const s of slots) {
    const time = `${hm(s.start_time)}–${hm(s.end_time)}`, last = groups.at(-1);
    if (last?.platform === s.platform) last.times.push(time);
    else groups.push({ platform: s.platform, times: [time] });
  }
  return groups.map((g) => `${g.times.join(", ")} ${platformLabel(g.platform)}`).join(" · ");
}

/** "วันนี้ (อ. 22 ธ.ค.)" / "พรุ่งนี้ (พ. 23 ธ.ค.)" / "ศ. 25 ธ.ค." */
function dayText(date: string, at: number) {
  const key = (n: number) => new Date(at + 7 * 3600_000 + n * 86400_000).toISOString().slice(0, 10);
  const day = fmtDayShort.format(parseKey(date));
  return date === key(0) ? `วันนี้ (${day})` : date === key(1) ? `พรุ่งนี้ (${day})` : day;
}

/** "เพิ่มจาก 1 slot เป็น 2 slot" / "ลดจาก 2 slot เหลือ 1 slot" / "เปลี่ยนเวลา" */
function changeWord({ before: b, after: a }: DayChange) {
  if (a.length > b.length) return `เพิ่มจาก ${b.length} slot เป็น ${a.length} slot`;
  if (a.length < b.length) return `ลดจาก ${b.length} slot เหลือ ${a.length} slot`;
  const times = (x: DaySlot[]) => x.map((s) => `${hm(s.start_time)}-${hm(s.end_time)}`).join();
  return `${times(a) === times(b) ? "เปลี่ยนช่องไลฟ์" : "เปลี่ยนเวลา"} (${a.length} slot เท่าเดิม)`;
}

const MAX_DAYS = 6;

/** หัวข้อ + เนื้อหาแจ้งเตือน (label = "Mc" / "Admin") · ไม่มีอะไรเปลี่ยน = null */
export function changeNote(label: string, days: DayChange[], at: number): { title: string; body: string } | null {
  if (!days.length) return null;
  if (days.length === 1) {
    const [d] = days;
    const day = dayText(d.date, at);
    if (!d.before.length) return { title: `คุณได้คิว ${label} ใหม่ ${day} ${d.after.length} slot`, body: timesText(d.after) };
    if (!d.after.length) {
      const all = d.cancelled.length === d.before.length;
      return { title: `คิว ${label} ของคุณ ${day} ${all ? "ถูกยกเลิก (แคน)" : "ถูกเอาออก"} ${d.before.length} slot`, body: `เดิม ${timesText(d.before)}\nวันนั้นคุณไม่มีคิว ${label} แล้ว` };
    }
    return {
      title: `คิว ${label} ของคุณ ${day} ${changeWord(d)}`,
      body: [`เดิม ${timesText(d.before)}`, `ใหม่ ${timesText(d.after)}`, d.cancelled.length ? `ถูกยกเลิก (แคน) ${timesText(d.cancelled)}` : ""].filter(Boolean).join("\n"),
    };
  }
  const count = (k: "before" | "after") => days.reduce((n, d) => n + d[k].length, 0);
  const title = days.every((d) => !d.before.length) ? `คุณได้คิว ${label} ใหม่ ${count("after")} slot (${days.length} วัน)`
    : days.every((d) => !d.after.length) ? `คิว ${label} ของคุณ${days.every((d) => d.cancelled.length === d.before.length) ? "ถูกยกเลิก (แคน)" : "ถูกเอาออก"} ${count("before")} slot (${days.length} วัน)`
      : `คิว ${label} ของคุณเปลี่ยน ${days.length} วัน`;
  const line = (d: DayChange) => {
    const day = dayText(d.date, at);
    if (!d.before.length) return `${day}: คิวใหม่ ${d.after.length} slot ${timesText(d.after)}`;
    if (!d.after.length) return `${day}: ${d.cancelled.length === d.before.length ? "ถูกแคน" : "ถูกเอาออก"} ${d.before.length} slot ${timesText(d.before)}`;
    return `${day}: ${changeWord(d)}\nเดิม ${timesText(d.before)}\nใหม่ ${timesText(d.after)}`;
  };
  const lines = days.slice(0, MAX_DAYS).map(line);
  // วันที่มีหลายบรรทัด (เดิม / ใหม่) = เว้นบรรทัดระหว่างวัน
  return { title, body: lines.join(lines.some((x) => x.includes("\n")) ? "\n\n" : "\n") + (days.length > MAX_DAYS ? `\nและอีก ${days.length - MAX_DAYS} วัน ดูในตารางของฉัน` : "") };
}