"use client";

import { Fragment, useEffect, useState } from "react";
import type { DropRow, OwnerDetail, OwnerPerson, OwnerSummary, PeriodChange, ProofInfo } from "@/lib/types";
import { fmtDayMonth, fmtDayShort, monthKey, monthLabel, money, num, parseKey, todayKey } from "@/lib/format";
import { fmtGmv } from "@/lib/gmv";
import { bonusPaidMinutes, lateCut, slotPay, tiersLabel } from "@/lib/pay";
import { hasRateOf, itemRate, payOfItems, rateOf, shopeeRateOf, travelOf, type PayType } from "@/lib/owner-pay";
import { MCN_CLAIM_NAME, mcnPart, mcnSlotMoney, mcnTotals } from "@/lib/mcn-calc";
import { payOnText, payRounds, restat, roundText, type PayRound } from "@/lib/pay-rounds";
import { useLocal, writeLocal } from "@/lib/hooks";
import { ChevronRightIcon, LockIcon, LockOpenIcon } from "lucide-react";
import { SortHead, sortRows, STICKY_CELL, STICKY_HEAD, type SortState } from "@/components/SortHead";
import type { Cell, ExportBook, ExportSheet, RowStyle } from "@/lib/export";
import { ExportMenu } from "@/components/ExportMenu";
import { PayCheck } from "@/components/PayCheck";
import { DatePicker } from "@/components/date-picker";
import { AdminLateDialog, type AdminLateTarget } from "@/components/AdminLateDialog";
import { ReceiptPanel } from "@/components/ReceiptPanel";
import { SlipPanel } from "@/components/SlipPanel";
import { TawiPanel } from "@/components/TawiPanel";
import { AppDialog, DialogActions, DialogBody, LoadError, LoadingBlock, MonthNav, Notice, Stats, api, useConfirm, useToast } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableFooter, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";

// สูตรค่าจ้าง (เรทรายคน / เรท Shopee / ปัดทีละคิว) อยู่ใน src/lib/owner-pay.ts — ใช้ร่วมกับแดชบอร์ดหน้าแรก
type Type = PayType;

/** "750" / "750 · Shopee 500" (มีคิว Shopee ที่คิดเรทต่างจากเรทหลัก) */
function rateLabel(data: OwnerSummary, type: Type, name: string) {
  const main = rateOf(data, type, name), shopee = shopeeRateOf(data, type, name);
  if (!shopee || shopee === main) return main || "";
  return main ? `${main} · Shopee ${shopee}` : `Shopee ${shopee}`;
}

/** ชั่วโมงรายวันของคนหนึ่ง (ไม่นับคิวที่ยกเลิก) */
function dailyOf(data: OwnerSummary, type: Type, name: string) {
  const byDate = new Map<string, { date: string; slots: number; hours: number }>();
  for (const d of data.details) {
    if (d.type !== type || d.name !== name || d.cancelled) continue;
    const x = byDate.get(d.date) ?? { date: d.date, slots: 0, hours: 0 };
    x.slots++;
    x.hours += d.hours;
    byDate.set(d.date, x);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const shortTime = (t: string) => String(t || "").replace(/^0(\d):/, "$1:");
const round2 = (n: number) => Math.round(n * 100) / 100;

// หลักฐานไลฟ์: เวลาเริ่ม–จบจริง (เวลาไทย) + ลิงก์เปิดรูป
const hms = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
const proofTime = (p: ProofInfo) => `${hms.format(new Date(p.startedAt))}–${hms.format(new Date(p.endedAt))}`;
const proofUrl = (p: ProofInfo) => `/api/proofs/image?id=${p.id}`;

/** นาทีสายสำหรับไฟล์ที่ส่งออก เช่น "12" / "10 (จากหลักฐาน)" */
const lateText = (d: OwnerDetail) => (d.lateMinutes ? `${d.lateMinutes}${d.lateFromProof ? " (จากหลักฐาน)" : ""}` : "");

/** ไม่ต้องแนบหลักฐาน เพราะอะไร (Mc ประจำ / คิว Shopee) */
const noProofText = (d: OwnerDetail) => (d.shopee ? "ไม่ต้องแนบ (คิว Shopee)" : "ไม่ต้องแนบ (Mc ประจำ)");

/** ลิงก์โฟลเดอร์ Drive ที่รวมหลักฐานทั้งเดือนของ Mc (จากคิวไหนก็ได้ที่อัปขึ้น Drive แล้ว) */
const monthFolderOf = (items: OwnerDetail[]) => items.find((d) => d.proof?.driveFolderUrl)?.proof?.driveFolderUrl ?? null;
const monthFolderText = (items: OwnerDetail[]) =>
  monthFolderOf(items)
    ?? (items.length && items.every((d) => d.noProof) ? noProofText(items[0])
      : items.some((d) => d.proof?.driveUrl) ? "อยู่ใน Drive แล้ว (ดูลิงก์รายคิว)"
        : items.some((d) => d.proof) ? "ยังไม่ได้อัปขึ้น Drive" : "ยังไม่มีหลักฐาน");

/** คิวที่ไม่ถูกยกเลิกของคนหนึ่ง เรียงตามเวลา */
const slotsOf = (data: OwnerSummary, type: Type, name: string) =>
  data.details.filter((d) => d.type === type && d.name === name && !d.cancelled).sort((a, b) => a.startMs - b.startMs);
/** คิวที่ยกเลิกของคนหนึ่ง ("แคน" ในชีต + กดยกเลิกผ่านเว็บ) */
const cancelsOf = (data: OwnerSummary, type: Type, name: string) =>
  data.details.filter((d) => d.type === type && d.name === name && d.cancelled).sort((a, b) => a.startMs - b.startMs);
const fmtAt = new Intl.DateTimeFormat("th-TH", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Bangkok" });
/** ยกเลิกล่วงหน้านานแค่ไหน เช่น "19 วัน" / "5 ชม." */
const leadText = (msBefore: number) =>
  msBefore >= 86400_000 ? `${Math.floor(msBefore / 86400_000)} วัน` : `${Math.max(0, Math.round(msBefore / 3600_000))} ชม.`;
const cancelText = (d: OwnerDetail) => (d.cancelledAt
  ? `ยกเลิกผ่านเว็บ ${fmtAt.format(new Date(d.cancelledAt))} (ก่อนไลฟ์ ${leadText(d.startMs - Date.parse(d.cancelledAt))})`
  : `${d.status || "แคน"} (ในชีต)`);
/** ยอด GMV รวมของคิว (เฉพาะ slot ที่กรอกแล้ว) count = จำนวน slot ที่กรอก หรือรวมอยู่ในยอดของ slot ถัดไป (ไลฟ์ต่อเนื่องคนเดียว) */
const gmvOf = (items: OwnerDetail[]) => {
  const filled = items.filter((d) => d.gmv !== null);
  return { total: filled.reduce((a, d) => a + d.gmv!, 0), count: filled.length + items.filter((d) => d.gmv === null && d.gmvCoveredBy).length };
};

// ---------- ส่งออก (Microsoft Excel / Google Sheet ผ่าน ExportMenu) ----------

/** ตารางเดียว -> ไฟล์ (แผ่นงานเดียว แถวแรกเป็นหัวตาราง) */
const book = (title: string, sheet: string, rows: unknown[][]): ExportBook =>
  ({ title, sheets: [{ name: sheet, rows: rows as Cell[][] }] });

/** ช่วงวันของข้อมูลชุดนี้: รอบเบิกที่เลือก (เดือนที่เบิก 2 รอบ) หรือทั้งเดือน */
const spanOf = (data: OwnerSummary) => {
  if (data.round) return { first: data.round.from, last: data.round.to };
  const [y, m] = data.month.split("-").map(Number);
  return { first: `${data.month}-01`, last: `${data.month}-${String(new Date(y, m, 0).getDate()).padStart(2, "0")}` };
};
/** ต่อท้ายชื่อไฟล์ / หัวเรื่อง เมื่อดูเฉพาะรอบ: " (26–31 ธ.ค.)" */
const roundTag = (data: OwnerSummary) => (data.round ? ` (${roundText(data.round)})` : "");

// เฉพาะฝั่งที่ Owner คนนี้มีสิทธิ์ (ใช้ทั้งตารางบนหน้าจอและไฟล์ที่ส่งออก)
const groups = (data: OwnerSummary): [Type, OwnerPerson[]][] => {
  const out: [Type, OwnerPerson[]][] = [];
  if (data.scope?.mc !== false) out.push(["Mc", data.mc]);
  if (data.scope?.admin !== false) out.push(["Admin", data.admin]);
  return out;
};
// ฝั่งที่ดูได้อย่างเดียว: เซิร์ฟเวอร์ไม่ส่งค่าจ้าง / Commit มา -> ซ่อนคอลัมน์เงิน
const payHiddenOf = (data: OwnerSummary, type: Type) => !!data.payHidden?.[type === "Mc" ? "mc" : "admin"];
const payHiddenAll = (data: OwnerSummary) => groups(data).every(([t]) => payHiddenOf(data, t));
const dropCols = (rows: unknown[][], cols: number[]) => rows.map((r) => r.filter((_, i) => !cols.includes(i)));

/** GMV/ชม. ของคิวที่มียอด (กรอกเอง หรือรวมอยู่ในยอดของคิวถัดไป) */
const gmvPerHour = (items: OwnerDetail[]) => {
  const g = gmvOf(items);
  const hours = items.filter((d) => d.gmv !== null || d.gmvCoveredBy).reduce((a, d) => a + d.hours, 0);
  return g.count && hours ? round2(g.total / hours) : "";
};

function summaryBook(data: OwnerSummary) {
  const rows: unknown[][] = [[
    "ประเภท", "ชื่อ", "จำนวน slot", "ชั่วโมงรวม", "จำนวนวัน", "ยกเลิก", "slot ที่สาย", "ไลฟ์ชดเชย (นาที)",
    "หลักฐาน (แนบแล้ว/ต้องแนบ)", "GMV", "GMV/ชม.", "ชม. ช่วง Campaign",
    "ชั่วโมงที่ได้เงิน", "Commit", "ค่าจ้าง/ชม.", "ค่ารถ", "ยอดเงิน",
  ]];
  for (const [type, people] of groups(data)) for (const r of people) {
    const paid = hasRateOf(data, type, r.name);
    const commit = r.commit
      ? `${tiersLabel(r.commit.baseRate, r.commit.tiers)} (${r.commit.tier ? `ถึง ${r.commit.tier.hours}+ ชม.` : "ยังไม่ถึงเทียร์แรก"})`
      : "";
    const items = slotsOf(data, type, r.name);
    const need = items.filter((d) => !d.noProof); // ไม่นับคิวของ Mc ประจำ (ไม่ต้องแนบ)
    const gmv = gmvOf(items);
    rows.push([
      type, r.payTo ? `${r.name} (จ่ายผ่าน ${r.payTo})` : r.name, r.slots, r.hours, r.days, r.cancelled, r.lateSlots, r.bonusMinutes || "",
      need.length ? `${need.filter((d) => d.proof).length}/${need.length}` : "ไม่ต้องแนบ",
      gmv.count ? round2(gmv.total) : "", gmvPerHour(items),
      round2(items.filter((d) => d.campaign).reduce((a, d) => a + d.hours, 0)) || "",
      r.paidHours, commit, paid ? rateLabel(data, type, r.name) : r.salaried ? "เงินเดือน" : "",
      items.reduce((a, d) => a + travelOf(d), 0) || "", paid ? payOfItems(data, type, items) : "",
    ]);
  }
  // คอลัมน์ค่ารถ: เฉพาะเดือนที่มีคนได้ค่ารถ
  const drop = [...(payHiddenAll(data) ? [13, 14, 15, 16] : []), ...(hasTravel(data) ? [] : [15])];
  return book(`GLORY สรุป ${data.month}${roundTag(data)}`, "สรุป", drop.length ? dropCols(rows, drop) : rows);
}

/** เดือนนี้มีคิวที่ได้ค่ารถไหม (ไม่มี = ไม่ใส่คอลัมน์ค่ารถในไฟล์) */
const hasTravel = (data: OwnerSummary) => data.details.some((d) => d.travel && !d.cancelled);

// ใบสรุปค่าจ้างรายคน: ทุกคิวของแต่ละคน + แถวรวมต่อคน (ไม่นับคิวที่ยกเลิก หักมาสายตามกฎ + ไลฟ์ชดเชย)
function payrollBook(data: OwnerSummary) {
  const rows: unknown[][] = [["ชื่อ", "Platform", "วันที่", "เริ่ม", "จบ", "Campaign", "ชั่วโมง", "สาย (นาที)", "หัก", "ชดเชย (นาที)", "ค่าจ้าง/ชม.", "ค่ารถ", "ยอดเงิน", "GMV", "ไลฟ์จริง (หลักฐาน)", "แนบโดย", "ลิงก์หลักฐาน (Google Drive)"]];
  for (const [type, people] of groups(data)) {
    let groupHours = 0, groupMoney = 0, groupTravel = 0, groupGmv = 0, groupGmvCount = 0;
    for (const p of people) {
      const paid = hasRateOf(data, type, p.name);
      const items = slotsOf(data, type, p.name);
      if (!items.length) continue;
      const gmv = gmvOf(items);
      let h = 0, m = 0, tr = 0;
      for (const d of items) {
        const hrs = round2(d.hours);
        const cut = lateCut(d.lateMinutes);
        const bonus = bonusPaidMinutes(d.bonusMinutes);
        // ปัดเงินทีละคิวแล้วรวม (ตัวเลขเดียวกับไฟล์เบิก / หน้าจอ) · เรทของคิวนี้ (คิว Shopee = เรท Shopee ถ้าตั้งแยก) + ค่ารถของคิวนี้
        const rate = itemRate(data, type, d);
        const pay = slotPay(d.hours, d.lateMinutes, d.bonusMinutes, rate) + travelOf(d);
        h += hrs;
        m += pay;
        tr += travelOf(d);
        rows.push([
          p.name, d.platform, fmtDayMonth.format(parseKey(d.date)), shortTime(d.start), shortTime(d.end), d.campaign, hrs,
          lateText(d), cut ? `${Math.round(cut * 100)}%` : "",
          bonus ? `+${d.bonusMinutes} (คิด ${bonus})${d.bonusFromProof ? " จากหลักฐาน" : ""}` : "", rate || "", d.travel || "", rate ? pay : "",
          d.gmv ?? (d.gmvCoveredBy ? `รวมในคิว ${d.gmvCoveredBy}` : ""),
          d.proof ? proofTime(d.proof) : d.noProof ? noProofText(d) : "ยังไม่มีหลักฐาน",
          d.proof?.by ?? "",
          d.proof ? d.proof.driveUrl ?? "ยังไม่ได้อัปขึ้น Drive" : "",
        ]);
      }
      rows.push([
        `รวม ${p.name}`, `${items.length} slot`, "", "", "", "", round2(h), "", "", "", "", tr || "", paid ? m : "",
        gmv.count ? round2(gmv.total) : "", "", "",
        // คอลัมน์ลิงก์หลักฐาน: โฟลเดอร์รวมหลักฐานทั้งเดือนของ Mc คนนี้ใน Google Drive
        type === "Mc" ? monthFolderText(items) : "",
      ], []);
      groupHours += h;
      groupMoney += m;
      groupTravel += tr;
      groupGmv += gmv.total;
      groupGmvCount += gmv.count;
    }
    rows.push([
      `รวม ${type} ทั้งหมด`, "", "", "", "", "", round2(groupHours), "", "", "", "", groupTravel || "", groupMoney || "", groupGmvCount ? round2(groupGmv) : "",
    ], []);
  }
  // คอลัมน์ค่ารถ: เฉพาะเดือนที่มีคนได้ค่ารถ
  const noTravel = hasTravel(data) ? [] : [11];
  return payHiddenAll(data)
    ? book(`GLORY ใบสรุปรายคน ${data.month}${roundTag(data)}`, "สรุปรายคน", dropCols(rows, [10, 11, 12]))
    : book(`GLORY ใบสรุปค่าจ้างรายคน ${data.month}${roundTag(data)}`, "ค่าจ้างรายคน", noTravel.length ? dropCols(rows, noTravel) : rows);
}

// ---------- ไฟล์เบิก: รายคน (Mc / Admin) + ตารางคุม Advance Payment (หน้าตาเดียวกับเอกสารที่ทีมใช้) ----------

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-09-01" -> "1/9/2026" */
const dmy = (d: string) => `${Number(d.slice(8))}/${Number(d.slice(5, 7))}/${d.slice(0, 4)}`;
/** วันที่จัดทำ เช่น "10 Oct 2026" (เวลาไทย) */
const madeOn = () => {
  const t = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
  return `${Number(t.slice(8))} ${MONTHS_EN[Number(t.slice(5, 7)) - 1]} ${t.slice(0, 4)}`;
};
const BORDER: RowStyle = { bg: "FFFFFF", border: true };
/** สีช่อง channel ตามชีตที่ทีมใช้ */
const CHANNEL_STYLE: Record<string, RowStyle> = {
  "GLORY VITAL": { bg: "F4CCCC", border: true, align: "center" },
  "GLORY MALL": { bg: "F4CCCC", border: true, align: "center" },
  "Cherry Glory": { bg: "FFFF00", border: true, align: "center" },
  "GLORY LOVE": { bg: "93C47D", color: "FFFFFF", border: true, align: "center" },
  "Skin Expert": { bg: "93C47D", color: "FFFFFF", border: true, align: "center" },
  Shopee: { bg: "F6B26B", border: true, align: "center" },
  "Facebook Live": { bg: "CFE2F3", border: true, align: "center" },
};
const channelStyle = (p: string) => CHANNEL_STYLE[p.trim()] ?? { bg: "EFEFEF", border: true, align: "center" as const };

/** เงินของคิว (หักมาสาย + ไลฟ์ชดเชย) ปัดเป็นบาท — สูตรเดียวกับทุกที่ (src/lib/pay.ts slotPay) */
const slotMoney = (d: OwnerDetail, rate: number) => slotPay(d.hours, d.lateMinutes, d.bonusMinutes, rate);
/** เข้างานกลาง slot: "เข้า 10:00 (คิด 1.5 ชม.)" */
const checkInText = (d: OwnerDetail) => (d.checkIn ? `เข้า ${d.checkIn.time} (คิด ${num(d.hours)} ชม. จาก slot ${num(d.checkIn.slotHours)} ชม.)` : "");
/** หมายเหตุของคิว: หมายเหตุในชีต + เวลาเข้า + สาย / ชดเชย */
const claimRemark = (d: OwnerDetail) => [
  d.remark ?? "",
  d.checkIn ? `คิด ${num(d.hours)} ชม. ตามเวลาเข้า` : "",
  d.lateMinutes && lateCut(d.lateMinutes) ? `สาย ${d.lateMinutes} นาที หัก ${Math.round(lateCut(d.lateMinutes) * 100)}%` : "",
  bonusPaidMinutes(d.bonusMinutes) ? `ชดเชย +${d.bonusMinutes} นาที` : "",
].filter(Boolean).join(" · ");

/**
 * สรุปรายละเอียดชั่วโมงทำงาน (รายคน): หัวเรื่องแถบดำ / แถวละคิว ช่อง channel ใส่สีตามช่อง / แถวสุดท้ายของแต่ละคน = Total + GMV
 *   เฉพาะคนที่มีค่าจ้างรายชั่วโมง (Mc ประจำ / Admin ประจำ ที่ได้เงินเดือนไม่อยู่ในไฟล์เบิก)
 */
/**
 * คนที่อยู่ในไฟล์เบิกของคิวกลุ่มนี้ (keep = คิวที่นับ เช่น เฉพาะคิว Shopee) เรียงตามชื่อ
 *   ข้าม = ไม่มีค่าจ้างรายชั่วโมงสำหรับคิวเหล่านี้ (Mc / Admin ประจำ = เงินเดือน · ยังไม่ได้ตั้งค่าจ้าง)
 */
function claimPeople(data: OwnerSummary, type: Type, keep: (d: OwnerDetail) => boolean) {
  const list = type === "Mc" ? data.mc : data.admin;
  const byName = new Map(list.map((p) => [p.name, p]));
  // Mc ในเครือ (จ่ายค่าตัวผ่านคนอื่น) รวมอยู่ในบล็อกของคนรับเงิน · คิวของคนรับเงินก่อน แล้วตามด้วยคิวของ Mc ในเครือ
  const blocks = new Map<string, { p: OwnerPerson; items: OwnerDetail[] }>();
  for (const p of list) {
    const items = slotsOf(data, type, p.name).filter(keep);
    if (!items.length) continue;
    const head = (p.payTo && byName.get(p.payTo)) || p;
    const b = blocks.get(head.name) ?? { p: head, items: [] };
    b.items.push(...items);
    blocks.set(head.name, b);
  }
  for (const b of blocks.values()) {
    b.items.sort((x, y) => Number(x.name !== b.p.name) - Number(y.name !== b.p.name) || x.name.localeCompare(y.name, "th") || x.startMs - y.startMs);
  }
  const all = [...blocks.values()];
  const people = all.filter((x) => x.items.some((d) => itemRate(data, type, d) > 0)).sort((a, b) => a.p.name.localeCompare(b.p.name, "th"));
  const skipped = all.filter((x) => !people.includes(x)).map((x) => x.p);
  return { people, salaried: skipped.filter((p) => p.salaried), noRate: skipped.filter((p) => !p.salaried) };
}

type SheetParts = { rows: Cell[][]; rowStyles: Record<number, RowStyle>; cellStyles: Record<string, RowStyle> };
const CLAIM_HEAD = ["ชื่อ", "Name", "channel", "วันที่ live", "เวลาที่ live", "เวลาที่ ลง live", "รวมเป็น ชั่วโมง", "ราคาต่อชั่วโมง", "รวมเป็นเงิน", "Total", "จำนวน GMV ที่ได้", "remark"];

/**
 * ต่อแถวรายคน (แถวละคิว) ของคิวกลุ่มหนึ่งลงในแผ่นงาน: หัวเรื่อง (สี titleBg) / หัวตาราง / คิว / แถวรวม
 *   ราคาต่อชั่วโมง = เรทของแต่ละคิว (คิว Shopee = เรท Shopee ถ้าตั้งแยก) · คืนยอดรวม (ไม่มีคนเลย = null)
 *   Admin ที่มีค่ารถ: เพิ่มคอลัมน์ "ค่ารถ" ก่อน Total (แบบไฟล์ของฝ่ายบัญชี) Total รวมค่ารถแล้ว · travelCol = มีคอลัมน์นี้
 */
function claimRows(
  out: SheetParts, data: OwnerSummary, type: Type, keep: (d: OwnerDetail) => boolean, title: string, titleBg: string, totalLabel: string,
  mcn: ReturnType<typeof mcnPart> = null,
) {
  const { people, salaried, noRate } = claimPeople(data, type, keep);
  if (!people.length && !mcn) return null;
  const travelCol = people.some(({ items }) => items.some((d) => d.travel));
  const tv = (cell: Cell) => (travelCol ? [cell] : []);
  const { rows, rowStyles, cellStyles } = out;
  rowStyles[rows.length] = { bg: titleBg, color: titleBg === "000000" ? "FFFFFF" : "000000", bold: true };
  rows.push(["", title]);
  rowStyles[rows.length] = { bg: "F3F3F3", bold: true, border: true };
  rows.push([madeOn(), ...CLAIM_HEAD.slice(0, 9), ...tv("ค่ารถ"), ...CLAIM_HEAD.slice(9)]);
  let grand = 0, grandGmv = 0, grandHours = 0, grandTravel = 0;
  for (const { p, items } of people) {
    let total = 0;
    const gmv = gmvOf(items);
    items.forEach((d, i) => {
      const rate = itemRate(data, type, d);
      const money_ = slotMoney(d, rate);
      total += money_ + travelOf(d);
      grandTravel += travelOf(d);
      const lastRow = i === items.length - 1;
      cellStyles[`${rows.length}:3`] = channelStyle(d.platform);
      // Name = คนที่ไลฟ์คิวนั้น (Mc ในเครือที่จ่ายผ่านคนนี้ใช้ชื่อตัวเอง + เรทของตัวเอง)
      rows.push([
        "", i === 0 ? p.name : "", d.name, d.platform, fmtDayMonth.format(parseKey(d.date)), shortTime(d.start), shortTime(d.end),
        round2(d.hours), { v: rate, f: "int" }, { v: money_, f: "int" }, ...tv(d.travel ? { v: d.travel, f: "int" } : null),
        lastRow ? { v: total, f: "money" } : null, lastRow && gmv.count ? { v: round2(gmv.total), f: "money" } : null,
        [d.name !== p.name ? `จ่ายผ่าน ${p.name}` : "", claimRemark(d)].filter(Boolean).join(" · "),
      ]);
    });
    grand += total;
    grandGmv += gmv.count ? gmv.total : 0;
    grandHours += items.reduce((a, d) => a + d.hours, 0);
    rows.push([]);
  }
  // MCN (เฉพาะคนที่ติ๊ก "ดู Cost MCN"): คิวกลุ่ม MCN ในแพลน × เรท MCN ต่อท้าย Mc ของแพลตฟอร์มเดียวกัน แบบบล็อกรายคน
  const mcnRate = mcn?.rate ?? 0;
  if (mcn && mcnRate) {
    mcn.slots.forEach((s, i) => {
      cellStyles[`${rows.length}:3`] = channelStyle(s.platform);
      rows.push([
        "", i === 0 ? MCN_CLAIM_NAME : "", MCN_CLAIM_NAME, s.platform, fmtDayMonth.format(parseKey(s.date)), shortTime(s.start), shortTime(s.end),
        s.hours, { v: mcnRate, f: "int" }, { v: mcnSlotMoney(s, mcnRate), f: "int" }, ...tv(null),
        i === mcn.slots.length - 1 ? { v: mcn.total, f: "money" } : null, null, "MCN · ชั่วโมงตามแพลน",
      ]);
    });
    grand += mcn.total;
    grandHours += mcn.hours;
    rows.push([]);
  }
  rowStyles[rows.length] = { bg: "F3F3F3", bold: true, border: true };
  rows.push([
    "", totalLabel, `${people.length + (mcn && mcnRate ? 1 : 0)} คน`, "", "", "", "", round2(grandHours), "", "", ...tv({ v: grandTravel, f: "money" }),
    { v: grand, f: "money" }, grandGmv ? { v: round2(grandGmv), f: "money" } : null, "",
  ]);
  if (mcn && !mcnRate) rows.push([], ["", `ไม่อยู่ในไฟล์เบิก: ${MCN_CLAIM_NAME} ${mcn.slots.length} คิว (ยังไม่ได้ตั้งเรท MCN ของเดือนนี้ — Analytics > Cost / ROI > เรท Agency)`]);
  if (salaried.length || noRate.length) rows.push([]);
  if (salaried.length) rows.push(["", `ไม่อยู่ในไฟล์เบิก (${type} ประจำ ได้เงินเดือน): ${salaried.map((p) => p.name).join(", ")}`]);
  if (noRate.length) rows.push(["", `ไม่อยู่ในไฟล์เบิก (ยังไม่ได้ตั้งค่าจ้างรายชั่วโมง): ${noRate.map((p) => p.name).join(", ")}`]);
  return { grand, people: people.length, travelCol };
}

const CLAIM_WIDTHS = [12, 14, 14, 14, 10, 10, 12, 10, 12, 12, 13, 16, 26];
/** ความกว้างคอลัมน์ไฟล์เบิก (มีคอลัมน์ค่ารถ = แทรกก่อน Total) */
const claimWidths = (travelCol: boolean) => (travelCol ? [...CLAIM_WIDTHS.slice(0, 10), 10, ...CLAIM_WIDTHS.slice(10)] : CLAIM_WIDTHS);

/**
 * กลุ่มในไฟล์ของฝ่ายบัญชี: Mc Shopee / Mc TikTok / Admin เสริม (Admin มีแต่ TikTok)
 *   Mc ที่ไลฟ์ทั้งสองแพลตฟอร์มอยู่ทั้งกลุ่ม Shopee และ TikTok (แยกยอด + ค่าตัว/ชม. ของแต่ละแพลตฟอร์ม)
 *   mcn = แพลตฟอร์มของคิว MCN ที่ต่อท้ายกลุ่มนี้ (เฉพาะคนที่ติ๊ก "ดู Cost MCN" — เซิร์ฟเวอร์ส่ง data.mcn มาให้เฉพาะคนนั้น)
 */
const ACCOUNT_GROUPS: { type: Type; keep: (d: OwnerDetail) => boolean; fee: string; item: string; detail: string; bg: string; mcn?: string }[] = [
  { type: "Mc", keep: (d) => !!d.shopee, fee: "MC LIVESTREAM Shopee Fee", item: "MC LIVESTREAM Shopee-", detail: "MC LIVESTREAMING Shopee", bg: "FF9900", mcn: "Shopee" },
  { type: "Mc", keep: (d) => !d.shopee, fee: "MC LIVESTREAM Tiktok Fee", item: "MC LIVESTREAM Tiktok-", detail: "MC LIVESTREAMING Tiktok", bg: "000000", mcn: "TikTok" },
  { type: "Admin", keep: () => true, fee: "ADMIN LIVESTREAM Tiktok Fee", item: "ADMIN LIVESTREAM Tiktok-", detail: "Adminเสริม Tiktok", bg: "000000" },
];

/**
 * คิวรายคนทีละกลุ่ม แบบหน้า Details ของฝ่ายบัญชี: หัวเรื่อง / คิวรายคน / Grand Total / Duration / Total Cost
 *   คืน มีคอลัมน์ค่ารถไหม (ไม่มีคนเลย = null)
 */
function detailBlocks(out: SheetParts, data: OwnerSummary, list: typeof ACCOUNT_GROUPS) {
  const { first, last } = spanOf(data);
  const dm = (d: string) => `${Number(d.slice(8))} ${MONTHS_EN[Number(d.slice(5, 7)) - 1]}`;
  let found = false, travelCol = false;
  for (const g of list) {
    const start = out.rows.length;
    if (start) out.rows.push([], []);
    const title = `สรุปรายละเอียดชั่วโมงทำงาน ${g.detail} รอบ ${dmy(first)} - ${dmy(last)}`;
    const res = claimRows(out, data, g.type, g.keep, title, g.bg, "Grand Total", mcnPart(data.mcn, g.mcn));
    if (!res) { out.rows.length = start; continue; }
    found = true;
    travelCol ||= res.travelCol;
    // ใต้คอลัมน์ Total (มีคอลัมน์ค่ารถ = เลื่อนไป 1 ช่อง)
    const pad = Array<Cell>(res.travelCol ? 11 : 10).fill("");
    out.rows.push([...pad, `Duration : ${dm(first)} - ${dm(last)}`]);
    out.rowStyles[out.rows.length] = { bg: "F3F3F3", bold: true };
    out.rows.push([...pad, "Total Cost", { v: res.grand, f: "money" }]);
  }
  return found ? { travelCol } : null;
}

/** แผ่นรายคนของไฟล์เบิก: แยกบล็อกตามแพลตฟอร์มแบบหน้า Details (Mc = Shopee แล้วตามด้วย TikTok) */
function claimSheet(data: OwnerSummary, type: Type): ExportSheet | null {
  const out: SheetParts = { rows: [], rowStyles: {}, cellStyles: {} };
  const res = detailBlocks(out, data, ACCOUNT_GROUPS.filter((g) => g.type === type));
  if (!res) return null;
  return { name: `รายคน ${type}`, ...out, header: -1, colWidths: claimWidths(res.travelCol) };
}

/** ตารางคุม Advance Payment ประจำเดือน: วันละแถว จ่าย = ค่าตัว Mc + Admin ของวันนั้น / WHT 3% / ก่อน VAT = จ่าย - WHT */
function advanceSheet(data: OwnerSummary, requester: string): ExportSheet | null {
  const byDate = new Map<string, { mc: number; admin: number }>();
  for (const [type, people] of groups(data)) for (const p of people) {
    for (const d of slotsOf(data, type, p.name)) {
      const rate = itemRate(data, type, d);
      if (!rate) continue;
      const x = byDate.get(d.date) ?? { mc: 0, admin: 0 };
      x[type === "Mc" ? "mc" : "admin"] += slotMoney(d, rate) + travelOf(d);
      byDate.set(d.date, x);
    }
  }
  const days = [...byDate].filter(([, x]) => x.mc + x.admin > 0).sort(([a], [b]) => a.localeCompare(b));
  if (!days.length) return null;
  const WHT = 0.03;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const rows: Cell[][] = [
    ["", "GLORY VITAL", "", "", "ตารางคุม Advance Payment"],
    ["", "", "", "", `ประจำเดือน ${monthLabel(data.month)}${roundTag(data)}`],
    ["", "", "", "", "", "", "ชื่อผู้เบิกเงินทดรองจ่าย", requester],
    ["NO", "Date", "Department", "Sup. /Name", "Description", "จ่าย", "ก่อน VAT", "WHT 3%", "Balance"],
  ];
  const rowStyles: Record<number, RowStyle> = { 3: { bg: "D9D9D9", bold: true, border: true, align: "center" } };
  const cellStyles: Record<string, RowStyle> = {
    "0:1": { bg: "FFFFFF", color: "C2185B", bold: true },
    "0:4": { bg: "FFFFFF", bold: true, align: "center" },
    "1:4": { bg: "FFFFFF", bold: true, align: "center" },
    "2:6": { bg: "FFFFFF", bold: true, align: "right" },
    "2:7": { bg: "FFFFFF", bold: true },
  };
  let total = 0;
  days.forEach(([date, x], i) => {
    const pay = x.mc + x.admin;
    total += pay;
    const r = rows.length;
    for (const c of [0, 1, 2]) cellStyles[`${r}:${c}`] = { ...BORDER, align: "center" };
    rowStyles[r] = BORDER;
    rows.push([
      i + 1, dmy(date), "Live", "", `ค่าตัว ${[x.mc ? "Mc Live" : "", x.admin ? "Admin Live" : ""].filter(Boolean).join(",")}`,
      { v: pay, f: "money" }, { v: r2(pay * (1 - WHT)), f: "money" }, { v: r2(pay * WHT), f: "money" }, "-",
    ]);
  });
  rowStyles[rows.length] = { bg: "F3F3F3", bold: true, border: true };
  rows.push(["", "", "", "", "รวม", { v: total, f: "money" }, { v: r2(total * (1 - WHT)), f: "money" }, { v: r2(total * WHT), f: "money" }, "-"]);
  rows.push([]);
  cellStyles[`${rows.length}:4`] = { bg: "FFFFFF", bold: true, align: "center" };
  rows.push(["", "", "", "", `รวม ค่าใช้จ่าย  ${money(total)}  บาท`]);
  rows.push([], [], ["", "........................................", "", "", "........................................", "", "........................................"]);
  rows.push(["", "(ผู้จัดทำ)", "", "", "(ผู้ตรวจสอบ)", "", "(ผู้อนุมัติ)"]);
  return { name: "Advance Payment", rows, header: -1, rowStyles, cellStyles, colWidths: [6, 12, 12, 14, 32, 14, 14, 14, 12] };
}

/** ไฟล์เบิก: รายคน Mc / รายคน Admin / ตารางคุม Advance Payment (เฉพาะฝั่งที่มีสิทธิ์) */
function claimBook(data: OwnerSummary, requester: string): ExportBook {
  const sheets = [
    ...groups(data).map(([type]) => claimSheet(data, type)),
    advanceSheet(data, requester),
  ].filter((s): s is ExportSheet => !!s);
  if (!sheets.length) throw new Error(`${data.round ? "รอบ" : "เดือน"}นี้ไม่มีคิวที่มีค่าจ้างให้เบิก`);
  return { title: `GLORY ไฟล์เบิก ${monthLabel(data.month)}${roundTag(data)}`, sheets };
}

// ---------- สรุปรายการเบิก: รูปแบบไฟล์ของฝ่ายบัญชี ("รอบเบิกจ่าย" + "Details รอบเบิกจ่าย") ----------

/** หัก ณ ที่จ่าย 3% เฉพาะยอดจ่ายครั้งละ 1,000 บาทขึ้นไป (ต่ำกว่านั้นไม่หัก — แบบเดียวกับไฟล์ของฝ่ายบัญชี) */
const WHT_MIN = 1000;
const whtOf = (net: number) => (net >= WHT_MIN ? Math.round(net * 0.03 * 100) / 100 : 0);

/**
 * ไฟล์สรุปรายการเบิก (หน้าตาเดียวกับไฟล์ "Accounting Team Live" ของฝ่ายบัญชี)
 *   แผ่น "รอบเบิกจ่าย": รายคนต่อกลุ่ม — ยอดเต็ม / ยอดเงินเบิก (หลังหัก 3%) / หัก ณ ที่จ่าย 3% / ค่าตัว/ชม. + ยอดเบิกทั้งหมด
 *     ธนาคาร / เลขที่บัญชี / ชื่อบัญชี / ใบเสนอราคา: เว็บไม่เก็บข้อมูลบัญชีธนาคาร เว้นว่างไว้ให้ฝ่ายบัญชีเติม
 *   แผ่น "Details รอบเบิกจ่าย": คิวรายคนทีละกลุ่ม (Shopee หัวสีส้ม) + Grand Total / Duration / Total Cost
 *   เฉพาะฝั่งที่มีสิทธิ์และเห็นค่าจ้าง
 */
function accountBook(data: OwnerSummary): ExportBook {
  const round = madeOn();
  const { first, last } = spanOf(data);
  const sides = groups(data).filter(([type]) => !payHiddenOf(data, type)).map(([type]) => type);
  const list = ACCOUNT_GROUPS.filter((g) => sides.includes(g.type));

  // แผ่นสรุปรายการเบิก
  const sum: SheetParts = { rows: [], rowStyles: {}, cellStyles: {} };
  const HEAD = ["ลำดับ", "รายการ", "ยอดเต็ม (Net.)", "ยอดเงินเบิก", "หัก ณ ที่จ่าย3%", "หัก Vat 7%", "ธนาคาร", "เลขที่บัญชี", "ชื่อบัญชี", "เอกสารแนบ", "ใบเสนอราคา", "ค่าตัว/ชม.", "เอกสารรับเงิน"];
  let allNet = 0;
  for (const g of list) {
    const { people } = claimPeople(data, g.type, g.keep);
    // MCN ต่อท้ายกลุ่มแพลตฟอร์มเดียวกัน (เฉพาะคนที่ติ๊ก "ดู Cost MCN" + ตั้งเรทเดือนนี้แล้ว)
    const mcnRaw = mcnPart(data.mcn, g.mcn);
    const mcn = mcnRaw?.rate ? mcnRaw : null;
    if (!people.length && !mcn) continue;
    if (sum.rows.length) sum.rows.push([], []);
    sum.rowStyles[sum.rows.length] = { bg: "FFFFFF", bold: true };
    sum.rows.push([`รายการเบิกสำหรับ ${g.fee}`]);
    sum.rows.push([]);
    sum.rowStyles[sum.rows.length] = { bg: "D9D9D9", bold: true, border: true, align: "center" };
    sum.rows.push(HEAD);
    let net = 0, paid = 0, wht = 0;
    people.forEach(({ p, items }, i) => {
      const total = payOfItems(data, g.type, items);
      const tax = whtOf(total);
      net += total; wht += tax; paid += total - tax;
      // ค่าตัว/ชม. ของกลุ่มนี้ (คิวกลุ่มเดียวกันเรทเดียวกัน · Commit ถึงเทียร์ = เรทของเทียร์) · Mc ในเครือ = "ชื่อ เรท"
      const rateText = (list: OwnerDetail[]) => [...new Set(list.map((d) => itemRate(data, g.type, d)).filter(Boolean))].join(" / ");
      const rates = [
        rateText(items.filter((d) => d.name === p.name)),
        ...[...new Set(items.filter((d) => d.name !== p.name).map((d) => d.name))].map((n) => `${n} ${rateText(items.filter((d) => d.name === n))}`),
      ].filter(Boolean);
      sum.rowStyles[sum.rows.length] = BORDER;
      sum.rows.push([
        i + 1, `${g.item}${p.name}`, { v: total, f: "money" }, { v: total - tax, f: "money" }, tax ? { v: tax, f: "money" } : "", 0,
        "", "", "", p.name, "", rates.join(" · "), "",
      ]);
    });
    if (mcn) {
      const tax = whtOf(mcn.total);
      net += mcn.total; wht += tax; paid += mcn.total - tax;
      sum.rowStyles[sum.rows.length] = BORDER;
      sum.rows.push([
        people.length + 1, `${g.item}${MCN_CLAIM_NAME}`, { v: mcn.total, f: "money" }, { v: mcn.total - tax, f: "money" }, tax ? { v: tax, f: "money" } : "", 0,
        "", "", "", MCN_CLAIM_NAME, "", String(mcn.rate), "",
      ]);
    }
    allNet += net;
    sum.rowStyles[sum.rows.length] = { bg: "F3F3F3", bold: true, border: true };
    sum.rows.push(["", "ยอดเบิกทั้งหมด", { v: net, f: "money" }, { v: paid, f: "money" }, { v: wht, f: "money" }, "", "", "", "", "", "", "", ""]);
  }
  if (!sum.rows.length) throw new Error(`${data.round ? "รอบ" : "เดือน"}นี้ไม่มีคิวที่มีค่าจ้างให้เบิก`);
  sum.rows.push([], [], ["", `รวมทุกกลุ่ม ${money(allNet)} บาท · รอบ ${dmy(first)} - ${dmy(last)}`], [], []);
  sum.rows.push(["", "...............................................", "", "", ".....................................................", "", "", "........................................................"]);
  sum.rows.push(["", "(ผู้ทำจ่าย)", "", "", "(ผู้อนุมัติ)", "", "", "(ผู้อนุมัติ)"]);

  // แผ่นรายละเอียด (คิวรายคนทีละกลุ่ม)
  const det: SheetParts = { rows: [], rowStyles: {}, cellStyles: {} };
  detailBlocks(det, data, list);

  return {
    title: `GLORY สรุปรายการเบิก ${monthLabel(data.month)}${roundTag(data)}`,
    sheets: [
      // ชื่อแผ่นงานยาวได้ไม่เกิน 31 ตัวอักษร (Excel)
      { name: `รอบเบิกจ่าย ${round}`.slice(0, 31), ...sum, header: -1, colWidths: [7, 34, 14, 14, 14, 11, 12, 14, 18, 14, 16, 12, 14] },
      { name: `Details รอบเบิกจ่าย ${round}`.slice(0, 31), ...det, header: -1, colWidths: CLAIM_WIDTHS },
    ],
  };
}

// ---------- ไฟล์เบิก MCN (เฉพาะ Owner ที่ติ๊ก "ดู Cost MCN") ----------

/**
 * ไฟล์เบิก MCN แบบไฟล์ของฝ่ายบัญชี: "รอบเบิกจ่าย MCN" (บรรทัดละแพลตฟอร์ม · หัก ณ ที่จ่าย 3%) + "Details MCN" (คิวในแพลนทีละวัน)
 *   ยอด = ชั่วโมงในแพลน (Plan Slot Live กลุ่ม MCN ทั้งเดือน หรือเฉพาะรอบเบิกที่เลือก) × เรท MCN ของเดือน (หน้า Cost / ROI) — src/lib/mcn-calc.ts
 */
function mcnBook(data: OwnerSummary): ExportBook {
  const c = data.mcn!;
  if (!c.slots.length) throw new Error(`${data.round ? "รอบ" : "เดือน"}นี้ไม่มีคิว MCN ในหน้า Plan`);
  if (!c.rate) throw new Error("ยังไม่ได้ตั้งเรท MCN ของเดือนนี้ (ตั้งที่ Analytics > Cost / ROI > เรท Agency)");
  const rate = c.rate;
  const round = madeOn();
  const { first, last } = spanOf(data);
  const t = mcnTotals(c);
  const item = (p: string) => `MC LIVESTREAM ${p === "Shopee" ? "Shopee" : "Tiktok"}-${MCN_CLAIM_NAME}`;

  const sum: SheetParts = { rows: [], rowStyles: {}, cellStyles: {} };
  const HEAD = ["ลำดับ", "รายการ", "ยอดเต็ม (Net.)", "ยอดเงินเบิก", "หัก ณ ที่จ่าย3%", "หัก Vat 7%", "ธนาคาร", "เลขที่บัญชี", "ชื่อบัญชี", "เอกสารแนบ", "ใบเสนอราคา", "ค่าตัว/ชม.", "เอกสารรับเงิน"];
  sum.rowStyles[0] = { bg: "FFFFFF", bold: true };
  sum.rows.push(["รายการเบิกสำหรับ MC LIVESTREAM Fee (MCN)"], []);
  sum.rowStyles[sum.rows.length] = { bg: "D9D9D9", bold: true, border: true, align: "center" };
  sum.rows.push(HEAD);
  let paid = 0, wht = 0;
  t.groups.forEach((g, i) => {
    const tax = whtOf(g.total);
    wht += tax; paid += g.total - tax;
    sum.rowStyles[sum.rows.length] = BORDER;
    sum.rows.push([
      i + 1, item(g.platform), { v: g.total, f: "money" }, { v: g.total - tax, f: "money" }, tax ? { v: tax, f: "money" } : "", 0,
      "", "", "", MCN_CLAIM_NAME, "", `${rate} · ${num(g.hours)} ชม.`, "",
    ]);
  });
  sum.rowStyles[sum.rows.length] = { bg: "F3F3F3", bold: true, border: true };
  sum.rows.push(["", "ยอดเบิกทั้งหมด", { v: t.total, f: "money" }, { v: paid, f: "money" }, { v: wht, f: "money" }, "", "", "", "", "", "", "", ""]);
  sum.rows.push([], [], ["", `รวม ${money(t.total)} บาท · ${num(t.hours)} ชม. × ${rate} บาท/ชม. ตามแพลน (Plan Slot Live กลุ่ม MCN) · รอบ ${dmy(first)} - ${dmy(last)}`], [], []);
  sum.rows.push(["", "...............................................", "", "", ".....................................................", "", "", "........................................................"]);
  sum.rows.push(["", "(ผู้ทำจ่าย)", "", "", "(ผู้อนุมัติ)", "", "", "(ผู้อนุมัติ)"]);

  const det: SheetParts = { rows: [], rowStyles: {}, cellStyles: {} };
  const dm = (d: string) => `${Number(d.slice(8))} ${MONTHS_EN[Number(d.slice(5, 7)) - 1]}`;
  for (const g of t.groups) {
    if (det.rows.length) det.rows.push([], []);
    const shopee = g.platform === "Shopee";
    det.rowStyles[det.rows.length] = { bg: shopee ? "FF9900" : "000000", color: shopee ? "000000" : "FFFFFF", bold: true };
    det.rows.push(["", `สรุปรายละเอียดชั่วโมงทำงาน MC LIVESTREAMING ${shopee ? "Shopee" : "Tiktok"} (MCN) รอบ ${dmy(first)} - ${dmy(last)}`]);
    det.rowStyles[det.rows.length] = { bg: "F3F3F3", bold: true, border: true };
    det.rows.push([madeOn(), ...CLAIM_HEAD]);
    g.slots.forEach((s, i) => {
      det.cellStyles[`${det.rows.length}:3`] = channelStyle(s.platform);
      const lastRow = i === g.slots.length - 1;
      det.rows.push([
        "", i === 0 ? MCN_CLAIM_NAME : "", MCN_CLAIM_NAME, s.platform, fmtDayMonth.format(parseKey(s.date)), shortTime(s.start), shortTime(s.end),
        s.hours, { v: rate, f: "int" }, { v: mcnSlotMoney(s, rate), f: "int" }, lastRow ? { v: g.total, f: "money" } : null, null, "ตามแพลน",
      ]);
    });
    det.rows.push([]);
    det.rowStyles[det.rows.length] = { bg: "F3F3F3", bold: true, border: true };
    det.rows.push(["", "Grand Total", `${g.slots.length} คิว`, "", "", "", "", g.hours, "", "", { v: g.total, f: "money" }, null, ""]);
    const pad = Array<Cell>(10).fill("");
    det.rows.push([...pad, `Duration : ${dm(first)} - ${dm(last)}`]);
    det.rowStyles[det.rows.length] = { bg: "F3F3F3", bold: true };
    det.rows.push([...pad, "Total Cost", { v: g.total, f: "money" }]);
  }

  return {
    title: `GLORY ไฟล์เบิก MCN ${monthLabel(c.month)}${roundTag(data)}`,
    sheets: [
      { name: `รอบเบิกจ่าย MCN ${round}`.slice(0, 31), ...sum, header: -1, colWidths: [7, 34, 14, 14, 14, 11, 12, 14, 18, 14, 16, 16, 14] },
      { name: `Details MCN ${round}`.slice(0, 31), ...det, header: -1, colWidths: CLAIM_WIDTHS },
    ],
  };
}

// ตาราง คน x วันที่: แต่ละช่อง = ชั่วโมงของวันนั้น, ท้ายแถว = รวมชั่วโมงและจำนวนวัน
function dailyBook(data: OwnerSummary) {
  const m = Number(data.month.slice(5));
  const { first, last } = spanOf(data);
  const from = Number(first.slice(8)), to = Number(last.slice(8));
  const header: unknown[] = ["ประเภท", "ชื่อ"];
  for (let d = from; d <= to; d++) header.push(`${d}/${m}`);
  header.push("รวมชั่วโมง", "จำนวนวัน", "จำนวน slot");
  const rows = [header];
  for (const [type, people] of groups(data)) for (const p of people) {
    const perDay: Record<number, number> = {};
    for (const x of dailyOf(data, type, p.name)) perDay[Number(x.date.slice(8, 10))] = x.hours;
    const line: unknown[] = [type, p.name];
    for (let d = from; d <= to; d++) line.push(perDay[d] ? round2(perDay[d]) : "");
    line.push(p.hours, p.days, p.slots);
    rows.push(line);
  }
  return book(`GLORY รายคน-รายวัน ${data.month}${roundTag(data)}`, "รายคน-รายวัน", rows);
}

function detailBook(data: OwnerSummary) {
  const rows: unknown[][] = [["ประเภท", "ชื่อ", "วันที่", "เริ่ม", "จบ", "Platform", "Campaign", "ชั่วโมง", "GMV", "คู่ (Admin/Mc)", "สถานะ", "สาย (นาที)", "ชดเชย (นาที)", "ไลฟ์จริง (หลักฐาน)", "แนบโดย", "ลิงก์หลักฐาน (Google Drive)", "ยกเลิก", "เวลาเข้า (หมายเหตุ)"]];
  for (const d of data.details) {
    rows.push([
      d.type, d.name, d.date, d.start, d.end, d.platform, d.campaign, d.hours,
      d.gmv ?? (d.gmvCoveredBy ? `รวมในคิว ${d.gmvCoveredBy}` : ""),
      d.pair, d.cancelled ? d.status || "ยกเลิก" : d.status || "",
      lateText(d), d.bonusMinutes ? `+${d.bonusMinutes}${d.bonusFromProof ? " (จากหลักฐาน)" : ""}` : "", d.proof ? proofTime(d.proof) : d.noProof ? noProofText(d) : "", d.proof?.by ?? "", d.proof?.driveUrl ?? "",
      d.cancelled ? cancelText(d) : "",
      d.checkIn ? checkInText(d) : d.checkInBad ? `ใช้ไม่ได้ (${d.checkInBad}) คิดเต็ม slot` : "",
    ]);
  }
  return book(`GLORY รายละเอียด ${data.month}${roundTag(data)}`, "รายละเอียด", rows);
}

// ---------- หน้าจอ ----------

/** requester = ชื่อผู้เบิกเงินทดรองจ่ายในไฟล์เบิก (Owner ที่กดส่งออก) */
// ---------- ดูเฉพาะแพลตฟอร์ม (ทั้งหมด / TikTok / Shopee) ----------

type Platform = "all" | "tiktok" | "shopee";
const PLATFORM_KEY = "glory_owner_platform";

/**
 * สรุปเฉพาะแพลตฟอร์ม: TikTok = คิว Mc ที่ไม่ใช่ Shopee + Admin ทั้งหมด · Shopee = คิว Shopee ของ Mc (Admin ไม่มีคิว Shopee)
 *   ค่าจ้าง/ชม. ใช้ของทั้งเดือนเดิม (Commit / เรท Shopee คิดจากข้อมูลทั้งเดือนแล้ว) · การโอน / ปิดงวดเป็นยอดรวม = ทำที่ "ทั้งหมด"
 */
function platformView(data: OwnerSummary, p: Exclude<Platform, "all">): OwnerSummary {
  const keep = (d: OwnerDetail) => (d.type === "Admin" ? p === "tiktok" : p === "shopee" ? !!d.shopee : !d.shopee);
  const details = data.details.filter(keep);
  const people = (type: Type, list: OwnerPerson[]) => list
    .map((r) => restat(r, details.filter((d) => d.type === type && d.name === r.name)))
    // Shopee: Commit ไม่เกี่ยวกับคนที่ตั้งเรท Shopee แยก (Commit นับเฉพาะ TikTok)
    .map((r) => (p === "shopee" && data.rates.shopee?.[r.name] && r.commit?.hours !== undefined ? { ...r, commit: null } : r))
    .filter((r) => r.slots || r.cancelled);
  return {
    ...data, details, mc: people("Mc", data.mc), admin: people("Admin", data.admin),
    drops: data.drops?.filter((d) => (p === "shopee") === d.shopee),
    // คิว MCN (ไฟล์เบิก): เฉพาะแพลตฟอร์มที่เลือก
    mcn: data.mcn && { ...data.mcn, slots: data.mcn.slots.filter((s) => (s.platform === "Shopee") === (p === "shopee")) },
    payments: {}, paySides: { mc: false, admin: false }, periods: undefined, changes: undefined, periodLog: undefined, canClose: false,
  };
}

/** คิวหลุดที่ Mc คนนี้จองต่อในเว็บ (ยังถือคิวอยู่) */
const pickupsOf = (data: OwnerSummary, name: string) => (data.drops ?? []).filter((d) => d.outcome === "web" && d.by === name);

/**
 * คิวหลุดของเดือน (Mc กดยกเลิกเอง / Owner เอาคนออก) แล้วจบยังไง: Mc รับต่อในเว็บ / Owner ใส่คนแทน / ยังไม่มีคนรับ
 *   ผู้ใช้ขอ 2026-11-17 · กดดูรายการคิวได้
 */
function DropsLine({ data }: { data: OwnerSummary }) {
  const list = data.drops ?? [];
  if (!list.length) return null;
  const n = (o: DropRow["outcome"]) => list.filter((d) => d.outcome === o).length;
  const OUT: Record<DropRow["outcome"], string> = { web: "Mc รับต่อในเว็บ", owner: "Owner ใส่คนแทน", open: "ยังไม่มีคนรับ" };
  return (
    <details className="mb-2 rounded-xl border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer">
        <b>คิวหลุด {list.length} คิว</b>
        <span className="text-muted-foreground"> → </span>
        <span className="font-semibold text-success">Mc รับต่อในเว็บ {n("web")}</span>
        <span className="text-muted-foreground"> · Owner ใส่คนแทน {n("owner")}</span>
        {n("open") ? <span className="font-semibold text-destructive"> · ยังไม่มีคนรับ {n("open")}</span> : null}
        <span className="text-xs text-muted-foreground"> · กดดูรายการ</span>
      </summary>
      <ul className="mt-2 space-y-0.5 text-xs">
        {list.map((d, i) => (
          <li key={i} className="tabular-nums">
            <b className="font-semibold">{fmtDayShort.format(parseKey(d.date))} {d.start}–{d.end}</b>
            <span className="text-muted-foreground"> {d.platform}{d.from ? ` · ปล่อยโดย ${d.from}` : ""} → </span>
            <span className={cn(d.outcome === "web" ? "text-success" : d.outcome === "open" ? "text-destructive" : "")}>
              {OUT[d.outcome]}{d.by ? ` (${d.by})` : ""}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 text-[11px] text-muted-foreground">
        คิวหลุด = Mc กดยกเลิกเองในเว็บ, Owner เอาคนออก หรือกดซิงค์จากชีต (TikTok / Shopee) แล้วชื่อหาย (ตั้งแต่ 7 ธ.ค. 2026) · ยกเลิกแล้วได้คืน ไม่นับ · ดูจากประวัติในเว็บ (การแก้ชีตทีละช่องไม่มีประวัติ)
      </p>
    </details>
  );
}

/** คนที่มีคิวแต่ยังไม่มีค่าจ้าง (ไม่ใช่พนักงานประจำ) = ยอดในไฟล์เบิกเป็น 0 · เฉพาะฝั่งที่เห็นค่าจ้าง */
const noRateOf = (data: OwnerSummary) => groups(data).filter(([type]) => !payHiddenOf(data, type)).flatMap(([type, rows]) =>
  rows.filter((r) => !r.salaried).flatMap((r) => {
    const slots = data.details.filter((d) => d.type === type && d.name === r.name && !d.cancelled && !itemRate(data, type, d)).length;
    return slots ? [{ name: type === "Mc" ? `Mc ${r.name.replace(/^mc\s*/i, "")}` : r.name, slots }] : [];
  }));

/** เลือกรอบเบิก (เฉพาะเดือนที่เบิก 2 รอบ — src/lib/pay-rounds.ts) · 0 = ทั้งเดือน */
function RoundTabs({ rounds, value, onChange }: { rounds: PayRound[]; value: number; onChange: (no: number) => void }) {
  const tabs = [{ no: 0, text: "ทั้งเดือน", sub: "" }, ...rounds.map((r) => ({ no: r.no as number, text: `รอบ ${roundText(r)}`, sub: payOnText(r) }))];
  return (
    <div role="tablist" aria-label="รอบเบิก" className="mb-2 flex w-fit max-w-full gap-1 overflow-x-auto rounded-2xl border bg-card p-1">
      {tabs.map((t) => (
        <button
          key={t.no} type="button" role="tab" aria-selected={value === t.no} onClick={() => onChange(t.no)}
          className={cn(
            "shrink-0 cursor-pointer rounded-xl px-3 py-1 text-[13px] leading-tight font-semibold whitespace-nowrap transition-colors pointer-coarse:min-h-10",
            value === t.no ? "bg-tint text-tint-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {t.text}
          {t.sub ? <span className="block text-[11px] font-normal">{t.sub}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function OwnerView({ requester = "" }: { requester?: string }) {
  const [month, setMonth] = useState(() => monthKey());
  const [pick, setPick] = useState(0);
  const rounds = payRounds(month);
  const round = rounds.length ? pick : 0;
  const cacheKey = `${month}|${round}`;
  const savedPlatform = useLocal(PLATFORM_KEY);
  const [cache, setCache] = useState<Record<string, OwnerSummary>>({});
  const [failed, setFailed] = useState<{ key: string; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const data = cache[cacheKey];
  const error = failed?.key === cacheKey ? failed.message : "";
  const loaded = !!data;

  useEffect(() => {
    if (loaded) return;
    api<OwnerSummary>(`/api/owner?month=${month}${round ? `&round=${round}` : ""}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        setCache((c) => ({ ...c, [cacheKey]: res }));
        setFailed(null);
      })
      .catch((err) => setFailed({ key: cacheKey, message: (err as Error).message }));
  }, [month, round, cacheKey, loaded, attempt]);

  const nav = (
    <>
      <MonthNav label={monthLabel(month)} onPrev={() => setMonth(monthKey(-1, month))} onNext={() => setMonth(monthKey(1, month))} />
      {rounds.length ? <RoundTabs rounds={rounds} value={round} onChange={setPick} /> : null}
    </>
  );
  /** โหลดเดือนนี้ใหม่ทุกรอบ (หลังปิด / เปิดงวด · บันทึกโอน) */
  const reloadMonth = () => setCache((c) => Object.fromEntries(Object.entries(c).filter(([k]) => !k.startsWith(`${month}|`))));
  if (!data) {
    return (
      <div className="pb-10">
        {nav}
        {error ? (
          <LoadError title="โหลดสรุปไม่สำเร็จ" message={error} onRetry={() => { setFailed(null); setAttempt((n) => n + 1); }} />
        ) : <LoadingBlock />}
      </div>
    );
  }

  const r0 = data.rates;
  const hideAll = payHiddenAll(data);
  const noRates = !hideAll && !r0.defaultMc && !r0.defaultAdmin && !Object.keys(r0.mc).length && !Object.keys(r0.admin).length
    && !Object.keys(r0.shopee ?? {}).length;
  // เดือนที่มีคิว Shopee: สลับดูเฉพาะ TikTok / Shopee ได้ (ตาราง + ไฟล์ที่ส่งออกตามที่เลือก)
  const hasShopee = data.details.some((d) => d.shopee);
  const shown: Platform = hasShopee && (savedPlatform === "tiktok" || savedPlatform === "shopee") ? savedPlatform : "all";
  const view = shown === "all" ? data : platformView(data, shown);
  const sum = (rows: OwnerPerson[], k: "hours" | "slots") => rows.reduce((a, r) => a + r[k], 0);
  const onlyAdmin = view.scope?.mc === false;
  // เดือนที่เบิก 2 รอบ: ไฟล์เบิกโหลดได้เมื่อเลือกรอบแล้วเท่านั้น (กันเบิกทั้งเดือนทับรอบที่เบิกไปแล้ว)
  const claimable = !hideAll && (!rounds.length || !!data.round);
  // ดูเฉพาะ Shopee = มีแต่ Mc (Admin ไม่มีคิว Shopee)
  const onlyMc = view.scope?.admin === false || shown === "shopee";

  return (
    <div className="pb-10">
      {nav}
      {data.round ? (
        <p className="mb-2 text-xs text-muted-foreground">
          ตารางและไฟล์ที่ส่งออกมีเฉพาะคิว {roundText(data.round)} (คิวข้ามเที่ยงคืนนับวันที่เริ่มไลฟ์) · Commit ยังนับชั่วโมงทั้งเดือน{hideAll ? "" : " · บันทึกโอนทำที่ \"ทั้งเดือน\""}
        </p>
      ) : rounds.length && !hideAll ? (
        <Notice>
          เดือนนี้เบิก 2 รอบ: {rounds.map((r) => [roundText(r), payOnText(r)].filter(Boolean).join(" ")).join(" และ ")} — เลือกรอบด้านบนก่อน ปุ่มไฟล์เบิกจะขึ้น และในไฟล์มีเฉพาะคิวของรอบนั้น
        </Notice>
      ) : null}
      {hasShopee ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label="ดูเฉพาะแพลตฟอร์ม" className="flex gap-1 rounded-full border bg-card p-1">
            {([["all", "ทั้งหมด"], ["tiktok", "TikTok"], ["shopee", "Shopee"]] as const).map(([id, text]) => (
              <button
                key={id} type="button" role="tab" aria-selected={shown === id} onClick={() => writeLocal(PLATFORM_KEY, id)}
                className={cn(
                  "cursor-pointer rounded-full px-3 py-1 text-[13px] font-semibold transition-colors pointer-coarse:min-h-9",
                  shown === id ? "bg-tint text-tint-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {text}
              </button>
            ))}
          </div>
          {shown !== "all" ? (
            <span className="text-xs text-muted-foreground">
              เฉพาะคิว {shown === "shopee" ? "Shopee" : "TikTok"} · บันทึกโอน / ปิดงวด ทำที่ &quot;ทั้งหมด&quot; (ยอดรวมต่อคน)
            </span>
          ) : null}
        </div>
      ) : null}
      <Stats items={onlyAdmin
        ? [[num(sum(view.admin, "hours")), "ชม. Admin"], [String(sum(view.admin, "slots")), "slot Admin"], [String(view.admin.length), "คน"]]
        : onlyMc
          ? [[num(sum(view.mc, "hours")), "ชม. Mc"], [String(sum(view.mc, "slots")), "slot Mc"], [String(view.mc.length), "คน"]]
          : [[num(sum(view.mc, "hours")), "ชม. Mc"], [num(sum(view.admin, "hours")), "ชม. Admin"], [String(sum(view.mc, "slots")), "slot Mc"]]} />
      {noRates ? (
        <Notice>
          ยังไม่ได้ตั้งค่าจ้าง: ใส่ค่าจ้างต่อชั่วโมงเริ่มต้นในตาราง settings (default_mc_rate / default_admin_rate) หรือรายคนที่ staff.hourly_rate
        </Notice>
      ) : null}
      {/* เช็กลิสต์ก่อนปิดรอบ: เดือนนี้ + เดือนที่แล้ว ที่ยังมีฝั่งที่ยังไม่ปิด */}
      {month <= monthKey() && month >= monthKey(-1) && groups(data).some(([t]) => !data.periods?.[t === "Mc" ? "mc" : "admin"]) ? (
        <PayCheck month={month} round={round} noRate={hideAll ? null : noRateOf(data)} />
      ) : null}
      <div className="my-3 flex flex-wrap gap-2">
        {claimable ? <ExportMenu variant="default" label="ไฟล์เบิก" build={() => claimBook(view, requester)} /> : null}
        {/* รูปแบบไฟล์ของฝ่ายบัญชี: แยกกลุ่ม Mc Shopee / Mc TikTok / Admin เสมอ (ไม่ขึ้นกับปุ่มเลือกแพลตฟอร์ม) */}
        {claimable ? <ExportMenu label="สรุปรายการเบิก" build={() => accountBook(data)} /> : null}
        {/* MCN: เฉพาะคนที่ติ๊ก "ดู Cost MCN" (เซิร์ฟเวอร์ไม่ส่งข้อมูลให้คนอื่น) · ไม่ขึ้นกับปุ่มเลือกแพลตฟอร์ม */}
        {claimable && data.mcn ? <ExportMenu label="ไฟล์เบิก MCN" build={() => mcnBook(data)} /> : null}
        <ExportMenu label={hideAll ? "ใบสรุปรายคน" : "ใบสรุปค่าจ้าง (ละเอียด)"} build={() => payrollBook(view)} />
        <ExportMenu label="รายคน-รายวัน" build={() => dailyBook(view)} />
        <ExportMenu label="สรุป" build={() => summaryBook(view)} />
        <ExportMenu label="รายละเอียด" build={() => detailBook(view)} />
      </div>
      {/* เอกสารบัญชีรายเดือน (Owner ที่ติ๊กสิทธิ์ดูเอกสาร) — แต่ละแผงเลือกเดือนเองข้างใน */}
      {data.docs?.mc || data.docs?.admin ? <><TawiPanel /><ReceiptPanel /></> : null}
      {/* สลิปโอนเงินจากโฟลเดอร์ Slip ใน Drive (Owner ที่บันทึกโอนได้) */}
      {data.paySides?.mc || data.paySides?.admin ? <SlipPanel /> : null}
      {groups(view).filter(([type]) => !(shown === "shopee" && type === "Admin")).map(([type, rows]) => (
        <section key={type} className="mt-5">
          <h2 className="mb-2 flex flex-wrap items-baseline gap-2 text-lg font-bold">
            {type}{shown !== "all" ? <span className="text-sm font-semibold text-p1">{shown === "shopee" ? "Shopee" : "TikTok"}</span> : null}
            <span className="text-xs font-normal text-muted-foreground">
              กดที่ชื่อเพื่อดูรายวัน · ไม่นับคิวที่ยกเลิก · {payHiddenOf(view, type) ? "ดูได้อย่างเดียว ไม่แสดงค่าจ้าง" : "ยอดเงินหักมาสาย + รวมไลฟ์ชดเชยแล้ว"}
            </span>
          </h2>
          {type === "Mc" ? <DropsLine data={view} /> : null}
          <PeriodBar data={view} side={type === "Mc" ? "mc" : "admin"} onChanged={reloadMonth} />
          <PayBar data={view} type={type} rows={rows} onChanged={reloadMonth} />
          <SumTable data={view} type={type} rows={rows} onChanged={reloadMonth} />
        </section>
      ))}
    </div>
  );
}

/**
 * ปิดงวดของฝั่งนี้: สถานะ + ปุ่มปิด / เปิดงวด (เฉพาะคนที่ปิดงวดได้) + ส่วนต่างของข้อมูลจริงหลังปิด + ประวัติ
 *   ยังไม่ปิด และคนดูปิดไม่ได้ และไม่มีประวัติ = ไม่แสดง
 *   เดือนที่เบิก 2 รอบ: ดูรอบแรก = ปิดเฉพาะรอบแรก (ตั้งแต่วันตัดรอบ) · ดูรอบ 2 = ส่วนต่างของรอบแรกหลังปิด (ปิดงวดทำที่ทั้งเดือน)
 */
function PeriodBar({ data, side, onChanged }: { data: OwnerSummary; side: "mc" | "admin"; onChanged: () => void }) {
  const confirm = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const closed = data.periods?.[side];
  const changes = data.changes?.[side] ?? [];
  const log = (data.periodLog ?? []).filter((l) => l.side === side);
  const round = data.round;
  const label = side === "mc" ? "Mc" : "Admin";
  if (round?.no === 2) {
    if (!changes.length) return null;
    const one = roundText(payRounds(data.month)[0]);
    return (
      <div className="mb-2 rounded-xl border border-warning-border bg-warning px-3 py-2 text-xs text-warning-foreground">
        <b>รอบ {one} เปลี่ยนหลังปิดรอบ {changes.length} คน</b> — ไฟล์เบิกรอบนี้ยังไม่รวมส่วนต่างนี้ ปรับเพิ่ม / ลดในรอบนี้
        <ChangeList changes={changes} />
      </div>
    );
  }
  if (!closed && !data.canClose && !log.length) return null;

  // เดือนที่ยังไม่จบ (เดือนนี้ / เดือนหน้า) ปิดงวดไม่ได้: สรุปรวมคิวที่ยังไม่ถึงวันไลฟ์ด้วย (เซิร์ฟเวอร์ตรวจซ้ำ)
  const ended = round ? todayKey() >= round.to : data.month < monthKey();
  const what = round ? "ปิดรอบ" : "ปิดงวด";
  const period = round ? `${label} รอบ ${roundText(round)}` : `${label} ${monthLabel(data.month)}`;
  async function act(action: "close" | "reopen") {
    const ok = await confirm(action === "close"
      ? {
        title: `${what} ${period}?`,
        description: round
          ? "กดหลังส่งไฟล์เบิกรอบนี้ให้บัญชีแล้ว: ระบบเก็บตัวเลขของรอบนี้ไว้ ถ้ามีคนแก้ข้อมูลของรอบนี้ทีหลัง จะขึ้นเป็นส่วนต่างให้ปรับในรอบถัดไป"
          : "ระบบเก็บตัวเลขของฝั่งนี้ตอนนี้ไว้ หน้าสรุปและไฟล์เบิกเดือนนี้จะใช้ตัวเลขชุดนี้เสมอ ถ้ามีคนแก้ข้อมูลย้อนหลังจะขึ้นเป็นส่วนต่างให้เห็น",
        confirmText: what,
      }
      : {
        title: `เปิด${round ? "รอบ" : "งวด"} ${period} ใหม่?`,
        description: "ตัวเลขกลับไปคิดตามข้อมูลจริง (ตัวเลขตอนปิดยังเก็บไว้ในประวัติ) แล้วปิดใหม่ได้",
        confirmText: round ? "เปิดรอบใหม่" : "เปิดงวดใหม่",
        destructive: true,
      });
    if (!ok) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/owner/periods", { month: data.month, side, action, ...(round ? { round: round.no } : {}) });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onChanged();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={cn("mb-2 rounded-xl border px-3 py-2 text-sm", closed ? "border-success/40 bg-success/5" : "bg-card")}>
      <div className="flex flex-wrap items-center gap-2">
        {closed ? <LockIcon className="size-4 shrink-0 text-success" /> : <LockOpenIcon className="size-4 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1 leading-snug">
          {closed ? (
            <>
              <b>{what}แล้ว</b> · {fmtAt.format(new Date(closed.at))} โดย {closed.by}
              <span className="block text-xs text-muted-foreground">ตัวเลขในตารางและไฟล์เบิกของฝั่ง {label} เป็นตัวเลข ณ ตอน{what}</span>
            </>
          ) : (
            <>
              ยังไม่{what} <span className="text-xs text-muted-foreground">— ตัวเลขคิดตามข้อมูลจริงตอนนี้</span>
              {data.canClose && round ? (
                <span className="block text-xs text-muted-foreground">
                  {ended ? "ส่งไฟล์เบิกรอบนี้ให้บัญชีแล้วกดปิดรอบ ถ้าข้อมูลเปลี่ยนทีหลังจะเห็นส่วนต่างไว้ปรับในรอบถัดไป" : `ปิดรอบได้ตั้งแต่ ${fmtDayMonth.format(parseKey(round.to))} (หลังส่งไฟล์เบิกให้บัญชี)`}
                </span>
              ) : data.canClose && !ended ? (
                <span className="block text-xs text-muted-foreground">
                  เดือนนี้ยังไม่จบ ยังปิดงวดไม่ได้ (ตัวเลขยังรวมคิวที่ยังไม่ถึงวันไลฟ์) — ปิดได้ตั้งแต่ 1 {monthLabel(monthKey(1, data.month))}
                </span>
              ) : null}
            </>
          )}
        </span>
        {data.canClose ? (
          <Button
            size="sm" variant={closed ? "outline" : "default"} disabled={busy || (!closed && !ended)}
            onClick={() => act(closed ? "reopen" : "close")}
          >
            {busy ? "กำลังบันทึก..." : closed ? (round ? "เปิดรอบใหม่" : "เปิดงวดใหม่") : `${what} ${label}`}
          </Button>
        ) : null}
      </div>
      {changes.length ? (
        <div className="mt-2 rounded-lg border border-warning-border bg-warning px-2.5 py-1.5 text-xs text-warning-foreground">
          <b>ข้อมูลจริงเปลี่ยนหลัง{what} {changes.length} คน</b> — {round ? "ไว้ปรับในรอบถัดไป" : "ไว้ปรับในงวดถัดไป หรือเปิดงวดใหม่แล้วปิดอีกครั้ง"}
          <ChangeList changes={changes} />
        </div>
      ) : null}
      {log.length ? (
        <p className="mt-1 text-xs text-muted-foreground">
          ประวัติ: {log.map((l) => `ปิด ${fmtAt.format(new Date(l.closedAt))} (${l.closedBy})${l.reopenedAt ? ` → เปิดใหม่ ${fmtAt.format(new Date(l.reopenedAt))} (${l.reopenedBy})` : ""}`).join(" | ")}
        </p>
      ) : null}
    </div>
  );
}

const ChangeList = ({ changes }: { changes: PeriodChange[] }) => (
  <ul className="mt-1 space-y-0.5">
    {changes.map((c) => (
      <li key={c.name}><b>{c.name}</b>: {c.items.map((i) => `${i.label} ${i.before} → ${i.after}`).join(" · ")}</li>
    ))}
  </ul>
);

// ---------- การโอนค่าจ้าง (src/lib/pay-months.ts) ----------

/** รายการโอนของคนนี้ในเดือนนี้ */
const paymentsOfPerson = (data: OwnerSummary, r: OwnerPerson) => (r.staffId ? data.payments?.[r.staffId] ?? [] : []);
const paidOf = (data: OwnerSummary, r: OwnerPerson) => paymentsOfPerson(data, r).reduce((a, p) => a + p.amount, 0);
/** บันทึกโอนฝั่งนี้ได้ (จัดการฝั่งนี้ได้ + รัน SQL แล้ว) */
const canPayOf = (data: OwnerSummary, type: Type) => !!data.paySides?.[type === "Mc" ? "mc" : "admin"] && !data.paySql;
/** Mc ในเครือที่จ่ายค่าตัวผ่านคนนี้ (staff.pay_to_id) */
const subsOf = (data: OwnerSummary, type: Type, name: string) => (type === "Mc" ? data.mc.filter((p) => p.payTo === name) : []);
/** ยอดเงินจากคิวของคนนี้เอง */
const ownPay = (data: OwnerSummary, type: Type, r: OwnerPerson) => payOfItems(data, type, slotsOf(data, type, r.name));
/** ยอดที่ต้องโอนให้คนนี้ = ของตัวเอง + Mc ในเครือที่จ่ายผ่าน (คนที่จ่ายผ่านคนอื่น = ใช้ ownPay แสดงอย่างเดียว) */
const personPay = (data: OwnerSummary, type: Type, r: OwnerPerson) =>
  ownPay(data, type, r) + subsOf(data, type, r.name).reduce((a, s) => a + ownPay(data, type, s), 0);

/** เฉพาะคิวในรอบเบิกนี้ (รายชื่อ / เรทของทั้งเดือนเดิม) */
const onlyRound = (data: OwnerSummary, r: PayRound): OwnerSummary => ({ ...data, details: data.details.filter((d) => d.date >= r.from && d.date <= r.to) });
/** เดือนที่เบิก 2 รอบ: ยอดของรอบ 2 ที่ยังไม่ถึงวันเงินออก (ยังไม่นับว่าค้าง) · เบิกรอบเดียว / ถึงวันแล้ว = 0 */
function laterPay(data: OwnerSummary, type: Type, r: OwnerPerson) {
  const next = payRounds(data.month)[1];
  return next?.payOn && todayKey() < next.payOn ? personPay(onlyRound(data, next), type, r) : 0;
}

/** สถานะโอนสั้นๆ ใต้ยอดเงิน: ยังไม่บันทึกโอน = ไม่แสดง · later = ยอดของรอบถัดไปที่ยังไม่ถึงวันเงินออก */
function PaidStatus({ total, paid, later = 0, className }: { total: number; paid: number; later?: number; className?: string }) {
  if (!paid) return null;
  const left = total - paid, due = left - later;
  const [text, tone] = due > 0 ? [`ค้าง ${money(due)}`, "text-destructive"]
    : left > 0 ? [`รอบถัดไป ${money(left)}`, "text-muted-foreground"]
      : left < 0 ? [`โอนเกิน ${money(-left)}`, "text-warning-foreground"] : ["โอนครบ ✓", "text-success"];
  return <span className={cn("text-[11px] font-semibold", tone, className)}>{text}</span>;
}

/**
 * แถบสรุปการโอนของฝั่งนี้ + ปุ่มบันทึกโอนครบทุกคนที่ค้าง (เดือนที่จบแล้ว)
 *   เดือนที่เบิก 2 รอบ: ตั้งแต่วันตัดรอบจนจบเดือน = นับเฉพาะคิวของรอบแรก
 */
function PayBar({ data, type, rows, onChanged }: { data: OwnerSummary; type: Type; rows: OwnerPerson[]; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  if (payHiddenOf(data, type)) return null;
  if (data.paySql && data.paySides?.[type === "Mc" ? "mc" : "admin"]) {
    return <p className="mb-2 text-xs text-muted-foreground">บันทึกการโอนค่าจ้าง: {data.paySql}</p>;
  }
  if (!canPayOf(data, type)) return null;
  const ended = data.month < monthKey();
  const [one, two] = payRounds(data.month);
  const first = one && !ended && todayKey() >= one.to ? one : null;
  const scope = first ? onlyRound(data, first) : data;
  // คนที่จ่ายผ่านคนอื่น = โอนที่คนรับเงิน (ยอดรวมอยู่ที่นั่นแล้ว)
  const payable = rows.filter((r) => r.staffId && !r.payTo)
    .map((r) => ({ r, total: personPay(scope, type, r), paid: paidOf(data, r) }))
    .filter((x) => x.total > 0);
  // เดือนที่ยังไม่จบและยังไม่มีใครโอน = ยังไม่ถึงรอบจ่าย ไม่ขึ้น "ค้าง" (บันทึกรายคนได้ที่แถวที่กาง)
  if (!payable.length || (!ended && !first && !payable.some((x) => x.paid))) return null;
  const due = payable.filter((x) => x.total - x.paid > 0);
  const done = payable.filter((x) => x.paid >= x.total).length;
  return (
    <div className="mb-2 flex flex-wrap items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm">
      {/* มือถือ: ข้อความเต็มบรรทัด ปุ่มลงบรรทัดใหม่เต็มกว้าง */}
      <span className="min-w-60 flex-1 leading-snug">
        {first ? <b>รอบ {roundText(first)}: </b> : null}โอนครบแล้ว <b>{done}/{payable.length}</b> คน
        {due.length ? <> · ค้าง <b className="text-destructive tabular-nums">{money(due.reduce((a, x) => a + x.total - x.paid, 0))} บาท</b> ({due.length} คน)</> : " ✓"}
        <span className="block text-xs text-muted-foreground">{two ? `คิว ${roundText(two)} ${payOnText(two)} · ` : ""}กดที่ชื่อเพื่อบันทึกโอนรายคน · บันทึกแล้วแจ้งเตือนคนนั้น และขึ้น &quot;จ่ายแล้ว / ค้างจ่าย&quot; ในตารางของฉัน</span>
      </span>
      {(ended || first) && due.length ? (
        <Button size="sm" onClick={() => setOpen(true)} className="max-sm:w-full pointer-coarse:h-10">บันทึกโอนครบทุกคนที่ค้าง ({due.length})</Button>
      ) : null}
      {open ? (
        <PayDialog
          month={data.month}
          title={`บันทึกโอนค่าจ้าง ${type} ${monthLabel(data.month)}${first ? ` รอบ ${roundText(first)}` : ""} — ${due.length} คน`}
          defaultNote={first ? `รอบ ${roundText(first)}` : ""}
          items={due.map((x) => ({ staffId: x.r.staffId!, name: x.r.name, amount: x.total - x.paid }))}
          onClose={(changed) => { setOpen(false); if (changed) onChanged(); }}
        />
      ) : null}
    </div>
  );
}

/** ในแถวที่กางของคนหนึ่ง: รายการโอน + บันทึกโอน / ยกเลิกรายการ */
function PaymentsPanel({ data, type, person, total, onChanged }: {
  data: OwnerSummary; type: Type; person: OwnerPerson; total: number; onChanged: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const list = paymentsOfPerson(data, person);
  const canPay = canPayOf(data, type);
  if (!canPay && !list.length) return null;
  const paid = list.reduce((a, p) => a + p.amount, 0);
  // เดือนที่เบิก 2 รอบ: รอบแรกยังโอนไม่ครบ = ใส่ยอดรอบแรกให้ก่อน
  const later = laterPay(data, type, person);
  const dueNow = total - later - paid;
  const first = later > 0 && dueNow > 0 ? payRounds(data.month)[0] : null;

  async function voidOne(id: number, amount: number) {
    if (!(await confirm({ title: `ยกเลิกรายการโอน ${money(amount)} บาท?`, description: "ใช้เมื่อบันทึกผิด — รายการเก็บไว้ในประวัติ (ไม่แจ้งเตือนคนนั้น)", confirmText: "ยกเลิกรายการ", destructive: true }))) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/owner/payments", { action: "void", id });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onChanged();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  return (
    // กว้างพอดีเนื้อหา (ตารางกว้างกว่าจอมือถือ: ปุ่มไม่ไปอยู่ขอบขวาที่ต้องเลื่อนไปดู)
    <div className="mt-2 w-fit max-w-[18rem] rounded-lg border bg-card px-3 py-2 text-xs sm:max-w-md">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-semibold tabular-nums">
          การโอน: {paid ? `โอนแล้ว ${money(paid)} / ${money(total)} บาท` : `ยังไม่บันทึกโอน (ยอด ${money(total)} บาท)`}
          {paid ? <PaidStatus total={total} paid={paid} later={later} className="ml-1.5" /> : null}
        </span>
        {canPay && total - paid > 0 ? <Button size="xs" disabled={busy} onClick={() => setOpen(true)} className="pointer-coarse:h-9 pointer-coarse:px-3">บันทึกโอน</Button> : null}
      </div>
      {list.length ? (
        <ul className="mt-1 space-y-0.5">
          {list.map((p) => (
            <li key={p.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="tabular-nums">{fmtDayShort.format(parseKey(p.paidOn))} · <b>{money(p.amount)} บาท</b></span>
              <span className="text-muted-foreground">โดย {p.by}{p.note ? ` · ${p.note}` : ""}</span>
              {canPay ? (
                <Button variant="link" size="xs" disabled={busy} onClick={() => voidOne(p.id, p.amount)} className="h-auto px-0 text-destructive pointer-coarse:py-2">ยกเลิกรายการ</Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {open ? (
        <PayDialog
          month={data.month}
          title={`บันทึกโอนค่าจ้าง ${person.name} ${monthLabel(data.month)}${first ? ` รอบ ${roundText(first)}` : ""}`}
          items={[{ staffId: person.staffId!, name: person.name, amount: first ? dueNow : total - paid }]}
          defaultNote={first ? `รอบ ${roundText(first)}` : ""}
          onClose={(changed) => { setOpen(false); if (changed) onChanged(); }}
        />
      ) : null}
    </div>
  );
}

/** กรอกการโอน: คนเดียว = แก้จำนวนเงินได้ (โอนบางส่วน) · หลายคน = ยอดค้างของแต่ละคน */
function PayDialog({ month, title, items, defaultNote = "", onClose }: {
  month: string; title: string; items: { staffId: number; name: string; amount: number }[]; defaultNote?: string; onClose: (changed: boolean) => void;
}) {
  const toast = useToast();
  const single = items.length === 1;
  const [amount, setAmount] = useState(String(Math.round(items[0]?.amount ?? 0)));
  const [paidOn, setPaidOn] = useState(todayKey());
  const [note, setNote] = useState(defaultNote);
  // ลงย้อนหลังเดือนเก่า (โอนไปนานแล้ว) ไม่ต้องแจ้งเตือน — ค่าเริ่มต้น: แจ้งเฉพาะเดือนที่แล้ว / เดือนนี้
  const [notify, setNotify] = useState(month >= monthKey(-1));
  const [busy, setBusy] = useState(false);
  const total = single ? Number(amount.replace(/[,\s]/g, "")) || 0 : items.reduce((a, x) => a + x.amount, 0);

  async function submit() {
    setBusy(true);
    try {
      const list = single ? [{ staffId: items[0].staffId, amount: total }] : items.map((x) => ({ staffId: x.staffId, amount: x.amount }));
      const res = await api<{ message: string }>("/api/owner/payments", { action: "add", month, paidOn, note, notify, items: list });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <AppDialog open onClose={() => onClose(false)} busy={busy} title={title} description="บันทึกแล้วขึ้นยอดจ่ายแล้ว / ค้างจ่ายในตารางของฉัน · เรทของเดือนนี้ถูกล็อกไว้">
      <DialogBody className="space-y-3 text-sm">
        {single ? (
          <div>
            <Label htmlFor="pay-amount" className="mb-1">จำนวนเงินที่โอน (บาท)</Label>
            <Input id="pay-amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="mt-1 block text-xs text-muted-foreground">ค่าเริ่มต้น = ยอดที่ยังค้าง · โอนบางส่วนได้ (แก้ตัวเลข)</span>
          </div>
        ) : (
          <ul className="scroll-thin max-h-56 divide-y overflow-y-auto rounded-lg border">
            {items.map((x) => (
              <li key={x.staffId} className="flex justify-between gap-2 px-3 py-1.5">
                <span className="truncate">{x.name}</span>
                <span className="shrink-0 font-semibold tabular-nums">{money(x.amount)} บาท</span>
              </li>
            ))}
          </ul>
        )}
        <div>
          <Label className="mb-1">วันที่โอน</Label>
          <DatePicker value={paidOn} onChange={setPaidOn} aria-label="วันที่โอน" className="w-full" />
        </div>
        <div>
          <Label htmlFor="pay-note" className="mb-1">หมายเหตุ (ไม่บังคับ)</Label>
          <Input id="pay-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="เช่น โอนรอบแรก / หักภาษี ณ ที่จ่ายแล้ว" />
        </div>
        <Label className="items-start leading-snug font-normal">
          <Checkbox checked={notify} onCheckedChange={(v) => setNotify(v === true)} className="mt-0.5" />
          <span>
            แจ้งเตือนคนที่ได้รับ (กระดิ่ง + มือถือ)
            <span className="block text-xs text-muted-foreground">ลงย้อนหลังเดือนเก่าที่โอนไปนานแล้ว เอาติ๊กออกได้</span>
          </span>
        </Label>
        <p className="font-semibold tabular-nums">รวม {money(total)} บาท{single ? "" : ` · ${items.length} คน`}</p>
      </DialogBody>
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose(false)}>ยกเลิก</Button>
        <Button size="lg" disabled={busy || !(total > 0) || !paidOn} onClick={submit}>{busy ? "กำลังบันทึก..." : "บันทึกโอน"}</Button>
      </DialogActions>
    </AppDialog>
  );
}

const SUM_COLS: [string, string][] = [
  ["slots", "slot"], ["hours", "ชั่วโมง"], ["days", "วัน"], ["cancelled", "ยกเลิก"], ["late", "สาย"],
  ["bonus", "ชดเชย"], ["proof", "หลักฐาน"], ["gmv", "GMV"], ["pay", "ยอดเงิน"],
];

/** แท็บกลุ่ม Admin ในสรุปรายเดือน (ผู้ใช้ขอ 2026-11-19): ทั้งหมด / เสริม (รายชั่วโมง) / ประจำ (เงินเดือน) */
const ADMIN_GROUP_KEY = "glory_owner_admin_group";
type AdminGroup = "all" | "extra" | "salaried";
const ADMIN_GROUPS: [AdminGroup, string][] = [["all", "ทั้งหมด"], ["extra", "Admin เสริม"], ["salaried", "Admin ประจำ"]];

function SumTable({ data, type, rows: all, onChanged }: { data: OwnerSummary; type: Type; rows: OwnerPerson[]; onChanged: () => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<SortState>(null);
  // Admin: เจ้าของที่จัดการฝั่ง Admin ใส่ / แก้สถานะมาสายรายคิวได้ (คิวจากตัวเลขตอนปิดงวดไม่มี slotId = ไม่มีปุ่ม)
  const [lateTarget, setLateTarget] = useState<AdminLateTarget | null>(null);
  const savedGroup = useLocal(ADMIN_GROUP_KEY);
  if (!all.length) return <div className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">ไม่มีคิวในเดือนนี้</div>;
  // Admin ที่มีทั้งประจำและเสริม: แยกแท็บ + สรุปชั่วโมงแยกกลุ่ม + บรรทัดรวมทั้งสองกลุ่ม
  const salariedRows = all.filter((r) => r.salaried), extraRows = all.filter((r) => !r.salaried);
  const split = type === "Admin" && salariedRows.length > 0 && extraRows.length > 0;
  const group: AdminGroup = split && (savedGroup === "extra" || savedGroup === "salaried") ? savedGroup : "all";
  const base = group === "salaried" ? salariedRows : group === "extra" ? extraRows : all;
  const showPay = !payHiddenOf(data, type);
  const canLate = type === "Admin" && data.scope.admin && !data.payHidden?.admin;
  // Mc: "รับคิวหลุด" = คิวที่คนอื่นปล่อยแล้วคนนี้จองต่อในเว็บ (ต่อจากคอลัมน์ยกเลิก · มีข้อมูลคิวหลุดเท่านั้น)
  const cols = (showPay ? SUM_COLS : SUM_COLS.filter(([k]) => k !== "pay"))
    .flatMap((c) => (c[0] === "cancelled" && type === "Mc" && data.drops ? [c, ["pickup", "รับคิวหลุด"] as [string, string]] : [c]));
  const valueOf = (r: OwnerPerson, k: string): number | string | null => {
    const items = slotsOf(data, type, r.name);
    switch (k) {
      case "name": return r.name;
      case "slots": return r.slots;
      case "hours": return r.hours;
      case "days": return r.days;
      case "cancelled": return r.cancelled;
      case "pickup": return pickupsOf(data, r.name).length;
      case "late": return r.lateSlots;
      case "bonus": return r.bonusMinutes;
      case "proof": {
        const need = items.filter((d) => !d.noProof);
        return need.length ? need.filter((d) => d.proof).length / need.length : null;
      }
      case "gmv": {
        const g = gmvOf(items);
        return g.count ? g.total : null;
      }
      case "pay": return hasRateOf(data, type, r.name) || subsOf(data, type, r.name).length ? personPay(data, type, r) : null;
      default: return null;
    }
  };
  // Mc ในเครือ (จ่ายค่าตัวผ่านคนอื่น) อยู่ต่อท้ายคนรับเงินเสมอ · คนรับเงินไม่อยู่ในตาราง (เช่น ดูเฉพาะแพลตฟอร์ม) = แถวปกติ
  const sorted = sortRows(base, sort, valueOf);
  const nested = (r: OwnerPerson) => !!r.payTo && sorted.some((x) => x.name === r.payTo);
  const rows = sorted.filter((r) => !nested(r)).flatMap((r) => [r, ...sorted.filter((x) => x.payTo === r.name)]);
  const toggle = (name: string) => {
    const next = new Set(open);
    if (next.has(name)) next.delete(name); else next.add(name);
    setOpen(next);
  };
  // ยอดเงิน = ปัดทีละคิวแล้วรวม (ตรงกับไฟล์เบิก / ใบสรุปรายคน) · คิว Shopee คิดเรท Shopee ถ้าตั้งแยก
  //   คนรับเงิน = ของตัวเอง + Mc ในเครือ · Mc ในเครือ = ของตัวเอง (รวมอยู่ในยอดของคนรับเงินแล้ว)
  const payOf = (r: OwnerPerson) => (nested(r) ? ownPay(data, type, r) : personPay(data, type, r));
  const num_ = "text-right tabular-nums";
  /** ช่องในแถวรวมของคนกลุ่มหนึ่ง (เรียงตามคอลัมน์ที่แสดง) */
  const totalOf = (k: string, list: OwnerPerson[]): string | number => {
    const sum = (f: (r: OwnerPerson) => number) => list.reduce((a, r) => a + f(r), 0);
    const items = list.flatMap((r) => slotsOf(data, type, r.name));
    switch (k) {
      case "slots": return sum((r) => r.slots);
      case "hours": return num(sum((r) => r.hours));
      case "cancelled": return sum((r) => r.cancelled) || "–";
      case "pickup": return sum((r) => pickupsOf(data, r.name).length) || "–";
      case "late": return sum((r) => r.lateSlots) || "–";
      case "bonus": { const b = sum((r) => r.bonusMinutes); return b ? `+${b} น.` : "–"; }
      case "proof": {
        const need = items.filter((d) => !d.noProof);
        return need.length ? `${need.filter((d) => d.proof).length}/${need.length}` : "–";
      }
      case "gmv": { const g = gmvOf(items); return g.count ? fmtGmv(g.total) : "–"; }
      case "pay": { const m = sum((r) => ownPay(data, type, r)); return m ? money(m) : "–"; }
      default: return "";
    }
  };
  // แถวรวม: ไม่แยกกลุ่ม = แถวเดียว · แยกกลุ่ม = รวมกลุ่มที่ดูอยู่ (ทั้งหมด = ทั้งสองกลุ่ม) + รวมทั้งหมด (ประจำ + เสริม)
  const foot: { label: string; list: OwnerPerson[]; grand?: boolean }[] = !split ? [{ label: `รวม ${rows.length} คน`, list: rows, grand: true }] : [
    ...(group !== "extra" ? [{ label: `รวม Admin ประจำ ${salariedRows.length} คน`, list: salariedRows }] : []),
    ...(group !== "salaried" ? [{ label: `รวม Admin เสริม ${extraRows.length} คน`, list: extraRows }] : []),
    { label: `รวมทั้งหมด ${all.length} คน (ประจำ + เสริม)`, list: all, grand: true },
  ];
  return (
    <>
      {split ? (
        <div role="tablist" aria-label="กลุ่ม Admin" className="mb-2 flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border bg-card p-1">
          {ADMIN_GROUPS.map(([id, text]) => {
            const list = id === "salaried" ? salariedRows : id === "extra" ? extraRows : all;
            return (
              <button
                key={id} type="button" role="tab" aria-selected={group === id} onClick={() => writeLocal(ADMIN_GROUP_KEY, id)}
                className={cn(
                  "shrink-0 cursor-pointer rounded-full px-3 py-1 text-[13px] font-semibold whitespace-nowrap transition-colors pointer-coarse:min-h-9",
                  group === id ? "bg-tint text-tint-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {text} <span className="font-normal tabular-nums">{list.length} คน · {num(list.reduce((a, r) => a + r.hours, 0))} ชม.</span>
              </button>
            );
          })}
        </div>
      ) : null}
    <div className="overflow-hidden rounded-xl border bg-card">
      <Table className="min-w-[680px]">
        <TableHeader className="bg-secondary">
          <TableRow className="hover:bg-transparent">
            <SortHead k="name" label="ชื่อ" text sort={sort} setSort={setSort} className={STICKY_HEAD} />
            {cols.map(([k, h]) => <SortHead key={k} k={k} label={h} sort={sort} setSort={setSort} />)}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => {
            // Mc ในเครือ (ซ้อนใต้คนรับเงิน) / คนรับเงินที่มี Mc ในเครือจ่ายผ่าน
            const sub = nested(r);
            const subs = sub ? [] : rows.filter((x) => x.payTo === r.name);
            const rate = hasRateOf(data, type, r.name) || subs.length > 0;
            // ยอดเงิน / สถานะโอน: คนที่รับเงินเอง (ไม่ใช่ Mc ประจำ หรือมี Mc ในเครือที่ได้ค่าตัวรายชั่วโมง)
            const paysSelf = !sub && (!r.salaried || subs.length > 0) && rate;
            const isOpen = open.has(r.name);
            const daily = isOpen ? dailyOf(data, type, r.name) : [];
            const items = slotsOf(data, type, r.name);
            const cancels = isOpen ? cancelsOf(data, type, r.name) : [];
            const need = items.filter((d) => !d.noProof); // ไม่นับคิวของ Mc ประจำ (ไม่ต้องแนบ)
            const proved = need.filter((d) => d.proof).length;
            const gmv = gmvOf(items);
            const pickups = type === "Mc" ? pickupsOf(data, r.name) : [];
            return (
              <Fragment key={r.name}>
                <TableRow
                  tabIndex={0}
                  aria-expanded={isOpen}
                  data-state={isOpen ? "selected" : undefined}
                  onClick={() => toggle(r.name)}
                  onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggle(r.name); } }}
                  className="cursor-pointer data-[state=selected]:bg-secondary"
                >
                  <TableCell className={cn("px-3 max-sm:max-w-44 max-sm:whitespace-normal", STICKY_CELL, sub && "pl-8")}>
                    <ChevronRightIcon className={cn("mr-0.5 inline size-4 text-muted-foreground transition-transform", isOpen && "rotate-90 text-primary")} />
                    {r.name}
                    {r.payTo ? (
                      <Badge variant="outline" className="ml-1.5 text-[11px] text-muted-foreground" title="Mc ในเครือ: ค่าตัวรวมอยู่ในยอดของคนรับเงิน (ไฟล์เบิก / บันทึกโอนที่คนนั้น)">
                        จ่ายผ่าน {r.payTo}
                      </Badge>
                    ) : null}
                    {/* มือถือ: ยอดเงิน + ชั่วโมงอยู่ใต้ชื่อ (คอลัมน์ชื่อค้างไว้) ไม่ต้องเลื่อนขวาไปคอลัมน์สุดท้าย */}
                    <span className="mt-0.5 block text-xs font-semibold text-primary tabular-nums sm:hidden">
                      {num(r.hours)} ชม.{showPay ? ` · ${r.salaried && !subs.length ? "เงินเดือน" : rate ? `${money(payOf(r))} บาท${sub ? " (รวมในยอดคนรับเงิน)" : ""}` : "ไม่มีค่าจ้าง"}` : ""}
                      {showPay && paysSelf ? <PaidStatus total={payOf(r)} paid={paidOf(data, r)} later={laterPay(data, type, r)} className="ml-1" /> : null}
                    </span>
                    {/* ไลฟ์ Shopee (แท็บ MC Shopee) รวมอยู่ในชั่วโมง / ค่าจ้างแล้ว แสดงแยกให้เห็นว่าเป็น Shopee กี่ ชม. (+ เรท Shopee ถ้าตั้งแยก) */}
                    {items.some((d) => d.shopee) && data.details.some((d) => d.type === type && !d.cancelled && !d.shopee && d.name === r.name) ? (
                      <Badge title="ชั่วโมงไลฟ์ Shopee (รวมอยู่ในชั่วโมง / ค่าจ้างของเดือนนี้แล้ว)" className="ml-1.5 bg-p1/15 text-[11px] text-p1">
                        Shopee {num(items.filter((d) => d.shopee).reduce((a, d) => a + d.hours, 0))} ชม.
                        {showPay && shopeeRateOf(data, type, r.name) ? ` · ${money(shopeeRateOf(data, type, r.name))}/ชม.` : ""}
                      </Badge>
                    ) : null}
                    {r.salaried ? (
                      <Badge title={`${type} ประจำ (ได้เงินเดือน) ไม่คิดค่าจ้างรายชั่วโมง และไม่อยู่ในไฟล์เบิก`} className="ml-1.5 bg-p2/15 text-[11px] text-p2">
                        ประจำ
                      </Badge>
                    ) : null}
                    {showPay && items.some((d) => d.travel) ? (
                      <Badge title="ค่ารถ: คิวเลิก 23:30 วันละครั้ง (ตั้งที่หน้าพนักงาน) รวมอยู่ในยอดเงินแล้ว" className="ml-1.5 bg-success/15 text-[11px] text-success">
                        ค่ารถ {items.filter((d) => d.travel).length} วัน · {money(items.reduce((a, d) => a + travelOf(d), 0))}
                      </Badge>
                    ) : null}
                    {r.commit ? (
                      <Badge
                        title={`Commit: ${tiersLabel(r.commit.baseRate, r.commit.tiers)} (ทุกชั่วโมงของเดือนคิดราคาเทียร์ที่จองถึง)`}
                        variant={r.commit.tier ? "default" : "outline"}
                        className={cn("ml-1.5 text-[11px]", r.commit.tier ? "bg-success/15 text-success" : "text-muted-foreground")}
                      >
                        {r.commit.tier
                          ? `Commit ${num(r.commit.tier.hours)}+ ชม. ✓ ${money(r.commit.tier.rate)}/ชม.`
                          : `Commit ยังไม่ถึง ${num(r.commit.tiers[0].hours)} ชม. (${num(r.commit.hours ?? r.commit.monthHours ?? r.hours)}${r.commit.hours !== undefined ? " ชม. TikTok" : ""})`}
                      </Badge>
                    ) : null}
                  </TableCell>
                  <TableCell className={num_}>{r.slots}</TableCell>
                  <TableCell className={num_}>{num(r.hours)}</TableCell>
                  <TableCell className={num_}>{r.days}</TableCell>
                  <TableCell
                    title={r.cancelled ? "คิวที่ยกเลิก (แคนในชีต + กดยกเลิกผ่านเว็บ) กดที่ชื่อเพื่อดูว่าคิวไหน" : undefined}
                    className={cn(num_, r.cancelled && "font-semibold text-destructive")}
                  >
                    {r.cancelled || "–"}
                  </TableCell>
                  {cols.some(([k]) => k === "pickup") ? (
                    <TableCell
                      title="คิวที่คนอื่นปล่อย (ยกเลิก / ถูกเอาออก) แล้วคนนี้จองต่อในเว็บ กดที่ชื่อเพื่อดูว่าคิวไหน"
                      className={cn(num_, pickups.length && "font-semibold text-success")}
                    >
                      {pickups.length || "–"}
                    </TableCell>
                  ) : null}
                  <TableCell className={cn(num_, r.lateSlots && "font-semibold text-destructive")}>{r.lateSlots || "–"}</TableCell>
                  <TableCell className={cn(num_, r.bonusMinutes && "font-semibold text-success")}>
                    {r.bonusMinutes ? `+${r.bonusMinutes} น.` : "–"}
                  </TableCell>
                  {need.length ? (
                    <TableCell
                      title="slot ที่มีหลักฐานไลฟ์ / slot ที่ต้องแนบ"
                      className={cn(num_, proved === need.length ? "text-success" : "font-semibold text-destructive")}
                    >
                      {proved}/{need.length}
                    </TableCell>
                  ) : (
                    <TableCell title="Mc ประจำ (เงินเดือน) / คิว Shopee ไม่ต้องแนบหลักฐาน" className={cn(num_, "text-xs text-muted-foreground")}>
                      {items.length ? "ไม่ต้องแนบ" : "–"}
                    </TableCell>
                  )}
                  <TableCell
                    title={gmv.count ? `มี GMV แล้ว ${gmv.count}/${items.length} slot` : "ยังไม่มี GMV"}
                    className={num_}
                  >
                    {gmv.count ? fmtGmv(gmv.total) : "–"}
                  </TableCell>
                  {showPay ? (
                    <TableCell className={cn(num_, "px-3", ((r.salaried && !subs.length) || sub) && "text-xs text-muted-foreground")}>
                      {r.salaried && !subs.length ? "เงินเดือน" : rate ? money(payOf(r)) : "–"}
                      {sub && rate ? <span className="block text-[11px]">รวมใน {r.payTo}</span> : null}
                      {subs.length && rate ? (
                        <span className="block text-[11px] font-normal text-muted-foreground">
                          รวม {subs.map((s) => `${s.name} ${money(ownPay(data, type, s))}`).join(" · ")}
                        </span>
                      ) : null}
                      {paysSelf ? <PaidStatus total={payOf(r)} paid={paidOf(data, r)} later={laterPay(data, type, r)} className="block" /> : null}
                    </TableCell>
                  ) : null}
                </TableRow>
                {isOpen ? (
                  <TableRow className="bg-secondary hover:bg-secondary">
                    <TableCell colSpan={cols.length + 1} className="px-3 pt-1 pb-3 pl-8 whitespace-normal">
                      <div className="flex flex-wrap gap-1.5">
                        {daily.length ? daily.map((x) => (
                          <Badge key={x.date} variant="outline" className="h-auto bg-card px-2.5 py-1 font-normal">
                            <b className="font-semibold text-primary">{fmtDayShort.format(parseKey(x.date))}</b>
                            {` ${num(x.hours)} ชม.`}{x.slots > 1 ? ` (${x.slots} slot)` : ""}
                          </Badge>
                        )) : <span className="text-xs text-muted-foreground">ไม่มีคิวที่ไม่ถูกยกเลิก</span>}
                      </div>
                      {type === "Mc" && monthFolderOf(items) ? (
                        <a
                          href={monthFolderOf(items)!}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="mt-2 inline-block text-xs font-semibold text-primary underline"
                        >
                          เปิดโฟลเดอร์หลักฐานทั้งเดือนใน Google Drive
                        </a>
                      ) : null}
                      {items.length ? (
                        <ul className="mt-2 space-y-1 text-xs">
                          {items.map((d) => (
                            <li key={`${d.startMs}|${d.platform}`} className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-semibold tabular-nums">
                                {fmtDayShort.format(parseKey(d.date))} {shortTime(d.start)}–{shortTime(d.end)}
                              </span>
                              <span className="text-muted-foreground">{d.platform}</span>
                              {d.checkIn ? (
                                <span className="font-semibold text-p2" title="เวลาเข้างานจริงจากหมายเหตุในชีต ชั่วโมงและเงินคิดจากเวลานี้ถึงจบ slot">
                                  {checkInText(d)}
                                </span>
                              ) : d.checkInBad ? (
                                <span className="font-semibold text-destructive">หมายเหตุ {d.checkInBad} — ใช้ไม่ได้ คิดเต็ม slot</span>
                              ) : null}
                              {lateCut(d.lateMinutes) > 0 ? (
                                <span className="font-semibold text-destructive">
                                  สาย {d.lateMinutes} น. −{Math.round(lateCut(d.lateMinutes) * 100)}%{d.lateFromProof ? " (จากหลักฐาน)" : ""}
                                </span>
                              ) : null}
                              {canLate && d.slotId && !d.cancelled ? (
                                <button
                                  type="button" className="cursor-pointer font-semibold text-primary underline pointer-coarse:py-1"
                                  onClick={() => setLateTarget({
                                    slotId: d.slotId!, who: d.name, late: d.lateMinutes,
                                    when: `${fmtDayShort.format(parseKey(d.date))} ${shortTime(d.start)}–${shortTime(d.end)} ${d.platform}`,
                                  })}
                                >
                                  {d.lateMinutes ? "แก้สาย" : "ใส่สาย"}
                                </button>
                              ) : null}
                              {bonusPaidMinutes(d.bonusMinutes) > 0 ? (
                                <span className="font-semibold text-success">
                                  ชดเชย +{d.bonusMinutes} น.{d.bonusFromProof ? " (จากหลักฐาน)" : ""}
                                </span>
                              ) : null}
                              {showPay && d.travel ? <span className="font-semibold text-success">ค่ารถ +{money(d.travel)}</span> : null}
                              {d.proof ? (
                                <a href={proofUrl(d.proof)} target="_blank" rel="noopener noreferrer" className="font-semibold text-primary underline">
                                  หลักฐาน: ไลฟ์จริง {proofTime(d.proof)}
                                </a>
                              ) : d.noProof ? <span className="text-muted-foreground">{d.shopee ? "คิว Shopee" : "Mc ประจำ"} ไม่ต้องแนบหลักฐาน</span>
                                : <span className="font-semibold text-destructive">ยังไม่มีหลักฐาน</span>}
                              {d.gmv !== null ? <span className="font-semibold tabular-nums">GMV {fmtGmv(d.gmv)}</span>
                                : d.gmvCoveredBy ? <span className="text-success">GMV รวมในคิว {d.gmvCoveredBy}</span>
                                  : <span className="text-muted-foreground">ยังไม่มี GMV</span>}
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {showPay && paysSelf && r.staffId ? (
                        <PaymentsPanel data={data} type={type} person={r} total={payOf(r)} onChanged={onChanged} />
                      ) : null}
                      {cancels.length ? (
                        <ul className="mt-2 space-y-1 border-t pt-2 text-xs">
                          {cancels.map((d) => (
                            <li key={`x${d.startMs}|${d.platform}`} className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-semibold text-muted-foreground tabular-nums line-through">
                                {fmtDayShort.format(parseKey(d.date))} {shortTime(d.start)}–{shortTime(d.end)}
                              </span>
                              <span className="text-muted-foreground">{d.platform}</span>
                              <span className="font-semibold text-destructive">{cancelText(d)}</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      {pickups.length ? (
                        <ul className="mt-2 space-y-1 border-t pt-2 text-xs">
                          {pickups.map((d) => (
                            <li key={`p${d.date}|${d.start}|${d.platform}`} className="flex flex-wrap items-baseline gap-x-2">
                              <span className="font-semibold tabular-nums">{fmtDayShort.format(parseKey(d.date))} {d.start}–{d.end}</span>
                              <span className="text-muted-foreground">{d.platform}</span>
                              <span className="font-semibold text-success">รับคิวหลุด{d.from ? ` แทน ${d.from}` : ""} (จองในเว็บ)</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </TableCell>
                  </TableRow>
                ) : null}
              </Fragment>
            );
          })}
        </TableBody>
        <TableFooter className="bg-transparent">
          {foot.map((f) => {
            const hours = f.list.reduce((a, r) => a + r.hours, 0), pay = f.list.reduce((a, r) => a + ownPay(data, type, r), 0);
            return (
              <TableRow key={f.label} className={cn("hover:bg-transparent", f.grand ? "font-bold" : "font-medium text-muted-foreground")}>
                <TableCell className={cn("px-3 max-sm:whitespace-normal", STICKY_CELL)}>
                  {f.label}
                  <span className={cn("block text-xs tabular-nums sm:hidden", f.grand && "text-primary")}>{num(hours)} ชม.{showPay && pay ? ` · ${money(pay)} บาท` : ""}</span>
                </TableCell>
                {/* ช่องรวมเรียงตามคอลัมน์ที่แสดงจริง (Mc มีคอลัมน์ "รับคิวหลุด" เพิ่ม) */}
                {cols.map(([k]) => (
                  <TableCell key={k} className={cn(num_, k === "pay" && "px-3")}>{totalOf(k, f.list)}</TableCell>
                ))}
              </TableRow>
            );
          })}
        </TableFooter>
      </Table>
      {/* ใส่สถานะมาสายของ Admin (เขียนลงชีตคอลัมน์ M) → โหลดสรุปใหม่ ยอดเงินหักตามกฎเดิม */}
      {canLate ? <AdminLateDialog target={lateTarget} onClose={() => setLateTarget(null)} onSaved={onChanged} /> : null}
    </div>
    </>
  );
}
