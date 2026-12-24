import type { ActorRole } from "@/lib/mock-actors";

/**
 * คำขอแก้ไขโครงการที่กำลังดำเนินการ (STATUS_6/7) — ปรับปรุงงบประมาณ หรือขยายระยะเวลา
 * กติกาชุดเดียวใช้ร่วมกันทั้ง server และหน้าเว็บ
 *
 *   ผู้เสนอ → หัวหน้าภาค → งานวิจัย → รองคณบดีฝ่ายวิจัย → ที่ประชุม → ใช้ค่าใหม่
 *
 * โครงการคงสถานะ "อยู่ระหว่างดำเนินการ" ตลอด งานคลังและงานแผนจึงไม่ต้องกรอกข้อมูลใหม่
 */

export type RevisionType = "BUDGET" | "EXTENSION";

export const REVISION_TYPE_LABELS: Record<RevisionType, string> = {
  BUDGET: "ปรับปรุงงบประมาณเพื่อปิดโครงการ",
  EXTENSION: "ขยายระยะเวลาโครงการ",
};

export type RevisionStatus =
  | "BR_DRAFT"
  | "BR_SUBMITTED"
  | "BR_DEPT_APPROVED"
  | "BR_RESEARCH_CHECKED"
  | "BR_WAITING_MEETING"
  | "BR_BOARD_APPROVED"
  | "BR_DEAN_APPROVED"
  | "BR_APPLIED"
  | "BR_REJECTED"
  | "BR_CANCELLED";

export const REVISION_STATUS_LABELS: Record<RevisionStatus, string> = {
  BR_DRAFT: "ส่งกลับให้ผู้เสนอแก้ไข",
  BR_SUBMITTED: "รอหัวหน้าภาควิชาพิจารณา",
  BR_DEPT_APPROVED: "รอฝ่ายวิจัยตรวจสอบ",
  BR_RESEARCH_CHECKED: "รอรองคณบดีฝ่ายวิจัยพิจารณา",
  BR_WAITING_MEETING: "รอมติที่ประชุม",
  BR_BOARD_APPROVED: "ผ่านมติคณะกรรมการบริหาร",
  BR_DEAN_APPROVED: "ผ่านมติคณบดี",
  BR_APPLIED: "อนุมัติและปรับข้อมูลโครงการแล้ว",
  BR_REJECTED: "ไม่อนุมัติ",
  BR_CANCELLED: "ยกเลิกคำขอ",
};

/** สถานะที่คำขอจบแล้ว */
export const CLOSED_REVISION_STATUSES = [
  "BR_APPLIED",
  "BR_REJECTED",
  "BR_CANCELLED",
] as const satisfies readonly RevisionStatus[];

export function isActiveRevision(status: RevisionStatus): boolean {
  return !(CLOSED_REVISION_STATUSES as readonly RevisionStatus[]).includes(
    status,
  );
}

export const revisionActions = [
  "SUBMIT",
  "DEPT_APPROVE",
  "RESEARCH_CHECK",
  "APPROVE_TO_MEETING",
  "RECORD_RESOLUTION",
  "RETURN_TO_OWNER",
  "REJECT",
  "CANCEL",
] as const;

export type RevisionAction = (typeof revisionActions)[number];

type RevisionStep = {
  /** บทบาทที่ต้องดำเนินการในขั้นนี้ */
  role: ActorRole;
  actions: Partial<Record<RevisionAction, RevisionStatus>>;
};

const reviewActions = {
  RETURN_TO_OWNER: "BR_DRAFT",
  REJECT: "BR_REJECTED",
} as const;

export const REVISION_STEPS: Partial<Record<RevisionStatus, RevisionStep>> = {
  BR_DRAFT: {
    role: "USER",
    actions: { SUBMIT: "BR_SUBMITTED", CANCEL: "BR_CANCELLED" },
  },
  BR_SUBMITTED: {
    role: "ภาควิชาวิทยาศาสตร์",
    actions: { DEPT_APPROVE: "BR_DEPT_APPROVED", ...reviewActions },
  },
  BR_DEPT_APPROVED: {
    role: "งานวิจัย",
    actions: { RESEARCH_CHECK: "BR_RESEARCH_CHECKED", ...reviewActions },
  },
  BR_RESEARCH_CHECKED: {
    role: "รองคณบดีฝ่ายวิจัย",
    actions: { APPROVE_TO_MEETING: "BR_WAITING_MEETING", ...reviewActions },
  },
  BR_WAITING_MEETING: {
    role: "งานวิจัย",
    actions: { RECORD_RESOLUTION: "BR_APPLIED", ...reviewActions },
  },
};

export const REVISION_ACTION_LABELS: Record<RevisionAction, string> = {
  SUBMIT: "แก้ไขและยื่นใหม่",
  DEPT_APPROVE: "อนุมัติส่งฝ่ายวิจัย",
  RESEARCH_CHECK: "ตรวจสอบแล้ว เสนอรองคณบดี",
  APPROVE_TO_MEETING: "อนุมัติเสนอที่ประชุม",
  RECORD_RESOLUTION: "บันทึกมติอนุมัติ",
  RETURN_TO_OWNER: "ส่งกลับแก้ไข",
  REJECT: "ไม่อนุมัติ",
  CANCEL: "ยกเลิกคำขอ",
};

// ── งบประมาณที่ขอปรับได้ ─────────────────────────────────────────

export const BUDGET_FIELDS = [
  { key: "budgetSourceExtGov", label: "ภายนอกภาครัฐ", group: "source" },
  { key: "budgetSourceExtPrivate", label: "ภายนอกภาคเอกชน", group: "source" },
  { key: "budgetSourceExtForeign", label: "ภายนอกต่างประเทศ", group: "source" },
  { key: "budgetSourceInternal", label: "รายได้มหาวิทยาลัย", group: "source" },
  { key: "expenseRemuneration", label: "หมวดค่าตอบแทน", group: "expense" },
  { key: "expenseSupplies", label: "หมวดค่าใช้สอย", group: "expense" },
  { key: "expenseMaterials", label: "หมวดค่าวัสดุ", group: "expense" },
  { key: "expenseUtilities", label: "หมวดสาธารณูปโภค", group: "expense" },
  { key: "expenseSubsidy", label: "หมวดเงินอุดหนุน", group: "expense" },
  { key: "expenseReserve", label: "หมวดเงินสำรอง", group: "expense" },
] as const;

export type BudgetField = (typeof BUDGET_FIELDS)[number]["key"];

export type RevisionIncomeItem = {
  id: string;
  type: "SUPPORT" | "REGISTRATION" | "OTHER";
  name: string;
  categoryName: string | null;
  amount: number;
};

/** รูปแบบที่เก็บใน originalBudgetSnapshot / proposedBudget */
export type RevisionBudget = Record<BudgetField, number> & {
  incomeItems: RevisionIncomeItem[];
};
