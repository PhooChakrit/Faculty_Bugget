import { NextRequest, NextResponse } from "next/server";
import { getUserRoles } from "@/lib/actor";
import { actorRoles } from "@/lib/mock-actors";
import {
  getSession,
  isAuthRequired,
  isDevLoginEnabled,
  requestHost,
  ssoLoginUrl,
} from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/auth/me — หน้าเว็บใช้ดูว่าใคร login อยู่และมีบทบาทอะไรบ้าง
 * ตอบ 200 เสมอ (user = null ถ้ายังไม่ login)
 *
 *   authRequired=false            → หน้าเว็บใช้ mock actor แบบเดิม
 *   authRequired=true, dev=true   → login แบบนักพัฒนา เลือกได้ทุกบทบาท
 *   authRequired=true, dev=false  → เลือกได้เฉพาะ roles ของคนนี้
 */
export async function GET(request: NextRequest) {
  const authRequired = isAuthRequired();
  const devLoginEnabled = isDevLoginEnabled(requestHost(request.headers));
  const session = await getSession();

  if (!session) {
    return NextResponse.json({
      success: true,
      data: {
        authRequired,
        devLoginEnabled,
        loginUrl: ssoLoginUrl(),
        user: null,
        roles: [],
      },
    });
  }

  const roles = session.dev
    ? [...actorRoles]
    : await getUserRoles(session.userId);
  return NextResponse.json({
    success: true,
    data: {
      authRequired,
      devLoginEnabled,
      loginUrl: ssoLoginUrl(),
      user: {
        userId: session.userId,
        staffId: session.staffId,
        email: session.email,
        name: session.name,
        dev: !!session.dev,
        expiresAt: new Date(session.exp * 1000).toISOString(),
      },
      roles,
    },
  });
}
