import { NextResponse } from "next/server";
import {
  SESSION_COOKIE,
  sessionCookieOptions,
  ssoLoginUrl,
} from "@/lib/session";

export const dynamic = "force-dynamic";

// /logout — ลบ session ของเว็บเรา แล้วพากลับไปหน้า login กลางของคณะ
function logout() {
  const response = new NextResponse(null, {
    status: 303,
    headers: { Location: ssoLoginUrl(), "Cache-Control": "no-store" },
  });
  response.cookies.set(SESSION_COOKIE, "", {
    ...sessionCookieOptions,
    maxAge: 0,
  });
  return response;
}

export const GET = logout;
export const POST = logout;
