"use client";

import type { MeData } from "@/lib/use-current-actor";

/** ชื่อคนที่ login อยู่ + ปุ่มออกจากระบบ (ไม่แสดงอะไรถ้ายังไม่ได้ login) */
export function SessionBadge({ me }: { me: MeData | null }) {
  if (!me?.user) return null;
  return (
    <div className="flex items-center gap-2 text-xs text-slate-600">
      <span className="max-w-48 truncate" title={me.user.email}>
        {me.user.name}
        {me.user.dev ? " (dev)" : ""}
      </span>
      <a
        href="/logout"
        className="rounded border border-slate-200 px-2 py-1 text-slate-600 hover:bg-slate-100"
      >
        ออกจากระบบ
      </a>
    </div>
  );
}
