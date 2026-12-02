import prisma from "@/lib/prisma";
import { actorRoles, type ActorRole } from "@/lib/mock-actors";

/**
 * บทบาทที่กำหนดให้ผู้ใช้จริงได้
 * - USER ทุกคนมีอยู่แล้ว
 * - หัวหน้าภาค ("ภาควิชาวิทยาศาสตร์") กำหนดผ่าน DepartmentHeadAssignment แทน
 */
export const ASSIGNABLE_ROLES = actorRoles.filter(
  (r) => r !== "USER" && r !== "ภาควิชาวิทยาศาสตร์",
) as ActorRole[];

export function isAssignableRole(role: string): role is ActorRole {
  return (ASSIGNABLE_ROLES as string[]).includes(role);
}

export class RoleAssignmentError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * หา User จากอีเมล — ถ้ายังไม่เคย login ให้สร้างจากข้อมูลใน faculty_staff
 * (คนนั้นจะได้บทบาทพร้อมใช้ตั้งแต่ login ครั้งแรก)
 */
export async function findOrCreateUserByEmail(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  if (!email) throw new RoleAssignmentError(400, "กรุณาระบุอีเมล");

  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) return existing;

  const staff = await prisma.facultyStaff.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
  });
  if (!staff) {
    throw new RoleAssignmentError(
      404,
      "ไม่พบอีเมลนี้ในฐานข้อมูลบุคลากร (faculty_staff) — ตรวจอีเมล หรือ sync ข้อมูลบุคลากรก่อน",
    );
  }

  const name = [staff.firstName, staff.lastName].filter(Boolean).join(" ");
  return prisma.user.create({ data: { email, name: name || email } });
}

export async function assignRoleByEmail(
  email: string,
  role: string,
  assignedByUserId: string | null,
) {
  if (!isAssignableRole(role)) {
    throw new RoleAssignmentError(
      400,
      `บทบาทต้องเป็นหนึ่งใน: ${ASSIGNABLE_ROLES.join(", ")}`,
    );
  }
  const user = await findOrCreateUserByEmail(email);
  return prisma.userRoleAssignment.upsert({
    where: { userId_role: { userId: user.id, role } },
    create: { userId: user.id, role, assignedByUserId },
    update: {},
    include: { user: { select: { id: true, email: true, name: true } } },
  });
}
