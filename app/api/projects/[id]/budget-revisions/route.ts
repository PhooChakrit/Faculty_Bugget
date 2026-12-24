import { NextRequest } from "next/server";
import { z } from "zod";
import {
  resolveActor,
  actorErrorResponse,
  assertProjectOwner,
} from "@/lib/actor";
import { successResponse, handleApiError } from "@/lib/api-response";
import { actorRoles } from "@/lib/mock-actors";
import {
  createRevision,
  revisionContentSchema,
} from "@/lib/project-revision-service";

const createSchema = z.object({
  actorRole: z.enum(actorRoles),
  actorUserId: z.string().min(1),
  content: revisionContentSchema,
});

type RouteContext = { params: Promise<{ id: string }> };

/** POST — เจ้าของโครงการยื่นคำขอปรับปรุงงบประมาณ หรือขยายระยะเวลา */
export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    const payload = createSchema.parse(await request.json());

    if (payload.actorRole !== "USER") {
      return Response.json(
        { error: "เฉพาะเจ้าของโครงการเท่านั้นที่ยื่นคำขอแก้ไขโครงการได้" },
        { status: 403 },
      );
    }
    const actor = await resolveActor(payload.actorRole, payload.actorUserId);
    await assertProjectOwner(actor, id);

    return successResponse({
      revision: await createRevision(id, actor, payload.content),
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
