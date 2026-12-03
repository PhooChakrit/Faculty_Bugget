"use client";

import { useMe } from "@/lib/use-current-actor";

/** ชื่อคนที่ login อยู่สำหรับคำทักทายหน้าแรก (ยังไม่ login → "ผู้ใช้งาน") */
export function GreetingName() {
  const me = useMe();
  if (!me) return <span className="opacity-0">…</span>;
  const name = me.user?.name.replace(" (Mock)", "").trim();
  return <>{name || "ผู้ใช้งาน"}</>;
}
