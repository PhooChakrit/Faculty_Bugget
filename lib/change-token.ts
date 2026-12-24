import prisma from "@/lib/prisma";

/**
 * "ลายเซ็น" ของข้อมูลโครงการ — ค่าเปลี่ยนเมื่อมีการเพิ่ม/แก้/ลบ
 * หน้าเว็บถามค่านี้ทุกไม่กี่วินาที แล้วโหลดข้อมูลจริงใหม่เฉพาะตอนที่ค่าเปลี่ยน
 *
 * ใช้ xmin (เลข transaction ที่เขียนแถวล่าสุด) แทน updatedAt
 * จึงจับได้แม้แก้ตรงในฐานข้อมูลหรือลบแถว
 *
 * แบบร่าง (DRAFT) นับแค่ว่ามีอยู่ — หน้ากรอกบันทึกอัตโนมัติทุก 1-2 วินาที
 * ถ้านับเนื้อหาด้วย ทุกคนจะต้องโหลดใหม่ตลอดเวลาที่มีคนพิมพ์
 */
async function readAllToken(): Promise<string> {
  const rows = await prisma.$queryRaw<{ token: string }[]>`
    SELECT concat_ws('.',
      (SELECT concat(count(*), ':', sum(hashtext(
          CASE WHEN "currentStatusCode" = 'DRAFT' THEN "id"
               ELSE "id" || xmin::text END))) FROM "Project"),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text))) FROM "Meeting"),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text))) FROM "BudgetRevision"),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text))) FROM "ProjectStatusRecord"),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text))) FROM "ProjectRoleCompletion"),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text))) FROM "DepartmentHeadAssignment")
    ) AS token`;
  return rows[0].token;
}

async function readProjectToken(projectId: string): Promise<string> {
  const rows = await prisma.$queryRaw<{ token: string }[]>`
    SELECT concat_ws('.',
      (SELECT xmin::text FROM "Project" WHERE "id" = ${projectId}),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text)))
         FROM "Meeting" WHERE "projectId" = ${projectId}),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text)))
         FROM "BudgetRevision" WHERE "projectId" = ${projectId}),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text)))
         FROM "ProjectStatusRecord" WHERE "projectId" = ${projectId}),
      (SELECT concat(count(*), ':', sum(hashtext("id" || xmin::text)))
         FROM "ProjectRoleCompletion" WHERE "projectId" = ${projectId})
    ) AS token`;
  return rows[0].token;
}

// คนเปิดเว็บพร้อมกันกี่คน ฐานข้อมูลก็ถูกถามไม่เกิน 1 ครั้งต่อช่วงนี้ (ต่อขอบเขต)
const CACHE_MS = 2000;
const MAX_ENTRIES = 500;
const cache = new Map<string, { at: number; token: Promise<string> }>();

export function getChangeToken(projectId?: string): Promise<string> {
  const key = projectId ?? "";
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_MS) return hit.token;

  if (cache.size >= MAX_ENTRIES) cache.clear();
  const token = projectId ? readProjectToken(projectId) : readAllToken();
  const entry = { at: now, token };
  cache.set(key, entry);
  token.catch(() => {
    if (cache.get(key) === entry) cache.delete(key);
  });
  return token;
}
