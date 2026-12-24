import { NextRequest } from "next/server";
import { z } from "zod";
import prisma from "@/lib/prisma";
import {
  resolveActor,
  actorErrorResponse,
  assertProjectOwner,
} from "@/lib/actor";
import { successResponse, handleApiError } from "@/lib/api-response";
import { actorRoles } from "@/lib/mock-actors";
import { statusService } from "@/lib/status-service";
import { revisionActions } from "@/lib/project-revision";
import {
  resolutionSchema,
  revisionContentSchema,
  runRevisionAction,
} from "@/lib/project-revision-service";

const actionSchema = z.object({
  action: z.enum(revisionActions),
  actorRole: z.enum(actorRoles),
  actorUserId: z.string().min(1),
  note: z.string().trim().max(5000).optional(),
  content: revisionContentSchema.optional(),
  resolution: resolutionSchema.optional(),
});

type RouteContext = { params: Promise<{ revisionId: string }> };

/** POST — พิจารณาคำขอแก้ไขโครงการตามขั้น (ดูลำดับใน lib/project-revision.ts) */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { revisionId } = await context.params;
    const payload = actionSchema.parse(await request.json());

    const actor = await resolveActor(payload.actorRole, payload.actorUserId);
    const revision = await prisma.budgetRevision.findUnique({
      where: { id: revisionId },
      select: { projectId: true },
    });
    if (!revision) {
      return Response.json({ error: "ไม่พบคำขอนี้" }, { status: 404 });
    }

    await assertProjectOwner(actor, revision.projectId);
    if (
      actor.role === "ภาควิชาวิทยาศาสตร์" &&
      !(await statusService.isAssignedDepartmentHead(
        revision.projectId,
        actor.user.id,
      ))
    ) {
      return Response.json(
        { error: "ผู้ใช้นี้ไม่ใช่หัวหน้าภาคที่ถูกกำหนดของภาควิชานี้" },
        { status: 403 },
      );
    }
    if (
      (payload.action === "RETURN_TO_OWNER" || payload.action === "REJECT") &&
      !payload.note
    ) {
      return Response.json({ error: "กรุณาระบุเหตุผล" }, { status: 400 });
    }

    return successResponse({
      revision: await runRevisionAction(
        revisionId,
        revision.projectId,
        actor,
        payload.action,
        payload,
      ),
    });
  } catch (error) {
    const actorResponse = actorErrorResponse(error);
    if (actorResponse) return actorResponse;
    if (error instanceof z.ZodError) {
      return Response.json(
        { error: "กรุณากรอกข้อมูลให้ครบและถูกต้อง", details: error.flatten() },
        { status: 400 },
      );
    }
    return handleApiError(error);
  }
}
