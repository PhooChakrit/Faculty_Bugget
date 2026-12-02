import { createHmac, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  createSessionToken,
  SESSION_COOKIE,
  sessionCookieOptions,
  ssoLoginUrl,
} from "@/lib/session";

/**
 * /callback — ประตูรับผู้ใช้จากหน้ากลางของคณะ (WelcomeSci.php)
 *
 * หน้ากลาง POST (application/x-www-form-urlencoded) มาพร้อม
 *   STAFF_id, STAFF_fullname, STAFF_email
 *   (+ ts, sig ถ้าคณะเพิ่มลายเซ็นให้แล้ว — ดู SSO_CALLBACK_SECRET)
 *
 * ขั้นตอน: ตรวจ IP → ตรวจลายเซ็น (ถ้าเปิด) → ตรวจกับ faculty_staff → สร้าง/อัปเดต User
 *          → ออก session cookie → redirect เข้าหน้าหลัก
 *
 * env (ทั้งหมดไม่บังคับ ยกเว้น SESSION_SECRET):
 *   SSO_ALLOWED_IP_PREFIXES  เช่น "161.200." หรือ "161.200.,10." — เว้นว่าง = ไม่ตรวจ IP
 *   SSO_CALLBACK_SECRET      ตั้งเมื่อคณะเพิ่ม ts + sig แล้ว — ตั้งแล้วจะบังคับตรวจลายเซ็น
 *   SSO_ALLOW_UNKNOWN_STAFF  "true" = ยอมให้คนที่ไม่มีใน faculty_staff เข้าได้ (ค่าเริ่มต้น: ไม่ยอม)
 */

export const dynamic = "force-dynamic";

const SIGNATURE_MAX_AGE_SECONDS = 120;

class CallbackError extends Error {
  constructor(
    public status: number,
    public reason: string,
    public userMessage: string,
  ) {
    super(reason);
  }
}

function clientIp(request: NextRequest): string | null {
  // web ผูกกับ 127.0.0.1 และรับผ่าน Caddy เท่านั้น จึงเชื่อ X-Forwarded-For ตัวแรกได้
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return request.headers.get("x-real-ip");
}

function checkIp(ip: string | null) {
  const prefixes = (process.env.SSO_ALLOWED_IP_PREFIXES ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (prefixes.length === 0) return;
  if (!ip || !prefixes.some((p) => ip.startsWith(p))) {
    throw new CallbackError(
      403,
      `ip_not_allowed:${ip ?? "unknown"}`,
      "เข้าระบบได้เฉพาะจากเครือข่ายของมหาวิทยาลัย",
    );
  }
}

function checkSignature(staffId: string, email: string, form: FormData) {
  const secret = process.env.SSO_CALLBACK_SECRET;
  if (!secret) return;

  const ts = String(form.get("ts") ?? "");
  const sig = String(form.get("sig") ?? "").toLowerCase();
  const tsNum = Number(ts);
  if (!ts || !sig || !Number.isInteger(tsNum)) {
    throw new CallbackError(
      401,
      "signature_missing",
      "ข้อมูลยืนยันตัวตนไม่ครบ",
    );
  }
  if (Math.abs(Date.now() / 1000 - tsNum) > SIGNATURE_MAX_AGE_SECONDS) {
    throw new CallbackError(
      401,
      "signature_expired",
      "ลิงก์เข้าระบบหมดอายุ กรุณากลับไปกดจากหน้ากลางอีกครั้ง",
    );
  }

  const expected = createHmac("sha256", secret)
    .update(`${staffId}|${email}|${ts}`)
    .digest("hex");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new CallbackError(401, "signature_invalid", "ยืนยันตัวตนไม่สำเร็จ");
  }
}

function escapeHtml(s: string): string {
  return s.replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c]!,
  );
}

function errorPage(status: number, message: string) {
  const html = `<!doctype html>
<html lang="th"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>เข้าระบบไม่สำเร็จ</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#222}
a{color:#c2185b}</style></head>
<body><h1>เข้าระบบไม่สำเร็จ</h1><p>${escapeHtml(message)}</p>
<p><a href="${escapeHtml(ssoLoginUrl())}">กลับไปหน้าเข้าสู่ระบบของคณะ</a></p></body></html>`;
  return new NextResponse(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

async function writeLog(data: {
  staffId?: string | null;
  email?: string | null;
  userId?: string | null;
  success: boolean;
  reason?: string | null;
  ip: string | null;
  userAgent: string | null;
}) {
  try {
    await prisma.ssoLoginLog.create({
      data: {
        ...data,
        reason: data.reason?.slice(0, 500) ?? null,
        userAgent: data.userAgent?.slice(0, 500) ?? null,
      },
    });
  } catch (error) {
    console.error("Failed to write SSO login log:", error);
  }
}

// POST /callback — หน้ากลางส่งผู้ใช้มาที่นี่
export async function POST(request: NextRequest) {
  const ip = clientIp(request);
  const userAgent = request.headers.get("user-agent");
  let staffId: string | null = null;
  let email: string | null = null;

  try {
    checkIp(ip);

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      throw new CallbackError(400, "bad_form", "ข้อมูลที่ส่งมาไม่ถูกต้อง");
    }

    staffId = String(form.get("STAFF_id") ?? "").trim() || null;
    email = String(form.get("STAFF_email") ?? "").trim() || null;
    const fullName = String(form.get("STAFF_fullname") ?? "")
      .replace(/\s+/g, " ")
      .trim();

    if (!staffId || !email) {
      throw new CallbackError(
        400,
        "missing_fields",
        "ไม่พบรหัสบุคลากรหรืออีเมล กรุณาเข้าระบบผ่านหน้ากลางของคณะ",
      );
    }

    // ลายเซ็นคำนวณจากค่าที่หน้ากลางส่งมาตรงๆ (ก่อนแปลงตัวพิมพ์)
    checkSignature(staffId, email, form);

    const staff = await prisma.facultyStaff.findUnique({ where: { staffId } });
    if (!staff && process.env.SSO_ALLOW_UNKNOWN_STAFF !== "true") {
      throw new CallbackError(
        403,
        "staff_not_found",
        "ไม่พบรายชื่อของท่านในฐานข้อมูลบุคลากร กรุณาติดต่อผู้ดูแลระบบ",
      );
    }
    // ข้อมูลจาก sync เชื่อได้มากกว่าค่าที่มากับฟอร์ม — อีเมลต้องตรงกัน
    if (
      staff?.email &&
      staff.email.trim().toLowerCase() !== email.toLowerCase()
    ) {
      throw new CallbackError(
        403,
        "email_mismatch",
        "ข้อมูลอีเมลไม่ตรงกับฐานข้อมูลบุคลากร กรุณาติดต่อผู้ดูแลระบบ",
      );
    }

    const normalizedEmail = email.toLowerCase();
    const name =
      fullName ||
      [staff?.firstName, staff?.lastName].filter(Boolean).join(" ") ||
      normalizedEmail;

    const user = await prisma.user.upsert({
      where: { email: normalizedEmail },
      update: { name },
      create: { email: normalizedEmail, name },
    });

    const token = createSessionToken({
      userId: user.id,
      staffId,
      email: normalizedEmail,
      name,
    });

    await writeLog({
      staffId,
      email: normalizedEmail,
      userId: user.id,
      success: true,
      ip,
      userAgent,
    });

    // 303 = ให้เบราว์เซอร์เปลี่ยนเป็น GET ไปหน้าหลัก (Location แบบ relative ไม่ต้องรู้ hostname)
    const response = new NextResponse(null, {
      status: 303,
      headers: { Location: "/", "Cache-Control": "no-store" },
    });
    response.cookies.set(SESSION_COOKIE, token, sessionCookieOptions);
    return response;
  } catch (error) {
    if (error instanceof CallbackError) {
      await writeLog({
        staffId,
        email,
        success: false,
        reason: error.reason,
        ip,
        userAgent,
      });
      return errorPage(error.status, error.userMessage);
    }

    console.error("SSO callback error:", error);
    await writeLog({
      staffId,
      email,
      success: false,
      reason: `internal:${error instanceof Error ? error.message : String(error)}`,
      ip,
      userAgent,
    });
    return errorPage(500, "ระบบขัดข้อง กรุณาลองใหม่อีกครั้ง");
  }
}

// GET /callback — มีคนเปิด URL นี้ตรงๆ → พาไปหน้า login กลาง
export function GET() {
  return new NextResponse(null, {
    status: 303,
    headers: { Location: ssoLoginUrl() },
  });
}
