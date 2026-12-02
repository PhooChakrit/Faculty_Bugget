import { NextResponse, type NextRequest } from "next/server";
import {
  SESSION_COOKIE,
  isAuthRequired,
  isDevLoginEnabled,
  requestHost,
  ssoLoginUrl,
  verifySessionToken,
} from "@/lib/session-token";

/**
 * กันคนที่ยังไม่ได้ login (ทำงานเฉพาะเมื่อ AUTH_REQUIRED=true)
 *   หน้าเว็บ → redirect ไปหน้า login กลางของคณะ (หรือ /dev/login ถ้าเปิดไว้)
 *   API      → 401
 *
 * proxy เป็นแค่ด่านแรก — route ที่แก้ข้อมูลยังตรวจผู้ใช้/บทบาทเองผ่าน resolveActor()
 */

// เข้าได้โดยไม่ต้อง login
const PUBLIC_PATHS = [
  "/callback", // รับผู้ใช้จากหน้ากลาง
  "/logout",
  "/dev/login", // เปิดได้เฉพาะเมื่อ DEV_LOGIN_ENABLED (route ตรวจเอง)
  "/api/dev/login",
  "/api/auth/me", // หน้าเว็บใช้เช็คว่า login หรือยัง
  "/api/integrations/faculty-sync", // cron เรียก — ใช้ FACULTY_SYNC_SECRET แทน
];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
}

export function proxy(request: NextRequest) {
  if (!isAuthRequired()) return NextResponse.next();

  const { pathname } = request.nextUrl;
  if (isPublic(pathname)) return NextResponse.next();

  const session = verifySessionToken(
    request.cookies.get(SESSION_COOKIE)?.value,
  );
  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json(
      { success: false, error: "กรุณาเข้าสู่ระบบ", loginUrl: ssoLoginUrl() },
      { status: 401 },
    );
  }

  // /dev/login เปิดได้เฉพาะเครื่อง dev (ไม่อยู่หลัง Caddy) จึงใช้ origin ของ request ได้ตรงๆ
  const location = isDevLoginEnabled(requestHost(request.headers))
    ? new URL("/dev/login", request.url).toString()
    : ssoLoginUrl();
  return new NextResponse(null, {
    status: 307,
    headers: { Location: location, "Cache-Control": "no-store" },
  });
}

export const config = {
  // ไม่ต้องตรวจไฟล์ static / รูป / ไฟล์ที่มีนามสกุล
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.[a-zA-Z0-9]+$).*)"],
};
