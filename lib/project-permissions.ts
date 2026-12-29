/**
 * กติกาสิทธิ์ระดับโครงการ — ใช้ร่วมกันทั้ง server (lib/actor.ts) และหน้าเว็บ
 *   เจ้าของ = หัวหน้าหรือรองหัวหน้าโครงการ
 *   แก้ไข/ลบได้ = เจ้าของ หรือผู้ที่ได้บทบาทงานวิจัย
 */
export type ProjectOwners = {
  leaderId?: string | null;
  coLeaderId?: string | null;
};

export function isProjectOwner(
  project: ProjectOwners,
  userId: string | null | undefined,
): boolean {
  return (
    !!userId && (project.leaderId === userId || project.coLeaderId === userId)
  );
}

export function canManageProject(
  project: ProjectOwners,
  userId: string | null | undefined,
  roles: readonly string[],
): boolean {
  return isProjectOwner(project, userId) || roles.includes("งานวิจัย");
}

/** ปุ่ม "แก้ไขโครงการ": งานวิจัยเห็นทุกโครงการ เจ้าของเห็นเมื่อถูกส่งกลับแก้ไข */
export function showEditButton(
  role: string,
  statusCode: string | null | undefined,
  owns: boolean,
): boolean {
  return (
    role === "งานวิจัย" || (role === "USER" && statusCode === "RECALL" && owns)
  );
}
