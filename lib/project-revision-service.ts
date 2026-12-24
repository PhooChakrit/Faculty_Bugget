import { z } from "zod";
import prisma from "@/lib/prisma";
import type { Prisma } from "@/app/generated/prisma/client";
import { ActorError, type ResolvedActor } from "@/lib/actor";
import { formatStatusDisplay, statusLabels } from "@/lib/status-constants";
import { statusService } from "@/lib/status-service";
import type { NotificationEvent } from "@/lib/email-templates";
import {
  BUDGET_FIELDS,
  CLOSED_REVISION_STATUSES,
  REVISION_STEPS,
  REVISION_TYPE_LABELS,
  type BudgetField,
  type RevisionAction,
  type RevisionBudget,
  type RevisionStatus,
} from "@/lib/project-revision";

const amount = z.coerce
  .number()
  .min(0)
  .max(9_999_999_999_999)
  .transform((n) => Math.round(n * 100) / 100);

const budgetShape = Object.fromEntries(
  BUDGET_FIELDS.map(({ key }) => [key, amount]),
) as Record<BudgetField, typeof amount>;

const dateOnly = z.iso.date();

/** ข้อมูลที่ผู้เสนอกรอก — ใช้ทั้งตอนสร้างและตอนยื่นใหม่หลังถูกส่งกลับ */
export const revisionContentSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("BUDGET"),
    reason: z.string().trim().min(1).max(5000),
    budget: z.object(budgetShape),
    /** id ของรายการรายรับ → จำนวนเงินใหม่ (รายการที่ไม่ส่งมาคงค่าเดิม) */
    incomeAmounts: z.record(z.string(), amount).default({}),
  }),
  z.object({
    type: z.literal("EXTENSION"),
    reason: z.string().trim().min(1).max(5000),
    proposedEndDate: dateOnly,
  }),
]);

export const resolutionSchema = z
  .object({
    meetingNo: z.string().trim().min(1).max(100),
    meetingDate: dateOnly,
    approvalRoute: z.enum(["BOARD", "DEAN"]),
    deanApprovalFileUrl: z
      .string()
      .trim()
      .regex(/^https?:\/\//i)
      .optional(),
  })
  .refine((r) => r.approvalRoute === "BOARD" || r.deanApprovalFileUrl, {
    message: "ต้องแนบลิงก์เอกสารอนุมัติจากคณบดี",
  });

type RevisionContent = z.infer<typeof revisionContentSchema>;
type Resolution = z.infer<typeof resolutionSchema>;

const EVENT_BY_STATUS: Partial<Record<RevisionStatus, NotificationEvent>> = {
  BR_SUBMITTED: "REVISION_AWAIT_DEPT_HEAD",
  BR_DEPT_APPROVED: "REVISION_AWAIT_RESEARCH",
  BR_RESEARCH_CHECKED: "REVISION_AWAIT_RESEARCH_HEAD",
  BR_WAITING_MEETING: "REVISION_AWAIT_MEETING",
  BR_DRAFT: "REVISION_RETURNED",
  BR_APPLIED: "REVISION_APPROVED",
  BR_REJECTED: "REVISION_REJECTED",
};

/** ล็อกแถวโครงการ กันสองคำขอ/สอง action ทำพร้อมกัน แล้วอ่านค่าล่าสุด */
async function lockProject(tx: Prisma.TransactionClient, projectId: string) {
  await tx.$queryRaw`SELECT 1 FROM "Project" WHERE "id" = ${projectId} FOR UPDATE`;
  const project = await tx.project.findUnique({
    where: { id: projectId },
    include: { incomeItems: { orderBy: { createdAt: "asc" } } },
  });
  if (!project) throw new ActorError(404, "ไม่พบโครงการ");
  if (
    project.currentStatusCode !== "STATUS_6" &&
    project.currentStatusCode !== "STATUS_7"
  ) {
    throw new ActorError(
      400,
      "ทำรายการได้เฉพาะโครงการที่ได้รับอนุมัติและอยู่ระหว่างดำเนินการ",
    );
  }
  return project;
}

type LockedProject = Awaited<ReturnType<typeof lockProject>>;

/** แปลงสิ่งที่ผู้เสนอกรอกเป็นข้อมูลที่บันทึก พร้อมเก็บค่าเดิมไว้เทียบ */
function buildRevisionData(project: LockedProject, content: RevisionContent) {
  const original: RevisionBudget = {
    ...(Object.fromEntries(
      BUDGET_FIELDS.map(({ key }) => [key, project[key]?.toNumber() ?? 0]),
    ) as Record<BudgetField, number>),
    incomeItems: project.incomeItems.map((item) => ({
      id: item.id,
      type: item.type,
      name: item.name,
      categoryName: item.categoryName,
      amount: item.amount.toNumber(),
    })),
  };

  if (content.type === "EXTENSION") {
    const proposedEndDate = new Date(content.proposedEndDate);
    if (proposedEndDate <= project.endDate) {
      throw new ActorError(400, "วันสิ้นสุดใหม่ต้องหลังวันสิ้นสุดเดิม");
    }
    return {
      type: content.type,
      reason: content.reason,
      originalEndDate: project.endDate,
      proposedEndDate,
      originalBudgetSnapshot: {},
      proposedBudget: {},
      closeAfterApproval: false,
    };
  }

  const proposed: RevisionBudget = {
    ...content.budget,
    incomeItems: original.incomeItems.map((item) => ({
      ...item,
      amount: content.incomeAmounts[item.id] ?? item.amount,
    })),
  };
  const changed =
    BUDGET_FIELDS.some(({ key }) => proposed[key] !== original[key]) ||
    proposed.incomeItems.some(
      (item, i) => item.amount !== original.incomeItems[i].amount,
    );
  if (!changed) throw new ActorError(400, "ยังไม่มีการเปลี่ยนแปลงงบประมาณ");

  return {
    type: content.type,
    reason: content.reason,
    originalEndDate: null,
    proposedEndDate: null,
    originalBudgetSnapshot: original,
    proposedBudget: proposed,
    closeAfterApproval: true,
  };
}

async function notify(
  projectId: string,
  type: keyof typeof REVISION_TYPE_LABELS,
  status: RevisionStatus,
  since: Date,
  note?: string,
) {
  const event = EVENT_BY_STATUS[status];
  if (!event) return;
  await statusService.notifyEvent(projectId, event, {
    // สถานะโครงการไม่เปลี่ยนระหว่างพิจารณาคำขอ จึงนับกันส่งซ้ำจากเวลาของขั้นนี้แทน
    dedupeSince: since,
    detail: REVISION_TYPE_LABELS[type],
    note,
  });
}

export async function createRevision(
  projectId: string,
  actor: ResolvedActor,
  content: RevisionContent,
) {
  const since = new Date();
  const revision = await prisma.$transaction(async (tx) => {
    const project = await lockProject(tx, projectId);
    const active = await tx.budgetRevision.findFirst({
      where: { projectId, status: { notIn: [...CLOSED_REVISION_STATUSES] } },
      select: { id: true },
    });
    if (active) {
      throw new ActorError(409, "มีคำขอแก้ไขโครงการที่ยังดำเนินการอยู่แล้ว");
    }

    return tx.budgetRevision.create({
      data: {
        ...buildRevisionData(project, content),
        projectId,
        status: "BR_SUBMITTED",
        createdBy: actor.user.id,
        submittedAt: new Date(),
        actionLogs: {
          create: {
            projectId,
            actionType: "SUBMIT",
            actorUserId: actor.user.id,
            actorRole: actor.role,
            toStatus: "BR_SUBMITTED",
            note: content.reason,
          },
        },
      },
    });
  });
  await notify(projectId, revision.type, "BR_SUBMITTED", since);
  return revision;
}

/** นำค่าที่ผ่านมติแล้วไปใช้กับโครงการ */
async function applyRevision(
  tx: Prisma.TransactionClient,
  project: LockedProject,
  revision: {
    type: string;
    proposedBudget: unknown;
    proposedEndDate: Date | null;
  },
) {
  if (revision.type === "EXTENSION") {
    if (!revision.proposedEndDate) {
      throw new ActorError(400, "คำขอนี้ไม่มีวันสิ้นสุดใหม่");
    }
    await tx.project.update({
      where: { id: project.id },
      data: { endDate: revision.proposedEndDate },
    });
    return;
  }

  const { incomeItems, ...budget } = revision.proposedBudget as RevisionBudget;
  await tx.project.update({ where: { id: project.id }, data: budget });
  for (const item of incomeItems ?? []) {
    const { count } = await tx.incomeItem.updateMany({
      where: { id: item.id, projectId: project.id },
      data: { amount: item.amount },
    });
    // มีคนแก้รายการรายรับของโครงการระหว่างรอมติ → ไม่ใช้ค่าครึ่งๆ กลางๆ
    if (count === 0) {
      throw new ActorError(
        409,
        `รายการรายรับ "${item.name}" ถูกแก้ไขระหว่างพิจารณา กรุณาส่งคำขอกลับให้ผู้เสนอยื่นใหม่`,
      );
    }
  }
}

/** มติคณบดีของโครงการสาย 6 → ย้ายไปสาย 7 (อนุมัติจากมติที่ประชุมคณบดี) */
async function moveToDeanRoute(
  tx: Prisma.TransactionClient,
  project: LockedProject,
  actor: ResolvedActor,
) {
  if (project.currentStatusId) {
    await tx.projectStatusRecord.update({
      where: { id: project.currentStatusId },
      data: { exitedAt: new Date() },
    });
  }
  const record = await tx.projectStatusRecord.create({
    data: {
      projectId: project.id,
      statusCode: "STATUS_7",
      statusLabel: statusLabels.STATUS_7,
      enteredBy: actor.user.id,
      branchChoice: "BUDGET_REVISION_DEAN_APPROVED",
    },
  });
  await tx.project.update({
    where: { id: project.id },
    data: {
      currentStatusCode: "STATUS_7",
      currentStatusId: record.id,
      status1: formatStatusDisplay("STATUS_7"),
      status1Date: new Date(),
    },
  });
  await tx.projectStatusActionLog.create({
    data: {
      projectId: project.id,
      statusRecordId: record.id,
      actionType: "BUDGET_REVISION_CHANGED_PROJECT_TO_STATUS_7",
      actorUserId: actor.user.id,
      actorRole: actor.role,
    },
  });
}

export async function runRevisionAction(
  revisionId: string,
  projectId: string,
  actor: ResolvedActor,
  action: RevisionAction,
  input: { note?: string; content?: RevisionContent; resolution?: Resolution },
) {
  const since = new Date();
  const revision = await prisma.$transaction(async (tx) => {
    const project = await lockProject(tx, projectId);
    const current = await tx.budgetRevision.findUniqueOrThrow({
      where: { id: revisionId },
    });

    const step = REVISION_STEPS[current.status];
    const toStatus = step?.actions[action];
    if (!step || !toStatus) {
      throw new ActorError(400, "คำขอนี้ไม่ได้อยู่ในขั้นที่ทำรายการนี้ได้");
    }
    if (actor.role !== step.role) {
      throw new ActorError(403, `ขั้นนี้ต้องใช้บทบาท "${step.role}"`);
    }

    const now = new Date();
    const data: Prisma.BudgetRevisionUncheckedUpdateInput = {
      status: toStatus,
    };
    if (action === "SUBMIT") {
      if (!input.content) throw new ActorError(400, "ข้อมูลคำขอไม่ครบ");
      Object.assign(data, buildRevisionData(project, input.content), {
        submittedAt: now,
      });
    } else if (action === "RESEARCH_CHECK") {
      Object.assign(data, { reviewedBy: actor.user.id, reviewedAt: now });
    } else if (action === "RECORD_RESOLUTION") {
      const resolution = input.resolution;
      if (!resolution) throw new ActorError(400, "ต้องกรอกข้อมูลมติที่ประชุม");
      Object.assign(data, {
        meetingNo: resolution.meetingNo,
        meetingDate: new Date(resolution.meetingDate),
        meetingNote: input.note,
        approvalRoute: resolution.approvalRoute,
        deanApprovalFileUrl: resolution.deanApprovalFileUrl,
        approvedBy: actor.user.id,
        approvedAt: now,
        appliedBy: actor.user.id,
        appliedAt: now,
      });
      await applyRevision(tx, project, current);
      if (
        resolution.approvalRoute === "DEAN" &&
        project.currentStatusCode === "STATUS_6"
      ) {
        await moveToDeanRoute(tx, project, actor);
      }
    }

    const updated = await tx.budgetRevision.update({
      where: { id: revisionId },
      data,
    });
    await tx.budgetRevisionActionLog.create({
      data: {
        revisionId,
        projectId,
        actionType: action,
        actorUserId: actor.user.id,
        actorRole: actor.role,
        fromStatus: current.status,
        toStatus,
        note: input.note ?? (action === "SUBMIT" ? updated.reason : undefined),
      },
    });
    return updated;
  });
  await notify(projectId, revision.type, revision.status, since, input.note);
  return revision;
}
