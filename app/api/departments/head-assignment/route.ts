import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import { actorRoles } from "@/lib/mock-actors";
import { resolveActor, actorErrorResponse } from "@/lib/actor";
import {
  findOrCreateUserByEmail,
  RoleAssignmentError,
} from "@/lib/role-assignments";
import { isDepartment } from "@/lib/departments";

// ต้องตรงกับค่าที่ฟอร์มโครงการบันทึกใน Project.department
const departmentSchema = z.string().trim().refine(isDepartment, {
  message: "ไม่มีภาควิชานี้ในระบบ",
});

const upsertAssignmentSchema = z.object({
  department: departmentSchema,
  email: z.string().min(3),
  actorRole: z.enum(actorRoles),
  actorUserId: z.string().min(1),
});

const deleteAssignmentSchema = z.object({
  department: z.string().trim().min(1),
  actorRole: z.enum(actorRoles),
  actorUserId: z.string().min(1),
});

// GET /api/departments/head-assignment?department=<name>
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const department = searchParams.get("department")?.trim();

    if (department) {
      const assignment = await prisma.departmentHeadAssignment.findUnique({
        where: { department },
        include: {
          headUser: { select: { id: true, name: true, email: true } },
          assignedByUser: { select: { id: true, name: true, email: true } },
        },
      });

      return NextResponse.json({ success: true, data: assignment });
    }

    const assignments = await prisma.departmentHeadAssignment.findMany({
      orderBy: { department: "asc" },
      include: {
        headUser: { select: { id: true, name: true, email: true } },
        assignedByUser: { select: { id: true, name: true, email: true } },
      },
    });

    return NextResponse.json({ success: true, data: assignments });
  } catch (error) {
    console.error("Get department head assignment error:", error);
    return NextResponse.json(
      { error: "เกิดข้อผิดพลาดในการดึงข้อมูลการกำหนดหัวหน้าภาค" },
      { status: 500 },
    );
  }
}

// POST /api/departments/head-assignment
// Only งานวิจัย can manage assignment
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const payload = upsertAssignmentSchema.parse(body);

    if (payload.actorRole !== "งานวิจัย") {
      return NextResponse.json(
        { error: "เฉพาะงานวิจัยเท่านั้นที่กำหนดหัวหน้าภาคได้" },
        { status: 403 },
      );
    }

    const actor = await resolveActor(payload.actorRole, payload.actorUserId);
    const headUser = await findOrCreateUserByEmail(payload.email);
    const change = {
      headUserId: headUser.id,
      assignedByUserId: actor.user.id,
    };

    const assignment = await prisma.departmentHeadAssignment.upsert({
      where: { department: payload.department },
      create: { department: payload.department, ...change },
      update: change,
      include: {
        headUser: { select: { id: true, name: true, email: true } },
        assignedByUser: { select: { id: true, name: true, email: true } },
      },
    });

    return NextResponse.json({ success: true, data: assignment });
  } catch (error) {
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

    console.error("Upsert department head assignment error:", error);
    return NextResponse.json(
      { error: "เกิดข้อผิดพลาดในการกำหนดหัวหน้าภาค" },
      { status: 500 },
    );
  }
}

// DELETE /api/departments/head-assignment
// Only งานวิจัย can manage assignment
export async function DELETE(request: NextRequest) {
  try {
    const payload = deleteAssignmentSchema.parse(await request.json());

    if (payload.actorRole !== "งานวิจัย") {
      return NextResponse.json(
        { error: "เฉพาะงานวิจัยเท่านั้นที่กำหนดหัวหน้าภาคได้" },
        { status: 403 },
      );
    }
    await resolveActor(payload.actorRole, payload.actorUserId);

    const { count } = await prisma.departmentHeadAssignment.deleteMany({
      where: { department: payload.department },
    });
    if (count === 0) {
      return NextResponse.json({ error: "ไม่พบรายการ" }, { status: 404 });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    const actorResponse = actorErrorResponse(error);
    if (actorResponse) return actorResponse;
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "ข้อมูลไม่ถูกต้อง", details: error.flatten() },
        { status: 400 },
      );
    }

    console.error("Delete department head assignment error:", error);
    return NextResponse.json(
      { error: "เกิดข้อผิดพลาดในการลบหัวหน้าภาค" },
      { status: 500 },
    );
  }
}
