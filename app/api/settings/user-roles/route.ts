import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { resolveActor, actorErrorResponse } from "@/lib/actor";
import { actorRoles } from "@/lib/mock-actors";
import {
  ASSIGNABLE_ROLES,
  assignRoleByEmail,
  RoleAssignmentError,
} from "@/lib/role-assignments";

/**
 * จัดการบทบาทของผู้ใช้จริง — เฉพาะงานวิจัย (แบบเดียวกับการกำหนดหัวหน้าภาค)
 *   GET    ?actorRole=&actorUserId=          รายการบทบาททั้งหมด
 *   POST   { email, role, actorRole, actorUserId }
 *   DELETE { id, actorRole, actorUserId }
 */

const MANAGER_ROLE = "งานวิจัย";

const actorFields = {
  actorRole: z.enum(actorRoles),
  actorUserId: z.string().optional(),
};
const createSchema = z.object({
  email: z.string().min(3),
  role: z.string().min(1),
  ...actorFields,
});
const deleteSchema = z.object({ id: z.string().min(1), ...actorFields });

async function requireManager(role: string, userId?: string | null) {
  if (role !== MANAGER_ROLE) {
    return NextResponse.json(
      { error: "เฉพาะงานวิจัยเท่านั้นที่จัดการบทบาทผู้ใช้ได้" },
      { status: 403 },
    );
  }
  return resolveActor(role, userId);
}

function handleError(error: unknown) {
  const actorResponse = actorErrorResponse(error);
  if (actorResponse) return actorResponse;
  if (error instanceof RoleAssignmentError) {
    return NextResponse.json(
      { error: error.message },
      { status: error.status },
    );
  }
  if (error instanceof z.ZodError) {
    return NextResponse.json(
      { error: "ข้อมูลไม่ถูกต้อง", details: error.flatten() },
      { status: 400 },
    );
  }
  console.error("User role API error:", error);
  return NextResponse.json({ error: "เกิดข้อผิดพลาด" }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    const sp = request.nextUrl.searchParams;
    const guard = await requireManager(
      sp.get("actorRole") ?? "",
      sp.get("actorUserId"),
    );
    if (guard instanceof NextResponse) return guard;

    const assignments = await prisma.userRoleAssignment.findMany({
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      include: {
        user: { select: { id: true, email: true, name: true } },
        assignedByUser: { select: { name: true, email: true } },
      },
    });
    // คนที่เคยเข้าระบบผ่านหน้ากลางสำเร็จ — ให้เลือกจากรายชื่อแทนการพิมพ์อีเมล
    const logins = await prisma.ssoLoginLog.findMany({
      where: { success: true, userId: { not: null } },
      distinct: ["userId"],
      select: { userId: true },
    });
    const users = await prisma.user.findMany({
      where: { id: { in: logins.map((l) => l.userId!) } },
      select: { id: true, email: true, name: true },
      orderBy: { name: "asc" },
    });

    return NextResponse.json({
      success: true,
      data: { assignableRoles: ASSIGNABLE_ROLES, assignments, users },
    });
  } catch (error) {
    return handleError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = createSchema.parse(await request.json());
    const guard = await requireManager(payload.actorRole, payload.actorUserId);
    if (guard instanceof NextResponse) return guard;

    const assignment = await assignRoleByEmail(
      payload.email,
      payload.role,
      guard.user.id,
    );
    return NextResponse.json({ success: true, data: assignment });
  } catch (error) {
    return handleError(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const payload = deleteSchema.parse(await request.json());
    const guard = await requireManager(payload.actorRole, payload.actorUserId);
    if (guard instanceof NextResponse) return guard;

    // กันงานวิจัยลบบทบาทงานวิจัยของตัวเอง (จะไม่มีใครจัดการต่อได้)
    const target = await prisma.userRoleAssignment.findUnique({
      where: { id: payload.id },
    });
    if (!target) {
      return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
    }
    if (target.userId === guard.user.id && target.role === MANAGER_ROLE) {
      return NextResponse.json(
        { error: "ลบบทบาทงานวิจัยของตัวเองไม่ได้" },
        { status: 400 },
      );
    }

    await prisma.userRoleAssignment.delete({ where: { id: payload.id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    return handleError(error);
  }
}
