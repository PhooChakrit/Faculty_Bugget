-- คำขอแก้ไขโครงการ: เพิ่มประเภท (ปรับงบ / ขยายเวลา) และขั้นหัวหน้าภาควิชา
CREATE TYPE "ProjectRevisionType" AS ENUM ('BUDGET', 'EXTENSION');

ALTER TYPE "BudgetRevisionStatus" ADD VALUE 'BR_DEPT_APPROVED' AFTER 'BR_SUBMITTED';

ALTER TABLE "BudgetRevision"
  ADD COLUMN "type" "ProjectRevisionType" NOT NULL DEFAULT 'BUDGET',
  ADD COLUMN "originalEndDate" TIMESTAMP(3),
  ADD COLUMN "proposedEndDate" TIMESTAMP(3);

-- เปลี่ยนชื่อบทบาท "หัวหน้าฝ่ายวิจัย" → "รองคณบดีฝ่ายวิจัย" (คนที่มีบทบาทเดิมได้สิทธิ์ต่อเนื่อง)
UPDATE "UserRoleAssignment" SET "role" = 'รองคณบดีฝ่ายวิจัย' WHERE "role" = 'หัวหน้าฝ่ายวิจัย';
UPDATE "ProjectStatusActionLog" SET "actorRole" = 'รองคณบดีฝ่ายวิจัย' WHERE "actorRole" = 'หัวหน้าฝ่ายวิจัย';
UPDATE "BudgetRevisionActionLog" SET "actorRole" = 'รองคณบดีฝ่ายวิจัย' WHERE "actorRole" = 'หัวหน้าฝ่ายวิจัย';
