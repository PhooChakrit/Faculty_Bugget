import { NextResponse } from "next/server";
import type { Prisma } from "@/app/generated/prisma/client";

/** มีคนแก้ข้อมูลเดียวกันไปก่อน — ตอบ 409 พร้อมค่าปัจจุบัน ให้ผู้ใช้เลือกว่าจะใช้ค่าไหน */
export class ConflictError extends Error {
  constructor(
    message: string,
    public current: unknown,
  ) {
    super(message);
  }
}

export function conflictResponse(error: unknown): NextResponse | null {
  if (!(error instanceof ConflictError)) return null;
  return NextResponse.json(
    {
      success: false,
      error: error.message,
      conflict: true,
      current: error.current,
    },
    { status: 409 },
  );
}

/** ล็อกแถวโครงการจนจบ transaction ให้การเทียบค่าเดิมกับการบันทึกไม่มีใครแทรกได้ */
export async function lockProjectRow(
  tx: Prisma.TransactionClient,
  projectId: string,
) {
  await tx.$queryRaw`SELECT 1 FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;
}
