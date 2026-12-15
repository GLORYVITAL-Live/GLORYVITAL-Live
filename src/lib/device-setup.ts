"use client";

import { useSyncExternalStore } from "react";
import type { SetupCtx } from "@/lib/tour";

/**
 * สถานะของเครื่องนี้ที่คำแนะนำ "ทำก่อน 1/2/3/4" ใช้ (src/components/Tour.tsx)
 *   แจ้งเตือนเด้ง: กระดิ่ง (Notifications.tsx) เป็นเจ้าของ สมัคร / ยกเลิกที่นั่นที่เดียว แล้วบอกสถานะ + ปุ่มเปิดมาที่นี่
 *   ลงหน้าจอโฮม: Android / Chrome มีปุ่มติดตั้งให้กด (beforeinstallprompt) · iPhone ไม่มี ต้องกดแชร์เอง
 */

export const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const isStandalone = () => matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const deviceOf = (): SetupCtx["device"] => (isIOS() ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : "computer");

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; };
const emit = () => listeners.forEach((cb) => cb());

// ---------- แจ้งเตือนเด้ง ----------

/** checking = กระดิ่งยังตรวจไม่เสร็จ · busy = กำลังรอคนกดอนุญาต / กำลังเปิด */
export type PushInfo = { state: SetupCtx["push"] | "checking"; busy: boolean };
const PUSH_START: PushInfo = { state: "checking", busy: false };
let pushInfo = PUSH_START;
let pushEnable: (() => void) | null = null;

/** กระดิ่งเรียกทุกครั้งที่สถานะเปลี่ยน · enable = ฟังก์ชันเดียวกับปุ่ม "เปิดแจ้งเตือน" ในกระดิ่ง */
export function publishPush(next: PushInfo, enable: () => void) {
  pushEnable = enable;
  if (next.state === pushInfo.state && next.busy === pushInfo.busy) return;
  pushInfo = next;
  emit();
}
export const readPush = () => pushInfo;
export const usePush = () => useSyncExternalStore(subscribe, readPush, () => PUSH_START);
/** ต้องเรียกตรงๆ ตอนคนกดปุ่ม (เบราว์เซอร์ให้ถาม "อนุญาต" ได้เฉพาะตอนมีการกด) */
export const enablePush = () => pushEnable?.();

// ---------- ลงหน้าจอโฮม ----------

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };
let installEvent: InstallEvent | null = null;
let justInstalled = false;
// ฟังตั้งแต่โหลดไฟล์: เบราว์เซอร์ส่งมาครั้งเดียวหลังเปิดหน้า ก่อนคำแนะนำจะขึ้น
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installEvent = e as InstallEvent; emit(); });
  window.addEventListener("appinstalled", () => { installEvent = null; justInstalled = true; emit(); });
}

/** can = กดปุ่มติดตั้งในเว็บได้เลย (Android / Chrome) · installed = เปิดจากไอคอนอยู่ / เพิ่งติดตั้ง */
export const useCanInstall = () => useSyncExternalStore(subscribe, () => !!installEvent, () => false);
export const useInstalled = () => useSyncExternalStore(subscribe, () => justInstalled || isStandalone(), () => false);
export async function installApp() {
  const e = installEvent;
  if (!e) return;
  // ใช้ได้ครั้งเดียวต่อ 1 เหตุการณ์
  installEvent = null;
  await e.prompt().catch(() => undefined);
  if ((await e.userChoice.catch(() => null))?.outcome === "accepted") justInstalled = true;
  emit();
}

/** สรุปสถานะเครื่อง + บัญชี ตอนเริ่มคำแนะนำ (เรียกในเบราว์เซอร์เท่านั้น) */
export function readSetup(calendar: SetupCtx["calendar"], mine: boolean): SetupCtx {
  const push = readPush().state;
  return { device: deviceOf(), installed: justInstalled || isStandalone(), push: push === "checking" ? "none" : push, calendar, mine };
}
