"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useForm, FormProvider, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Button } from "@/components/ui/button";
import { departmentOptions } from "@/lib/departments";
import { Sidebar } from "@/components/Sidebar";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Collaborator, FormData, Notes } from "./types";
import { formDataSchema } from "./schema";
import { projectService } from "@/services/projectService";
import { useRouter, useSearchParams } from "next/navigation";
import { UpdateProjectInput } from "@/app/api/projects/schema";

import {
  DEFAULT_LEADER_ID,
  FormDataSchemaType,
  backupFormToLocalStorage,
  buildApiPayloadFromForm,
  clearPendingDraftSession,
  diffApiPayload,
  ensureDraftProjectId,
  mergeSyncedPayload,
  projectApiToFormState,
  stripEmptyStringValues,
} from "./project-sync";

import {
  conflictLabels,
  conflictProject,
  mergeForm,
  type FormSnapshot,
  type SyncPoint,
} from "./merge-form";

// Import Sections
import { BasicInfoSection } from "./components/sections/BasicInfoSection";
import { ClassificationsSection } from "./components/sections/ClassificationsSection";
import { ProjectDetailsSection } from "./components/sections/ProjectDetailsSection";
import { useCurrentActor } from "@/lib/use-current-actor";
import type { ProjectOwners } from "@/lib/project-permissions";
import { BudgetAndNotesSection } from "./components/sections/BudgetAndNotesSection";

import {
  serviceTypeOptions,
  strategyOptions,
  targetGroupOptions,
} from "./constants";
import { ProjectPreview } from "./components/ProjectPreview";

const defaultFormValues: FormData = {
  receiptNumber: "",
  projectNameThai: "",
  projectNameEng: "",
  leaderName: "",
  leaderPosition: "",
  department: "",
  leaderEmail: "",
  coLeaderName: "",
  coLeaderEmail: "",
  startDate: "",
  endDate: "",
  background: "",
  projectDetails: "",
  objectives: "",
  scope: "",
  implementationPlan: "",
  serviceType: "",
  targetGroups: [],
  strategies: [],
  participants: [{ id: 1, count: "", details: "" }],
  venue: "",
  committee: "",
  expectedBenefits: "",
  projectEvaluation: "",
  budgetSourceExtGov: "",
  budgetSourceExtPrivate: "",
  budgetSourceExtForeign: "",
  budgetSourceInternal: "",
  incomeSupportItems: [{ id: 1, name: "", amount: "" }],
  incomeRegistrationItems: [{ id: 1, name: "", amount: "" }],
  customIncomeCategories: [],
  expenseRemuneration: "",
  expenseSupplies: "",
  expenseMaterials: "",
  expenseUtilities: "",
  expenseSubsidy: "",
  expenseReserve: "",
};

function AddProjectContent() {
  const searchParams = useSearchParams();
  const projectId = searchParams.get("id");
  const router = useRouter();

  const methods = useForm<FormDataSchemaType>({
    resolver: zodResolver(formDataSchema),
    defaultValues: defaultFormValues as FormDataSchemaType,
    mode: "onBlur",
  });

  const {
    handleSubmit,
    setValue,
    getValues,
    trigger,
    formState: { errors, isSubmitting },
  } = methods;

  const watchedData = useWatch({ control: methods.control });
  const formData = watchedData as unknown as FormData;

  // ข้อความยอดไม่สมดุลผูกกับช่อง budgetSourceExtGov ช่องเดียว
  // ต้องตรวจช่องนั้นใหม่เมื่อตัวเลขช่องอื่นเปลี่ยน ไม่อย่างนั้นยอดในข้อความจะค้างค่าเก่า
  const amounts = JSON.stringify([
    formData.budgetSourceExtGov,
    formData.budgetSourceExtPrivate,
    formData.budgetSourceExtForeign,
    formData.budgetSourceInternal,
    formData.incomeSupportItems,
    formData.incomeRegistrationItems,
    formData.customIncomeCategories,
    formData.expenseRemuneration,
    formData.expenseSupplies,
    formData.expenseMaterials,
    formData.expenseUtilities,
    formData.expenseSubsidy,
    formData.expenseReserve,
  ]);
  const hasBalanceError = Boolean(errors.budgetSourceExtGov);
  useEffect(() => {
    if (hasBalanceError) void trigger("budgetSourceExtGov");
  }, [amounts, hasBalanceError, trigger]);

  const [collaborators, setCollaborators] = useState<Collaborator[]>([
    { id: 1, name: "" },
  ]);

  const [notes, setNotes] = useState<Notes>({
    note2: false,
    note3: false,
  });

  const [showPreview, setShowPreview] = useState(false);
  const [validatedData, setValidatedData] = useState<FormDataSchemaType | null>(
    null,
  );
  const [showSubmitConfirm, setShowSubmitConfirm] = useState(false);
  const [isSubmittingFinal, setIsSubmittingFinal] = useState(false);

  const [hydrated, setHydrated] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // เจ้าของโครงการที่โหลดมา (null = โครงการใหม่) — ใช้กันคนอื่นเปิดฟอร์มแก้ไขจากลิงก์
  const [owners, setOwners] = useState<ProjectOwners | null>(null);
  const {
    canManage,
    canSubmitProject,
    loading: loadingActor,
  } = useCurrentActor();

  const lastSyncedRef = useRef<Record<string, unknown> | null>(null);
  const leaderIdRef = useRef(DEFAULT_LEADER_ID);
  const draftJustCreatedRef = useRef(false);
  // สถานะปัจจุบันของโครงการที่กำลังแก้ (ใช้เลือกปลายทางตอน submit)
  const currentStatusRef = useRef<string | null>(null);

  // จุดที่ฟอร์มกับ server ตรงกันล่าสุด ใช้หาว่าใครแก้ช่องไหน
  const syncPointRef = useRef<SyncPoint | null>(null);
  // บันทึกทีละครั้ง — ถ้าซ้อนกันจะเห็นการบันทึกของตัวเองเป็นของคนอื่น
  const saveQueueRef = useRef<Promise<unknown>>(Promise.resolve());

  /**
   * บันทึกโดยไม่ทับของคนอื่น: ถ้ามีคนแก้ไปก่อน จะรวมช่องที่เขาแก้เข้ามาในฟอร์ม
   * แล้วบันทึกใหม่ และถามผู้ใช้เฉพาะช่องที่แก้ชนกัน
   */
  const saveProject = useCallback(
    (
      pid: string,
      snapshot: FormSnapshot,
      buildPayload: (s: FormSnapshot) => Record<string, unknown>,
    ): Promise<FormSnapshot> => {
      const run = async () => {
        let mine = snapshot;
        let expected = syncPointRef.current?.updatedAt;
        for (;;) {
          const payload = buildPayload(mine);
          if (Object.keys(payload).length === 0) return mine;
          try {
            const saved = await projectService.updateProject(
              pid,
              payload as UpdateProjectInput,
              expected,
            );
            lastSyncedRef.current = mergeSyncedPayload(
              lastSyncedRef.current,
              payload,
            );
            syncPointRef.current = {
              local: mine,
              server: projectApiToFormState(saved),
              updatedAt: saved.updatedAt,
            };
            return mine;
          } catch (error) {
            const latest = conflictProject(error);
            const base = syncPointRef.current;
            if (!latest || !base) throw error;

            const server = projectApiToFormState(latest);
            const { theirs, conflicts } = mergeForm(base, mine, server);
            const keepMine =
              conflicts.length > 0 &&
              window.confirm(
                `มีคนแก้ช่องเดียวกับคุณไปก่อนแล้ว: ${conflictLabels(conflicts)}\n\nตกลง = ใช้ของคุณ\nยกเลิก = ใช้ค่าล่าสุดของอีกคน`,
              );
            const { collaborators, note2, note3, ...form } = theirs;
            const skip = new Set(keepMine ? conflicts : []);
            const take = (key: string, value: unknown) =>
              value !== undefined && !skip.has(key);

            const formChanges = Object.fromEntries(
              Object.entries(form).filter(([key, value]) => take(key, value)),
            );
            const nextNotes: Notes = {
              note2: take("note2", note2) ? Boolean(note2) : mine.notes.note2,
              note3: take("note3", note3) ? Boolean(note3) : mine.notes.note3,
            };
            const nextCollaborators = take("collaborators", collaborators)
              ? (collaborators as Collaborator[])
              : mine.collaborators;
            mine = {
              form: { ...mine.form, ...formChanges } as FormDataSchemaType,
              collaborators: nextCollaborators,
              notes: nextNotes,
            };
            for (const [key, value] of Object.entries(formChanges)) {
              setValue(key as keyof FormDataSchemaType, value as never);
            }
            setCollaborators(nextCollaborators);
            setNotes(nextNotes);

            // เทียบกับข้อมูลล่าสุดแทน จะได้ส่งเฉพาะช่องที่ผู้ใช้แก้จริง
            expected = latest.updatedAt;
            lastSyncedRef.current = buildApiPayloadFromForm(
              server.form,
              server.collaborators,
              server.notes,
              leaderIdRef.current,
            );
            syncPointRef.current = {
              local: server,
              server,
              updatedAt: latest.updatedAt,
            };
          }
        }
      };
      const result = saveQueueRef.current.then(run, run);
      saveQueueRef.current = result.catch(() => undefined);
      return result;
    },
    [setValue],
  );

  /** Load project when id in URL */
  useEffect(() => {
    if (!projectId) {
      // Fresh blank session — set a diff baseline so autosave only fires on
      // real user input, not on the initial blank-form render.
      lastSyncedRef.current = buildApiPayloadFromForm(
        defaultFormValues as FormDataSchemaType,
        [{ id: 1, name: "" }],
        { note2: false, note3: false },
        DEFAULT_LEADER_ID,
      );
      setHydrated(true);
      return;
    }
    if (draftJustCreatedRef.current) {
      // Draft was just created lazily by the autosave path. The form already
      // has the correct user data — skip fetching from the server.
      draftJustCreatedRef.current = false;
      clearPendingDraftSession();
      return;
    }
    let cancelled = false;
    setHydrated(false);
    setLoadError(null);
    (async () => {
      try {
        const p = await projectService.getProject(projectId);
        if (cancelled) return;
        clearPendingDraftSession();
        const { form, collaborators: col, notes: n } = projectApiToFormState(p);
        leaderIdRef.current = p.leaderId || DEFAULT_LEADER_ID;
        currentStatusRef.current = p.currentStatusCode ?? null;
        setOwners({ leaderId: p.leaderId, coLeaderId: p.coLeaderId });
        methods.reset(form);
        setCollaborators(col);
        setNotes(n);
        const loaded = { form, collaborators: col, notes: n };
        syncPointRef.current = {
          local: loaded,
          server: loaded,
          updatedAt: p.updatedAt,
        };
        lastSyncedRef.current = buildApiPayloadFromForm(
          form,
          col,
          n,
          leaderIdRef.current,
        );
        backupFormToLocalStorage(projectId, {
          form,
          collaborators: col,
          notes: n,
        });
        setHydrated(true);
      } catch {
        if (!cancelled) setLoadError("โหลดข้อมูลโครงการไม่สำเร็จ");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId, methods]);

  /** Debounced autosave (delta PUT) — creates draft lazily on first real change */
  useEffect(() => {
    if (!hydrated) return;
    const timer = window.setTimeout(async () => {
      try {
        const values = getValues() as FormDataSchemaType;
        const payload = buildApiPayloadFromForm(
          values,
          collaborators,
          notes,
          leaderIdRef.current,
        );
        const diff = diffApiPayload(lastSyncedRef.current, payload);
        const cleaned = stripEmptyStringValues(diff);
        if (Object.keys(cleaned).length === 0) return;

        let pid = projectId;
        if (!pid) {
          // First meaningful input — create the draft now.
          pid = await ensureDraftProjectId(DEFAULT_LEADER_ID);
          draftJustCreatedRef.current = true;
          router.replace(`/add-project?id=${pid}`);
        }

        const saved = await saveProject(
          pid,
          { form: structuredClone(values), collaborators, notes },
          // คำนวณตอนถึงคิว — การบันทึกก่อนหน้าอาจส่งบางช่องไปแล้ว
          (s) =>
            stripEmptyStringValues(
              diffApiPayload(
                lastSyncedRef.current,
                buildApiPayloadFromForm(
                  s.form,
                  s.collaborators,
                  s.notes,
                  leaderIdRef.current,
                ),
              ),
            ),
        );
        backupFormToLocalStorage(pid, saved);
      } catch (e) {
        console.error("Autosave failed:", e);
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [
    watchedData,
    collaborators,
    notes,
    projectId,
    hydrated,
    getValues,
    router,
    saveProject,
  ]);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => {
    const { name, value } = e.target;
    setValue(name as keyof FormDataSchemaType, value as never, {
      shouldValidate: true,
    });
  };

  const setFormData = (updater: FormData | ((prev: FormData) => FormData)) => {
    const currentData = getValues() as unknown as FormData;
    const newData =
      typeof updater === "function" ? updater(currentData) : updater;

    Object.keys(newData).forEach((key) => {
      const typedKey = key as keyof FormDataSchemaType;
      if (
        JSON.stringify(newData[typedKey as keyof FormData]) !==
        JSON.stringify(currentData[typedKey as keyof FormData])
      ) {
        setValue(typedKey, newData[typedKey as keyof FormData] as never, {
          shouldValidate: true,
        });
      }
    });
  };

  const handlePreviewOpen = (data: FormDataSchemaType) => {
    setValidatedData(data);
    setShowPreview(true);
  };

  const onConfirmSubmit = async () => {
    if (!validatedData || !projectId) return;
    setIsSubmittingFinal(true);
    try {
      const saved = await saveProject(
        projectId,
        { form: validatedData, collaborators, notes },
        (s) =>
          buildApiPayloadFromForm(
            s.form,
            s.collaborators,
            s.notes,
            leaderIdRef.current,
          ),
      );
      const base = buildApiPayloadFromForm(
        saved.form,
        saved.collaborators,
        saved.notes,
        leaderIdRef.current,
      );
      // โครงการที่ถูกส่งกลับแก้ไข (RECALL) → กลับไป STATUS_1 ให้ฝ่ายวิจัยตรวจใหม่
      // โครงการร่าง (DRAFT) → เสนอหัวหน้าภาควิชา (STATUS_0) ตามปกติ
      const isRecallEdit = currentStatusRef.current === "RECALL";
      const nextStatus = isRecallEdit ? "STATUS_1" : "STATUS_0";
      await projectService.transitionStatus(projectId, {
        toStatus: nextStatus,
        userId: leaderIdRef.current,
        actorRole: "USER",
      });
      currentStatusRef.current = nextStatus;
      lastSyncedRef.current = mergeSyncedPayload(lastSyncedRef.current, {
        ...base,
        status: "PENDING_APPROVAL",
        currentStatusCode: nextStatus,
      } as Record<string, unknown>);
      setShowSubmitConfirm(false);
      setShowPreview(false);
      router.push("/projects");
    } catch (error) {
      console.error("Error saving project:", error);
    } finally {
      setIsSubmittingFinal(false);
    }
  };

  const onError = (errs: unknown) => {
    console.log("Validation errors:", errs);
    alert("กรุณาตรวจสอบข้อมูลที่กรอก");

    if (errs && typeof errs === "object") {
      const firstErrorKey = Object.keys(errs)[0];
      if (firstErrorKey) {
        const element =
          document.getElementsByName(firstErrorKey)[0] ||
          document.getElementById(firstErrorKey);

        if (element) {
          element.scrollIntoView({ behavior: "smooth", block: "center" });
          element.focus();
        }
      }
    }
  };

  const showLoadWait = !!projectId && !hydrated && !loadError;

  if (showLoadWait) {
    return (
      <div className="flex min-h-screen">
        <Sidebar />
        <main className="flex-1 p-8 bg-slate-50 flex items-center justify-center">
          <p className="text-slate-600">กำลังโหลดข้อมูลโครงการ…</p>
        </main>
      </div>
    );
  }

  const noPermission = owners !== null && !loadingActor && !canManage(owners);
  const blockedMessage =
    loadError ??
    (noPermission
      ? "แก้ไขได้เฉพาะหัวหน้าโครงการหรืองานวิจัยเท่านั้น"
      : !projectId && !loadingActor && !canSubmitProject
        ? "บทบาทของคุณไม่สามารถยื่นเสนอโครงการได้"
        : null);

  if (blockedMessage) {
    return (
      <div className="flex min-h-screen">
        <Sidebar />
        <main className="flex-1 p-8 bg-slate-50 flex flex-col items-center justify-center gap-4">
          <p className="text-red-600">{blockedMessage}</p>
          <Button type="button" onClick={() => router.push("/projects")}>
            กลับไปรายการโครงการ
          </Button>
        </main>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen">
      <Sidebar />

      <main className="flex-1 p-8 bg-slate-50 overflow-y-auto">
        <div className="max-w-4xl mx-auto">
          <h1 className="text-2xl font-semibold mb-8">
            แบบฟอร์มโครงการบริการวิชาการ
          </h1>

          {!showPreview ? (
            <FormProvider {...methods}>
              <form
                onSubmit={handleSubmit(handlePreviewOpen, onError)}
                className="space-y-6 animate-in fade-in duration-300"
              >
                {/* <ReceiptInfoSection formData={formData} /> */}

                <BasicInfoSection
                  formData={formData}
                  handleChange={handleInputChange}
                  setFormData={setFormData}
                  departmentOptions={departmentOptions}
                  collaborators={collaborators}
                  setCollaborators={setCollaborators}
                />

                <ClassificationsSection
                  formData={formData}
                  setFormData={setFormData}
                  serviceTypeOptions={serviceTypeOptions}
                  targetGroupOptions={targetGroupOptions}
                  strategyOptions={strategyOptions}
                />

                <ProjectDetailsSection
                  formData={formData}
                  handleChange={handleInputChange}
                  setFormData={setFormData}
                />

                <BudgetAndNotesSection
                  formData={formData}
                  handleChange={handleInputChange}
                  setFormData={setFormData}
                  notes={notes}
                  setNotes={setNotes}
                  projectId={projectId ?? undefined}
                />

                {Object.keys(errors).length > 0 && (
                  <div className="bg-red-50 border border-red-200 rounded-lg p-4 mb-6">
                    <h3 className="text-red-800 font-medium mb-2">
                      กรุณาแก้ไขข้อผิดพลาด:
                    </h3>
                    <ul className="list-disc list-inside text-red-600 text-sm space-y-1">
                      {Array.from(
                        new Set(
                          (function extractMessages(errObj: unknown): string[] {
                            if (!errObj) return [];
                            if (typeof errObj === "string") return [errObj];
                            const obj = errObj as Record<string, unknown>;
                            if (
                              obj.message &&
                              typeof obj.message === "string"
                            ) {
                              return [obj.message];
                            }
                            let msgs: string[] = [];
                            if (typeof errObj === "object" && errObj !== null) {
                              for (const val of Object.values(errObj)) {
                                msgs = msgs.concat(extractMessages(val));
                              }
                            }
                            return msgs;
                          })(errors),
                        ),
                      ).map((msg, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {msg}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="flex justify-end gap-4 pt-4">
                  {process.env.NODE_ENV === "development" && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        const dummyData: FormDataSchemaType = {
                          receiptNumber: "",
                          projectNameThai: "โครงการทดสอบระบบบันทึกงบประมาณ",
                          projectNameEng:
                            "Budget Recording System Test Project",
                          leaderName: "สมชาย ทดสอบ",
                          leaderPosition: "อาจารย์ประจำภาควิชา",
                          department: "chem",
                          leaderEmail: "somchai.t@chula.ac.th",
                          coLeaderName: "สมหญิง รักเรียน",
                          coLeaderEmail: "somying.r@chula.ac.th",
                          startDate: new Date().toISOString().split("T")[0],
                          endDate: new Date(Date.now() + 86400000 * 7)
                            .toISOString()
                            .split("T")[0],
                          background:
                            "เพื่อทดสอบประสิทธิภาพของระบบและตรวจสอบความถูกต้องของการคำนวณงบประมาณ",
                          projectDetails:
                            "รายละเอียดโครงการทดสอบครอบคลุมถึงการกำหนดแผนการดำเนินงานและการประเมินผล",
                          objectives:
                            "1. เพื่อทดสอบระบบ\n2. เพื่อแสดงให้ลูกค้าดู",
                          scope: "บุคลากรและนิสิตในคณะวิทยาศาสตร์",
                          implementationPlan:
                            "สัปดาห์ที่ 1: เตรียมการ\nสัปดาห์ที่ 2: ดำเนินงาน",
                          serviceType: "1",
                          targetGroups: ["1", "2"],
                          strategies: ["2"],
                          participants: [
                            {
                              id: 1,
                              count: "50",
                              details: "นิสิตคณะวิทยาศาสตร์",
                            },
                          ],
                          venue: "ตึกแถบ นีละนิธิ คณะวิทยาศาสตร์",
                          committee: "คณะกรรมการทดสอบระบบ",
                          expectedBenefits: "ระบบทำงานได้อย่างถูกต้องและแม่นยำ",
                          projectEvaluation: "แบบประเมินความพึงพอใจ",
                          budgetSourceExtGov: "100000",
                          budgetSourceExtPrivate: "0",
                          budgetSourceExtForeign: "0",
                          budgetSourceInternal: "0",
                          incomeSupportItems: [
                            {
                              id: 1,
                              name: "เงินอุดหนุนวิจัย",
                              amount: "30000",
                            },
                          ],
                          incomeRegistrationItems: [
                            {
                              id: 1,
                              name: "ค่าลงทะเบียนนิสิต",
                              amount: "20000",
                            },
                          ],
                          customIncomeCategories: [
                            {
                              id: 1,
                              categoryName: "รายได้จากการให้บริการอื่นๆ",
                              items: [
                                {
                                  id: 1,
                                  name: "ค่าที่ปรึกษาโครงการ",
                                  amount: "50000",
                                },
                              ],
                            },
                          ],
                          expenseRemuneration: "40000",
                          expenseSupplies: "20000",
                          expenseMaterials: "10000",
                          expenseUtilities: "10000",
                          expenseSubsidy: "10000",
                          expenseReserve: "10000",
                        };
                        methods.reset(dummyData);
                        setCollaborators([{ id: 1, name: "นายสมชาย ใจดี" }]);
                        setNotes({ note2: true, note3: true });
                      }}
                    >
                      Fill Dummy Data
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => router.push("/projects")}
                  >
                    ยกเลิก
                  </Button>
                  <Button type="submit" disabled={isSubmitting}>
                    เปิดดูข้อมูลก่อนบันทึก
                  </Button>
                </div>
              </form>
            </FormProvider>
          ) : (
            validatedData && (
              <ProjectPreview
                onCancel={() => setShowPreview(false)}
                onConfirm={() => setShowSubmitConfirm(true)}
                isSubmitting={isSubmitting}
                formData={validatedData as unknown as FormData}
                collaborators={collaborators}
                notes={notes}
              />
            )
          )}
        </div>
      </main>

      <ConfirmDialog
        open={showSubmitConfirm}
        onOpenChange={(open) => !open && setShowSubmitConfirm(false)}
        title="ยืนยันการส่งข้อมูลโครงการ"
        description="เมื่อส่งแล้วโครงการจะเข้าสู่ขั้นตอนการอนุมัติ ไม่สามารถแก้ไขได้จนกว่าจะได้รับการดึงกลับ"
        confirmLabel="ยืนยันส่งข้อมูล"
        loading={isSubmittingFinal}
        onConfirm={onConfirmSubmit}
      />
    </div>
  );
}

export default function AddProjectPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen">
          <Sidebar />
          <main className="flex-1 p-8 bg-slate-50 flex items-center justify-center text-slate-600">
            กำลังโหลด…
          </main>
        </div>
      }
    >
      <AddProjectContent />
    </Suspense>
  );
}
