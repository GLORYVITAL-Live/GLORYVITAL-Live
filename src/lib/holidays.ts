// วันหยุดบริษัท (ผู้ใช้ขอ 2026-12-04 · จากปฏิทินวันหยุดบริษัทประจำปี 2027 ที่ผู้ใช้ส่งมา)
//   พนักงานประจำไม่ได้หยุดตรงวันหยุดบริษัท แต่ได้ "Holiday" เท่าจำนวนวันหยุดบริษัทของเดือนนั้น หยุดวันไหนก็ได้ในเดือนนั้น
//   Owner จัดเอง: พิมพ์ Holiday ในช่องวันของสรุปวันหยุดใต้ตารางห้องไลฟ์ (แท็บ "(เว็บ)") · ครบ = แจ้ง · ขาด / เกิน = เตือน
//   ปีที่ยังไม่มีในรายการนี้ = ไม่มีเกณฑ์ Holiday (ไม่เตือน) · ปีใหม่มาให้เพิ่มวันในรายการ

export type CompanyHoliday = { date: string; name: string };

export const COMPANY_HOLIDAYS: CompanyHoliday[] = [
  { date: "2027-01-01", name: "วันขึ้นปีใหม่" },
  { date: "2027-01-04", name: "วันหยุดพิเศษ" },
  { date: "2027-02-22", name: "ชดเชยวันมาฆบูชา" },
  { date: "2027-04-13", name: "วันสงกรานต์" },
  { date: "2027-04-14", name: "วันสงกรานต์" },
  { date: "2027-04-15", name: "วันสงกรานต์" },
  { date: "2027-05-03", name: "ชดเชยวันแรงงาน" },
  { date: "2027-05-20", name: "วันวิสาขบูชา" },
  { date: "2027-06-03", name: "วันเฉลิมพระชนมพรรษาพระราชินี" },
  { date: "2027-07-19", name: "ชดเชยวันอาสาฬหบูชา" },
  { date: "2027-07-28", name: "วันเฉลิมพระชนมพรรษา ร.10" },
  { date: "2027-08-12", name: "วันแม่แห่งชาติ" },
  { date: "2027-10-13", name: "วันนวมินทรมหาราช" },
  { date: "2027-10-25", name: "ชดเชยวันปิยมหาราช" },
  { date: "2027-12-06", name: "ชดเชยวันพ่อแห่งชาติ" },
  { date: "2027-12-31", name: "วันสิ้นปี" },
];

const YEARS = new Set(COMPANY_HOLIDAYS.map((h) => h.date.slice(0, 4)));

/** วันหยุดบริษัทของเดือนนี้ ("2027-01") เรียงตามวัน · [] = เดือนนี้ไม่มี · null = ยังไม่มีปฏิทินของปีนี้ (ไม่มีเกณฑ์) */
export function companyHolidays(month: string): CompanyHoliday[] | null {
  if (!YEARS.has(month.slice(0, 4))) return null;
  return COMPANY_HOLIDAYS.filter((h) => h.date.startsWith(`${month}-`)).sort((a, b) => a.date.localeCompare(b.date));
}

/** ข้อความช่องที่ทีมพิมพ์ = Holiday ไหม (แบบสูตร COUNTIF "*holiday*" ในชีต) */
export const isHolidayText = (text: string) => /holiday/i.test(text);
