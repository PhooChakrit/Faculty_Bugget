/**
 * กำหนดบทบาทให้ผู้ใช้จริงจาก command line — ใช้ตั้งคนงานวิจัยคนแรก
 * (หลังจากนั้นงานวิจัยจัดการบทบาทคนอื่นได้จากหน้า /settings/roles)
 *
 *   npx tsx scripts/assign-role.ts <อีเมล> <บทบาท>
 *   npx tsx scripts/assign-role.ts somchai.j@chula.ac.th งานวิจัย
 *
 * บน production (Docker):
 *   docker compose -f compose.prod.yml run --rm migrate npx tsx scripts/assign-role.ts <อีเมล> <บทบาท>
 *
 * อีเมลต้องมีใน User (เคย login แล้ว) หรือใน faculty_staff (sync แล้ว)
 */
import "dotenv/config";
import prisma from "@/lib/prisma";
import {
  ASSIGNABLE_ROLES,
  assignRoleByEmail,
  RoleAssignmentError,
} from "@/lib/role-assignments";

async function main() {
  const [email, role] = process.argv.slice(2);
  if (!email || !role) {
    console.error(
      `วิธีใช้: npx tsx scripts/assign-role.ts <อีเมล> <บทบาท>\nบทบาท: ${ASSIGNABLE_ROLES.join(", ")}`,
    );
    process.exit(1);
  }
  try {
    const a = await assignRoleByEmail(email, role, null);
    console.log(
      `✓ ${a.user.name ?? a.user.email} <${a.user.email}> → ${a.role}`,
    );
  } catch (error) {
    if (error instanceof RoleAssignmentError) {
      console.error(`✗ ${error.message}`);
      process.exit(1);
    }
    throw error;
  } finally {
    await prisma.$disconnect();
  }
}

main();
