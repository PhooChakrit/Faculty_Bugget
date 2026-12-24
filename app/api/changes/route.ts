import { NextRequest, NextResponse } from "next/server";
import { getChangeToken } from "@/lib/change-token";
import { handleApiError } from "@/lib/api-response";

// GET /api/changes?projectId= — มีอะไรเปลี่ยนไหม (ดู lib/change-token.ts)
export async function GET(request: NextRequest) {
  try {
    const projectId = request.nextUrl.searchParams.get("projectId");
    const token = await getChangeToken(projectId || undefined);
    return NextResponse.json(
      { token },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return handleApiError(error);
  }
}
