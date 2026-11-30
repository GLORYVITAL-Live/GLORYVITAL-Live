"use client";

import { createContext } from "react";
import type { Platform } from "@/lib/live-stats";

/**
 * Data analytics เฉพาะช่องทาง (Owner ที่ตั้ง analytics_platform ในหน้าพนักงาน — ผู้ใช้ขอ 2026-11-30) · null = ทุกช่องทาง
 *   เซิร์ฟเวอร์ส่งเฉพาะข้อมูลของช่องทางนั้นอยู่แล้ว หน้า Analytics ล็อกตัวเลือกแพลตฟอร์มไว้ที่ช่องทางนั้นด้วย (ทุกกราฟ / สไลด์ / Excel ตามตัวกรอง)
 */
export const OnlyPlatform = createContext<Platform | null>(null);
