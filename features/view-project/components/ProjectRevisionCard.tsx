"use client";

import { useEffect, useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MoneyInput } from "@/features/add-project/components/MoneyInput";
import type { ActorRole } from "@/lib/mock-actors";
import {
  BUDGET_FIELDS,
  isActiveRevision,
  REVISION_ACTION_LABELS,
  REVISION_STATUS_LABELS,
  REVISION_STEPS,
  REVISION_TYPE_LABELS,
  type RevisionAction,
  type RevisionBudget,
  type RevisionIncomeItem,
  type RevisionStatus,
  type RevisionType,
} from "@/lib/project-revision";

export type ProjectRevision = {
  id: string;
  type: RevisionType;
  status: RevisionStatus;
  reason: string;
  createdAt: string;
  originalEndDate: string | null;
  proposedEndDate: string | null;
  originalBudgetSnapshot: Partial<RevisionBudget>;
  proposedBudget: Partial<RevisionBudget>;
  meetingNo: string | null;
  meetingDate: string | null;
  approvalRoute: "BOARD" | "DEAN" | null;
  deanApprovalFileUrl: string | null;
  actionLogs: Array<{
    id: string;
    actionType: string;
    actorRole: string;
    note: string | null;
    createdAt: string;
    actorUser: { name: string | null } | null;
  }>;
};

type ProjectForRevision = {
  id: string;
  endDate?: string;
  incomeItems?: Array<Omit<RevisionIncomeItem, "amount"> & { amount: string }>;
  budgetRevisions?: ProjectRevision[];
  [key: string]: unknown;
};

type Props = {
  project: ProjectForRevision;
  userRole: ActorRole;
  actorUserId: string;
  isOwner: boolean;
  /** เปิดฟอร์มหรือกล่องยืนยันอยู่ — หน้าหลักจะไม่โหลดข้อมูลใหม่ทับ */
  onEditingChange?: (editing: boolean) => void;
};

const formatDate = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString("th-TH", {
        year: "numeric",
        month: "long",
        day: "numeric",
      })
    : "-";

const formatMoney = (value: number) =>
  value.toLocaleString("th-TH", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const incomeLabel = (item: Pick<RevisionIncomeItem, "type" | "name">) =>
  `${item.type === "REGISTRATION" ? "ค่าลงทะเบียน" : item.type === "SUPPORT" ? "เงินสนับสนุน" : "รายรับอื่น"}: ${item.name || "-"}`;

async function post(url: string, body: object) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error ?? "บันทึกไม่สำเร็จ");
  }
}

/** ค่าเดิมเทียบกับค่าที่ขอ แสดงเฉพาะรายการที่เปลี่ยน */
function RevisionChanges({ revision }: { revision: ProjectRevision }) {
  if (revision.type === "EXTENSION") {
    return (
      <p>
        วันสิ้นสุดโครงการ:{" "}
        <span className="text-slate-500 line-through">
          {formatDate(revision.originalEndDate)}
        </span>{" "}
        → <strong>{formatDate(revision.proposedEndDate)}</strong>
      </p>
    );
  }

  const before = revision.originalBudgetSnapshot;
  const after = revision.proposedBudget;
  const beforeIncome = new Map(
    (before.incomeItems ?? []).map((item) => [item.id, item.amount]),
  );
  const rows = [
    ...(after.incomeItems ?? []).map((item) => ({
      key: item.id,
      label: incomeLabel(item),
      from: beforeIncome.get(item.id) ?? 0,
      to: item.amount,
    })),
    ...BUDGET_FIELDS.map(({ key, label }) => ({
      key,
      label,
      from: Number(before[key] ?? 0),
      to: Number(after[key] ?? 0),
    })),
  ].filter((row) => row.from !== row.to);

  return (
    <div className="overflow-x-auto rounded border border-slate-200 bg-white">
      <table className="w-full text-sm">
        <thead className="bg-slate-100 text-slate-600">
          <tr>
            <th className="px-3 py-2 text-left">รายการที่เปลี่ยน</th>
            <th className="px-3 py-2 text-right">เดิม (บาท)</th>
            <th className="px-3 py-2 text-right">ขอปรับเป็น (บาท)</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-t border-slate-100">
              <td className="px-3 py-2">{row.label}</td>
              <td className="px-3 py-2 text-right text-slate-500">
                {formatMoney(row.from)}
              </td>
              <td className="px-3 py-2 text-right font-semibold">
                {formatMoney(row.to)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RevisionHistory({ revision }: { revision: ProjectRevision }) {
  return (
    <ul className="space-y-1 text-xs text-slate-600">
      {revision.actionLogs.map((log) => (
        <li key={log.id}>
          {new Date(log.createdAt).toLocaleString("th-TH", {
            dateStyle: "short",
            timeStyle: "short",
          })}{" "}
          · {log.actorUser?.name ?? log.actorRole} ·{" "}
          {log.actionType === "SUBMIT"
            ? "ยื่นคำขอ"
            : (REVISION_ACTION_LABELS[log.actionType as RevisionAction] ??
              log.actionType)}
          {log.note && ` — ${log.note}`}
        </li>
      ))}
    </ul>
  );
}

/** ฟอร์มยื่นคำขอ — revision = คำขอที่ถูกส่งกลับ (ยื่นใหม่), null = คำขอใหม่ */
function RevisionForm({
  project,
  revision,
  actorUserId,
  onClose,
}: {
  project: ProjectForRevision;
  revision: ProjectRevision | null;
  actorUserId: string;
  onClose: () => void;
}) {
  const previous = revision?.type === "BUDGET" ? revision.proposedBudget : null;
  const [type, setType] = useState<RevisionType>(revision?.type ?? "BUDGET");
  const [reason, setReason] = useState(revision?.reason ?? "");
  const [endDate, setEndDate] = useState(
    revision?.proposedEndDate?.slice(0, 10) ?? "",
  );
  const [budget, setBudget] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      BUDGET_FIELDS.map(({ key }) => [
        key,
        String(previous?.[key] ?? project[key] ?? 0),
      ]),
    ),
  );
  const incomeItems = project.incomeItems ?? [];
  const [income, setIncome] = useState<Record<string, string>>(() => {
    const proposed = new Map(
      (previous?.incomeItems ?? []).map((item) => [item.id, item.amount]),
    );
    return Object.fromEntries(
      incomeItems.map((item) => [
        item.id,
        String(proposed.get(item.id) ?? item.amount),
      ]),
    );
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sum = (values: Array<string | undefined>) =>
    values.reduce((total, value) => total + (Number(value) || 0), 0);
  const incomeTotal = sum(Object.values(income));
  const expenseTotal = sum(
    BUDGET_FIELDS.filter((f) => f.group === "expense").map(
      (f) => budget[f.key],
    ),
  );

  const submit = async () => {
    setSaving(true);
    setError(null);
    const content =
      type === "BUDGET"
        ? { type, reason, budget, incomeAmounts: income }
        : { type, reason, proposedEndDate: endDate };
    const actor = { actorRole: "USER", actorUserId };
    try {
      await (revision
        ? post(`/api/budget-revisions/${revision.id}/action`, {
            ...actor,
            action: "SUBMIT",
            content,
          })
        : post(`/api/projects/${project.id}/budget-revisions`, {
            ...actor,
            content,
          }));
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      setSaving(false);
    }
  };

  const moneyRow = (
    id: string,
    label: string,
    value: string,
    onChange: (value: string) => void,
  ) => (
    <div key={id} className="grid grid-cols-2 items-center gap-3">
      <label htmlFor={`rev-${id}`} className="text-sm">
        {label}
      </label>
      <MoneyInput
        id={`rev-${id}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
  const budgetRows = (group: "source" | "expense") =>
    BUDGET_FIELDS.filter((f) => f.group === group).map(({ key, label }) =>
      moneyRow(key, label, budget[key], (value) =>
        setBudget((prev) => ({ ...prev, [key]: value })),
      ),
    );

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>แก้ไขโครงการ</DialogTitle>
          <DialogDescription>
            คำขอจะผ่านหัวหน้าภาค ฝ่ายวิจัย รองคณบดี และที่ประชุมอีกครั้ง
            ข้อมูลโครงการจะเปลี่ยนเมื่อผ่านมติแล้ว
          </DialogDescription>
        </DialogHeader>

        <fieldset className="grid gap-2 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-medium">ต้องการ</legend>
          {(Object.keys(REVISION_TYPE_LABELS) as RevisionType[]).map((key) => (
            <label
              key={key}
              className={`flex cursor-pointer items-center gap-2 rounded border p-3 text-sm ${
                type === key
                  ? "border-indigo-500 bg-indigo-50"
                  : "border-slate-200"
              }`}
            >
              <input
                type="radio"
                name="revision-type"
                checked={type === key}
                onChange={() => setType(key)}
              />
              {REVISION_TYPE_LABELS[key]}
            </label>
          ))}
        </fieldset>

        {type === "EXTENSION" ? (
          <div>
            <label
              htmlFor="rev-end-date"
              className="mb-1 block text-sm font-medium"
            >
              วันสิ้นสุดใหม่ (เดิม {formatDate(project.endDate)})
            </label>
            <Input
              id="rev-end-date"
              type="date"
              min={project.endDate?.slice(0, 10)}
              value={endDate}
              onChange={(event) => setEndDate(event.target.value)}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">แหล่งงบประมาณ</h3>
              {budgetRows("source")}
            </div>
            {incomeItems.length > 0 && (
              <div className="space-y-2">
                <h3 className="text-sm font-semibold">
                  ประมาณการรายรับ (รวม {formatMoney(incomeTotal)} บาท)
                </h3>
                {incomeItems.map((item) =>
                  moneyRow(
                    item.id,
                    incomeLabel(item),
                    income[item.id],
                    (value) =>
                      setIncome((prev) => ({ ...prev, [item.id]: value })),
                  ),
                )}
              </div>
            )}
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">
                ประมาณการรายจ่าย (รวม {formatMoney(expenseTotal)} บาท)
              </h3>
              {budgetRows("expense")}
            </div>
          </div>
        )}

        <div>
          <label
            htmlFor="rev-reason"
            className="mb-1 block text-sm font-medium"
          >
            เหตุผล
          </label>
          <Textarea
            id="rev-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="เช่น ผู้สมัครน้อยกว่าที่ตั้งไว้"
          />
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            ยกเลิก
          </Button>
          <Button
            onClick={submit}
            disabled={
              saving || !reason.trim() || (type === "EXTENSION" && !endDate)
            }
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            ยื่นให้หัวหน้าภาควิชา
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** ยืนยันการพิจารณา — เหตุผลบังคับเมื่อส่งกลับ/ไม่อนุมัติ และกรอกมติเมื่อบันทึกมติ */
function RevisionActionDialog({
  revision,
  action,
  userRole,
  actorUserId,
  onClose,
}: {
  revision: ProjectRevision;
  action: RevisionAction;
  userRole: ActorRole;
  actorUserId: string;
  onClose: () => void;
}) {
  const [note, setNote] = useState("");
  const [meetingNo, setMeetingNo] = useState("");
  const [meetingDate, setMeetingDate] = useState("");
  const [route, setRoute] = useState<"BOARD" | "DEAN">("BOARD");
  const [deanLink, setDeanLink] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isResolution = action === "RECORD_RESOLUTION";
  const noteRequired = action === "RETURN_TO_OWNER" || action === "REJECT";
  const incomplete =
    (noteRequired && !note.trim()) ||
    (isResolution &&
      (!meetingNo.trim() ||
        !meetingDate ||
        (route === "DEAN" && !/^https?:\/\//i.test(deanLink.trim()))));

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await post(`/api/budget-revisions/${revision.id}/action`, {
        action,
        actorRole: userRole,
        actorUserId,
        ...(note.trim() && { note }),
        ...(isResolution && {
          resolution: {
            meetingNo,
            meetingDate,
            approvalRoute: route,
            ...(route === "DEAN" && { deanApprovalFileUrl: deanLink }),
          },
        }),
      });
      window.location.reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : "บันทึกไม่สำเร็จ");
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{REVISION_ACTION_LABELS[action]}</DialogTitle>
          <DialogDescription>
            คำขอ{REVISION_TYPE_LABELS[revision.type]}
            {isResolution && " — บันทึกแล้วระบบจะปรับข้อมูลโครงการทันที"}
          </DialogDescription>
        </DialogHeader>

        {isResolution && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label htmlFor="rev-route" className="mb-1 block text-sm">
                ที่ประชุม
              </label>
              <select
                id="rev-route"
                value={route}
                onChange={(e) => setRoute(e.target.value as typeof route)}
                className="h-9 w-full rounded border border-slate-200 bg-white px-3 text-sm"
              >
                <option value="BOARD">คณะกรรมการบริหารคณะวิทยาศาสตร์</option>
                <option value="DEAN">มติคณบดี (อนุมัติพิเศษ)</option>
              </select>
            </div>
            <div>
              <label htmlFor="rev-meeting-no" className="mb-1 block text-sm">
                ครั้งที่
              </label>
              <Input
                id="rev-meeting-no"
                value={meetingNo}
                onChange={(e) => setMeetingNo(e.target.value)}
              />
            </div>
            <div>
              <label htmlFor="rev-meeting-date" className="mb-1 block text-sm">
                วันที่ประชุม
              </label>
              <Input
                id="rev-meeting-date"
                type="date"
                value={meetingDate}
                onChange={(e) => setMeetingDate(e.target.value)}
              />
            </div>
            {route === "DEAN" && (
              <div className="sm:col-span-2">
                <label htmlFor="rev-dean-link" className="mb-1 block text-sm">
                  ลิงก์เอกสารอนุมัติจากคณบดี
                </label>
                <Input
                  id="rev-dean-link"
                  type="url"
                  placeholder="https://"
                  value={deanLink}
                  onChange={(e) => setDeanLink(e.target.value)}
                />
              </div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="rev-note" className="mb-1 block text-sm">
            {noteRequired ? "เหตุผล" : "หมายเหตุ (ไม่บังคับ)"}
          </label>
          <Textarea
            id="rev-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {error && <p className="text-sm text-red-600">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            ปิด
          </Button>
          <Button
            variant={
              action === "REJECT" || action === "CANCEL"
                ? "destructive"
                : "default"
            }
            onClick={submit}
            disabled={saving || incomplete}
          >
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            ยืนยัน
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** คำขอปรับปรุงงบประมาณ / ขยายระยะเวลา ของโครงการที่กำลังดำเนินการ */
export function ProjectRevisionCard({
  project,
  userRole,
  actorUserId,
  isOwner,
  onEditingChange,
}: Props) {
  const [formOpen, setFormOpen] = useState(false);
  const [action, setAction] = useState<RevisionAction | null>(null);

  const editing = formOpen || action !== null;
  useEffect(() => onEditingChange?.(editing), [editing, onEditingChange]);

  const revisions = project.budgetRevisions ?? [];
  const active = revisions.find((r) => isActiveRevision(r.status)) ?? null;
  const past = revisions.filter((r) => !isActiveRevision(r.status));
  const inProgress =
    project.currentStatusCode === "STATUS_6" ||
    project.currentStatusCode === "STATUS_7";
  const canRequest = inProgress && userRole === "USER" && isOwner;

  if (!canRequest && revisions.length === 0) return null;

  const step = active ? REVISION_STEPS[active.status] : undefined;
  const availableActions =
    step && step.role === userRole && (userRole !== "USER" || isOwner)
      ? (Object.keys(step.actions) as RevisionAction[])
      : [];

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-slate-50 p-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold text-slate-700">
          ปรับปรุงงบประมาณ / ขยายระยะเวลา
        </div>
        {canRequest && !active && (
          <Button size="sm" variant="outline" onClick={() => setFormOpen(true)}>
            <Pencil className="mr-2 h-4 w-4" />
            แก้ไขโครงการ
          </Button>
        )}
      </div>

      {active && (
        <div className="space-y-3 rounded border border-amber-200 bg-amber-50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{REVISION_TYPE_LABELS[active.type]}</strong>
            <span className="rounded-full border border-amber-300 bg-white px-2 py-0.5 text-xs text-amber-800">
              {REVISION_STATUS_LABELS[active.status]}
            </span>
          </div>
          <RevisionChanges revision={active} />
          <p className="whitespace-pre-line">เหตุผล: {active.reason}</p>
          <RevisionHistory revision={active} />
          {availableActions.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {availableActions.map((item) => (
                <Button
                  key={item}
                  size="sm"
                  variant={
                    item === "REJECT" || item === "CANCEL"
                      ? "destructive"
                      : item === "RETURN_TO_OWNER"
                        ? "outline"
                        : "default"
                  }
                  onClick={() =>
                    item === "SUBMIT" ? setFormOpen(true) : setAction(item)
                  }
                >
                  {REVISION_ACTION_LABELS[item]}
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {past.map((revision) => (
        <details
          key={revision.id}
          className="rounded border border-slate-200 bg-white p-3"
        >
          <summary className="cursor-pointer">
            {REVISION_TYPE_LABELS[revision.type]} ·{" "}
            {REVISION_STATUS_LABELS[revision.status]} ·{" "}
            {formatDate(revision.createdAt)}
          </summary>
          <div className="mt-3 space-y-3">
            <RevisionChanges revision={revision} />
            <p className="whitespace-pre-line">เหตุผล: {revision.reason}</p>
            {revision.meetingNo && (
              <p>
                {revision.approvalRoute === "DEAN"
                  ? "มติคณบดี"
                  : "มติคณะกรรมการบริหารคณะวิทยาศาสตร์"}{" "}
                ครั้งที่ {revision.meetingNo} (
                {formatDate(revision.meetingDate)}){" "}
                {revision.deanApprovalFileUrl && (
                  <a
                    href={revision.deanApprovalFileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="text-indigo-700 underline"
                  >
                    เอกสารอนุมัติ
                  </a>
                )}
              </p>
            )}
            <RevisionHistory revision={revision} />
          </div>
        </details>
      ))}

      {formOpen && (
        <RevisionForm
          project={project}
          revision={active}
          actorUserId={actorUserId}
          onClose={() => setFormOpen(false)}
        />
      )}
      {active && action && (
        <RevisionActionDialog
          revision={active}
          action={action}
          userRole={userRole}
          actorUserId={actorUserId}
          onClose={() => setAction(null)}
        />
      )}
    </div>
  );
}
