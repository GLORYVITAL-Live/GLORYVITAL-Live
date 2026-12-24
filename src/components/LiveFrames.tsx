"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlusIcon, RefreshCwIcon, ShirtIcon, SparklesIcon, XIcon } from "lucide-react";
import { FrameMedia } from "@/components/FrameMedia";
import { LookPanel } from "@/components/LookGuide";
import { LoadError, LoadingBlock, Notice, api, useConfirm, useToast } from "@/components/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { todayKey } from "@/lib/format";
import { briefKey, frameRangeText } from "@/lib/frames";
import { shrinkImage } from "@/lib/image";
import { platformLabel } from "@/lib/platform";
import { LOOK_GENDERS, type BriefView, type FrameView, type FramesResponse, type LookGender, type LooksResponse } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * หน้าเฟรมไลฟ์ (เมนูหลัก · ผู้ใช้ขอ 2026-12-14 ย้ายออกจากหน้าเทรนนิ่ง — Mc แทบไม่ได้เข้าหน้าเทรนนิ่ง)
 *   ทุกคนในทีมไลฟ์ดูได้ · แก้บรีฟ / Look ได้: Owner ที่จัดการ Mc ได้ + Admin ที่ติ๊กสิทธิ์บรีฟการแต่งตัว (canEdit จากเซิร์ฟเวอร์)
 *   แท็บ "เฟรม + บรีฟ": เฟรมจากแท็บ "Frame live" ในชีตวางแผน (แก้เฟรมที่ชีต — เว็บอ่านใหม่ทุก 10 นาที / กดรีเฟรช)
 *     + บรีฟการแต่งตัว (ข้อความ + รูปชุดตัวอย่าง) 1 ชุดต่อช่วงวัน ใช้กับทุกช่อง (ส่วนใหญ่แคมเปญเดียวกัน เฟรมคล้ายกัน)
 *     → Mc / Admin เห็นในรายละเอียด slot ของตัวเองด้วย (ตารางของฉัน)
 *   แท็บ "Look": แต่งหน้า/แต่งตัว (รูป Ref ผู้หญิง / ผู้ชาย ใช้ทุกไลฟ์) → เห็นในโปรไฟล์ด้วย (src/components/LookGuide.tsx)
 */

const MAX_IMAGES = 12;

/** ชื่อช่องแบบสั้น (ปุ่มกรองบนมือถือ): Cherry Glory → Cherry · GLORY VITAL / GLORY LOVE คงเดิม */
const shortName = (label: string) => (/^glory\b/i.test(label) ? label : label.split(" ")[0]);

export function FramesPage() {
  const [tab, setTab] = useState<"frames" | "look">("frames");
  return (
    <div className="pb-10">
      <ToggleGroup
        type="single" variant="outline" spacing={0} value={tab} onValueChange={(v) => { if (v) setTab(v as typeof tab); }}
        aria-label="เลือกหมวด" data-tour="frames-tabs" className="mb-3 w-full bg-card sm:w-auto"
      >
        <ToggleGroupItem value="frames" aria-label="เฟรม + บรีฟการแต่งตัว" data-tour="frames-tab-frames" className="flex-1 font-semibold sm:flex-none">
          <ShirtIcon /><span className="sm:hidden">เฟรม + บรีฟ</span><span className="max-sm:hidden">เฟรม + บรีฟการแต่งตัว</span>
        </ToggleGroupItem>
        <ToggleGroupItem value="look" aria-label="Look แต่งหน้า / แต่งตัว" data-tour="frames-tab-look" className="flex-1 font-semibold sm:flex-none">
          <SparklesIcon /><span className="sm:hidden">Look</span><span className="max-sm:hidden">Look แต่งหน้า / แต่งตัว</span>
        </ToggleGroupItem>
      </ToggleGroup>
      {tab === "frames" ? <FramesList /> : <Looks />}
    </div>
  );
}

function FramesList() {
  const [data, setData] = useState<FramesResponse | null>(null);
  const [error, setError] = useState("");
  const [past, setPast] = useState(false);
  const [platform, setPlatform] = useState("all");
  const [tick, setTick] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = useRef(false);

  useEffect(() => {
    let alive = true;
    const q = [past ? "past=1" : "", refresh.current ? "refresh=1" : ""].filter(Boolean).join("&");
    refresh.current = false;
    api<FramesResponse>(`/api/frames${q ? `?${q}` : ""}`)
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); })
      .finally(() => { if (alive) setRefreshing(false); });
    return () => { alive = false; };
  }, [past, tick]);
  const reload = () => setTick((n) => n + 1);

  if (!data) return error ? <LoadError title="โหลดเฟรมไลฟ์ไม่สำเร็จ" message={error} onRetry={reload} /> : <LoadingBlock />;
  if (!data.ready) return <div data-tour="frames-list"><Notice variant="warning" icon title="ยังเปิดเฟรมไลฟ์ไม่ได้">{data.message}</Notice></div>;

  const canEdit = data.canEdit;
  const today = todayKey();
  const platforms = [...new Set(data.frames.map((f) => f.platform))];
  const shown = data.frames.filter((f) => platform === "all" || f.platform === platform);
  // จัดกลุ่มตามช่วงวัน (ช่วงเดียวกันหลายช่อง อยู่ด้วยกัน)
  const groups = new Map<string, FrameView[]>();
  for (const f of shown) groups.set(`${f.from}|${f.to}`, [...(groups.get(`${f.from}|${f.to}`) ?? []), f]);

  return (
    <div data-tour="frames-list">
      <p className="mb-3 text-xs leading-relaxed text-muted-foreground">
        {canEdit ? (
          <>
            เฟรมมาจากแท็บ &quot;Frame live&quot; ในชีตวางแผน (แก้ / เพิ่มเฟรมที่ชีต) · เขียนบรีฟการแต่งตัว + แนบรูปชุดตัวอย่าง 1 ชุดต่อช่วงวัน ใช้กับทุกช่อง
            — Mc / Admin เห็นในหน้านี้ และในรายละเอียดคิวของตัวเอง (ตารางของฉัน)
          </>
        ) : "เฟรมของแต่ละช่องในช่วงนี้ + บรีฟการแต่งตัว ดูก่อนไปไลฟ์ทุกครั้ง · กดที่เฟรมเพื่อเล่นวิดีโอ"}
      </p>
      {data.message ? <Notice variant="warning" icon className="mb-3" title="อ่านชีตเฟรม">{data.message}</Notice> : null}
      <div data-tour="frames-filter" className="mb-3 flex flex-wrap items-center gap-2">
        <ToggleGroup type="single" variant="outline" size="sm" spacing={0} value={platform} onValueChange={(v) => { if (v) setPlatform(v); }} aria-label="ช่อง" className="no-scrollbar max-w-full overflow-x-auto bg-card">
          <ToggleGroupItem value="all" className="text-xs font-semibold">ทุกช่อง</ToggleGroupItem>
          {platforms.map((p) => (
            <ToggleGroupItem key={p} value={p} aria-label={platformLabel(p)} className="text-xs font-semibold">
              <span className="sm:hidden">{shortName(platformLabel(p))}</span><span className="max-sm:hidden">{platformLabel(p)}</span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <span className="ml-auto flex gap-2">
          <Button size="sm" variant="outline" className="bg-card" onClick={() => setPast(!past)} aria-pressed={past}>{past ? "ซ่อนช่วงที่ผ่านมา" : "ดูช่วงที่ผ่านมา"}</Button>
          {canEdit ? (
            <Button
              size="sm" variant="outline" className="bg-card" disabled={refreshing} aria-label="อ่านชีตเฟรมใหม่"
              onClick={() => { refresh.current = true; setRefreshing(true); reload(); }}
            >
              <RefreshCwIcon className={cn(refreshing && "animate-spin")} />รีเฟรช
            </Button>
          ) : null}
        </span>
      </div>

      {!groups.size ? <Notice>ยังไม่มีเฟรม{past ? "ในชีต" : "ของช่วงนี้ / ช่วงถัดไปในชีต"}</Notice> : null}
      <div className="space-y-5">
        {[...groups.entries()].map(([k, list]) => {
          const [from, to] = k.split("|");
          const now = from <= today && today <= to;
          return (
            <section key={k}>
              <h2 className="mb-2 flex items-center gap-2 text-base font-bold">
                {frameRangeText(from, to)}
                {now ? <Badge>ตอนนี้</Badge> : to < today ? <Badge variant="outline" className="text-muted-foreground">ผ่านแล้ว</Badge> : null}
              </h2>
              {/* บรีฟเดียวของช่วงวันนี้ ใช้กับทุกช่อง (นับช่องจากเฟรมทั้งหมด ไม่ใช่เฉพาะที่กรองอยู่) */}
              {canEdit ? (
                <BriefEditor
                  key={k} apiKey={briefKey(from, to)} brief={data.briefs?.[k] ?? null}
                  count={data.frames.filter((f) => f.from === from && f.to === to).length} onChanged={reload}
                  footnote={to < today ? undefined : "บันทึกข้อความ / เพิ่มรูป = แจ้งเตือน Mc และ Admin ที่มีคิวช่วงนี้"}
                />
              ) : <BriefRead brief={data.briefs?.[k] ?? null} />}
              <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                {list.map((f) => <FrameCard key={f.key} f={f} />)}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

/** รูป Ref ชุด / Look: ช่องกว้างอย่างน้อย 9.5rem (คอม 4 รูปต่อแถว · มือถือ 2) ให้เห็นแบบชุดชัด (ผู้ใช้ขอ 2026-12-24) */
const REF_GRID = "grid grid-cols-2 gap-2 sm:grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))]";

/** บรีฟการแต่งตัวของช่วงวัน แบบดูอย่างเดียว (Mc / Admin) */
function BriefRead({ brief }: { brief: BriefView | null }) {
  if (!brief?.note && !brief?.images.length) {
    return <p className="rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">ยังไม่มีบรีฟการแต่งตัวสำหรับช่วงนี้</p>;
  }
  return (
    <div className="rounded-xl border bg-card p-3">
      <span className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><ShirtIcon className="size-4 text-primary" aria-hidden />บรีฟการแต่งตัว</span>
      {brief.note ? <p className="text-sm leading-relaxed whitespace-pre-line">{brief.note}</p> : null}
      {brief.images.length ? (
        <div className={cn("mt-2", REF_GRID)}>
          {brief.images.map((img) => (
            <a key={img.path} href={img.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element -- ลิงก์ชั่วคราวจาก Supabase Storage */}
              <img src={img.url} alt="ชุดตัวอย่าง" loading="lazy" className="aspect-square w-full object-cover" />
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/** 1 ช่อง + ช่วงวัน: พรีวิวเฟรม */
function FrameCard({ f }: { f: FrameView }) {
  return (
    <li className="rounded-xl border bg-card p-3">
      <b className="mb-2 block text-sm">{platformLabel(f.platform)}</b>
      {f.frame ? <FrameMedia file={f.frame} small /> : <p className="rounded-lg border border-dashed px-3 py-6 text-center text-xs text-muted-foreground">ยังไม่มีลิงก์เฟรมในชีต</p>}
    </li>
  );
}

/** ข้อความในกล่องแก้บรีฟ (บรีฟการแต่งตัวของช่วงวัน = ค่าเริ่มต้น / Look แต่งหน้า-แต่งตัว ใช้ข้อความของตัวเอง) */
type EditorText = { title: string; hint: string; placeholder: string; save: string; images: string; alt: string; remove: string };
const BRIEF_TEXT: EditorText = {
  title: "บรีฟการแต่งตัว", hint: "ใช้กับทุกช่องในช่วงนี้", save: "บันทึกบรีฟ", images: "รูปชุดตัวอย่าง", alt: "ชุดตัวอย่าง",
  remove: "ลบรูปชุดตัวอย่างนี้?", placeholder: "เช่น โทนสีชมพู-ขาว ให้เข้ากับเฟรม · เสื้อแขนยาว ไม่มีลาย · ห้ามสีเขียว",
};
const LOOK_TEXT: Record<LookGender, EditorText> = {
  female: {
    title: "Look ผู้หญิง", hint: "แต่งหน้า + แต่งตัว ใช้ทุกไลฟ์", save: "บันทึก", images: "รูป Ref", alt: "Look ผู้หญิง",
    remove: "ลบรูป Ref นี้?", placeholder: "เช่น ผิวฉ่ำ บลัชกลางแก้ม ปากแดงเบลอๆ · ชุดโทนขาว / สีอ่อน",
  },
  male: {
    title: "Look ผู้ชาย", hint: "แต่งหน้า + แต่งตัว ใช้ทุกไลฟ์", save: "บันทึก", images: "รูป Ref", alt: "Look ผู้ชาย",
    remove: "ลบรูป Ref นี้?", placeholder: "เช่น ผิวใสเป็นธรรมชาติ ปากชมพูอ่อน · ชุดโทนขาว",
  },
};

/** แท็บ Look: แต่งหน้า/แต่งตัว (รูป Ref) ผู้หญิง / ผู้ชาย — คนที่แก้ได้ = กล่องแก้ · คนอื่น = ดูอย่างเดียว (เหมือนในโปรไฟล์) */
function Looks() {
  const [data, setData] = useState<LooksResponse | null>(null);
  const [error, setError] = useState("");
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let alive = true;
    api<LooksResponse>("/api/looks")
      .then((res) => {
        if (!res.ok) throw new Error(res.message);
        if (alive) { setData(res); setError(""); }
      })
      .catch((err) => { if (alive) setError((err as Error).message); });
    return () => { alive = false; };
  }, [tick]);
  const reload = () => setTick((n) => n + 1);

  if (!data) return error ? <LoadError title="โหลด Look ไม่สำเร็จ" message={error} onRetry={reload} /> : <LoadingBlock className="h-24" />;
  if (!data.canEdit) return <LookPanel data={data} />;
  return (
    <section>
      <p className="mb-2 text-xs leading-relaxed text-muted-foreground">
        โทนการแต่งหน้าแต่งตัวที่ใช้ทุกไลฟ์ (ไม่ขึ้นกับเฟรม) — Mc / Admin เห็นในหน้านี้ และในโปรไฟล์ของตัวเอง (ตารางของฉัน → Look แต่งหน้า/แต่งตัว Mc)
      </p>
      {!data.ready ? (
        <Notice variant="warning" icon title="ยังเปิด Look ไม่ได้">{data.message}</Notice>
      ) : (
        <div className="grid gap-3 lg:grid-cols-2">
          {LOOK_GENDERS.map((g) => (
            <BriefEditor
              key={g} apiKey={g} brief={data.looks[g]} onChanged={reload}
              endpoint="/api/looks" text={LOOK_TEXT[g]}
            />
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * กล่องแก้ข้อความ + รูป
 *   บรีฟการแต่งตัวของช่วงวัน (/api/frames) ใช้กับทุกช่องในช่วงนี้ · count = จำนวนช่องที่มีเฟรมช่วงนี้
 *   Look แต่งหน้า/แต่งตัว (/api/looks · apiKey = female / male)
 *   footnote = บอกก่อนกดว่าบันทึกแล้วใครได้รับแจ้งเตือน (ช่วงที่ผ่านไปแล้ว / Look = ไม่แจ้ง ไม่ต้องใส่)
 */
function BriefEditor({ apiKey, brief, count = 0, onChanged, endpoint = "/api/frames", text = BRIEF_TEXT, footnote }: {
  apiKey: string; brief: BriefView | null; count?: number; onChanged: () => void; endpoint?: string; text?: EditorText; footnote?: string;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const saved = brief?.note ?? "";
  const [note, setNote] = useState(saved);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const images = brief?.images ?? [];
  const id = `brief-${apiKey}`;

  async function saveNote() {
    setBusy(true);
    try {
      const res = await api<{ message: string }>(endpoint, { key: apiKey, note }, "PATCH");
      if (!res.ok) throw new Error(res.message);
      toast(res.message);
      onChanged();
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      setBusy(false);
    }
  }

  /** ย่อรูปในเครื่องก่อนส่ง (ไฟล์เล็ก ส่งเร็ว) แล้วส่งทีละรูป */
  async function addImages(list: FileList | null) {
    const picked = [...(list ?? [])].slice(0, MAX_IMAGES - images.length);
    if (!picked.length) return;
    setBusy(true);
    let done = 0;
    try {
      for (const p of picked) {
        const fd = new FormData();
        fd.append("key", apiKey);
        fd.append("photo", await shrinkImage(p, 1600), "brief.jpg");
        const res = await fetch(endpoint, { method: "POST", body: fd });
        const json = await res.json().catch(() => null) as { ok?: boolean; message?: string } | null;
        if (!json?.ok) throw new Error(json?.message ?? `เพิ่มรูปไม่สำเร็จ (HTTP ${res.status})`);
        done++;
      }
      toast(`เพิ่มรูปแล้ว ${done} รูป`);
    } catch (err) {
      toast(`${done ? `เพิ่มได้ ${done} รูป · ` : ""}${(err as Error).message}`, "error");
    } finally {
      setBusy(false);
      if (file.current) file.current.value = "";
      if (done) onChanged();
    }
  }

  async function removeImage(path: string) {
    if (!(await confirm({ title: text.remove, confirmText: "ลบรูป", destructive: true }))) return;
    setBusy(true);
    try {
      const res = await api<{ message: string }>(endpoint, { key: apiKey, path }, "DELETE");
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
    <div className="rounded-xl border bg-card p-3">
      <div className="mb-1 flex flex-wrap items-baseline gap-x-2">
        <label htmlFor={id} className="text-sm font-semibold">{text.title}</label>
        <span className="text-xs text-muted-foreground">{text.hint}{count > 1 ? ` (${count} ช่อง)` : ""}</span>
        {brief?.updatedBy ? <span className="ml-auto truncate text-[11px] text-muted-foreground">แก้ล่าสุด {brief.updatedBy}</span> : null}
      </div>
      <Textarea id={id} value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={2000} placeholder={text.placeholder} />
      <div className="mt-1.5 flex items-center justify-end gap-3">
        {footnote ? <span className="mr-auto text-xs leading-relaxed text-muted-foreground">{footnote}</span> : null}
        <Button size="sm" className="shrink-0" disabled={busy || note.trim() === saved.trim()} onClick={saveNote}>{text.save}</Button>
      </div>

      <span className="mt-2 mb-1 block text-sm font-semibold">{text.images} <span className="font-normal text-muted-foreground">({images.length}/{MAX_IMAGES})</span></span>
      <div className={REF_GRID}>
        {images.map((img) => (
          <div key={img.path} className="relative">
            <a href={img.url} target="_blank" rel="noopener noreferrer" className="block overflow-hidden rounded-lg border">
              {/* eslint-disable-next-line @next/next/no-img-element -- ลิงก์ชั่วคราวจาก Supabase Storage */}
              <img src={img.url} alt={text.alt} loading="lazy" className="aspect-square w-full object-cover" />
            </a>
            <button
              type="button" disabled={busy} onClick={() => removeImage(img.path)} aria-label="ลบรูปนี้"
              className="absolute top-1 right-1 grid size-7 cursor-pointer place-items-center rounded-full bg-black/60 text-white disabled:opacity-50 [&_svg]:size-4"
            >
              <XIcon />
            </button>
          </div>
        ))}
        {images.length < MAX_IMAGES ? (
          <button
            type="button" disabled={busy} onClick={() => file.current?.click()}
            className="grid aspect-square cursor-pointer place-items-center rounded-lg border border-dashed text-xs font-semibold text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            <span className="grid place-items-center gap-1 [&_svg]:size-5"><ImagePlusIcon />{busy ? "กำลังส่ง..." : "เพิ่มรูป"}</span>
          </button>
        ) : null}
      </div>
      <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => void addImages(e.target.files)} />
    </div>
  );
}
