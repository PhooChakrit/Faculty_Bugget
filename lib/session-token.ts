import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * ส่วนของ session ที่ไม่พึ่ง next/headers — ใช้ได้ทั้งใน proxy.ts และ route handler
 *
 * Session แบบ cookie ที่เซ็นด้วย HMAC (ไม่ต้องมีตาราง session ใน DB)
 * ออกให้ตอนผู้ใช้เข้ามาทาง /callback (หน้ากลางของคณะ) หรือ /dev/login (เฉพาะตอนพัฒนา)
 *
 * env:
 *   SESSION_SECRET     (openssl rand -hex 32) — เปลี่ยนค่า = ทุกคนถูก logout
 *   AUTH_REQUIRED      "true" = บังคับ login ทุกหน้า/ทุก API (ค่าเริ่มต้น: ไม่บังคับ ใช้ mock actor แบบเดิม)
 *   DEV_LOGIN_ENABLED  "true" = เปิดหน้า /dev/login (ใช้ไม่ได้บนโดเมน production เสมอ)
 */

export const SESSION_COOKIE = "acad_session";
export const SESSION_MAX_AGE_SECONDS = 8 * 60 * 60; // 8 ชั่วโมง

export type SessionData = {
  userId: string;
  /** รหัสบุคลากร (STAFF_id) — ว่างสำหรับ dev session */
  staffId: string;
  email: string;
  name: string;
  /** true = เข้ามาทาง /dev/login (เลือก mock actor ได้อิสระเหมือนก่อนมี login) */
  dev?: boolean;
  /** unix seconds */
  exp: number;
};

function getSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 32) {
    throw new Error("SESSION_SECRET ต้องตั้งค่าและยาวอย่างน้อย 32 ตัวอักษร");
  }
  return secret;
}

function sign(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url");
}

export function createSessionToken(
  data: Omit<SessionData, "exp">,
  maxAgeSeconds = SESSION_MAX_AGE_SECONDS,
): string {
  const full: SessionData = {
    ...data,
    exp: Math.floor(Date.now() / 1000) + maxAgeSeconds,
  };
  const payload = Buffer.from(JSON.stringify(full)).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(
  token: string | undefined,
): SessionData | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;

  const payload = token.slice(0, dot);
  const given = Buffer.from(token.slice(dot + 1));
  const expected = Buffer.from(sign(payload));
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }

  try {
    const data = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as SessionData;
    if (typeof data.exp !== "number" || data.exp < Date.now() / 1000) {
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export const sessionCookieOptions = {
  httpOnly: true,
  // ต้องเป็น lax: ผู้ใช้มาจากหน้ากลาง (คนละโดเมน) แล้ว redirect เข้าเว็บเรา
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: SESSION_MAX_AGE_SECONDS,
};

/** หน้า login กลางของคณะ — ใช้ตอน logout หรือยังไม่ได้ login */
export function ssoLoginUrl(): string {
  return (
    process.env.SSO_LOGIN_URL ||
    "https://www.activities.sc.chula.ac.th/SciLogin.php"
  );
}

export function isAuthRequired(): boolean {
  return process.env.AUTH_REQUIRED === "true";
}

/** โดเมนจริง — /dev/login เปิดบนโดเมนเหล่านี้ไม่ได้ ถึงจะตั้ง DEV_LOGIN_ENABLED ไว้ก็ตาม */
const PRODUCTION_HOSTS = [
  "www.acadservice.sc.chula.ac.th",
  "acadservice.sc.chula.ac.th",
];

export function isDevLoginEnabled(host: string | null | undefined): boolean {
  if (process.env.DEV_LOGIN_ENABLED !== "true") return false;
  const hostname = (host ?? "").split(":")[0].toLowerCase();
  return !PRODUCTION_HOSTS.includes(hostname);
}

/**
 * ใช้หัวหน้าภาคจำลองแทนภาคที่ยังไม่กำหนดได้ไหม — เฉพาะตอนพัฒนา
 * ระบบจริงต้องกำหนดหัวหน้าภาคที่ /settings/roles เท่านั้น
 */
export function allowMockDepartmentHead(): boolean {
  return !isAuthRequired() || process.env.DEV_LOGIN_ENABLED === "true";
}

/** host ที่ผู้ใช้เรียกจริง (หลัง Caddy) */
export function requestHost(headers: Headers): string | null {
  return headers.get("x-forwarded-host") ?? headers.get("host");
}
