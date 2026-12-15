"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import {
  ActivityIcon, ArrowUpIcon, BellIcon, CalendarDaysIcon, CameraIcon, CarTaxiFrontIcon, ChartColumnIcon, CheckIcon, ChevronRightIcon, CircleHelpIcon, ClipboardListIcon, CrownIcon, DownloadIcon,
  EllipsisVerticalIcon, EyeIcon, FlagIcon, HouseIcon, IdCardIcon, LockIcon, MapPinIcon, MicIcon, MoonIcon, PencilIcon, PlayIcon, PlusIcon, PointerIcon, PresentationIcon, ReceiptTextIcon, SearchIcon,
  ShareIcon, ShirtIcon, SmartphoneIcon, SparklesIcon, SquarePlusIcon, SunIcon, TableIcon, TrophyIcon, UploadIcon, UserIcon, UsersIcon, VideoIcon, WalletIcon, type LucideIcon,
} from "lucide-react";
import { SETUP_NAME, type SceneId, type SetupId, type SetupTask, type TourIcon, type TourItem } from "@/lib/tour";
import { cn } from "@/lib/utils";

/**
 * ภาพเคลื่อนไหวในคำแนะนำการใช้เว็บ (ผู้ใช้ขอ 2026-12-15: ดูรูปแล้วเข้าใจ แทนการอ่าน)
 *   วาดด้วย SVG + CSS ล้วน (globals.css .ts-*) ไม่มีไฟล์วิดีโอ / GIF · สีตามธีมสว่าง / มืด
 *   เล่นแล้วค้างที่ภาพสุดท้าย วนซ้ำ LOOPS รอบ · เครื่องที่ตั้ง "ลดการเคลื่อนไหว" = เห็นภาพสุดท้ายเลย
 *   ตัวเลข / เวลาในภาพเป็นตัวอย่าง ไม่ใช่ข้อมูลจริง
 */

const LOOP_MS = 5200, LOOPS = 6;

const C = {
  card: "var(--card)", line: "var(--border)", ink: "var(--foreground)", dim: "var(--muted-foreground)", pink: "var(--primary)", onPink: "var(--primary-foreground)", tint: "var(--tint)", tintB: "var(--tint-border)",
  ok: "var(--success)", warn: "var(--warning)", warnB: "var(--warning-border)", warnF: "var(--warning-foreground)", soft: "color-mix(in oklab, var(--muted-foreground) 26%, transparent)",
};

/** เริ่มเล่นวินาทีที่ s · x, y = มาจากไหน (เทียบกับที่อยู่จริง) */
const at = (s: number, x?: number, y?: number): CSSProperties =>
  ({ animationDelay: `${s}s`, ...(x === undefined ? {} : { "--x": `${x}px`, "--y": `${y ?? 0}px` }) }) as CSSProperties;

// ---------- ชิ้นส่วน ----------

function Box({ x, y, w, h, r = 9, fill = C.card, stroke = C.line, dash }: { x: number; y: number; w: number; h: number; r?: number; fill?: string; stroke?: string; dash?: boolean }) {
  return <rect x={x} y={y} width={w} height={h} rx={r} fill={fill} stroke={stroke} strokeWidth={1.2} strokeDasharray={dash ? "4 3" : undefined} />;
}
/** แถบแทนตัวหนังสือ */
const Ln = ({ x, y, w, fill = C.soft }: { x: number; y: number; w: number; fill?: string }) => <rect x={x} y={y - 2.5} width={w} height={5} rx={2.5} fill={fill} />;
function T({ x, y, children, size = 11, fill = C.ink, anchor = "start", bold = true }: { x: number; y: number; children: ReactNode; size?: number; fill?: string; anchor?: "start" | "middle" | "end"; bold?: boolean }) {
  return <text x={x} y={y} fontSize={size} fontWeight={bold ? 700 : 500} fill={fill} textAnchor={anchor} dominantBaseline="central">{children}</text>;
}
/** ไอคอน lucide กึ่งกลางที่ (x, y) */
function Ic({ i: I, x, y, s = 18, color = C.ink, fill = "none" }: { i: LucideIcon; x: number; y: number; s?: number; color?: string; fill?: string }) {
  return <I x={x - s / 2} y={y - s / 2} width={s} height={s} color={color} fill={fill} />;
}
const Dot = ({ x, y, r = 15, fill = C.tint }: { x: number; y: number; r?: number; fill?: string }) => <circle cx={x} cy={y} r={r} fill={fill} />;
/** เครื่องหมายถูกสีเขียวเด้งขึ้น */
const Ok = ({ x, y, s, r = 8 }: { x: number; y: number; s: number; r?: number }) => (
  <g className="ts-pop" style={at(s)}><circle cx={x} cy={y} r={r} fill={C.ok} /><Ic i={CheckIcon} x={x} y={y} s={r * 1.35} color={C.card} /></g>
);
/** นิ้วเลื่อนเข้ามาแตะที่ (x, y) + วงกระเพื่อม */
const Finger = ({ x, y, s, gone }: { x: number; y: number; s: number; gone?: number }) => (
  <g className={gone ? "ts-gone" : undefined} style={gone ? at(gone) : undefined}>
    <circle cx={x} cy={y} r={15} fill={C.pink} className="ts-ripple" style={at(s + 0.4)} />
    <g className="ts-finger" style={at(s, 26, 26)}><PointerIcon x={x - 8} y={y - 2} width={24} height={24} color={C.ink} fill={C.card} /></g>
  </g>
);
const Arrow = ({ x, y, w, s }: { x: number; y: number; w: number; s: number }) => (
  <g>
    <path d={`M${x} ${y}h${w}`} pathLength={1} stroke={C.pink} strokeWidth={2.5} strokeLinecap="round" fill="none" className="ts-draw" style={at(s)} />
    <path d={`M${x + w - 6} ${y - 6}l6 6l-6 6`} stroke={C.pink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" className="ts-in" style={at(s + 0.3)} />
  </g>
);
const Next = ({ x, s }: { x: number; s: number }) => <g className="ts-in" style={at(s)}><Ic i={ChevronRightIcon} x={x} y={60} s={16} color={C.dim} /></g>;
/** ไอคอนแอปของเว็บ (รูปเดียวกับที่ขึ้นบนหน้าจอโฮมจริง) */
const AppIcon = ({ x, y, s }: { x: number; y: number; s: number }) => <image href="/icon-192.png" x={x} y={y} width={s} height={s} style={{ clipPath: "inset(0 round 22%)" }} />;

/** ลงหน้าจอโฮม 3 ช่อง: ปุ่มที่กด → เมนู → ไอคอนขึ้นบนจอ */
function Install({ icon, text, menu }: { icon: LucideIcon; text: string; menu: LucideIcon }) {
  return (
    <>
      <Box x={12} y={28} w={62} h={64} r={14} />
      <Ic i={icon} x={43} y={58} s={28} color={C.pink} />
      <Finger x={48} y={64} s={0.3} />
      <Next x={86} s={1.1} />
      <g className="ts-rise" style={at(1.2)}>
        <Box x={98} y={18} w={118} h={84} r={12} />
        <Ln x={110} y={33} w={58} />
        <rect x={104} y={46} width={106} height={28} rx={8} fill={C.tint} />
        <Ic i={menu} x={117} y={60} s={13} color={C.pink} />
        <T x={127} y={60} size={8.6}>{text}</T>
        <Ln x={110} y={87} w={44} />
      </g>
      <Finger x={188} y={66} s={1.6} />
      <Next x={227} s={2.3} />
      <g>
        <Box x={238} y={8} w={50} h={104} r={11} />
        {[0, 1, 2].flatMap((j) => [0, 1].map((i) => (j === 2 && i === 1 ? null : <rect key={`${i}${j}`} x={245 + i * 20} y={20 + j * 24} width={16} height={16} rx={4} fill={C.soft} />)))}
        <g className="ts-pop" style={at(2.5)}><AppIcon x={264} y={67} s={18} /></g>
        <Ok x={283} y={67} s={3} r={6.5} />
      </g>
    </>
  );
}
const ROW_TIMES = ["07:30", "09:30", "19:30"];

// ---------- ภาพ ----------

const SCENES: Record<SceneId, (labels: string[]) => ReactNode> = {
  "install-ios": () => <Install icon={ShareIcon} menu={SquarePlusIcon} text="เพิ่มไปยังหน้าจอโฮม" />,
  "install-android": () => <Install icon={EllipsisVerticalIcon} menu={SmartphoneIcon} text="เพิ่มลงในหน้าจอหลัก" />,
  push: () => (
    <>
      <Dot x={46} y={60} r={24} />
      <g className="ts-ring" style={at(0.5)}><Ic i={BellIcon} x={46} y={60} s={26} color={C.pink} /></g>
      <g className="ts-pop" style={at(1.7)}><circle cx={60} cy={44} r={9} fill={C.pink} /><T x={60} y={44.5} size={10} fill={C.onPink} anchor="middle">2</T></g>
      <Box x={126} y={6} w={110} h={140} r={16} />
      <rect x={168} y={13} width={26} height={5} rx={2.5} fill={C.soft} />
      {([["คิวใหม่ 09:30", 28, 0.9], ["อีก 1 ชม. ถึงคิว", 70, 1.7]] as const).map(([text, y, s]) => (
        <g key={text} className="ts-drop" style={at(s)}>
          <Box x={100} y={y} w={162} h={34} r={11} stroke={C.tintB} />
          <AppIcon x={108} y={y + 7} s={20} />
          <T x={136} y={y + 12} size={10.5}>{text}</T>
          <Ln x={136} y={y + 24} w={84} />
        </g>
      ))}
    </>
  ),
  calendar: () => (
    <>
      <g className="ts-rise" style={at(0.1)}>
        <Box x={14} y={34} w={100} h={52} r={11} />
        <T x={25} y={50} size={12}>09:30–11:30</T>
        <Ln x={25} y={69} w={52} />
      </g>
      <Arrow x={124} y={60} w={38} s={0.6} />
      <Box x={176} y={12} w={110} h={96} r={11} />
      <path d="M176 32V23a11 11 0 0 1 11-11h88a11 11 0 0 1 11 11v9z" fill={C.pink} />
      {[0, 1, 2].flatMap((j) => [0, 1, 2, 3, 4].map((i) => <rect key={`${i}${j}`} x={185 + i * 19} y={40 + j * 22} width={15} height={16} rx={4} fill={C.soft} />))}
      <g className="ts-fly" style={at(1.1, -120, 0)}><rect x={223} y={62} width={15} height={16} rx={4} fill={C.pink} /></g>
      <Ok x={240} y={62} s={1.9} r={7} />
    </>
  ),
  "my-queue": () => (
    <>
      <Box x={14} y={10} w={272} h={30} r={15} />
      <Ln x={28} y={25} w={60} />
      <circle cx={268} cy={25} r={11} fill={C.pink} /><Ic i={UserIcon} x={268} y={25} s={13} color={C.onPink} />
      <g className="ts-rise" style={at(1)}>
        <Box x={108} y={48} w={178} h={80} r={12} />
        {["09:30", "19:30"].map((t, i) => (
          <g key={t} className="ts-rise" style={at(1.25 + i * 0.25)}>
            <T x={120} y={66 + i * 28} size={12}>{t}</T><Ln x={160} y={66 + i * 28} w={62} />
            <rect x={238} y={58 + i * 28} width={36} height={16} rx={8} fill={C.tint} /><T x={256} y={66.5 + i * 28} size={10} fill={C.pink} anchor="middle">฿</T>
          </g>
        ))}
      </g>
      <g className="ts-pop" style={at(1.8)}><Dot x={38} y={78} r={18} /><Ic i={CalendarDaysIcon} x={38} y={78} s={19} color={C.pink} /></g>
      <g className="ts-pop" style={at(2.1)}><Dot x={82} y={78} r={18} /><Ic i={WalletIcon} x={82} y={78} s={19} color={C.pink} /></g>
      <Finger x={269} y={29} s={0.2} />
    </>
  ),
  pin: () => (
    <>
      <Box x={14} y={10} w={272} h={100} r={14} />
      <path d="M15 82H285M92 11V109M206 11V109" stroke={C.soft} strokeWidth={9} fill="none" />
      <path d="M40 82H206V52H244" pathLength={1} stroke={C.pink} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" fill="none" className="ts-draw" style={{ ...at(0.4), animationDuration: "1.2s" }} />
      <circle cx={40} cy={82} r={7} fill={C.card} stroke={C.pink} strokeWidth={3.5} />
      <g className="ts-drop" style={at(1.5)}><Ic i={MapPinIcon} x={244} y={38} s={32} color={C.pink} fill={C.tint} /></g>
    </>
  ),
  menu: () => (
    <>
      <Box x={18} y={34} w={264} h={52} r={26} />
      <g className="ts-move" style={at(1, -126, 0)}><rect x={150} y={40} width={62} height={40} rx={20} fill={C.tint} /></g>
      {[HouseIcon, MicIcon, ShirtIcon, CameraIcon].map((I, i) => <Ic key={i} i={I} x={55 + i * 63} y={60} s={22} color={i === 2 ? C.pink : C.dim} />)}
      <g className="ts-pop" style={at(1.7)}><circle cx={257} cy={47} r={9} fill={C.pink} /><T x={257} y={47.5} size={10} fill={C.onPink} anchor="middle">3</T></g>
      <Finger x={183} y={64} s={0.6} />
    </>
  ),
  theme: () => (
    <>
      <rect x={60} y={16} width={180} height={88} rx={16} fill="#ffffff" stroke={C.line} />
      <Ic i={SunIcon} x={105} y={60} s={34} color="#e8894f" />
      <g className="ts-wide" style={at(0.7)}><path d="M150 16h74a16 16 0 0 1 16 16v56a16 16 0 0 1-16 16h-74z" fill="#1b191a" /></g>
      <g className="ts-pop" style={at(1.3)}><Ic i={MoonIcon} x={195} y={60} s={32} color="#f0679c" /></g>
    </>
  ),
  replay: () => (
    <>
      <circle cx={150} cy={56} r={58} fill={C.pink} className="ts-ripple" style={at(1.1)} />
      <Box x={88} y={38} w={124} h={38} r={19} stroke={C.tintB} />
      <Ic i={CircleHelpIcon} x={112} y={57} s={18} color={C.pink} /><T x={128} y={57.5} size={14}>วิธีใช้</T>
      <Finger x={186} y={64} s={0.6} />
    </>
  ),
  kpi: () => (
    <>
      {([["3", C.ink], ["12", C.ink], ["0", C.ok]] as const).map(([n, color], i) => (
        <g key={n} className="ts-rise" style={at(i * 0.15)}>
          <Box x={14 + i * 93} y={22} w={86} h={72} r={12} />
          <T x={26 + i * 93} y={50} size={26} fill={color}>{n}</T><Ln x={26 + i * 93} y={78} w={44} />
        </g>
      ))}
      <Ok x={274} y={40} s={0.9} />
      <g className="ts-in" style={at(1.6)}><rect x={14} y={22} width={86} height={72} rx={12} fill="none" stroke={C.pink} strokeWidth={2.5} /></g>
      <Finger x={74} y={64} s={1} />
    </>
  ),
  person: () => (
    <>
      <Box x={26} y={-8} w={248} h={36} r={11} /><Ln x={42} y={10} w={120} /><Dot x={250} y={10} r={10} fill={C.soft} />
      <Box x={26} y={38} w={248} h={46} r={11} stroke={C.warnB} />
      <T x={42} y={61} size={14}>19:30</T><Ln x={92} y={61} w={84} />
      <circle cx={246} cy={61} r={15} fill={C.warn} stroke={C.warnB} strokeWidth={1.5} strokeDasharray="4 3" /><Ic i={PlusIcon} x={246} y={61} s={15} color={C.warnF} />
      <g className="ts-fly" style={at(0.9, -70, 46)}><circle cx={246} cy={61} r={15} fill={C.pink} /><Ic i={UserIcon} x={246} y={61} s={17} color={C.onPink} /></g>
      <Ok x={259} y={74} s={1.8} r={7} />
      <Box x={26} y={94} w={248} h={46} r={11} /><Ln x={42} y={109} w={96} />
    </>
  ),
  live: () => (
    <>
      {ROW_TIMES.map((t, i) => (
        <g key={t} className="ts-rise" style={at(0.1 + i * 0.25)}>
          <Box x={26} y={8 + i * 36} w={248} h={31} r={10} fill={i === 1 ? C.tint : C.card} stroke={i === 1 ? C.tintB : C.line} />
          <T x={40} y={24 + i * 36} size={13} fill={i === 1 ? C.pink : C.ink}>{t}</T><Ln x={90} y={24 + i * 36} w={i === 1 ? 96 : 76} />
        </g>
      ))}
      <Ok x={255} y={24} s={1.1} />
      <circle cx={255} cy={60} r={13} fill={C.pink} className="ts-beat" /><circle cx={255} cy={60} r={5} fill={C.pink} />
      <g className="ts-in" style={at(0.8)}><circle cx={255} cy={96} r={7} fill="none" stroke={C.soft} strokeWidth={2.5} /></g>
    </>
  ),
  fix: () => (
    <>
      {[0, 1, 2].map((i) => (
        <g key={i}>
          <Box x={26} y={8 + i * 36} w={248} h={31} r={10} fill={i ? C.card : C.warn} stroke={i ? C.line : C.warnB} />
          <circle cx={44} cy={23.5 + i * 36} r={8.5} fill={C.warnB} /><T x={44} y={24 + i * 36} size={11} fill={C.warnF} anchor="middle">!</T>
          <Ln x={62} y={24 + i * 36} w={[118, 86, 102][i]} />
          <Ok x={44} y={23.5 + i * 36} s={1.1 + i * 0.6} r={9} />
        </g>
      ))}
      <Finger x={216} y={28} s={0.3} />
    </>
  ),
  bars: () => (
    <>
      <path d="M30 104H270" stroke={C.soft} strokeWidth={2} />
      {[26, 40, 34, 52, 62, 80].map((h, i) => (
        <rect key={i} x={40 + i * 38} y={103 - h} width={24} height={h} rx={5} fill={i === 5 ? C.pink : C.tintB} className="ts-grow" style={at(0.15 + i * 0.12)} />
      ))}
      <path d="M52 66L90 52L128 58L166 40L204 30L242 12" pathLength={1} stroke={C.ink} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" fill="none" className="ts-draw" style={at(1)} />
      <g className="ts-pop" style={at(1.8)}><circle cx={242} cy={12} r={5.5} fill={C.card} stroke={C.ink} strokeWidth={2.5} /></g>
    </>
  ),
  compare: () => (
    <>
      <path d="M30 104H270" stroke={C.soft} strokeWidth={2} />
      {[[44, 58], [36, 50], [52, 46], [48, 80]].map(([a, b], i) => (
        <g key={i}>
          <rect x={44 + i * 58} y={103 - a} width={17} height={a} rx={4} fill="var(--viz-prev)" className="ts-grow" style={at(0.1 + i * 0.1)} />
          <rect x={64 + i * 58} y={103 - b} width={17} height={b} rx={4} fill="var(--viz-cur)" className="ts-grow" style={at(0.8 + i * 0.15)} />
        </g>
      ))}
      <g className="ts-pop" style={at(1.8)}><Dot x={262} y={24} r={12} fill={C.ok} /><Ic i={ArrowUpIcon} x={262} y={24} s={16} color={C.card} /></g>
    </>
  ),
  tap: ([button = "จอง", ...names]) => (
    <>
      {(names.length ? names : ["09:30", "11:30", "17:30", "19:30"]).map((t, i) => {
        const x = 14 + (i % 2) * 139, y = 8 + Math.floor(i / 2) * 39, on = i < 2;
        return (
          <g key={t} opacity={i === 3 ? 0.45 : 1}>
            <Box x={x} y={y} w={133} h={33} r={10} />
            {on ? <g className="ts-in" style={at(0.8 + i * 0.7)}><rect x={x} y={y} width={133} height={33} rx={10} fill={C.tint} stroke={C.pink} strokeWidth={1.8} /></g> : null}
            <T x={x + 13} y={y + 17} size={13}>{t}</T>
            <circle cx={x + 115} cy={y + 16.5} r={8} fill="none" stroke={C.soft} strokeWidth={2} />
            {on ? <g className="ts-pop" style={at(0.8 + i * 0.7)}><circle cx={x + 115} cy={y + 16.5} r={9} fill={C.pink} /><Ic i={CheckIcon} x={x + 115} y={y + 16.5} s={12} color={C.onPink} /></g> : null}
          </g>
        );
      })}
      <g className="ts-up" style={at(1.9)}>
        <rect x={-2} y={84} width={304} height={40} fill={C.card} stroke={C.line} />
        <T x={18} y={102.5} size={12}>เลือก 2</T>
        <rect x={164} y={90} width={122} height={25} rx={12.5} fill={C.pink} /><T x={225} y={103} size={12} fill={C.onPink} anchor="middle">{button}</T>
      </g>
      <Finger x={124} y={28} s={0.2} gone={0.95} />
      <Finger x={263} y={28} s={0.9} gone={1.7} />
      <Finger x={256} y={97} s={2.2} />
    </>
  ),
  days: () => (
    <>
      {[12, 13, 14, 15, 16, 17].map((d, i) => <Box key={d} x={13 + i * 46.5} y={30} w={41} h={58} r={11} />)}
      <g className="ts-move" style={at(1, -93, 0)}><rect x={152.5} y={30} width={41} height={58} rx={11} fill={C.tint} stroke={C.pink} strokeWidth={2} /></g>
      {[12, 13, 14, 15, 16, 17].map((d, i) => (
        <g key={d}>
          <Ln x={24 + i * 46.5} y={43} w={19} /><T x={33.5 + i * 46.5} y={61} size={17} anchor="middle" fill={i === 3 ? C.pink : C.ink}>{d}</T>
          <circle cx={33.5 + i * 46.5} cy={78} r={2.5} fill={i === 3 ? C.pink : C.soft} />
        </g>
      ))}
      <Finger x={178} y={70} s={0.5} />
    </>
  ),
  filter: () => (
    <>
      {[0, 1, 2].map((i) => <g key={i}><Box x={20 + i * 88} y={10} w={80} h={26} r={13} /></g>)}
      <g className="ts-in" style={at(0.9)}><rect x={108} y={10} width={80} height={26} rx={13} fill={C.tint} stroke={C.pink} strokeWidth={1.8} /></g>
      {["var(--p0)", "var(--p3)", "var(--p2)"].map((color, i) => <g key={color}><circle cx={36 + i * 88} cy={23} r={5} fill={color} /><Ln x={47 + i * 88} y={23} w={40} /></g>)}
      {["var(--p3)", "var(--p0)", "var(--p3)", "var(--p2)"].map((color, i) => (
        <g key={i} className={i % 2 ? "ts-fade" : undefined} style={at(1.1)}>
          <Box x={20 + (i % 2) * 132} y={48 + Math.floor(i / 2) * 34} w={124} h={28} r={9} />
          <circle cx={36 + (i % 2) * 132} cy={62 + Math.floor(i / 2) * 34} r={5} fill={color} /><Ln x={48 + (i % 2) * 132} y={62 + Math.floor(i / 2) * 34} w={66} />
        </g>
      ))}
      <Finger x={158} y={28} s={0.4} />
    </>
  ),
  swap: ([a = "ซ้าย", b = "ขวา"]) => (
    <>
      <Box x={26} y={34} w={248} h={50} r={25} />
      <g className="ts-move" style={at(1, -120, 0)}><rect x={152} y={39} width={117} height={40} rx={20} fill={C.tint} stroke={C.tintB} /></g>
      <T x={90} y={59.5} size={14} fill={C.dim} anchor="middle">{a}</T><T x={210} y={59.5} size={14} fill={C.pink} anchor="middle">{b}</T>
      <Finger x={236} y={68} s={0.6} />
    </>
  ),
  quota: () => (
    <>
      {[0, 1, 2].map((i) => <Box key={i} x={22 + i * 88} y={18} w={80} h={50} r={11} dash={i === 2} />)}
      {[0, 1].map((i) => (
        <g key={i} className="ts-pop" style={at(0.3 + i * 0.6)}>
          <rect x={22 + i * 88} y={18} width={80} height={50} rx={11} fill={C.tint} stroke={C.pink} strokeWidth={1.8} /><Ic i={CheckIcon} x={62 + i * 88} y={43} s={24} color={C.pink} />
        </g>
      ))}
      <g className="ts-pop" style={at(1.5)}><Ic i={LockIcon} x={238} y={43} s={22} color={C.dim} /></g>
      <rect x={22} y={86} width={256} height={12} rx={6} fill={C.soft} />
      <rect x={22} y={86} width={256} height={12} rx={6} fill={C.pink} className="ts-wide" style={{ ...at(0.3), animationDuration: "1.3s" }} />
    </>
  ),
  photo: () => (
    <>
      <Shot x={18} y={20} w={94} h={78} />
      <Arrow x={124} y={60} w={30} s={0.5} />
      <Box x={168} y={30} w={118} h={60} r={12} />
      <rect x={178} y={42} width={40} height={36} rx={7} fill="none" stroke={C.soft} strokeWidth={2} strokeDasharray="4 3" />
      <g className="ts-fly" style={at(1, -140, -2)}><Shot x={178} y={42} w={40} h={36} /></g>
      <Ln x={228} y={53} w={44} /><Ln x={228} y={67} w={30} />
      <Ok x={284} y={32} s={1.9} r={9} />
    </>
  ),
  merge: () => (
    <>
      <Shot x={22} y={30} w={80} h={62} />
      {[0, 1].map((i) => (
        <g key={i}>
          <path d={i ? "M104 61C140 61 136 88 168 88" : "M104 61C140 61 136 34 168 34"} pathLength={1} stroke={C.pink} strokeWidth={2.5} strokeLinecap="round" fill="none" className="ts-draw" style={at(0.5 + i * 0.3)} />
          <Box x={172} y={14 + i * 52} w={110} h={42} r={11} /><T x={185} y={35.5 + i * 52} size={13}>{["09:30", "11:30"][i]}</T><Ln x={228} y={35 + i * 52} w={28} />
          <Ok x={278} y={18 + i * 52} s={1.2 + i * 0.3} />
        </g>
      ))}
    </>
  ),
  gmv: () => (
    <>
      <Box x={20} y={12} w={260} h={44} r={12} /><T x={36} y={34.5} size={13}>TikTok</T>
      <g className="ts-pop" style={at(0.7)}><rect x={176} y={21} width={90} height={26} rx={13} fill={C.tint} /><Ic i={SparklesIcon} x={191} y={34} s={14} color={C.pink} /><T x={202} y={34.5} size={11.5} fill={C.pink}>ขึ้นเอง</T></g>
      <Box x={20} y={66} w={260} h={44} r={12} /><T x={36} y={88.5} size={13}>Shopee / Facebook</T>
      <g className="ts-pop" style={at(1.4)}><Box x={176} y={75} w={90} h={26} r={8} stroke={C.pink} /><Ic i={PencilIcon} x={191} y={88} s={13} color={C.ink} /><T x={202} y={88.5} size={11.5}>กรอกเอง</T></g>
    </>
  ),
  upload: () => (
    <>
      <g className="ts-rise" style={at(0.1)}>
        <path d="M30 22a8 8 0 0 1 8-8h34l22 22v62a8 8 0 0 1-8 8H38a8 8 0 0 1-8-8z" fill={C.card} stroke={C.line} strokeWidth={1.2} />
        <path d="M72 14v22h22" fill="none" stroke={C.line} strokeWidth={1.2} />
        <rect x={38} y={56} width={48} height={20} rx={6} fill={C.ok} /><T x={62} y={66.5} size={11} fill={C.card} anchor="middle">.xlsx</T><Ln x={40} y={90} w={30} />
      </g>
      <Arrow x={106} y={60} w={34} s={0.7} />
      <Box x={154} y={14} w={132} h={92} r={12} />
      <path d="M166 88L186 70L206 78L228 46L250 56L274 28" pathLength={1} stroke={C.pink} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" className="ts-draw" style={{ ...at(1.3), animationDuration: "1.1s" }} />
      <g className="ts-pop" style={at(2.2)}><circle cx={274} cy={28} r={5.5} fill={C.card} stroke={C.pink} strokeWidth={2.5} /></g>
    </>
  ),
  range: () => (
    <>
      <Box x={16} y={12} w={268} h={96} r={12} />
      <path d="M28 84L62 66L96 76L130 44L164 34L198 54L232 60L272 48" stroke={C.soft} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
      <g className="ts-move" style={at(0.9, -86, 0)}>
        <rect x={118} y={16} width={84} height={88} rx={8} fill={C.pink} opacity={0.14} />
        <path d="M118 22V98M202 22V98" stroke={C.pink} strokeWidth={3} strokeLinecap="round" />
      </g>
      <path d="M118 54L130 44L164 34L202 55" pathLength={1} stroke={C.pink} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" fill="none" className="ts-draw" style={at(1.6)} />
      <Finger x={202} y={78} s={0.5} />
    </>
  ),
  "grid-fill": () => (
    <>
      {[0, 1, 2, 3].flatMap((j) => [0, 1, 2, 3, 4, 5, 6].map((i) => (
        <g key={`${i}${j}`}>
          <rect x={20 + i * 37.6} y={10 + j * 26} width={33} height={21} rx={6} fill={C.card} stroke={C.line} strokeWidth={1.2} />
          <rect x={20 + i * 37.6} y={10 + j * 26} width={33} height={21} rx={6} fill={i > 4 ? C.pink : C.tintB} className="ts-pop" style={at(0.3 + (i + j * 2) * 0.1)} />
        </g>
      )))}
    </>
  ),
  save: () => (
    <>
      {[0, 1, 2, 3].map((i) => (
        <g key={i}>
          <Box x={20 + i * 67} y={14} w={59} h={38} r={10} dash stroke={C.dim} />
          <g className="ts-pop" style={at(1.3 + i * 0.15)}><rect x={20 + i * 67} y={14} width={59} height={38} rx={10} fill={C.tint} stroke={C.pink} strokeWidth={1.8} /><Ic i={CheckIcon} x={49.5 + i * 67} y={33} s={19} color={C.pink} /></g>
        </g>
      ))}
      <rect x={96} y={68} width={108} height={34} rx={17} fill={C.pink} /><T x={150} y={85.5} size={14} fill={C.onPink} anchor="middle">บันทึก</T>
      <Finger x={182} y={92} s={0.4} />
    </>
  ),
  search: () => (
    <>
      <Box x={30} y={10} w={240} h={32} r={16} stroke={C.tintB} /><Ic i={SearchIcon} x={48} y={26} s={16} color={C.pink} />
      <g className="ts-wide" style={{ ...at(0.4), animationDuration: "0.9s" }}><Ln x={64} y={26} w={92} fill={C.ink} /></g>
      {[0, 1].map((i) => (
        <g key={i} className="ts-rise" style={at(1.2 + i * 0.2)}>
          <Box x={30} y={50 + i * 32} w={240} h={27} r={9} fill={i ? C.card : C.tint} stroke={i ? C.line : C.tintB} />
          <rect x={38} y={56 + i * 32} width={15} height={15} rx={4} fill={i ? C.soft : C.pink} /><Ln x={62} y={63.5 + i * 32} w={i ? 84 : 112} />
        </g>
      ))}
    </>
  ),
  play: () => (
    <>
      <Box x={110} y={4} w={80} h={112} r={14} fill={C.tint} stroke={C.tintB} />
      <circle cx={150} cy={54} r={18} fill={C.pink} /><Ic i={PlayIcon} x={151.5} y={54} s={18} color={C.onPink} fill={C.onPink} />
      <rect x={120} y={100} width={60} height={5} rx={2.5} fill={C.card} /><rect x={120} y={100} width={60} height={5} rx={2.5} fill={C.pink} className="ts-wide" style={{ ...at(1.3), animationDuration: "2.4s", animationTimingFunction: "linear" }} />
      <g className="ts-pop" style={at(0.2)}><rect x={170} y={12} width={52} height={20} rx={10} fill={C.pink} /><T x={196} y={22.5} size={10.5} fill={C.onPink} anchor="middle">ตอนนี้</T></g>
      <g className="ts-pop" style={at(1.6)}><Dot x={62} y={60} r={22} fill={C.card} /><Ic i={ShirtIcon} x={62} y={60} s={24} color={C.pink} /></g>
      <g className="ts-pop" style={at(1.9)}><Dot x={244} y={72} r={22} fill={C.card} /><Ic i={SparklesIcon} x={244} y={72} s={24} color={C.pink} /></g>
      <Finger x={155} y={60} s={0.5} />
    </>
  ),
  money: () => (
    <>
      <Box x={26} y={10} w={248} h={100} r={14} />
      <Dot x={54} y={38} r={16} /><Ic i={WalletIcon} x={54} y={38} s={18} color={C.pink} />
      <g className="ts-wide" style={at(0.2)}><rect x={82} y={30} width={96} height={15} rx={5} fill={C.ink} opacity={0.75} /></g>
      <rect x={42} y={66} width={216} height={14} rx={7} fill={C.soft} />
      <rect x={42} y={66} width={136} height={14} rx={7} fill={C.ok} className="ts-wide" style={{ ...at(0.6), animationDuration: "0.8s" }} />
      <circle cx={46} cy={96} r={4} fill={C.ok} /><T x={54} y={96.5} size={10}>ไลฟ์แล้ว</T>
      <circle cx={196} cy={96} r={4} fill={C.dim} opacity={0.5} /><T x={204} y={96.5} size={10} fill={C.dim}>รอไลฟ์</T>
      <Ok x={252} y={38} s={1.5} r={10} />
    </>
  ),
  doc: () => (
    <>
      <g className="ts-drop" style={at(0.1)}>
        <Box x={110} y={6} w={80} h={92} r={9} />
        <Ln x={122} y={22} w={36} fill={C.pink} /><Ln x={122} y={38} w={56} /><Ln x={122} y={50} w={48} /><Ln x={122} y={62} w={54} />
      </g>
      <g className="ts-drop" style={at(0.7)}><circle cx={150} cy={94} r={18} fill={C.pink} /><Ic i={DownloadIcon} x={150} y={94} s={19} color={C.onPink} /></g>
      <Finger x={157} y={98} s={1.1} />
      <Ok x={190} y={10} s={1.9} r={10} />
    </>
  ),
  rank: () => (
    <>
      <path d="M50 106H250" stroke={C.soft} strokeWidth={2} />
      {[[70, 34, C.tintB], [122, 58, C.pink], [174, 44, C.tintB]].map(([x, h, fill], i) => (
        <rect key={i} x={x as number} y={105 - (h as number)} width={46} height={h as number} rx={6} fill={fill as string} className="ts-grow" style={at(0.2 + i * 0.2)} />
      ))}
      <g className="ts-drop" style={at(1)}><Ic i={TrophyIcon} x={145} y={26} s={32} color={C.pink} fill={C.tint} /></g>
    </>
  ),
  bill: () => (
    <>
      <g className="ts-rise" style={at(0.1)}>
        <path d="M34 14h76v92l-9.5-7-9.5 7-9.5-7-9.5 7-9.5-7-9.5 7-9.5-7-9.5 7z" fill={C.card} stroke={C.line} strokeWidth={1.2} strokeLinejoin="round" />
        <Dot x={72} y={40} r={15} /><Ic i={CarTaxiFrontIcon} x={72} y={40} s={18} color={C.pink} /><Ln x={48} y={66} w={48} /><Ln x={48} y={79} w={30} />
      </g>
      <Arrow x={122} y={60} w={28} s={0.7} />
      {([["วันที่", 1.1], ["ยอดเงิน", 1.6]] as const).map(([t, s], i) => (
        <g key={t}>
          <Box x={164} y={18 + i * 46} w={120} h={38} r={10} /><T x={176} y={37.5 + i * 46} size={12} fill={C.dim}>{t}</T>
          <g className="ts-wide" style={at(s)}><Ln x={222} y={37 + i * 46} w={32} fill={C.ink} /></g><Ok x={270} y={37 + i * 46} s={s + 0.4} r={7} />
        </g>
      ))}
    </>
  ),
};

/** รูปแดชบอร์ดย่อ (หลักฐานไลฟ์) */
function Shot({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  const u = w / 94;
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={9 * u + 2} fill={C.card} stroke={C.tintB} strokeWidth={1.5} />
      <rect x={x + 10 * u} y={y + 11 * u} width={34 * u} height={7 * u} rx={3 * u} fill={C.pink} />
      {[16, 26, 20, 34, 30].map((b, i) => <rect key={i} x={x + (12 + i * 15) * u} y={y + h - 10 * u - b * u} width={10 * u} height={b * u} rx={2.5 * u} fill={i === 3 ? C.pink : C.tintB} />)}
    </g>
  );
}

export function Scene({ id, labels = [] }: { id: SceneId; labels?: string[] }) {
  const [loop, setLoop] = useState(0);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") setLoop((n) => (n < LOOPS ? n + 1 : n));
    }, LOOP_MS);
    return () => clearInterval(timer);
  }, []);
  return (
    <svg key={Math.min(loop, LOOPS - 1)} viewBox="0 0 300 120" aria-hidden className="block w-full overflow-hidden select-none">
      {SCENES[id](labels)}
    </svg>
  );
}

// ---------- รายการไอคอน (แท็บของหน้า) ----------

const ICONS: Record<TourIcon, LucideIcon> = {
  summary: TableIcon, bill: ReceiptTextIcon, trophy: TrophyIcon, table: CalendarDaysIcon, people: UsersIcon, rules: ClipboardListIcon, chart: ChartColumnIcon, activity: ActivityIcon, wallet: WalletIcon, flag: FlagIcon,
  crown: CrownIcon, upload: UploadIcon, video: VideoIcon, slides: PresentationIcon, eye: EyeIcon, shirt: ShirtIcon, sparkles: SparklesIcon, id: IdCardIcon, phone: SmartphoneIcon,
};
export function Tiles({ items }: { items: TourItem[] }) {
  return (
    <ul className="stagger grid grid-cols-2 gap-1.5 p-2">
      {items.map((i) => {
        const Icon = ICONS[i.icon];
        return (
          <li key={i.name} className="flex items-center gap-1.5 rounded-lg bg-card p-1.5">
            <span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-tint text-primary [&_svg]:size-4"><Icon /></span>
            <span className="min-w-0 leading-tight">
              <span className="block text-[13px] font-bold">{i.name}</span>
              <span className="block text-[11px] text-muted-foreground">{i.text}</span>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ---------- หน้าปก "ทำก่อน 1 / 2 / 3 / 4" ----------

const SETUP_ICON: Record<SetupId, LucideIcon> = { install: SmartphoneIcon, push: BellIcon, calendar: CalendarDaysIcon, mine: UserIcon };
export function Checklist({ tasks }: { tasks: SetupTask[] }) {
  return (
    <ol className="stagger space-y-1.5 p-2">
      {tasks.map((t) => {
        const Icon = SETUP_ICON[t.id];
        return (
          <li key={t.id} className="flex items-center gap-2.5 rounded-lg bg-card px-2.5 py-2">
            <span className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold [&_svg]:size-3.5", t.done ? "bg-success text-card" : "bg-primary text-primary-foreground")}>
              {t.done ? <CheckIcon strokeWidth={3} aria-label="ทำแล้ว" /> : t.no}
            </span>
            <span className={cn("min-w-0 flex-1 text-sm font-semibold", t.done && "text-muted-foreground line-through")}>{SETUP_NAME[t.id]}</span>
            <Icon aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
          </li>
        );
      })}
    </ol>
  );
}
