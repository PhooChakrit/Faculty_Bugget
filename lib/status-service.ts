import nodemailer, { type Transporter } from "nodemailer";
import { after } from "next/server";
import { prisma } from "./prisma";
import { Prisma } from "../app/generated/prisma/client";
import type {
  ClosureRole,
  EmailDeliveryStatus,
  StatusCode,
  NotificationType,
} from "../app/generated/prisma/client";
import { allowedTransitions, statusLabels } from "./status-constants";
import { generateProjectId } from "./generate-project-id";
import { CLOSED_REVISION_STATUSES } from "./project-revision";
import { mockActorByRole } from "./mock-actors";
import { allowMockDepartmentHead, isAuthRequired } from "./session-token";
import {
  eventRecipients,
  renderEventEmail,
  type NotificationEvent,
  type RecipientRole,
} from "./email-templates";

export interface TransitionValidationResult {
  isValid: boolean;
  reason?: string;
  availableTransitions?: Array<{
    toStatus: StatusCode;
    label: string;
    condition?: string;
  }>;
}

export interface NotificationChecklistItem {
  type: NotificationType;
  label: string;
  isRequired: boolean;
  isCompleted: boolean;
  completedAt?: Date;
  completedBy?: { id: string; name: string | null };
}

export interface ClosureProgress {
  researchComplete: boolean;
  physicalComplete: boolean;
  financeComplete: boolean;
  bothComplete: boolean;
}

type RecallReviewDecision = "APPROVE" | "REJECT";

const RECALL_REQUEST_TAG = "RECALL_REQUEST";
const RECALL_APPROVED_PREFIX = "RECALL_APPROVED";
const RECALL_REJECTED_PREFIX = "RECALL_REJECTED";

// ── SMTP transporter (singleton) ───────────────────────────────
// Gmail: SMTP_HOST=smtp.gmail.com, SMTP_PORT=587, SMTP_SECURE=false,
//        SMTP_USER=<your@gmail.com>, SMTP_PASS=<App Password 16 หลัก>
// เปลี่ยนไปใช้ SMTP ของคณะ/มหาลัยภายหลังได้โดยแก้แค่ env ไม่ต้องแตะโค้ด
let mailTransporter: Transporter | null = null;

function getMailTransporter(): Transporter | null {
  const host = process.env.SMTP_HOST;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;

  // ขาดค่าใดค่าหนึ่ง → ถือว่ายังไม่ตั้งค่า (dispatchEmail จะ mark SKIPPED)
  if (!host || !user || !pass) {
    return null;
  }

  if (!mailTransporter) {
    mailTransporter = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === "true", // true = port 465, false = 587 (STARTTLS)
      auth: { user, pass },
      // เปิดการเชื่อมต่อค้างไว้ใช้ซ้ำ — ไม่ต้องต่อ + TLS + login ใหม่ทุกฉบับ (~3 วิ/ฉบับกับ Gmail)
      pool: true,
      maxConnections: 3,
      // ต่อ SMTP ไม่ติด → ล้มภายในไม่กี่วิ (บันทึก FAILED) แทนการค้างรอเป็นนาที
      connectionTimeout: 15_000,
      greetingTimeout: 15_000,
      socketTimeout: 30_000,
    });
  }

  return mailTransporter;
}

/**
 * ส่งอีเมลหลังตอบ response แล้ว — ผู้ใช้ไม่ต้องรอ SMTP ตอนกดปุ่ม
 * นอก request (เช่นสคริปต์) after() ใช้ไม่ได้ → รันเลยแบบไม่รอ
 */
function runAfterResponse(label: string, task: () => Promise<void>): void {
  const run = () =>
    task().catch((error) => {
      console.error(`[email] ${label} failed:`, error);
    });
  try {
    after(run);
  } catch {
    void run();
  }
}

type EventOptions = {
  /** กันส่งซ้ำนับจากเวลานี้ (ค่าเริ่มต้น: เวลาที่เข้าสถานะปัจจุบัน) */
  dedupeSince?: Date;
  /** คนที่เพิ่งกด action — ไม่ต้องแจ้งตัวเอง */
  excludeEmail?: string;
  detail?: string;
  note?: string;
};

/** ผู้ตรวจคนที่ 2 ของงานวิจัย (คั่นหลายคนด้วย ,) — ว่าง = งานวิจัยคนอื่นทุกคน */
function secondReviewerEmails(): string[] {
  return (process.env.RESEARCH_SECOND_REVIEWER_EMAIL ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
}

/** สถานะโครงการเปลี่ยนไปแล้วระหว่างที่กำลังตรวจเงื่อนไข */
class StatusChangedError extends Error {}

/**
 * P2034 = ฐานข้อมูลยกเลิก transaction เพราะชนกับอีก transaction → ลองใหม่
 * รอบใหม่จะอ่านค่าล่าสุดเสมอ จึงรู้เองว่าสถานะถูกเปลี่ยนไปก่อนหรือไม่
 */
async function retryOnWriteConflict<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      const isWriteConflict =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034";
      if (!isWriteConflict || attempt >= 4) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 30));
    }
  }
}

export class StatusTransitionService {
  async getDepartmentHeadAssignment(projectId: string): Promise<{
    department: string;
    headUserId: string;
  } | null> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { department: true },
    });

    if (!project) {
      return null;
    }

    const department = project.department?.trim();
    if (!department || department === "-") {
      return null;
    }

    const assignment = await prisma.departmentHeadAssignment.findUnique({
      where: { department },
      select: { headUserId: true },
    });

    if (!assignment) {
      if (allowMockDepartmentHead()) {
        return {
          department,
          headUserId: mockActorByRole["ภาควิชาวิทยาศาสตร์"].id,
        };
      }

      return null;
    }

    return {
      department,
      headUserId: assignment.headUserId,
    };
  }

  async hasDepartmentHeadAssignment(projectId: string): Promise<boolean> {
    const assignment = await this.getDepartmentHeadAssignment(projectId);
    return Boolean(assignment);
  }

  async isAssignedDepartmentHead(
    projectId: string,
    userId: string,
  ): Promise<boolean> {
    const assignment = await this.getDepartmentHeadAssignment(projectId);
    return assignment?.headUserId === userId;
  }

  async getCurrentStatus(
    projectId: string,
  ): Promise<{ currentStatusCode: StatusCode | null } | null> {
    return prisma.project.findUnique({
      where: { id: projectId },
      select: { currentStatusCode: true },
    }) as Promise<{ currentStatusCode: StatusCode | null } | null>;
  }

  /**
   * Get all available transitions from the current status
   */
  async getAvailableTransitions(
    projectId: string,
  ): Promise<
    Array<{ toStatus: StatusCode; label: string; condition?: string }>
  > {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: { currentStatusCode: true },
    });

    if (!project || !project.currentStatusCode) {
      return [];
    }

    // Get allowed transitions from constants
    const transitions = allowedTransitions.filter(
      (t) => t.fromStatus === (project.currentStatusCode as StatusCode),
    );

    return transitions.map((t) => ({
      toStatus: t.toStatus,
      label: t.label,
      condition: t.condition,
    }));
  }

  /**
   * Check if a specific transition is valid
   */
  async canTransition(
    projectId: string,
    toStatus: StatusCode,
  ): Promise<TransitionValidationResult> {
    // Get project with current status
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        currentStatus: {
          include: {
            notifications: {
              include: {
                completer: {
                  select: { id: true, name: true, email: true },
                },
              },
            },
          },
        },
      },
    });

    if (!project) {
      return {
        isValid: false,
        reason: "โครงการไม่พบในระบบ",
      };
    }

    const currentStatus = project.currentStatusCode;

    if (!currentStatus) {
      return {
        isValid: false,
        reason: "โครงการยังไม่มีสถานะ",
      };
    }

    // Check if transition exists in allowed transitions
    const transition = allowedTransitions.find(
      (t) =>
        t.fromStatus === (currentStatus as StatusCode) &&
        t.toStatus === toStatus,
    );

    if (!transition) {
      // Get available transitions for error message
      const available = await this.getAvailableTransitions(projectId);
      return {
        isValid: false,
        reason: `ไม่สามารถเปลี่ยนจาก ${currentStatus} ไป ${toStatus} ได้`,
        availableTransitions: available,
      };
    }

    if (toStatus === "STATUS_6" || toStatus === "STATUS_7") {
      const hasVendor = Boolean(project.vendorCode?.trim());
      const hasCostCenter = Boolean(
        project.costCenter?.trim() || project.costCenterFileName?.trim(),
      );
      const hasDeanApproval =
        toStatus === "STATUS_6" || Boolean(project.docLink?.trim());

      if (!hasVendor || !hasCostCenter || !hasDeanApproval) {
        return {
          isValid: false,
          reason:
            "ต้องมีรหัสเจ้าหนี้ ไฟล์ศูนย์ต้นทุน และเอกสารอนุมัติคณบดีสำหรับเส้นทางคณบดีก่อนอนุมัติให้ดำเนินโครงการ",
        };
      }
    }

    if (
      (currentStatus === "STATUS_6" || currentStatus === "STATUS_7") &&
      toStatus === "STATUS_8"
    ) {
      // รับได้ทั้งไฟล์รายงานที่อัปโหลด (reportFileName) หรือลิงก์รายงาน (docLink)
      const hasReport = Boolean(
        project.reportFileName?.trim() || project.docLink?.trim(),
      );
      if (!hasReport) {
        return {
          isValid: false,
          reason: "ต้องแนบไฟล์รายงานผลการดำเนินโครงการก่อนปิดโครงการ",
        };
      }
      const activeRevision = await prisma.budgetRevision.findFirst({
        where: {
          projectId,
          status: { notIn: [...CLOSED_REVISION_STATUSES] },
        },
        select: { id: true },
      });
      if (activeRevision) {
        return {
          isValid: false,
          reason:
            "มีคำขอแก้ไขโครงการที่ยังพิจารณาไม่เสร็จ ต้องรอผลหรือยกเลิกคำขอก่อนปิดโครงการ",
        };
      }
      // ไม่ต้องรอการยืนยันจาก 3 ฝ่ายแล้ว — เจ้าของอัปโหลดรายงานเสร็จปิดได้เลย
    }

    if (toStatus === "STATUS_13") {
      return {
        isValid: false,
        reason: "STATUS_13 ถูกยกเลิกสำหรับ workflow ใหม่ กรุณาใช้ STATUS_8",
      };
    }

    // STATUS_1 → RECALL (ส่งกลับแก้ไข): ฝ่ายวิจัยส่งกลับได้เลย ไม่ต้องผ่านการอนุมัติ

    return {
      isValid: true,
    };
  }

  /**
   * Execute a status transition
   */
  async transitionStatus(
    projectId: string,
    toStatus: StatusCode,
    userId: string,
    branchChoice?: string,
  ): Promise<{
    success: boolean;
    error?: string;
    statusRecord?: { id: string; statusCode: StatusCode };
  }> {
    // สถานะที่ใช้ตรวจเงื่อนไข — ถ้าเปลี่ยนไปก่อนบันทึก แปลว่ามีคนกดตัดหน้า
    const before = await prisma.project.findUnique({
      where: { id: projectId },
      select: { currentStatusId: true },
    });

    // Validate transition
    const validation = await this.canTransition(projectId, toStatus);
    if (!validation.isValid) {
      return {
        success: false,
        error: validation.reason,
      };
    }

    // Execute transition in a transaction
    try {
      const result = await retryOnWriteConflict(() =>
        prisma.$transaction(
          async (tx) => {
            // 1. Close current status record (set exitedAt)
            const project = await tx.project.findUnique({
              where: { id: projectId },
              select: {
                currentStatusId: true,
                currentStatusCode: true,
                projectCode: true,
                submittedAt: true,
              },
            });

            if (project?.currentStatusId !== before?.currentStatusId) {
              throw new StatusChangedError();
            }

            const shouldGenerateProjectCode =
              (toStatus === "STATUS_6" || toStatus === "STATUS_7") &&
              !project?.projectCode;
            const generatedProjectCode = shouldGenerateProjectCode
              ? await generateProjectId(tx)
              : null;

            if (project?.currentStatusId) {
              await tx.projectStatusRecord.update({
                where: { id: project.currentStatusId },
                data: { exitedAt: new Date() },
              });
            }

            // 2. Create new status record
            const newStatusRecord = await tx.projectStatusRecord.create({
              data: {
                projectId,
                statusCode: toStatus,
                statusLabel: statusLabels[toStatus], // Get label from constants
                enteredAt: new Date(),
                enteredBy: userId,
                branchChoice,
              },
            });

            // 3. Update project's current status
            await tx.project.update({
              where: { id: projectId },
              data: {
                currentStatusCode: toStatus,
                currentStatusId: newStatusRecord.id,
                ...(generatedProjectCode && {
                  projectCode: generatedProjectCode,
                }),
                draftState: toStatus === "DRAFT" ? "DRAFT" : "SUBMITTED",
                submittedAt:
                  toStatus === "DRAFT"
                    ? null
                    : (project?.submittedAt ?? new Date()),
              },
            });

            return newStatusRecord;
          },
          {
            isolationLevel: "Serializable",
          },
        ),
      );

      await this.notifyOnStatusEntered(projectId, toStatus);

      return {
        success: true,
        statusRecord: {
          id: result.id,
          statusCode: result.statusCode,
        },
      };
    } catch (error) {
      if (error instanceof StatusChangedError) {
        return {
          success: false,
          error:
            "มีคนเปลี่ยนสถานะโครงการนี้ไปก่อนแล้ว กรุณาตรวจสอบสถานะล่าสุดแล้วลองใหม่",
        };
      }
      console.error("Status transition error:", error);
      return {
        success: false,
        error: "เกิดข้อผิดพลาดในการเปลี่ยนสถานะ",
      };
    }
  }

  /**
   * Create notification tasks when entering STATUS_10
   * Deprecated for new workflow; retained only for compatibility.
   */
  private async createNotifications(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx: any,
    statusRecordId: string,
  ): Promise<void> {
    const notifications: Array<{
      statusId: string;
      notificationType: NotificationType;
      isRequired: boolean;
      isCompleted: boolean;
    }> = [
      {
        statusId: statusRecordId,
        notificationType: "FINANCE",
        isRequired: false,
        isCompleted: false,
      },
      {
        statusId: statusRecordId,
        notificationType: "PLANNING",
        isRequired: false,
        isCompleted: false,
      },
      {
        statusId: statusRecordId,
        notificationType: "PHYSICAL",
        isRequired: false,
        isCompleted: false,
      },
    ];

    await tx.notificationStatus.createMany({
      data: notifications,
    });
  }

  private async ensureRoleCompletionRows(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    tx: any,
    projectId: string,
  ): Promise<void> {
    await tx.projectRoleCompletion.upsert({
      where: {
        projectId_role: {
          projectId,
          role: "RESEARCH",
        },
      },
      update: {
        isComplete: false,
        completedAt: null,
        completedBy: null,
        notes: null,
      },
      create: {
        projectId,
        role: "RESEARCH",
      },
    });

    await tx.projectRoleCompletion.upsert({
      where: {
        projectId_role: {
          projectId,
          role: "PHYSICAL",
        },
      },
      update: {
        isComplete: false,
        completedAt: null,
        completedBy: null,
        notes: null,
      },
      create: {
        projectId,
        role: "PHYSICAL",
      },
    });

    await tx.projectRoleCompletion.upsert({
      where: {
        projectId_role: {
          projectId,
          role: "FINANCE",
        },
      },
      update: {
        isComplete: false,
        completedAt: null,
        completedBy: null,
        notes: null,
      },
      create: {
        projectId,
        role: "FINANCE",
      },
    });
  }

  async getClosureProgress(projectId: string): Promise<ClosureProgress> {
    const rows = await prisma.projectRoleCompletion.findMany({
      where: { projectId },
      select: {
        role: true,
        isComplete: true,
      },
    });

    const researchComplete =
      rows.find((row) => row.role === "RESEARCH")?.isComplete ?? false;
    const physicalComplete =
      rows.find((row) => row.role === "PHYSICAL")?.isComplete ?? false;
    const financeComplete =
      rows.find((row) => row.role === "FINANCE")?.isComplete ?? false;

    return {
      researchComplete,
      physicalComplete,
      financeComplete,
      bothComplete: researchComplete && physicalComplete && financeComplete,
    };
  }

  async setRoleCompletion(
    projectId: string,
    role: ClosureRole,
    isComplete: boolean,
    userId: string,
    notes?: string,
  ): Promise<{ success: boolean; error?: string; progress?: ClosureProgress }> {
    try {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: { currentStatusCode: true, reportFileName: true },
      });

      if (!project) {
        return { success: false, error: "โครงการไม่พบในระบบ" };
      }

      if (
        project.currentStatusCode !== "STATUS_6" &&
        project.currentStatusCode !== "STATUS_7"
      ) {
        return {
          success: false,
          error: "โครงการต้องอยู่ในสถานะ 6 หรือ 7 (ดำเนินโครงการได้)",
        };
      }

      if (isComplete && !project.reportFileName) {
        return {
          success: false,
          error:
            "ยืนยันข้อมูลได้หลังจากเจ้าของโครงการอัปโหลดไฟล์รายงานผลการดำเนินโครงการแล้วเท่านั้น",
        };
      }

      await prisma.projectRoleCompletion.upsert({
        where: {
          projectId_role: {
            projectId,
            role,
          },
        },
        create: {
          projectId,
          role,
          isComplete,
          completedAt: isComplete ? new Date() : null,
          completedBy: isComplete ? userId : null,
          notes,
        },
        update: {
          isComplete,
          completedAt: isComplete ? new Date() : null,
          completedBy: isComplete ? userId : null,
          notes,
        },
      });

      const progress = await this.getClosureProgress(projectId);

      return {
        success: true,
        progress,
      };
    } catch (error) {
      console.error("Set role completion error:", error);
      return {
        success: false,
        error: "เกิดข้อผิดพลาดในการบันทึกสถานะความครบถ้วน",
      };
    }
  }

  // ────────────────────────────────────────────────────────────
  // Email notification (next-actor model)
  // แจ้ง role ที่ต้องลงมือทำขั้นถัดไป — ไม่ใช่แจ้งเจ้าของโครงการทุกสถานะ
  // ปัจจุบันใช้อีเมลของ mock actor ต่อ role (dev) ยกเว้นหัวหน้าภาคที่ดึงจาก
  // DepartmentHeadAssignment ของโครงการนั้นจริง
  // ────────────────────────────────────────────────────────────

  /** แจ้งเตือนเมื่อโครงการ "เข้า" สถานะใหม่ (เรียกหลัง transition) — ส่งเบื้องหลัง */
  async notifyOnStatusEntered(
    projectId: string,
    toStatus: StatusCode,
  ): Promise<void> {
    runAfterResponse(`status ${toStatus} of ${projectId}`, () =>
      this.sendStatusEnteredEmails(projectId, toStatus),
    );
  }

  /** แจ้งเตือนเหตุการณ์ที่ไม่ได้เกิดจากการเปลี่ยนสถานะโครงการ — ส่งเบื้องหลัง */
  async notifyEvent(
    projectId: string,
    event: NotificationEvent,
    options: EventOptions = {},
  ): Promise<void> {
    runAfterResponse(`${event} of ${projectId}`, () =>
      this.sendEvent(projectId, event, options),
    );
  }

  private async sendStatusEnteredEmails(
    projectId: string,
    toStatus: StatusCode,
  ): Promise<void> {
    switch (toStatus) {
      case "STATUS_0":
        await this.sendEvent(projectId, "AWAIT_DEPT_HEAD");
        break;
      case "STATUS_1":
        await this.sendEvent(projectId, "AWAIT_RESEARCH_REVIEW");
        break;
      case "STATUS_2":
        await this.sendEvent(projectId, "AWAIT_RESEARCH_HEAD");
        break;
      case "STATUS_4":
        await this.sendEvent(projectId, "REQUEST_VENDOR_COSTCENTER");
        break;
      case "STATUS_5":
        await this.sendEvent(projectId, "REQUEST_VENDOR_COSTCENTER");
        await this.sendEvent(projectId, "REQUEST_DEAN_DOC");
        break;
      case "STATUS_6":
      case "STATUS_7":
        // เปิดโครงการ → แจ้งเจ้าของให้อัปโหลดรายงาน + แจ้ง 4 ฝ่าย (งานกายภาพเข้ามากรอกค่าใช้จ่าย)
        await this.sendEvent(projectId, "AWAIT_REPORT_UPLOAD");
        await this.sendEvent(projectId, "PROJECT_OPENED");
        break;
      case "STATUS_8":
        // ปิดโครงการ → แจ้ง 4 ฝ่าย
        await this.sendEvent(projectId, "PROJECT_CLOSED");
        break;
      // STATUS_3 / DRAFT / RECALL → ไม่มีอีเมลตอน enter
      default:
        break;
    }
  }

  /**
   * แจ้งเตือนเมื่อ "ข้อมูลประกอบ" ถูกอัปเดต (เรียกจาก field / meetings route)
   * - STATUS_4: ครบ vendor + costCenter → พร้อมอนุมัติ → แจ้งงานวิจัย
   * - STATUS_5: ครบ vendor + costCenter + เอกสารคณบดี(docLink) → แจ้งงานวิจัย
   */
  async notifyOnDataProgress(projectId: string): Promise<void> {
    runAfterResponse(`data progress of ${projectId}`, () =>
      this.sendDataProgressEmails(projectId),
    );
  }

  private async sendDataProgressEmails(projectId: string): Promise<void> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        currentStatusCode: true,
        vendorCode: true,
        costCenter: true,
        costCenterFileName: true,
        docLink: true,
      },
    });
    if (!project) return;

    const hasVendor = Boolean(project.vendorCode?.trim());
    const hasCostCenter = Boolean(
      project.costCenter?.trim() || project.costCenterFileName?.trim(),
    );
    const hasDocLink = Boolean(project.docLink?.trim());

    switch (project.currentStatusCode) {
      case "STATUS_4":
        if (hasVendor && hasCostCenter) {
          await this.sendEvent(projectId, "READY_TO_RELEASE");
        }
        break;
      case "STATUS_5":
        if (hasVendor && hasCostCenter && hasDocLink) {
          await this.sendEvent(projectId, "READY_TO_RELEASE");
        }
        break;
      default:
        break;
    }
  }

  /** label ภาษาไทยของแต่ละ role ผู้รับ (ใช้ในหัวอีเมลและ fallback) */
  private static readonly RECIPIENT_LABELS: Record<RecipientRole, string> = {
    PROJECT_OWNER: "เจ้าของโครงการ",
    DEPT_HEAD: "หัวหน้าภาควิชา",
    RESEARCH: "เจ้าหน้าที่งานวิจัย",
    RESEARCH_SECOND_REVIEWER: "ผู้ตรวจสอบของฝ่ายวิจัย",
    RESEARCH_HEAD: "รองคณบดีฝ่ายวิจัย",
    PLANNING: "งานแผน",
    FINANCE: "งานคลัง",
    PHYSICAL: "งานกายภาพ",
  };

  /** map role ผู้รับ → บทบาทในระบบ (ตาราง UserRoleAssignment / mock actor) */
  private static readonly ACTOR_ROLE: Partial<
    Record<RecipientRole, keyof typeof mockActorByRole>
  > = {
    DEPT_HEAD: "ภาควิชาวิทยาศาสตร์",
    RESEARCH: "งานวิจัย",
    RESEARCH_SECOND_REVIEWER: "งานวิจัย",
    RESEARCH_HEAD: "รองคณบดีฝ่ายวิจัย",
    PLANNING: "งานแผน",
    FINANCE: "งานคลัง",
    PHYSICAL: "กายภาพ",
  };

  /**
   * อีเมลผู้รับของ role หนึ่ง (อาจหลายคน):
   * - PROJECT_OWNER → หัวหน้าโครงการ
   * - DEPT_HEAD     → หัวหน้าภาคที่กำหนดให้โครงการนั้น
   * - ฝ่ายอื่นๆ      → ทุกคนที่ได้รับบทบาทนั้นในหน้าจัดการสิทธิ์ (/settings/roles)
   * ยังไม่มีใครได้บทบาท → ไม่ส่ง (ยกเว้นโหมดเดิมที่ยังไม่บังคับ login จะใช้อีเมล mock แบบเดิม)
   */
  private async resolveRecipients(
    projectId: string,
    project: {
      leader: { email: string | null; name: string | null } | null;
    },
    role: RecipientRole,
    excludeEmail?: string,
  ): Promise<{ email: string; label: string }[]> {
    const label = StatusTransitionService.RECIPIENT_LABELS[role];
    const emails = new Set<string>();

    if (role === "PROJECT_OWNER") {
      if (project.leader?.email) emails.add(project.leader.email);
    } else if (role === "DEPT_HEAD") {
      const assignment = await this.getDepartmentHeadAssignment(projectId);
      if (assignment?.headUserId) {
        const head = await prisma.user.findUnique({
          where: { id: assignment.headUserId },
          select: { email: true },
        });
        if (head?.email) emails.add(head.email);
      }
    } else if (
      role === "RESEARCH_SECOND_REVIEWER" &&
      secondReviewerEmails().some((email) => email !== excludeEmail)
    ) {
      for (const email of secondReviewerEmails()) emails.add(email);
    } else {
      const actorRole = StatusTransitionService.ACTOR_ROLE[role];
      if (actorRole) {
        const holders = await prisma.userRoleAssignment.findMany({
          where: { role: actorRole },
          select: { user: { select: { email: true } } },
        });
        for (const h of holders) if (h.user.email) emails.add(h.user.email);
      }
    }

    if (excludeEmail) emails.delete(excludeEmail);

    // โหมดเดิม (ยังไม่บังคับ login) — ใช้อีเมล mock แบบก่อนมีระบบบทบาท
    if (emails.size === 0 && !isAuthRequired()) {
      const mockKey = StatusTransitionService.ACTOR_ROLE[role];
      if (mockKey) emails.add(mockActorByRole[mockKey].email);
    }

    return [...emails].map((email) => ({ email, label }));
  }

  /** ส่งอีเมลของเหตุการณ์หนึ่งไปยังผู้รับทุก role พร้อม log + กันส่งซ้ำ */
  private async sendEvent(
    projectId: string,
    event: NotificationEvent,
    options: EventOptions = {},
  ): Promise<void> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        id: true,
        projectCode: true,
        projectNameThai: true,
        leader: { select: { email: true, name: true } },
        currentStatus: { select: { enteredAt: true } },
      },
    });
    if (!project) return;

    const projectRef = project.projectCode ?? project.id;
    const baseUrl = process.env.APP_BASE_URL?.replace(/\/+$/, "");
    const projectUrl = baseUrl ? `${baseUrl}/projects/${project.id}` : null;
    // กันส่งซ้ำเฉพาะภายในช่วงสถานะปัจจุบัน (re-entry สถานะเดิมจะส่งใหม่ได้)
    const dedupeSince =
      options.dedupeSince ?? project.currentStatus?.enteredAt ?? new Date(0);

    // รวมผู้รับทุก role ก่อน — คนที่มีหลายบทบาทได้ฉบับเดียว (ส่งพร้อมกันจะได้ไม่ซ้ำ)
    const recipients = new Map<
      string,
      { email: string; label: string; role: RecipientRole }
    >();
    for (const role of eventRecipients(event)) {
      for (const r of await this.resolveRecipients(
        projectId,
        project,
        role,
        options.excludeEmail,
      )) {
        if (!recipients.has(r.email)) recipients.set(r.email, { ...r, role });
      }
    }

    // ส่งพร้อมกัน (pool จำกัดไว้ที่ 3 การเชื่อมต่อ)
    await Promise.all(
      [...recipients.values()].map(async (recipient) => {
        const rendered = renderEventEmail(event, {
          projectRef,
          projectName: project.projectNameThai,
          recipientLabel: recipient.label,
          projectUrl,
          detail: options.detail,
          note: options.note,
        });

        const exists = await prisma.approvalEmailLog.findFirst({
          where: {
            projectId,
            recipient: recipient.email,
            subject: rendered.subject,
            status: { in: ["SENT", "PENDING"] as EmailDeliveryStatus[] },
            createdAt: { gte: dedupeSince },
          },
        });
        if (exists) return;

        const log = await prisma.approvalEmailLog.create({
          data: {
            projectId,
            recipient: recipient.email,
            recipientRole: recipient.role,
            subject: rendered.subject,
            status: "PENDING",
          },
        });

        await this.dispatchEmail(
          log.id,
          recipient.email,
          rendered.subject,
          rendered.html,
        );
      }),
    );
  }

  private async dispatchEmail(
    logId: string,
    to: string,
    subject: string,
    html: string,
  ): Promise<void> {
    const transporter = getMailTransporter();
    const fromAddress = process.env.APPROVAL_EMAIL_FROM;

    // ยังไม่ตั้งค่า SMTP → ไม่ส่งจริง แต่บันทึกไว้ว่า SKIPPED
    if (!transporter || !fromAddress) {
      await prisma.approvalEmailLog.update({
        where: { id: logId },
        data: {
          status: "SKIPPED",
          errorMessage:
            "Missing SMTP configuration (SMTP_HOST / SMTP_USER / SMTP_PASS / APPROVAL_EMAIL_FROM)",
        },
      });
      return;
    }

    try {
      await transporter.sendMail({
        from: fromAddress,
        to,
        subject,
        html,
      });

      await prisma.approvalEmailLog.update({
        where: { id: logId },
        data: {
          status: "SENT",
          sentAt: new Date(),
          errorMessage: null,
        },
      });
    } catch (error) {
      await prisma.approvalEmailLog.update({
        where: { id: logId },
        data: {
          status: "FAILED",
          errorMessage:
            error instanceof Error
              ? error.message.slice(0, 500)
              : "Unknown error",
        },
      });
    }
  }

  /**
   * Check if all required notifications are complete
   */
  async areAllRequiredNotificationsComplete(
    projectId: string,
  ): Promise<boolean> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        currentStatus: {
          include: {
            notifications: true,
          },
        },
      },
    });

    if (!project?.currentStatus?.notifications) {
      return false;
    }

    const requiredNotifications = project.currentStatus.notifications.filter(
      (n) => n.isRequired,
    );

    return (
      requiredNotifications.length > 0 &&
      requiredNotifications.every((n) => n.isCompleted)
    );
  }

  /**
   * Get notification checklist for STATUS_10
   */
  async getNotificationChecklist(
    projectId: string,
  ): Promise<NotificationChecklistItem[]> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      include: {
        currentStatus: {
          include: {
            notifications: {
              include: {
                completer: {
                  select: { id: true, name: true, email: true },
                },
              },
            },
          },
        },
      },
    });

    if (!project?.currentStatus?.notifications) {
      return [];
    }

    const notificationLabels: Record<NotificationType, string> = {
      DEPT_HEAD: "10.1 แจ้งหัวหน้าภาควิชา",
      FINANCE: "10.2 แจ้งการเงิน",
      PLANNING: "10.3 แจ้งแผน",
      PHYSICAL: "10.4 แจ้งพัสดุ",
    };

    return project.currentStatus.notifications.map((n) => ({
      type: n.notificationType,
      label: notificationLabels[n.notificationType],
      isRequired: n.isRequired,
      isCompleted: n.isCompleted,
      completedAt: n.completedAt ?? undefined,
      completedBy: n.completer
        ? { id: n.completer.id, name: n.completer.name }
        : undefined,
    }));
  }

  /**
   * Mark a notification as complete
   */
  async completeNotification(
    projectId: string,
    notificationType: NotificationType,
    userId: string,
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const project = await prisma.project.findUnique({
        where: { id: projectId },
        select: {
          currentStatusCode: true,
          currentStatus: {
            include: {
              notifications: true,
            },
          },
        },
      });

      if (!project || project.currentStatusCode !== "STATUS_10") {
        return {
          success: false,
          error: "โครงการไม่อยู่ในขั้นตอนการแจ้งหน่วยงาน (STATUS_10)",
        };
      }

      const notification = project.currentStatus?.notifications.find(
        (n) => n.notificationType === notificationType,
      );

      if (!notification) {
        return {
          success: false,
          error: "ไม่พบรายการแจ้งนี้",
        };
      }

      if (notification.isCompleted) {
        return {
          success: false,
          error: "รายการนี้ได้รับการแจ้งเรียบร้อยแล้ว",
        };
      }

      await prisma.notificationStatus.update({
        where: { id: notification.id },
        data: {
          isCompleted: true,
          completedAt: new Date(),
          completedBy: userId,
        },
      });

      return { success: true };
    } catch (error) {
      console.error("Complete notification error:", error);
      return {
        success: false,
        error: "เกิดข้อผิดพลาดในการบันทึก",
      };
    }
  }

  /**
   * Request document recall (does not transition yet)
   */
  async recallDocument(
    projectId: string,
    userId: string,
    reason?: string,
  ): Promise<{ success: boolean; error?: string; requestId?: string }> {
    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        currentStatusCode: true,
        currentStatusId: true,
        currentStatus: {
          include: {
            notifications: true,
          },
        },
      },
    });

    // Can only recall from STATUS_1
    if (project?.currentStatusCode !== "STATUS_1") {
      return {
        success: false,
        error: "สามารถเรียกคืนเอกสารได้เฉพาะในขั้นตอน STATUS_1 เท่านั้น",
      };
    }

    if (!project.currentStatusId) {
      return {
        success: false,
        error: "ไม่พบสถานะปัจจุบันของโครงการ",
      };
    }

    const existingDeptNotification = project.currentStatus?.notifications.find(
      (n) => n.notificationType === "DEPT_HEAD",
    );

    if (
      existingDeptNotification &&
      existingDeptNotification.recipient !== RECALL_REQUEST_TAG
    ) {
      return {
        success: false,
        error: "ไม่สามารถสร้างคำขอเรียกคืนในสถานะนี้ได้",
      };
    }

    if (
      existingDeptNotification?.recipient === RECALL_REQUEST_TAG &&
      !existingDeptNotification.isCompleted
    ) {
      return {
        success: false,
        error: "มีคำขอเรียกคืนที่รอการรับรองอยู่แล้ว",
      };
    }

    const note = reason ? `PENDING: ${reason}` : "PENDING";

    const request = existingDeptNotification
      ? await prisma.notificationStatus.update({
          where: { id: existingDeptNotification.id },
          data: {
            isRequired: true,
            isCompleted: false,
            completedAt: null,
            completedBy: null,
            recipient: RECALL_REQUEST_TAG,
            notes: note,
          },
        })
      : await prisma.notificationStatus.create({
          data: {
            statusId: project.currentStatusId,
            notificationType: "DEPT_HEAD",
            isRequired: true,
            isCompleted: false,
            recipient: RECALL_REQUEST_TAG,
            notes: note,
          },
        });

    return { success: true, requestId: request.id };
  }

  async reviewRecallRequest(
    projectId: string,
    reviewerId: string,
    actorRole: string,
    decision: RecallReviewDecision,
    note?: string,
  ): Promise<{
    success: boolean;
    error?: string;
    transitioned?: boolean;
    statusCode?: number;
  }> {
    if (actorRole !== "ภาควิชาวิทยาศาสตร์") {
      return {
        success: false,
        error:
          "เฉพาะหัวหน้าภาค (ภาควิชาวิทยาศาสตร์) เท่านั้นที่รับรองคำขอเรียกคืนได้",
        statusCode: 403,
      };
    }

    const assignment = await this.getDepartmentHeadAssignment(projectId);
    if (!assignment) {
      return {
        success: false,
        error: "ไม่พบการกำหนดหัวหน้าภาคของภาควิชานี้ กรุณาให้งานวิจัยกำหนดก่อน",
        statusCode: 400,
      };
    }

    if (assignment.headUserId !== reviewerId) {
      return {
        success: false,
        error: "ผู้ใช้นี้ไม่ใช่หัวหน้าภาคที่ถูกกำหนดของภาควิชานี้",
        statusCode: 403,
      };
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        currentStatusCode: true,
        currentStatus: {
          include: {
            notifications: true,
          },
        },
      },
    });

    if (!project || project.currentStatusCode !== "STATUS_1") {
      return {
        success: false,
        error: "โครงการต้องอยู่ใน STATUS_1 เพื่อพิจารณาคำขอเรียกคืน",
        statusCode: 400,
      };
    }

    const request = project.currentStatus?.notifications.find(
      (n) =>
        n.notificationType === "DEPT_HEAD" &&
        n.recipient === RECALL_REQUEST_TAG,
    );

    if (!request) {
      return {
        success: false,
        error: "ไม่พบคำขอเรียกคืนที่รอการรับรอง",
        statusCode: 400,
      };
    }

    if (request.isCompleted) {
      return {
        success: false,
        error: "คำขอเรียกคืนนี้ถูกพิจารณาแล้ว",
        statusCode: 409,
      };
    }

    const reviewNote = note?.trim();
    const resultNote =
      decision === "APPROVE"
        ? `${RECALL_APPROVED_PREFIX}${reviewNote ? `: ${reviewNote}` : ""}`
        : `${RECALL_REJECTED_PREFIX}${reviewNote ? `: ${reviewNote}` : ""}`;

    await prisma.notificationStatus.update({
      where: { id: request.id },
      data: {
        isCompleted: true,
        completedAt: new Date(),
        completedBy: reviewerId,
        notes: resultNote,
      },
    });

    if (decision === "REJECT") {
      return {
        success: true,
        transitioned: false,
      };
    }

    const transitionResult = await this.transitionStatus(
      projectId,
      "RECALL",
      reviewerId,
      reviewNote,
    );

    if (!transitionResult.success) {
      return {
        success: false,
        error: transitionResult.error,
        statusCode: 400,
      };
    }

    return {
      success: true,
      transitioned: true,
    };
  }

  /**
   * Get complete status history for a project
   */
  async getStatusHistory(projectId: string) {
    return prisma.projectStatusRecord.findMany({
      where: { projectId },
      include: {
        enteredByUser: {
          select: { id: true, name: true, email: true },
        },
        notifications: {
          include: {
            completer: {
              select: { id: true, name: true },
            },
          },
        },
        actionLogs: {
          include: {
            actorUser: {
              select: { id: true, name: true, email: true },
            },
          },
          orderBy: { createdAt: "desc" },
        },
      },
      orderBy: { enteredAt: "desc" },
    });
  }
}

// Export singleton instance
export const statusService = new StatusTransitionService();
