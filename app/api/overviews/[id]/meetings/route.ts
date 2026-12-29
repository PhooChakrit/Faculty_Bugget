import { NextRequest } from "next/server";
import prisma from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import { successResponse, handleApiError } from "@/lib/api-response";
import { deleteMeetingSchema, updateMeetingsSchema } from "../../schema";
import { resolveActor, actorErrorResponse, ActorError } from "@/lib/actor";
import { canRecordMeeting } from "@/lib/meeting-rules";
import {
  ConflictError,
  conflictResponse,
  lockProjectRow,
} from "@/lib/conflict";
import { meetingBase } from "@/lib/meeting-conflict";
import { statusService } from "@/lib/status-service";
import { StatusCode, formatStatusDisplay } from "@/lib/status-constants";

type RouteContext = {
  params: Promise<{
    id: string;
  }>;
};

// PATCH /api/overviews/[id]/meetings - Update project meetings
export async function PATCH(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const body = await request.json();
    const { meetings, deanApprovalLink, base, actorRole, actorUserId } =
      updateMeetingsSchema.parse(body);

    if (actorRole !== "งานวิจัย" || !actorUserId) {
      return Response.json(
        { error: "ข้อมูลมติประชุมแก้ไขได้เฉพาะงานวิจัย" },
        { status: 403 },
      );
    }

    const actorUser = (await resolveActor(actorRole, actorUserId)).user;
    if (!actorUser) {
      return Response.json(
        { error: "ไม่พบผู้ใช้สำหรับบันทึกการแก้ไขมติประชุม" },
        { status: 400 },
      );
    }

    // Verify project exists
    const project = await prisma.project.findUnique({
      where: { id },
      include: { meetings: true },
    });

    if (!project) {
      return Response.json({ error: "Project not found" }, { status: 404 });
    }

    const decisionMeeting = meetings.find((meeting) =>
      ["STATUS_4", "STATUS_5"].includes(meeting.decisionStatusCode ?? ""),
    );

    // Use a transaction to update meetings atomically without deleting history.
    const result = await prisma.$transaction(
      async (tx: Prisma.TransactionClient) => {
        await lockProjectRow(tx, id);
        if (base) {
          const latest = await tx.project.findUniqueOrThrow({
            where: { id },
            select: { docLink: true, meetings: true },
          });
          const current = meetingBase(
            latest.meetings.map((m) => ({
              id: m.id,
              type: m.type,
              updatedAt: m.updatedAt.toISOString(),
            })),
            latest.docLink,
          );
          const signature = (b: {
            meetings: { id: string; updatedAt: string }[];
            docLink: string;
          }) =>
            [
              ...b.meetings.map((m) => `${m.id}@${m.updatedAt}`).sort(),
              b.docLink,
            ].join("|");
          if (signature(current) !== signature(base)) {
            throw new ConflictError(
              "มีคนแก้ข้อมูลมติของโครงการนี้ไปก่อนแล้ว",
              current,
            );
          }
        }

        // ตรวจกับสถานะล่าสุดหลังล็อกแถวแล้ว เฉพาะรายการที่เพิ่มหรือเปลี่ยนจริง
        // (หน้าเว็บส่งมติเดิมกลับมาด้วย จึงต้องยอมให้รายการที่ไม่เปลี่ยนผ่าน)
        const locked = await tx.project.findUniqueOrThrow({
          where: { id },
          select: { currentStatusCode: true, docLink: true, meetings: true },
        });
        const status = locked.currentStatusCode;

        if (
          typeof deanApprovalLink === "string" &&
          deanApprovalLink.trim() !== (locked.docLink ?? "") &&
          !canRecordMeeting("DEAN", status)
        ) {
          throw new ActorError(
            400,
            "บันทึกเอกสารอนุมัติคณบดีในสถานะปัจจุบันไม่ได้",
          );
        }

        for (const m of meetings) {
          const existing = locked.meetings.find((row) => row.id === m.id);
          const decision = m.decisionStatusCode || null;
          const changed =
            !existing ||
            existing.type !== m.type ||
            existing.no !== m.no ||
            existing.date.getTime() !== new Date(m.date).getTime() ||
            (existing.purpose ?? "") !== (m.purpose ?? "") ||
            existing.decisionStatusCode !== decision;
          if (!changed) continue;

          if (
            !canRecordMeeting(m.type, status) ||
            (existing && !canRecordMeeting(existing.type, status))
          ) {
            throw new ActorError(
              400,
              m.type === "BOARD"
                ? "บันทึกมติคณะกรรมการฯ ได้ตั้งแต่สถานะ 3 ถึง 7 เท่านั้น"
                : "บันทึกมติคณบดีได้ตั้งแต่สถานะ 4 ถึง 7 เท่านั้น",
            );
          }
          // ผลมติเป็นตัวเปลี่ยนสถานะ จึงตั้งหรือแก้ได้เฉพาะตอนอยู่สถานะ 3
          if (
            decision !== (existing?.decisionStatusCode ?? null) &&
            (status !== "STATUS_3" || m.type !== "BOARD")
          ) {
            throw new ActorError(
              400,
              "กำหนดผลมติได้เฉพาะมติคณะกรรมการฯ ของโครงการในสถานะ 3",
            );
          }

          const data = {
            type: m.type,
            no: m.no,
            date: new Date(m.date),
            purpose: m.purpose || null,
            decisionStatusCode: decision,
          };

          const updated =
            m.id && !m.id.startsWith("new-")
              ? await tx.meeting.updateMany({
                  where: { id: m.id, projectId: id },
                  data,
                })
              : null;
          // มติใหม่ หรือมติที่คนอื่นลบไปแล้วแต่ผู้ใช้ยืนยันบันทึกทับ
          if (!updated || (updated.count === 0 && base)) {
            await tx.meeting.create({
              data: {
                ...data,
                projectId: id,
              },
            });
          }
        }

        if (typeof deanApprovalLink === "string") {
          await tx.project.update({
            where: { id },
            data: { docLink: deanApprovalLink.trim() || null },
          });
        }

        await tx.projectStatusActionLog.create({
          data: {
            projectId: id,
            statusRecordId: project.currentStatusId,
            actionType: "UPSERT_MEETINGS",
            actorUserId: actorUser.id,
            actorRole,
          },
        });

        return tx.project.findUnique({
          where: { id },
          include: {
            meetings: {
              orderBy: { date: "asc" },
            },
          },
        });
      },
    );

    if (
      decisionMeeting?.decisionStatusCode &&
      project.currentStatusCode === "STATUS_3"
    ) {
      const resultStatus = await statusService.transitionStatus(
        id,
        decisionMeeting.decisionStatusCode as StatusCode,
        actorUser.id,
        `MEETING_DECISION:${decisionMeeting.decisionStatusCode}`,
      );

      if (!resultStatus.success || !resultStatus.statusRecord) {
        return Response.json(
          { error: resultStatus.error ?? "เปลี่ยนสถานะจากมติไม่สำเร็จ" },
          { status: 400 },
        );
      }

      await prisma.$transaction([
        prisma.project.update({
          where: { id },
          data: {
            status1: formatStatusDisplay(decisionMeeting.decisionStatusCode),
            status1Date: new Date(),
          },
        }),
        prisma.projectStatusActionLog.create({
          data: {
            projectId: id,
            statusRecordId: resultStatus.statusRecord.id,
            actionType: "MEETING_DECISION_TRANSITION",
            actorUserId: actorUser.id,
            actorRole,
            note: decisionMeeting.decisionStatusCode,
          },
        }),
      ]);
    }

    // เอกสารอนุมัติคณบดี (docLink) อาจถูกตั้งค่า → เช็คว่าเส้น B พร้อมอนุมัติหรือยัง
    await statusService.notifyOnDataProgress(id);

    return successResponse({
      success: true,
      project: result,
    });
  } catch (error) {
    const conflict = conflictResponse(error);
    if (conflict) return conflict;
    const actorResponse = actorErrorResponse(error);
    if (actorResponse) return actorResponse;
    return handleApiError(error);
  }
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const body = await request.json();
    const parsed = updateMeetingsSchema
      .extend({ meetings: updateMeetingsSchema.shape.meetings.min(1).max(1) })
      .parse(body);

    return PATCH(
      new NextRequest(request.url, {
        method: "PATCH",
        headers: request.headers,
        body: JSON.stringify(parsed),
      }),
      context,
    );
  } catch (error) {
    const actorResponse = actorErrorResponse(error);
    if (actorResponse) return actorResponse;
    return handleApiError(error);
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const { meetingId, actorRole, actorUserId } = deleteMeetingSchema.parse(
      await request.json(),
    );

    if (actorRole !== "งานวิจัย" || !actorUserId) {
      return Response.json(
        { error: "ข้อมูลมติประชุมแก้ไขได้เฉพาะงานวิจัย" },
        { status: 403 },
      );
    }

    const actorUser = (await resolveActor(actorRole, actorUserId)).user;
    if (!actorUser) {
      return Response.json(
        { error: "ไม่พบผู้ใช้สำหรับบันทึกการลบมติประชุม" },
        { status: 400 },
      );
    }

    const meeting = await prisma.meeting.findUnique({
      where: { id: meetingId },
      select: {
        projectId: true,
        decisionStatusCode: true,
        project: { select: { currentStatusCode: true } },
      },
    });

    if (!meeting || meeting.projectId !== id) {
      return Response.json({ error: "Meeting not found" }, { status: 404 });
    }

    // มติที่บันทึกไว้ก่อนถึงขั้นยังลบได้ ล็อกเฉพาะโครงการที่ปิดแล้ว
    if (meeting.project.currentStatusCode === "STATUS_8") {
      return Response.json(
        { error: "โครงการปิดแล้ว ลบมติไม่ได้" },
        { status: 400 },
      );
    }

    if (meeting.decisionStatusCode) {
      return Response.json(
        { error: "ไม่สามารถลบมติที่ใช้เป็นผลการเปลี่ยนสถานะแล้ว" },
        { status: 400 },
      );
    }

    const updatedProject = await prisma.$transaction(async (tx) => {
      await tx.meeting.delete({ where: { id: meetingId } });
      await tx.projectStatusActionLog.create({
        data: {
          projectId: id,
          actionType: "DELETE_MEETING",
          actorUserId: actorUser.id,
          actorRole,
        },
      });
      return tx.project.findUnique({
        where: { id },
        include: { meetings: { orderBy: { date: "asc" } } },
      });
    });

    return successResponse({ success: true, project: updatedProject });
  } catch (error) {
    const actorResponse = actorErrorResponse(error);
    if (actorResponse) return actorResponse;
    return handleApiError(error);
  }
}
