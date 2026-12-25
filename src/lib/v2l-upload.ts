"use client";

import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { V2L_CHUNK, receivedBytes } from "@/lib/v2l";

/**
 * คิวอัปโหลด Video to Live ในเบราว์เซอร์: ทีละไฟล์ ส่งเป็นท่อนตรงถึง Google Drive
 *   อยู่นอก React จึงไปหน้าอื่นในเว็บได้ระหว่างอัป (ปิด / รีเฟรชแท็บ = หยุด มีคำเตือนก่อน)
 *   เน็ตหลุด = รอแล้วถาม Google ว่ารับถึงไหน ส่งต่อจากตรงนั้น · จอไม่ดับระหว่างอัป (เครื่องที่รองรับ)
 */
export type Upload = {
  key: string; name: string; size: number; sent: number; status: "wait" | "up" | "done" | "error"; error: string;
  month: string; campaignId: string; campaign: string;
};
type Job = Upload & { file: File; url: string | null; stop: boolean; xhr: XMLHttpRequest | null };

let jobs: Job[] = [];
let shown: Upload[] = [];
let running = false;
const listeners = new Set<() => void>();
const NONE: Upload[] = [];

function emit() {
  shown = jobs.map((j) => ({ key: j.key, name: j.name, size: j.size, sent: j.sent, status: j.status, error: j.error, month: j.month, campaignId: j.campaignId, campaign: j.campaign }));
  for (const l of listeners) l();
}
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };
export const useUploads = () => useSyncExternalStore(subscribe, () => shown, () => NONE);

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
class Stop extends Error {}
/** ผิดแบบลองซ้ำไม่ช่วย (ไฟล์ไม่รองรับ / ไม่มีสิทธิ์ / ช่องอัปโหลดหมดอายุ) */
class Fatal extends Error {}

/** ส่ง 1 คำขอถึง Google คืนสถานะ + จำนวนไบต์ที่รับแล้ว (body = null คือถามว่ารับถึงไหน) */
function put(job: Job, body: Blob | null, range: string, base: number) {
  return new Promise<{ status: number; got: number }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    job.xhr = x;
    x.open("PUT", job.url!);
    x.setRequestHeader("Content-Range", range);
    x.timeout = body ? 10 * 60_000 : 30_000;
    x.upload.onprogress = (e) => { if (body) { job.sent = Math.min(job.size, base + e.loaded); emit(); } };
    x.onload = () => resolve({ status: x.status, got: x.status === 308 ? receivedBytes(x.getResponseHeader("Range")) : 0 });
    x.onerror = x.ontimeout = () => reject(new Error("network"));
    x.onabort = () => reject(new Stop());
    x.send(body);
  });
}

async function send(job: Job) {
  if (!job.url) {
    const res = await fetch("/api/v2l/files", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ month: job.month, campaignId: job.campaignId, name: job.file.name, type: job.file.type, size: job.size }),
    }).catch(() => { throw new Fatal("เชื่อมต่อไม่สำเร็จ ตรวจสอบอินเทอร์เน็ต แล้วกดลองใหม่"); });
    const data = await res.json().catch(() => null);
    if (!data?.ok) throw new Fatal(data?.message ?? `ระบบตอบกลับผิดรูปแบบ (HTTP ${res.status})`);
    job.url = String(data.uploadUrl);
  }
  // กดลองใหม่ / เน็ตหลุด = ถามก่อนว่ารับถึงไหน
  let at = 0, ask = job.sent > 0, misses = 0;
  for (;;) {
    if (job.stop) throw new Stop();
    try {
      const end = Math.min(job.size, at + V2L_CHUNK);
      const r = ask ? await put(job, null, `bytes */${job.size}`, 0) : await put(job, job.file.slice(at, end), `bytes ${at}-${end - 1}/${job.size}`, at);
      if (r.status === 200 || r.status === 201) return;
      if (r.status === 308) {
        const moved = r.got > at, asked = ask;
        at = r.got; ask = false; job.sent = at; emit();
        if (moved) misses = 0;
        else if (!asked) throw new Error("ส่งท่อนนี้แล้วไม่คืบหน้า"); // รอแล้วลองใหม่ ไม่วนส่งรัว
        continue;
      }
      if (r.status === 404 || r.status === 410) { job.url = null; job.sent = 0; throw new Fatal("ช่องอัปโหลดหมดอายุ กดลองใหม่เพื่อเริ่มอัปอีกครั้ง"); }
      if (r.status < 500 && r.status !== 429 && r.status !== 408) throw new Fatal(`Google Drive ไม่รับไฟล์ (${r.status}) กดลองใหม่`);
      throw new Error(`HTTP ${r.status}`);
    } catch (err) {
      if (err instanceof Stop || err instanceof Fatal) throw err;
      if (++misses > 7) throw new Fatal("เน็ตหลุด กดลองใหม่เพื่ออัปต่อจากเดิม");
      ask = true;
      await sleep(Math.min(30_000, 1000 * 2 ** (misses - 1)));
    }
  }
}

const warn = (e: BeforeUnloadEvent) => e.preventDefault();

async function run() {
  if (running) return;
  running = true;
  window.addEventListener("beforeunload", warn);
  let lock: { release(): Promise<void> } | null = null, done = 0;
  const awake = async () => {
    if (document.visibilityState !== "visible") return;
    lock = await navigator.wakeLock?.request("screen").catch(() => null) ?? null;
  };
  document.addEventListener("visibilitychange", awake);
  void awake();
  try {
    for (;;) {
      const job = jobs.find((j) => j.status === "wait");
      if (!job) break;
      job.status = "up"; job.error = ""; emit();
      try {
        await send(job);
        job.status = "done"; job.sent = job.size; done++;
      } catch (err) {
        if (err instanceof Stop) continue; // ยกเลิกแล้ว (ถูกเอาออกจากคิวใน cancelUpload)
        job.status = "error"; job.error = (err as Error).message;
        toast.error(`อัปโหลด ${job.name} ไม่สำเร็จ`);
      } finally {
        job.xhr = null;
        emit();
      }
    }
    if (done) toast(`อัปโหลดวิดีโอเสร็จแล้ว ${done} ไฟล์`);
  } finally {
    running = false;
    window.removeEventListener("beforeunload", warn);
    document.removeEventListener("visibilitychange", awake);
    void (lock as { release(): Promise<void> } | null)?.release().catch(() => {});
  }
}

export function addUploads(files: File[], to: { month: string; campaignId: string; campaign: string }) {
  jobs = [...jobs.filter((j) => j.status !== "done"), ...files.map((file): Job => ({
    ...to, key: crypto.randomUUID(), file, name: file.name, size: file.size, sent: 0, status: "wait", error: "", url: null, stop: false, xhr: null,
  }))];
  emit();
  void run();
}

export function retryUpload(key: string) {
  const j = jobs.find((x) => x.key === key && x.status === "error");
  if (!j) return;
  j.status = "wait"; j.error = "";
  emit();
  void run();
}

/** ยกเลิก / เอาออกจากรายการ (ที่ส่งไปแล้วบางส่วน Google ทิ้งเอง ไม่มีไฟล์ค้างใน Drive) */
export function cancelUpload(key: string) {
  const j = jobs.find((x) => x.key === key);
  if (!j) return;
  j.stop = true;
  jobs = jobs.filter((x) => x !== j);
  j.xhr?.abort();
  if (j.url && j.status !== "done") fetch(j.url, { method: "DELETE" }).catch(() => {});
  emit();
}