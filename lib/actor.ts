import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { ensureMockActor } from "@/lib/ensure-mock-actor";
import {
  actorRoles,
  isActorRole,
  isNonSubmittingRole,
  type ActorRole,
} from "@/lib/mock-actors";
import { canManageProject, isProjectOwner } from "@/lib/project-permissions";
import { getSession, isAuthRequired, type SessionData } from "@/lib/session";

/**
 * ตัวกลางตัดสินว่า "ใครกำลังทำ action นี้ ในบทบาทอะไร"
 *
 * หน้าเว็บยังส่ง actorRole / actorUserId มาเหมือนเดิม แต่ฝั่ง server ตรวจตามโหมด:
 *
 *   AUTH_REQUIRED ไม่ได้ตั้ง (ค่าเริ่มต้น)
 *     → เชื่อค่าจากหน้าเว็บ (แบบ mock actor เดิม)
 *   AUTH_REQUIRED=true + dev session (/dev/login)
 *     → ต้อง login แต่ยังเลือก mock actor ได้อิสระ ไว้ทดสอบ flow หลายบทบาท
 *   AUTH_REQUIRED=true + session จริง (/callback)
 *     → ผู้ใช้ = คนที่ login อยู่เสมอ (ไม่สนใจ actorUserId จากหน้าเว็บ)
 *     → actorRole ต้องเป็นบทบาทที่ผู้ใช้คนนั้นได้รับจริง ไม่อย่างนั้น 403
 */

const DEPARTMENT_HEAD_ROLE: ActorRole = "ภาควิชาวิทยาศาสตร์";

export class ActorError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export type ResolvedActor = {
  user: { id: string; email: string; name: string | null };
  role: ActorRole;
  mode: "legacy" | "dev" | "session";
};

/**
 * บทบาททั้งหมดของผู้ใช้จริง เรียงตามลำดับใน actorRoles
 * ทุกคนมี USER ยกเว้นรองคณบดีฝ่ายวิจัย งานแผน งานคลัง และกายภาพ (ยื่นโครงการไม่ได้)
 */
export async function getUserRoles(userId: string): Promise<ActorRole[]> {
  const [assignments, headCount] = await Promise.all([
    prisma.userRoleAssignment.findMany({
      where: { userId },
      select: { role: true },
    }),
    prisma.departmentHeadAssignment.count({ where: { headUserId: userId } }),
  ]);

  const roles = new Set<ActorRole>(["USER"]);
  for (const { role } of assignments) {
    if (isActorRole(role)) roles.add(role);
  }
  if (headCount > 0) roles.add(DEPARTMENT_HEAD_ROLE);
  if ([...roles].some(isNonSubmittingRole)) roles.delete("USER");

  return actorRoles.filter((r) => roles.has(r));
}

/**
 * ใช้ในทุก route ที่รับ actorRole / actorUserId
 * - คืน user ที่ต้องใช้บันทึก log และ role ที่ตรวจแล้ว
 * - โยน ActorError (401/403/400) ถ้าไม่ผ่าน — ใช้ actorErrorResponse() แปลงเป็น response
 */
export async function resolveActor(
  claimedRole: string | null | undefined,
  claimedUserId: string | null | undefined,
): Promise<ResolvedActor> {
  const role = claimedRole && isActorRole(claimedRole) ? claimedRole : null;
  if (!role) {
    throw new ActorError(400, "actorRole ไม่อยู่ในรายการที่รองรับ");
  }

  let session: SessionData | null = null;
  if (isAuthRequired()) {
    session = await getSession();
    if (!session) {
      throw new ActorError(401, "กรุณาเข้าสู่ระบบ");
    }
  }

  // โหมดเดิม หรือ dev session → ใช้ mock actor ตามที่หน้าเว็บเลือก
  if (!session || session.dev) {
    if (!claimedUserId) {
      throw new ActorError(400, "ต้องระบุ actorUserId");
    }
    const user = await ensureMockActor(claimedUserId);
    if (!user) {
      throw new ActorError(400, "ไม่พบผู้ใช้สำหรับบันทึก action log");
    }
    return { user, role, mode: session ? "dev" : "legacy" };
  }

  // session จริง → ผู้ใช้คือคนที่ login อยู่เท่านั้น
  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, name: true },
  });
  if (!user) {
    throw new ActorError(401, "ไม่พบบัญชีผู้ใช้ กรุณาเข้าสู่ระบบใหม่");
  }

  const roles = await getUserRoles(user.id);
  if (!roles.includes(role)) {
    throw new ActorError(403, `บัญชีนี้ไม่มีสิทธิ์ในบทบาท "${role}"`);
  }

  return { user, role, mode: "session" };
}

export function actorErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof ActorError) {
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error.status },
    );
  }
  return null;
}

/**
 * ผู้ใช้ที่ควรเป็นเจ้าของโครงการใหม่
 * session จริง → คนที่ login อยู่ · โหมดอื่น → ค่าที่หน้าเว็บส่งมา (แบบเดิม)
 */
export async function resolveProjectOwnerId(
  claimedLeaderId: string,
): Promise<string> {
  if (!isAuthRequired()) return claimedLeaderId;
  const session = await getSession();
  if (!session) throw new ActorError(401, "กรุณาเข้าสู่ระบบ");
  if (session.dev) return claimedLeaderId;
  if (!(await getUserRoles(session.userId)).includes("USER")) {
    throw new ActorError(403, "บทบาทของคุณไม่สามารถยื่นเสนอโครงการได้");
  }
  return session.userId;
}

/**
 * การกระทำในบทบาท USER (เจ้าของโครงการ) ต้องเป็นหัวหน้าหรือรองหัวหน้าโครงการนั้น
 * ตรวจเฉพาะ session จริง — โหมดเดิมและ dev session ปล่อยผ่านเหมือนก่อนมี login
 */
export async function assertProjectOwner(
  actor: ResolvedActor,
  projectId: string,
): Promise<void> {
  if (actor.mode !== "session" || actor.role !== "USER") return;
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { leaderId: true, coLeaderId: true },
  });
  if (!project) return; // ให้ route ตอบ 404 ตามปกติ
  if (!isProjectOwner(project, actor.user.id)) {
    throw new ActorError(403, "เฉพาะหัวหน้าโครงการเท่านั้นที่ทำรายการนี้ได้");
  }
}

/**
 * แก้ไข/ลบข้อมูลโครงการ ทำได้เฉพาะเจ้าของโครงการหรืองานวิจัย
 * ใช้กับ route ที่หน้าเว็บไม่ได้ส่ง actorRole มา — ดูจาก session โดยตรง
 * โหมดเดิมและ dev session ปล่อยผ่านเหมือน assertProjectOwner
 */
export async function assertCanManageProject(projectId: string): Promise<void> {
  if (!isAuthRequired()) return;
  const session = await getSession();
  if (!session) throw new ActorError(401, "กรุณาเข้าสู่ระบบ");
  if (session.dev) return;

  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: { leaderId: true, coLeaderId: true },
  });
  if (!project) return; // ให้ route ตอบ 404 ตามปกติ
  const roles = await getUserRoles(session.userId);
  if (!canManageProject(project, session.userId, roles)) {
    throw new ActorError(
      403,
      "เฉพาะหัวหน้าโครงการหรืองานวิจัยเท่านั้นที่แก้ไขหรือลบโครงการนี้ได้",
    );
  }
}

/** true = บังคับ login และคนที่ใช้อยู่ login ผ่าน /callback (ไม่ใช่ dev session) */
export async function isRealSessionActive(): Promise<boolean> {
  if (!isAuthRequired()) return false;
  const session = await getSession();
  return !!session && !session.dev;
}
