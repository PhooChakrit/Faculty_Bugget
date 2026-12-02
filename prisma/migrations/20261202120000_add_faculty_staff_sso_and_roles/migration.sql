-- CreateEnum
CREATE TYPE "FacultySyncStatus" AS ENUM ('RUNNING', 'SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "faculty_staff" (
    "STAFF_id" TEXT NOT NULL,
    "STAFF_fName" TEXT NOT NULL,
    "STAFF_lName" TEXT NOT NULL,
    "STAFF_email" TEXT NOT NULL,
    "UserType" INTEGER NOT NULL,
    "AFF_name" TEXT,
    "syncedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "faculty_staff_pkey" PRIMARY KEY ("STAFF_id")
);

-- CreateTable
CREATE TABLE "FacultySyncLog" (
    "id" TEXT NOT NULL,
    "status" "FacultySyncStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" TEXT NOT NULL,
    "received" INTEGER NOT NULL DEFAULT 0,
    "saved" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "FacultySyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SsoLoginLog" (
    "id" TEXT NOT NULL,
    "staffId" TEXT,
    "email" TEXT,
    "userId" TEXT,
    "success" BOOLEAN NOT NULL,
    "reason" TEXT,
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SsoLoginLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UserRoleAssignment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "assignedByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserRoleAssignment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "faculty_staff_STAFF_email_idx" ON "faculty_staff"("STAFF_email");

-- CreateIndex
CREATE INDEX "FacultySyncLog_startedAt_idx" ON "FacultySyncLog"("startedAt");

-- CreateIndex
CREATE INDEX "SsoLoginLog_createdAt_idx" ON "SsoLoginLog"("createdAt");

-- CreateIndex
CREATE INDEX "SsoLoginLog_staffId_idx" ON "SsoLoginLog"("staffId");

-- CreateIndex
CREATE INDEX "UserRoleAssignment_role_idx" ON "UserRoleAssignment"("role");

-- CreateIndex
CREATE UNIQUE INDEX "UserRoleAssignment_userId_role_key" ON "UserRoleAssignment"("userId", "role");

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "UserRoleAssignment" ADD CONSTRAINT "UserRoleAssignment_assignedByUserId_fkey" FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

