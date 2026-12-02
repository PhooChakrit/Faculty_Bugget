import { cookies } from "next/headers";
import {
  SESSION_COOKIE,
  verifySessionToken,
  type SessionData,
} from "@/lib/session-token";

export * from "@/lib/session-token";

/** ใช้ใน Server Component / Route Handler เพื่อดูว่าใคร login อยู่ */
export async function getSession(): Promise<SessionData | null> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}
