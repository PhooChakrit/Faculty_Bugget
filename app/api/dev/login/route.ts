import { NextRequest, NextResponse } from "next/server";
import { ensureMockActor } from "@/lib/ensure-mock-actor";
import { mockActors } from "@/lib/mock-actors";
import {
  createSessionToken,
  isDevLoginEnabled,
  requestHost,
  SESSION_COOKIE,
  sessionCookieOptions,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/dev/login — เข้าระบบเป็น mock actor (เฉพาะตอนพัฒนา)
 * เปิดได้เมื่อ DEV_LOGIN_ENABLED=true และไม่ได้อยู่บนโดเมน production เท่านั้น
 * session ที่ได้มี dev: true → เลือกบทบาท mock ได้ทุกบทบาทเหมือนก่อนมี login
 */
export async function POST(request: NextRequest) {
  if (!isDevLoginEnabled(requestHost(request.headers))) {
    return new NextResponse("Not Found", { status: 404 });
  }

  const form = await request.formData();
  const actorId = String(form.get("actorId") ?? "");
  if (!mockActors.some((a) => a.id === actorId)) {
    return NextResponse.json({ error: "ไม่พบ mock actor" }, { status: 400 });
  }

  const user = await ensureMockActor(actorId);
  if (!user) {
    return NextResponse.json(
      { error: "สร้างผู้ใช้ไม่สำเร็จ" },
      { status: 500 },
    );
  }

  const token = createSessionToken({
    userId: user.id,
    staffId: "",
    email: user.email,
    name: user.name ?? user.email,
    dev: true,
  });

  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: "/", "Cache-Control": "no-store" },
  });
  response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
  return response;
}
