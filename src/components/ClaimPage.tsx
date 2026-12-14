"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  ArrowDownIcon, ArrowUpIcon, CameraIcon, CarTaxiFrontIcon, FileDownIcon, ImageIcon, PencilIcon, PlusIcon, SunriseIcon, Trash2Icon, XIcon,
} from "lucide-react";
import {
  COMPANY, MAX_IMAGES, TAX_LABEL, baht, claimFileName, claimRound, missingLates, netOf, parseBaht, receiptTotal, round2, skipKey, splitVat, travelPeople,
  type ClaimImage, type ClaimReceipt, type ClaimRide, type ClaimTravel, type ClaimsResponse, type TaxKind,
} from "@/lib/claims";
import { fmtDayMonth, monthKey, monthLabel, parseKey, todayKey } from "@/lib/format";
import { shrinkImage } from "@/lib/image";
import { payOnText, payRounds, roundText } from "@/lib/pay-rounds";
import { platformLabel } from "@/lib/platform";
import { DatePicker, MonthPicker as MonthField } from "@/components/date-picker";
import { StatStrip } from "@/components/kpi";
import { MonthPicker } from "@/components/MonthPicker";
import { PeriodBar } from "@/components/period-bar";
import { AppDialog, DialogActions, DialogBody, LoadError, LoadingBlock, Notice, StateBox, api, useConfirm, useToast } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** "8 ธ.ค." (ในไฟล์ Word ใช้ปี พ.ศ. ตามแบบฟอร์ม — claims.ts) */
const dayText = (d: string) => fmtDayMonth.format(parseKey(d));

/**
 * ใบเบิกประจำเดือน (ผู้ใช้ขอ 2026-12-11 · แบบฟอร์ม "ใบรับเงิน AC-001" ในไฟล์ เอกสารเบิก November2026)
 *   Owner (หน้าเจ้าของ > ใบเบิก): ค่ารถ Admin ทั้งทีม + ใบรับเงินของที่ซื้อ → ดาวน์โหลดเป็นไฟล์ Word ไฟล์เดียว
 *   Admin ประจำ (เมนู "ค่ารถ"): ส่งบิลค่ารถของตัวเอง เห็นเฉพาะของตัวเอง
 *   คนดูแลพร็อพ / ชุด (ติ๊กจัดการอุปกรณ์ · เมนูชื่อ "ใบเบิก"): ส่งบิลของที่ซื้อได้ด้วย เห็นเฉพาะที่ตัวเองส่ง
 */
export function ClaimPage() {
  const [month, setMonth] = useState(() => monthKey());
  const [state, setState] = useState<{ month: string; data?: ClaimsResponse & { message?: string }; error?: string }>({ month: "" });
  const [attempt, setAttempt] = useState(0);
  const reload = () => setAttempt((n) => n + 1);
  // เดือนที่เบิก 2 รอบ: Owner ดู / ดาวน์โหลดทีละรอบ (ยังไม่เลือก = รอบของวันนี้)
  const rounds = payRounds(month);
  const [pick, setPick] = useState<1 | 2 | null>(null);
  const no = pick ?? (rounds.length && todayKey() > rounds[0].to ? 2 : 1);

  useEffect(() => {
    let alive = true;
    api<ClaimsResponse>(`/api/claims?month=${month}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) setState({ month, data: res });
      })
      .catch((err) => { if (alive) setState((s) => ({ month, data: s.month === month ? s.data : undefined, error: (err as Error).message })); });
    return () => { alive = false; };
  }, [month, attempt]);

  const data = state.month === month ? state.data : undefined;
  const view = data?.manage && rounds.length ? claimRound(data, no) : data;
  return (
    <div className="pb-10">
      <PeriodBar
        tour="claim-month"
        picker={<MonthPicker mode="single" value={{ from: month, to: month }} onChange={(x) => setMonth(x.from)} />}
        prev={{ label: "เดือนก่อนหน้า", onClick: () => setMonth(monthKey(-1, month)) }}
        next={{ label: "เดือนถัดไป", disabled: month >= monthKey(), onClick: () => setMonth(monthKey(1, month)) }}
        actions={view?.manage && view.ready ? <DownloadButton data={view} /> : undefined}
      />
      {!data ? (
        state.month === month && state.error ? <LoadError title="โหลดใบเบิกไม่สำเร็จ" message={state.error} onRetry={reload} /> : <LoadingBlock />
      ) : !data.ready ? (
        <Notice variant="warning" icon title="ยังใช้หน้านี้ไม่ได้">{data.message}</Notice>
      ) : data.manage ? (
        <>
          {rounds.length ? (
            <div className="my-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <ToggleGroup
                type="single" spacing={1} value={String(no)} onValueChange={(v) => { if (v) setPick(v === "2" ? 2 : 1); }}
                aria-label="รอบเบิก" className="rounded-full border bg-card p-1"
              >
                {rounds.map((r) => (
                  <ToggleGroupItem key={r.no} value={String(r.no)} className="rounded-full! px-3 text-[13px] font-semibold text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!">
                    รอบ {roundText(r)}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <span className="text-xs text-muted-foreground">
                {no === 1 ? `บิลที่ส่งเข้าเว็บหลัง ${dayText(rounds[0].to)} อยู่รอบ ${roundText(rounds[1])}` : `${payOnText(rounds[1])} · รวมบิลก่อนหน้าที่เพิ่งส่งเข้ามาหลัง ${dayText(rounds[0].to)}`}
              </span>
            </div>
          ) : null}
          <Manage data={view!} allRides={data.rides} onChange={reload} />
        </>
      ) : (
        <>
          {rounds.length ? (
            <Notice className="my-3">
              เดือนนี้เบิก 2 รอบ: ส่งบิลภายใน <b>{dayText(rounds[0].to)}</b> ได้เงินรอบแรก · ส่งหลังจากนั้นอยู่รอบสอง ({payOnText(rounds[1])})
            </Notice>
          ) : null}
          <Mine data={data} onChange={reload} />
        </>
      )}
    </div>
  );
}

function DownloadButton({ data }: { data: ClaimsResponse }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const empty = !data.receipts.length && !travelPeople(data).length;
  async function download() {
    setBusy(true);
    try {
      // ตัวสร้างไฟล์ Word โหลดตอนกดเท่านั้น
      const { downloadClaimDocx } = await import("@/lib/claim-docx");
      await downloadClaimDocx(data);
      toast(`ดาวน์โหลด ${claimFileName(data.month, data.round)}.docx แล้ว`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
    setBusy(false);
  }
  return (
    <Button className="rounded-full px-4" size="lg" disabled={busy || empty} onClick={download} title={empty ? `${data.round ? "รอบ" : "เดือน"}นี้ยังไม่มีรายการ` : undefined}>
      <FileDownIcon />{busy ? "กำลังสร้างไฟล์..." : "ดาวน์โหลด Word"}
    </Button>
  );
}

const Section = ({ title, sub, action, children, tour }: { title: ReactNode; sub?: ReactNode; action?: ReactNode; children: ReactNode; tour?: string }) => (
  <section data-tour={tour} className="mt-4 rounded-2xl border bg-card">
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-4 py-3">
      <div className="min-w-0 flex-1">
        <h2 className="text-base font-bold">{title}</h2>
        {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
      </div>
      {action ? <div className="flex flex-wrap gap-2">{action}</div> : null}
    </header>
    {children}
  </section>
);

// ---------- Owner ----------

type RideEdit = { ride?: ClaimRide; staffId?: number; date?: string };

/** allRides = บิลทั้งเดือน (ดูเฉพาะรอบ: วันเลิกดึกที่บิลไปอยู่อีกรอบ ไม่ขึ้นว่ายังไม่มีบิล) */
function Manage({ data, allRides, onChange }: { data: ClaimsResponse; allRides: ClaimRide[]; onChange: () => void }) {
  const toast = useToast();
  const [ride, setRide] = useState<RideEdit | null>(null);
  const [receipt, setReceipt] = useState<ClaimReceipt | "new" | null>(null);
  const [head, setHead] = useState(false);
  const [busy, setBusy] = useState(false);
  const people = travelPeople(data);
  const travelTotal = round2(people.reduce((a, p) => a + p.total, 0));
  const receiptsTotal = round2(data.receipts.reduce((a, r) => a + receiptTotal(r), 0));
  // ทุกคนในทีม (ยังไม่มีบิลก็แสดง จะได้เห็นว่าใครยังไม่ส่ง) + คนที่มีบิลแต่ไม่อยู่ในรายชื่อแล้ว
  const rows = [
    ...data.people.map((p) => people.find((x) => x.id === p.id) ?? { ...p, rides: [], mornings: [], morningTotal: 0, total: 0, sum: "" }),
    ...people.filter((x) => !data.people.some((p) => p.id === x.id)),
  ];

  async function save(run: () => Promise<{ ok: boolean; message?: string }>) {
    setBusy(true);
    try {
      const res = await run();
      if (!res.ok) throw new Error(res.message);
      onChange();
    } catch (err) {
      toast((err as Error).message, "error");
    }
    setBusy(false);
  }
  const toggleMorning = (key: string) => {
    const skip = data.travel.skip.includes(key) ? data.travel.skip.filter((k) => k !== key) : [...data.travel.skip, key];
    return save(() => api("/api/claims", { month: data.month, skip }));
  };
  const move = (i: number, by: -1 | 1) => {
    const ids = data.receipts.map((r) => r.id);
    [ids[i], ids[i + by]] = [ids[i + by], ids[i]];
    return save(() => api("/api/claims/receipts", { month: data.month, ids }, "PATCH"));
  };

  return (
    <>
      <StatStrip
        head={`ใบเบิก ${monthLabel(data.month)}${data.round ? ` รอบ ${roundText(data.round)}` : ""}`} aside={`ไฟล์ Word มี ${data.receipts.length + (people.length ? 1 : 0)} ใบรับเงิน`}
        cells={[
          { label: data.round ? "รวมรอบนี้" : "รวมทั้งเดือน", value: `฿${baht(travelTotal + receiptsTotal)}` },
          { label: "ค่ารถ Admin", value: `฿${baht(travelTotal)}`, sub: `${people.reduce((a, p) => a + p.rides.length, 0)} บิล · ช่วงเช้า ${people.reduce((a, p) => a + p.mornings.length, 0)} วัน` },
          { label: "ของที่ซื้อ / ค่าบริการ", value: `฿${baht(receiptsTotal)}`, sub: `${data.receipts.length} ใบ` },
        ]}
      />

      <Section
        title="ค่ารถ Admin" sub={`ใบรับเงิน 1 ใบรวมทุกคน · วันที่ในใบ ${dayText(data.travel.docDate)}`}
        action={<>
          <Button variant="outline" size="sm" onClick={() => setHead(true)}><PencilIcon />หัวใบรับเงิน</Button>
          <Button size="sm" onClick={() => setRide({ staffId: data.mine ?? undefined })}><PlusIcon />เพิ่มบิล</Button>
        </>}
      >
        <ul className="divide-y">
          {rows.map((p) => (
            <li key={p.id ?? p.name} className="px-4 py-3">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="font-bold">{p.name}</h3>
                <span className={cn("font-semibold tabular-nums", !p.total && "text-muted-foreground")}>{p.total ? `฿${baht(p.total)}` : "ยังไม่มีรายการ"}</span>
              </div>
              {p.rides.length ? <RideList rides={p.rides} onPick={(r) => setRide({ ride: r })} /> : null}
              {p.id !== null ? (
                <Mornings
                  slots={data.mornings.filter((m) => m.staffId === p.id)} rate={data.travel.rate} skip={data.travel.skip} disabled={busy} onToggle={toggleMorning}
                />
              ) : null}
              {p.id !== null ? <LateHint dates={missingLates(p.id, data.lates, allRides)} onPick={(date) => setRide({ staffId: p.id!, date })} /> : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section
        title="ของที่ซื้อ / ค่าบริการ" sub="ผู้ขาย 1 ราย = ใบรับเงิน 1 ใบ ตามด้วยรูปบิล · เรียงในไฟล์ Word ตามลำดับนี้"
        action={<Button size="sm" onClick={() => setReceipt("new")}><PlusIcon />เพิ่มใบรับเงิน</Button>}
      >
        {data.receipts.length ? (
          <ol className="divide-y">
            {data.receipts.map((r, i) => (
              <li key={r.id} className="flex items-center gap-2 px-4 py-2.5">
                <ReceiptButton receipt={r} onPick={setReceipt} sender />
                <span className="flex shrink-0 flex-col">
                  <Button variant="ghost" size="icon-sm" aria-label={`เลื่อน ${r.payee} ขึ้น`} disabled={busy || i === 0} onClick={() => move(i, -1)}><ArrowUpIcon /></Button>
                  <Button variant="ghost" size="icon-sm" aria-label={`เลื่อน ${r.payee} ลง`} disabled={busy || i === data.receipts.length - 1} onClick={() => move(i, 1)}><ArrowDownIcon /></Button>
                </span>
              </li>
            ))}
          </ol>
        ) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">ยังไม่มีใบรับเงินของที่ซื้อใน{data.round ? "รอบ" : "เดือน"}นี้</p>}
      </Section>

      {ride ? <RideDialog data={data} edit={ride} onClose={(changed) => { setRide(null); if (changed) onChange(); }} /> : null}
      {receipt ? <ReceiptDialog data={data} receipt={receipt === "new" ? null : receipt} onClose={(changed) => { setReceipt(null); if (changed) onChange(); }} /> : null}
      {head ? <TravelDialog data={data} auto={people.map((p) => p.name).join(",")} onClose={(changed) => { setHead(false); if (changed) onChange(); }} /> : null}
    </>
  );
}

// ---------- Admin ประจำ ----------

function Mine({ data, onChange }: { data: ClaimsResponse; onChange: () => void }) {
  const [ride, setRide] = useState<RideEdit | null>(null);
  const [receipt, setReceipt] = useState<ClaimReceipt | "new" | null>(null);
  const me = travelPeople(data)[0];
  const travel = me?.total ?? 0, bought = round2(data.receipts.reduce((a, r) => a + receiptTotal(r), 0));
  return (
    <>
      <Section
        tour="claim-rides"
        title="บิลค่ารถของฉัน" sub={`ที่จะเบิกในเดือน ${monthLabel(data.month)} · บิลเดือนก่อนที่ยังไม่ได้เบิก ส่งในเดือนนี้ได้`}
        action={<Button onClick={() => setRide({})}><PlusIcon />ส่งบิล</Button>}
      >
        <div className="px-4 py-3">
          {me?.rides.length ? <RideList rides={me.rides} onPick={(r) => setRide({ ride: r })} />
            : <StateBox title="ยังไม่ได้ส่งบิลเดือนนี้" className="my-0 border-0 py-4">แคปหน้าจอใบเสร็จ Grab / Bolt แล้วกดส่งบิล ใส่วันที่กับยอดเงินตามบิล</StateBox>}
          <LateHint dates={missingLates(data.mine!, data.lates, data.rides)} onPick={(date) => setRide({ date })} />
        </div>
      </Section>
      {data.mornings.length ? (
        <Section title="ค่ารถช่วงเช้า" sub={`คิว 07:30 เว็บคิดให้วันละ ${baht(data.travel.rate)} บาท ไม่ต้องส่งบิล`}>
          <div className="px-4 pb-3"><Mornings slots={data.mornings} rate={data.travel.rate} skip={data.travel.skip} /></div>
        </Section>
      ) : null}
      {data.buy ? (
        <Section
          tour="claim-buy"
          title="ของที่ซื้อ" sub="ชุด / พร็อพ / ของใช้ไลฟ์ที่ออกเงินไปก่อน · ร้านละ 1 บิล แนบรูปบิลหรือหน้าคำสั่งซื้อ"
          action={<Button onClick={() => setReceipt("new")}><PlusIcon />ส่งบิล</Button>}
        >
          {data.receipts.length ? (
            <ul className="divide-y">{data.receipts.map((r) => <li key={r.id} className="flex px-4 py-2.5"><ReceiptButton receipt={r} onPick={setReceipt} /></li>)}</ul>
          ) : <p className="px-4 py-6 text-center text-sm text-muted-foreground">ยังไม่ได้ส่งบิลของที่ซื้อเดือนนี้</p>}
        </Section>
      ) : null}
      {travel + bought ? (
        <p className="mt-3 px-1 text-right text-sm">
          {travel && bought ? <span className="mr-2 text-xs text-muted-foreground tabular-nums">ค่ารถ {baht(travel)} + ของที่ซื้อ {baht(bought)}</span> : null}
          รวมเดือนนี้ <strong className="text-lg tabular-nums">฿{baht(travel + bought)}</strong>
        </p>
      ) : null}
      {ride ? <RideDialog data={data} edit={ride} onClose={(changed) => { setRide(null); if (changed) onChange(); }} /> : null}
      {receipt ? <ReceiptDialog data={data} receipt={receipt === "new" ? null : receipt} onClose={(changed) => { setReceipt(null); if (changed) onChange(); }} /> : null}
    </>
  );
}

// ---------- ชิ้นส่วน ----------

const NoBill = () => <span className="text-xs font-medium text-destructive">ยังไม่มีรูปบิล</span>;

function Thumb({ image, count }: { image?: ClaimImage; count: number }) {
  return (
    <span className="relative grid size-11 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted text-muted-foreground">
      {image
        // eslint-disable-next-line @next/next/no-img-element
        ? <img src={image.url} alt="" loading="lazy" className="size-full object-cover object-top" />
        : <ImageIcon className="size-4" aria-hidden />}
      {count > 1 ? <span className="absolute right-0 bottom-0 rounded-tl-md bg-foreground/80 px-1 text-[10px] font-semibold text-background">{count}</span> : null}
    </span>
  );
}

/** ใบรับเงิน 1 ใบในรายการ (กดเพื่อแก้) · sender = บอกว่าใครส่ง (มุมมอง Owner) */
function ReceiptButton({ receipt: r, onPick, sender }: { receipt: ClaimReceipt; onPick: (r: ClaimReceipt) => void; sender?: boolean }) {
  return (
    <button type="button" onClick={() => onPick(r)} className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <Thumb image={r.images[0]} count={r.images.length} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{r.payee}</span>
        <span className="block truncate text-xs text-muted-foreground">{dayText(r.docDate)} · {r.items.map((x) => x.name).join(", ")}</span>
        {sender && r.sender ? <span className="block truncate text-xs font-medium text-tint-foreground">{r.sender} ส่ง</span> : null}
        {r.images.length ? null : <NoBill />}
      </span>
      <span className="font-semibold tabular-nums">฿{baht(receiptTotal(r))}</span>
    </button>
  );
}

function RideList({ rides, onPick }: { rides: ClaimRide[]; onPick: (r: ClaimRide) => void }) {
  return (
    <ul className="mt-1.5 space-y-1">
      {rides.map((r) => (
        <li key={r.id}>
          <button type="button" onClick={() => onPick(r)} className="flex w-full cursor-pointer items-center gap-3 rounded-lg py-0.5 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
            <Thumb image={r.images[0]} count={r.images.length} />
            <span className="min-w-0 flex-1">
              <span className="block">{dayText(r.date)}</span>
              {r.note ? <span className="block truncate text-xs text-muted-foreground">{r.note}</span> : null}
              {r.images.length ? null : <NoBill />}
            </span>
            <span className="font-semibold tabular-nums">฿{baht(r.amount)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** วันที่มีคิวเช้า 07:30 (Owner กดวันเพื่อเอาออก / ใส่กลับ) */
function Mornings({ slots, rate, skip, disabled, onToggle }: {
  slots: ClaimsResponse["mornings"]; rate: number; skip: string[]; disabled?: boolean; onToggle?: (key: string) => void;
}) {
  const days = [...new Map([...slots].sort((a, b) => a.date.localeCompare(b.date)).map((s) => [s.date, s])).values()];
  if (!days.length || !rate) return null;
  const on = days.filter((s) => !skip.includes(skipKey(s.staffId, s.date))).length;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
      <span className="inline-flex items-center gap-1 text-muted-foreground"><SunriseIcon className="size-3.5" aria-hidden />เช้า 07:30</span>
      {days.map((s) => {
        const key = skipKey(s.staffId, s.date), active = !skip.includes(key);
        const cls = cn("rounded-full border px-2 py-0.5 tabular-nums", active ? "border-transparent bg-tint font-semibold text-tint-foreground" : "text-muted-foreground line-through");
        const what = `${platformLabel(s.platform)}${s.mc ? ` · Mc ${s.mc}` : ""}`;
        return onToggle ? (
          <button
            key={key} type="button" aria-pressed={active} disabled={disabled} onClick={() => onToggle(key)} title={`${what} · กดเพื่อ${active ? "ไม่เบิก" : "เบิก"}วันนี้`}
            className={cn(cls, "cursor-pointer disabled:opacity-60 pointer-coarse:min-h-8 pointer-coarse:px-3")}
          >
            {dayText(s.date)}
          </button>
        ) : <span key={key} className={cls} title={what}>{dayText(s.date)}</span>;
      })}
      <span className="ml-auto font-semibold tabular-nums">{on} × {baht(rate)} = ฿{baht(on * rate)}</span>
    </div>
  );
}

/** วันที่เลิกไลฟ์ 23:30 แต่ยังไม่มีบิล: กดวันเพื่อใส่บิล (ไม่ได้นั่งรถ = ปล่อยไว้ได้) */
function LateHint({ dates, onPick }: { dates: string[]; onPick: (date: string) => void }) {
  if (!dates.length) return null;
  return (
    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1"><CarTaxiFrontIcon className="size-3.5" aria-hidden />เลิก 23:30 ยังไม่มีบิล</span>
      {dates.map((d) => (
        <button key={d} type="button" onClick={() => onPick(d)} className="cursor-pointer rounded-full border border-dashed px-2 py-0.5 tabular-nums hover:bg-muted pointer-coarse:min-h-8 pointer-coarse:px-3">
          + {dayText(d)}
        </button>
      ))}
    </div>
  );
}

function Field({ label, children, className }: { label: ReactNode; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <Label htmlFor={id} className="mb-1.5 font-semibold">{label}</Label>
      {children(id)}
    </div>
  );
}

// ---------- รูปบิล ----------

/** path = อยู่ในระบบแล้ว · blob = เพิ่งเลือก ยังไม่ได้อัปโหลด */
type Pic = { url: string; path?: string; blob?: Blob };

function usePics(initial: ClaimImage[]) {
  const toast = useToast();
  const [pics, setPics] = useState<Pic[]>(initial);
  const made = useRef<string[]>([]);
  useEffect(() => () => made.current.forEach((u) => URL.revokeObjectURL(u)), []);
  async function add(files: File[]) {
    const room = MAX_IMAGES - pics.length;
    if (files.length > room) toast(`ใส่ได้ไม่เกิน ${MAX_IMAGES} รูปต่อใบ`, "error");
    for (const f of files.slice(0, room)) {
      try {
        const blob = await shrinkImage(f, 1200);
        const url = URL.createObjectURL(blob);
        made.current.push(url);
        setPics((p) => [...p, { url, blob }]);
      } catch (err) {
        toast((err as Error).message, "error");
      }
    }
  }
  const remove = (url: string) => setPics((p) => p.filter((x) => x.url !== url));
  /** อัปโหลดรูปใหม่ทีละรูป คืน path ทั้งหมดตามลำดับ (บันทึกไม่ผ่านแล้วกดใหม่ = ไม่อัปซ้ำ) */
  async function upload() {
    const done: Pic[] = [];
    for (const p of pics) {
      if (p.path) { done.push(p); continue; }
      const fd = new FormData();
      fd.append("photo", p.blob!, "bill.jpg");
      const res = await fetch("/api/claims/image", { method: "POST", body: fd }).catch(() => null);
      const json = await res?.json().catch(() => null) as { ok?: boolean; message?: string; path?: string } | null;
      if (!json?.ok || !json.path) throw new Error(json?.message ?? "อัปโหลดรูปไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต");
      const next = { ...p, path: json.path };
      done.push(next);
      setPics((all) => all.map((x) => (x.url === p.url ? next : x)));
    }
    return done.map((p) => p.path!);
  }
  return { pics, add, remove, upload };
}

function PicField({ value, disabled, label = "รูปบิล" }: { value: ReturnType<typeof usePics>; disabled: boolean; label?: string }) {
  return (
    <div>
      <p className="mb-1.5 text-sm font-semibold">{label}</p>
      <div className="flex flex-wrap gap-2">
        {value.pics.map((p, i) => (
          <span key={p.url} className="relative">
            <a href={p.url} target="_blank" rel="noopener noreferrer" aria-label={`เปิดรูปที่ ${i + 1}`} className="block h-28 w-20 overflow-hidden rounded-lg border bg-muted">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={p.url} alt={`รูปบิลที่ ${i + 1}`} className="size-full object-cover object-top" />
            </a>
            <button
              type="button" aria-label={`เอารูปที่ ${i + 1} ออก`} disabled={disabled} onClick={() => value.remove(p.url)}
              className="absolute -top-1.5 -right-1.5 grid size-6 cursor-pointer place-items-center rounded-full border bg-card shadow-card [&_svg]:size-3.5"
            >
              <XIcon />
            </button>
          </span>
        ))}
        {value.pics.length < MAX_IMAGES ? (
          <label className={cn("grid h-28 w-20 cursor-pointer place-items-center rounded-lg border border-dashed text-center text-xs text-muted-foreground hover:bg-muted focus-within:ring-2 focus-within:ring-ring", disabled && "pointer-events-none opacity-60")}>
            <span className="grid justify-items-center gap-1"><CameraIcon className="size-5" aria-hidden />เพิ่มรูป</span>
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { value.add([...(e.target.files ?? [])]); e.target.value = ""; }} />
          </label>
        ) : null}
      </div>
    </div>
  );
}

// ---------- บิลค่ารถ ----------

function RideDialog({ data, edit, onClose }: { data: ClaimsResponse; edit: RideEdit; onClose: (changed?: boolean) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const { ride } = edit;
  const [staffId, setStaffId] = useState(String(ride?.staffId ?? edit.staffId ?? data.mine ?? ""));
  const [date, setDate] = useState(ride?.date ?? edit.date ?? "");
  const [amount, setAmount] = useState(ride ? String(ride.amount) : "");
  const [note, setNote] = useState(ride?.note ?? "");
  const [month, setMonth] = useState(data.month);
  const pics = usePics(ride?.images ?? []);
  const [busy, setBusy] = useState(false);
  const who = data.manage ? Number(staffId) || null : data.mine;

  async function save() {
    const n = parseBaht(amount);
    if (data.manage && !who && !ride) return toast("กรุณาเลือกว่าเป็นค่ารถของใคร", "error");
    if (!date) return toast("กรุณาเลือกวันที่เดินทาง", "error");
    if (date > todayKey()) return toast("วันที่เดินทางต้องไม่เกินวันนี้", "error");
    if (!n) return toast("กรุณาใส่ยอดเงินตามบิล", "error");
    if (!data.manage && !pics.pics.length) return toast("กรุณาแนบรูปบิลอย่างน้อย 1 รูป", "error");
    const same = data.rides.some((r) => r.id !== ride?.id && r.staffId === who && r.date === date && r.amount === n);
    if (same && !(await confirm({ title: "มีบิลวันและยอดเดียวกันนี้แล้ว", description: `${dayText(date)} · ${baht(n)} บาท ถ้าเป็นคนละเที่ยวกดบันทึกต่อได้`, confirmText: "บันทึกอีกใบ" }))) return;
    setBusy(true);
    try {
      const images = await pics.upload();
      const res = await api<{ message: string }>("/api/claims/rides", { id: ride?.id, month, staffId: who, date, amount: n, note, images });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  async function remove() {
    if (!ride || !(await confirm({ title: `ลบบิลค่ารถ ${dayText(ride.date)} (${baht(ride.amount)} บาท)?`, confirmText: "ลบ", destructive: true }))) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/claims/rides", { id: ride.id }, "DELETE");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open onClose={() => onClose()} busy={busy} title={ride ? `บิลค่ารถ${data.manage ? ` ${ride.staffName}` : ""}` : data.manage ? "เพิ่มบิลค่ารถ" : "ส่งบิลค่ารถ"}
      description={ride?.updatedBy && data.manage ? `บันทึกล่าสุดโดย ${ride.updatedBy}` : undefined}
    >
      <DialogBody className="space-y-3 text-sm">
        {data.manage ? (
          <Field label="ของใคร">
            {(id) => (
              <Select value={staffId} onValueChange={setStaffId}>
                <SelectTrigger id={id} className="w-full data-[size=default]:h-9"><SelectValue placeholder={ride?.staffName ?? "เลือก Admin"} /></SelectTrigger>
                <SelectContent position="popper">{data.people.map((p) => <SelectItem key={p.id} value={String(p.id)}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            )}
          </Field>
        ) : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="วันที่เดินทาง">{() => <DatePicker aria-label="วันที่เดินทาง" value={date} onChange={setDate} className="w-full" />}</Field>
          <Field label="ยอดเงินตามบิล (บาท)">{(id) => <Input id={id} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="เช่น 239" />}</Field>
        </div>
        {date && date.slice(0, 7) !== month ? (
          <p className="rounded-md border border-warning-border bg-warning px-2 py-1.5 text-xs text-warning-foreground">บิลวันที่ {dayText(date)} จะอยู่ในใบเบิกเดือน {monthLabel(month)}</p>
        ) : null}
        <PicField value={pics} disabled={busy} label="รูปบิล (แคปหน้าจอที่เห็นวันที่ เส้นทาง และยอดเงิน)" />
        <Field label="หมายเหตุ (ไม่บังคับ)">{(id) => <Input id={id} value={note} onChange={(e) => setNote(e.target.value)} placeholder="เช่น ค่ารถไปถ่ายนอกสถานที่" />}</Field>
        {data.manage ? <Field label="เบิกในเดือน">{() => <MonthField aria-label="เบิกในเดือน" value={month} onChange={setMonth} className="w-full" />}</Field> : null}
      </DialogBody>
      <DialogActions>
        {ride ? <Button variant="destructive" size="lg" className="mr-auto" disabled={busy} onClick={remove}><Trash2Icon />ลบ</Button> : null}
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose()}>ยกเลิก</Button>
        <Button size="lg" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก..." : ride || data.manage ? "บันทึก" : "ส่งบิล"}</Button>
      </DialogActions>
    </AppDialog>
  );
}

// ---------- ใบรับเงินของที่ซื้อ ----------

type ItemDraft = { key: number; name: string; amount: string; tax: string };
const draftNet = (i: ItemDraft, kind: TaxKind) => {
  const amount = parseBaht(i.amount);
  return amount === null ? null : netOf({ amount, tax: parseBaht(i.tax) ?? 0 }, kind);
};

function ReceiptDialog({ data, receipt, onClose }: { data: ClaimsResponse; receipt: ClaimReceipt | null; onClose: (changed?: boolean) => void }) {
  const toast = useToast();
  const confirm = useConfirm();
  const listId = useId();
  const [f, setF] = useState(() => ({
    payee: receipt?.payee ?? "", docDate: receipt?.docDate ?? "", taxId: receipt?.taxId ?? "", address: receipt?.address ?? "", phone: receipt?.phone ?? "",
    company: receipt?.company ?? COMPANY, month: data.month,
  }));
  const set = (k: keyof typeof f) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const [taxKind, setTaxKind] = useState<TaxKind>(receipt?.taxKind ?? "wht");
  const nextKey = useRef(receipt?.items.length ?? 1);
  const [items, setItems] = useState<ItemDraft[]>(() => (receipt?.items ?? [{ name: "", amount: 0, tax: 0 }])
    .map((i, key) => ({ key, name: i.name, amount: i.amount ? String(i.amount) : "", tax: i.tax ? String(i.tax) : "" })));
  const setItem = (key: number, patch: Partial<ItemDraft>) => setItems((all) => all.map((i) => (i.key === key ? { ...i, ...patch } : i)));
  const pics = usePics(receipt?.images ?? []);
  const [busy, setBusy] = useState(false);
  const total = round2(items.reduce((a, i) => a + (draftNet(i, taxKind) ?? 0), 0));

  /** พิมพ์ / เลือกผู้ขายที่เคยใส่ = เติมเลขผู้เสียภาษี ที่อยู่ โทร ให้ช่องที่ยังว่าง */
  function pickPayee(v: string) {
    const known = data.payees.find((p) => p.payee === v);
    setF((p) => ({ ...p, payee: v, ...(known ? { taxId: p.taxId || known.taxId, address: p.address || known.address, phone: p.phone || known.phone } : {}) }));
  }
  /** ช่วยคิดภาษี: VAT = ยอดที่พิมพ์คือยอดจ่ายรวม VAT แล้ว ถอดออกให้ · หัก ณ ที่จ่าย = 3% ของยอด */
  function fillTax(i: ItemDraft) {
    const n = parseBaht(i.amount);
    if (!n) return toast("ใส่จำนวนเงินก่อน", "error");
    if (taxKind === "wht") return setItem(i.key, { tax: String(round2(n * 0.03)) });
    const s = splitVat(n);
    setItem(i.key, { amount: String(s.amount), tax: String(s.tax) });
  }

  async function save() {
    if (!f.payee.trim()) return toast("กรุณาใส่ชื่อผู้รับเงิน (จ่ายเงินให้)", "error");
    if (!f.docDate) return toast(data.manage ? "กรุณาเลือกวันที่ในใบรับเงิน" : "กรุณาเลือกวันที่ซื้อ", "error");
    if (!data.manage && !pics.pics.length) return toast("กรุณาแนบรูปบิลอย่างน้อย 1 รูป", "error");
    setBusy(true);
    try {
      const images = await pics.upload();
      const res = await api<{ message: string }>("/api/claims/receipts", {
        ...f, id: receipt?.id, taxKind, images, items: items.map(({ name, amount, tax }) => ({ name, amount, tax })),
      });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  async function remove() {
    if (!receipt || !(await confirm({ title: `ลบใบรับเงินของ "${receipt.payee}"?`, description: "รูปบิลในใบนี้จะถูกลบด้วย", confirmText: "ลบ", destructive: true }))) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/claims/receipts", { id: receipt.id }, "DELETE");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open onClose={() => onClose()} busy={busy} title={data.manage ? (receipt ? "แก้ใบรับเงิน" : "เพิ่มใบรับเงิน") : receipt ? "บิลของที่ซื้อ" : "ส่งบิลของที่ซื้อ"}
      description={receipt ? [receipt.sender && data.manage ? `${receipt.sender} ส่ง` : "", receipt.updatedBy ? `บันทึกล่าสุดโดย ${receipt.updatedBy}` : ""].filter(Boolean).join(" · ") || undefined : undefined}
    >
      <DialogBody className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-[1fr_11rem]">
          <Field label="จ่ายเงินให้ (ผู้ขาย / ผู้ให้บริการ)">
            {(id) => <Input id={id} list={listId} value={f.payee} onChange={(e) => pickPayee(e.target.value)} placeholder="ชื่อร้านในบิล" autoComplete="off" />}
          </Field>
          <Field label={data.manage ? "วันที่ในใบรับเงิน" : "วันที่ซื้อ"}>{() => <DatePicker aria-label="วันที่ในใบรับเงิน" value={f.docDate} onChange={set("docDate")} className="w-full" />}</Field>
        </div>
        {f.docDate && f.docDate.slice(0, 7) !== f.month ? (
          <p className="rounded-md border border-warning-border bg-warning px-2 py-1.5 text-xs text-warning-foreground">บิลวันที่ {dayText(f.docDate)} จะอยู่ในใบเบิกเดือน {monthLabel(f.month)}</p>
        ) : null}
        <datalist id={listId}>{data.payees.map((p) => <option key={p.payee} value={p.payee} />)}</datalist>

        <fieldset>
          <legend className="mb-1.5 flex w-full flex-wrap items-center justify-between gap-2 font-semibold">
            รายการ
            <ToggleGroup type="single" spacing={1} value={taxKind} aria-label="ช่องภาษี" onValueChange={(v) => { if (v) setTaxKind(v as TaxKind); }} className="rounded-full border p-0.5">
              {(["wht", "vat"] as const).map((k) => (
                <ToggleGroupItem key={k} value={k} size="sm" className="rounded-full! px-2.5 text-xs font-semibold text-muted-foreground data-[state=on]:bg-tint! data-[state=on]:text-tint-foreground!">
                  {k === "vat" ? "VAT 7%" : TAX_LABEL[k]}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </legend>
          <ul className="space-y-2">
            {items.map((i, n) => {
              const net = draftNet(i, taxKind);
              return (
                <li key={i.key} className="rounded-xl border p-2.5">
                  <div className="flex gap-2">
                    <Input aria-label={`ชื่อรายการที่ ${n + 1}`} value={i.name} onChange={(e) => setItem(i.key, { name: e.target.value })} placeholder="เช่น ชุดไลฟ์" />
                    {items.length > 1 ? (
                      <Button variant="ghost" size="icon" aria-label={`ลบรายการที่ ${n + 1}`} disabled={busy} onClick={() => setItems((all) => all.filter((x) => x.key !== i.key))}><Trash2Icon /></Button>
                    ) : null}
                  </div>
                  <div className="mt-2 grid grid-cols-3 items-end gap-2">
                    <Field label={<span className="text-xs font-normal text-muted-foreground">จำนวนเงิน</span>}>{(id) => <Input id={id} inputMode="decimal" value={i.amount} onChange={(e) => setItem(i.key, { amount: e.target.value })} />}</Field>
                    <Field label={<span className="text-xs font-normal text-muted-foreground">{TAX_LABEL[taxKind]}</span>}>{(id) => <Input id={id} inputMode="decimal" value={i.tax} onChange={(e) => setItem(i.key, { tax: e.target.value })} placeholder="ไม่มี" />}</Field>
                    <p className="pb-1 text-right"><span className="block text-xs text-muted-foreground">สุทธิ</span><strong className="tabular-nums">{net === null ? "–" : baht(net)}</strong></p>
                  </div>
                  {/* ใส่ภาษีแล้ว = ซ่อน (กดซ้ำจะถอด VAT ซ้อนอีกรอบ) · หัก ณ ที่จ่าย 3% ให้เฉพาะ Owner (ซื้อของหน้าร้านไม่มีหัก กดพลาดแล้วยอดเบิกขาด) */}
                  {i.tax.trim() || (taxKind === "wht" && !data.manage) ? null : (
                    <button type="button" onClick={() => fillTax(i)} className="mt-1.5 cursor-pointer text-xs text-primary underline-offset-2 hover:underline pointer-coarse:min-h-8">
                      {taxKind === "vat" ? "ยอดนี้รวม VAT แล้ว ถอด VAT 7% ให้" : "คิดหัก 3% ให้"}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-2 flex items-center justify-between gap-3">
            <Button variant="outline" size="sm" disabled={busy || items.length >= 50} onClick={() => setItems((all) => [...all, { key: nextKey.current++, name: "", amount: "", tax: "" }])}><PlusIcon />เพิ่มรายการ</Button>
            <span>รวม <strong className="text-base tabular-nums">฿{baht(total)}</strong></span>
          </div>
        </fieldset>

        <PicField value={pics} disabled={busy} label="รูปบิล / หน้าคำสั่งซื้อ" />

        <details className="rounded-xl border px-3 py-2" open={!!(receipt && (receipt.taxId || receipt.address || receipt.phone))}>
          <summary className="cursor-pointer font-semibold">เลขผู้เสียภาษี · ที่อยู่ · โทรศัพท์ <span className="font-normal text-muted-foreground">(ถ้ามี)</span></summary>
          <div className="mt-3 grid gap-3 pb-1 sm:grid-cols-2">
            <Field label="เลขผู้เสียภาษี / บัตรประชาชน">{(id) => <Input id={id} value={f.taxId} onChange={(e) => set("taxId")(e.target.value)} inputMode="numeric" autoComplete="off" />}</Field>
            <Field label="โทรศัพท์">{(id) => <Input id={id} value={f.phone} onChange={(e) => set("phone")(e.target.value)} inputMode="tel" autoComplete="off" />}</Field>
            <Field label="ที่อยู่" className="sm:col-span-2">{(id) => <Input id={id} value={f.address} onChange={(e) => set("address")(e.target.value)} autoComplete="off" />}</Field>
          </div>
        </details>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="ได้รับเงินจากบริษัท">{(id) => <Input id={id} value={f.company} onChange={(e) => set("company")(e.target.value)} />}</Field>
          {data.manage ? <Field label="เบิกในเดือน">{() => <MonthField aria-label="เบิกในเดือน" value={f.month} onChange={set("month")} className="w-full" />}</Field> : null}
        </div>
      </DialogBody>
      <DialogActions>
        {receipt ? <Button variant="destructive" size="lg" className="mr-auto" disabled={busy} onClick={remove}><Trash2Icon />ลบ</Button> : null}
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose()}>ยกเลิก</Button>
        <Button size="lg" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก..." : receipt || data.manage ? "บันทึก" : "ส่งบิล"}</Button>
      </DialogActions>
    </AppDialog>
  );
}

// ---------- หัวใบรับเงินค่ารถ ----------

function TravelDialog({ data, auto, onClose }: { data: ClaimsResponse; auto: string; onClose: (changed?: boolean) => void }) {
  const toast = useToast();
  const [f, setF] = useState(() => ({ ...data.travel, rate: String(data.travel.rate) }));
  const set = (k: keyof ClaimTravel) => (v: string) => setF((p) => ({ ...p, [k]: v }));
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const res = await api<{ message: string }>("/api/claims", { ...f, month: data.month });
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onClose(true);
    } catch (err) {
      toast((err as Error).message, "error");
      setBusy(false);
    }
  }
  return (
    <AppDialog open onClose={() => onClose()} busy={busy} title="หัวใบรับเงินค่ารถ" description={`ใช้กับใบรับเงินค่ารถ Admin ของ ${monthLabel(data.month)}`}>
      <DialogBody className="space-y-3 text-sm">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="วันที่ในใบรับเงิน">{() => <DatePicker aria-label="วันที่ในใบรับเงิน" value={f.docDate} onChange={set("docDate")} className="w-full" />}</Field>
          <Field label="ค่ารถช่วงเช้าต่อวัน (บาท)">{(id) => <Input id={id} inputMode="decimal" value={f.rate} onChange={(e) => set("rate")(e.target.value)} />}</Field>
        </div>
        <Field label="จ่ายเงินให้">{(id) => <Input id={id} value={f.payee} onChange={(e) => set("payee")(e.target.value)} placeholder={auto ? `ว่าง = ${auto}` : "ว่าง = ชื่อทุกคนที่มีค่ารถ"} />}</Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="เลขผู้เสียภาษี / บัตรประชาชน">{(id) => <Input id={id} value={f.taxId} onChange={(e) => set("taxId")(e.target.value)} autoComplete="off" />}</Field>
          <Field label="โทรศัพท์">{(id) => <Input id={id} value={f.phone} onChange={(e) => set("phone")(e.target.value)} autoComplete="off" />}</Field>
        </div>
        <Field label="ที่อยู่">{(id) => <Input id={id} value={f.address} onChange={(e) => set("address")(e.target.value)} autoComplete="off" />}</Field>
        <Field label="ได้รับเงินจากบริษัท">{(id) => <Input id={id} value={f.company} onChange={(e) => set("company")(e.target.value)} />}</Field>
      </DialogBody>
      <DialogActions>
        <Button variant="outline" size="lg" disabled={busy} onClick={() => onClose()}>ยกเลิก</Button>
        <Button size="lg" disabled={busy} onClick={save}>{busy ? "กำลังบันทึก..." : "บันทึก"}</Button>
      </DialogActions>
    </AppDialog>
  );
}
