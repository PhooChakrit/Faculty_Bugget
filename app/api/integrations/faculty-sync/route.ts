import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { runFacultySync } from "@/lib/faculty-sync";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// ระบบยังไม่มี login จึงป้องกัน endpoint นี้ด้วย secret
// เรียกด้วย header: Authorization: Bearer <FACULTY_SYNC_SECRET>
function isAuthorized(request: NextRequest): boolean {
  const secret = process.env.FACULTY_SYNC_SECRET;
  if (!secret) return false;
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice(7) : "";
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

// POST /api/integrations/faculty-sync — สั่ง sync ทันที (cron รายเดือนเรียกตัวนี้)
export async function POST(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const running = await prisma.facultySyncLog.findFirst({
    where: {
      status: "RUNNING",
      startedAt: { gt: new Date(Date.now() - 10 * 60_000) },
    },
  });
  if (running) {
    return NextResponse.json(
      {
        success: false,
        error: "มีการ sync ที่กำลังทำงานอยู่",
        logId: running.id,
      },
      { status: 409 },
    );
  }

  const trigger = request.nextUrl.searchParams.get("trigger") ?? "manual";

  try {
    const result = await runFacultySync(trigger.slice(0, 50));
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    console.error("Faculty sync failed:", error);
    const message = error instanceof Error ? error.message : "Sync failed";
    return NextResponse.json(
      { success: false, error: message },
      { status: 502 },
    );
  }
}

// GET /api/integrations/faculty-sync — ดูประวัติการ sync 10 ครั้งล่าสุด + จำนวนแถวใน faculty_staff
export async function GET(request: NextRequest) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { success: false, error: "Unauthorized" },
      { status: 401 },
    );
  }

  const logs = await prisma.facultySyncLog.findMany({
    orderBy: { startedAt: "desc" },
    take: 10,
  });
  const staffCount = await prisma.facultyStaff.count();

  return NextResponse.json({ success: true, data: { staffCount, logs } });
}
