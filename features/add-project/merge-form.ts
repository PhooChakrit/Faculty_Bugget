import { isAxiosError } from "axios";
import type { FormDataSchemaType, ProjectApiShape } from "./project-sync";
import type { Collaborator, Notes } from "./types";

export type FormSnapshot = {
  form: FormDataSchemaType;
  collaborators: Collaborator[];
  notes: Notes;
};

/** จุดอ้างอิงล่าสุดที่หน้าเว็บกับ server ตรงกัน */
export type SyncPoint = {
  /** ค่าในฟอร์ม ณ ตอนนั้น (ตามที่ผู้ใช้พิมพ์) */
  local: FormSnapshot;
  /** ค่าเดียวกันตามที่ server ส่งกลับมา */
  server: FormSnapshot;
  updatedAt: string;
};

const FIELD_LABELS: Record<string, string> = {
  receiptNumber: "เลขที่รับ",
  projectNameThai: "ชื่อโครงการ (ไทย)",
  projectNameEng: "ชื่อโครงการ (อังกฤษ)",
  leaderPosition: "ตำแหน่งหัวหน้าโครงการ",
  department: "ภาควิชา",
  startDate: "วันเริ่มโครงการ",
  endDate: "วันสิ้นสุดโครงการ",
  background: "หลักการและเหตุผล",
  projectDetails: "รายละเอียดโครงการ",
  objectives: "วัตถุประสงค์",
  scope: "ขอบเขต",
  implementationPlan: "แผนการดำเนินงาน",
  serviceType: "ประเภทการบริการ",
  targetGroups: "กลุ่มเป้าหมาย",
  strategies: "ยุทธศาสตร์",
  participants: "ผู้เข้าร่วม",
  venue: "สถานที่",
  committee: "คณะกรรมการ",
  expectedBenefits: "ประโยชน์ที่คาดว่าจะได้รับ",
  projectEvaluation: "การประเมินผล",
  budgetSourceExtGov: "งบภายนอก (รัฐ)",
  budgetSourceExtPrivate: "งบภายนอก (เอกชน)",
  budgetSourceExtForeign: "งบภายนอก (ต่างประเทศ)",
  budgetSourceInternal: "งบภายใน",
  incomeSupportItems: "รายรับเงินสนับสนุน",
  incomeRegistrationItems: "รายรับค่าลงทะเบียน",
  customIncomeCategories: "รายรับอื่นๆ",
  expenseRemuneration: "หมวดค่าตอบแทน",
  expenseSupplies: "หมวดค่าใช้สอย",
  expenseMaterials: "หมวดค่าวัสดุ",
  expenseUtilities: "หมวดค่าสาธารณูปโภค",
  expenseSubsidy: "หมวดเงินอุดหนุน",
  expenseReserve: "หมวดเงินสำรอง",
  collaborators: "ผู้ร่วมโครงการ",
  note2: "หมายเหตุ",
  note3: "หมายเหตุ",
};

// มาจากบัญชีผู้ใช้ ไม่ได้บันทึกผ่านฟอร์มนี้
const NOT_SAVED = new Set([
  "leaderName",
  "leaderEmail",
  "coLeaderName",
  "coLeaderEmail",
]);

const flatten = (s: FormSnapshot): Record<string, unknown> => ({
  ...s.form,
  collaborators: s.collaborators,
  note2: s.notes.note2,
  note3: s.notes.note3,
});

const same = (a: unknown, b: unknown) =>
  JSON.stringify(a ?? "") === JSON.stringify(b ?? "");

/**
 * รวมสิ่งที่คนอื่นแก้เข้ากับสิ่งที่ผู้ใช้กำลังแก้ ทีละช่อง
 *   แก้คนละช่อง → ได้ของทั้งสองคน · แก้ช่องเดียวกัน → อยู่ใน conflicts
 */
export function mergeForm(
  base: SyncPoint,
  mine: FormSnapshot,
  latest: FormSnapshot,
): { theirs: Record<string, unknown>; conflicts: string[] } {
  const baseLocal = flatten(base.local);
  const baseServer = flatten(base.server);
  const mineFlat = flatten(mine);
  const latestFlat = flatten(latest);

  const theirs: Record<string, unknown> = {};
  const conflicts: string[] = [];
  for (const key of Object.keys(latestFlat)) {
    if (NOT_SAVED.has(key)) continue;
    if (same(latestFlat[key], baseServer[key])) continue; // คนอื่นไม่ได้แก้
    if (same(latestFlat[key], mineFlat[key])) continue; // แก้เป็นค่าเดียวกัน
    theirs[key] = latestFlat[key];
    if (!same(mineFlat[key], baseLocal[key])) conflicts.push(key);
  }
  return { theirs, conflicts };
}

export function conflictLabels(keys: string[]): string {
  return [...new Set(keys.map((k) => FIELD_LABELS[k] ?? k))].join(", ");
}

/** ข้อมูลล่าสุดจาก 409 ของ PUT /api/projects/[id] (ไม่ใช่การชนกัน → null) */
export function conflictProject(
  error: unknown,
): (ProjectApiShape & { updatedAt: string }) | null {
  if (!isAxiosError(error) || error.response?.status !== 409) return null;
  return error.response.data?.conflict ? error.response.data.current : null;
}
