import React from "react";
import { useFormContext } from "react-hook-form";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Plus, Trash2 } from "lucide-react";
import { FormData, Notes, IncomeItem } from "../../types";
import { InfoModal } from "@/components/InfoModal";
import { MoneyInput } from "../MoneyInput";
import type { FormDataSchemaType } from "../../project-sync";
import { ExcelImportControl } from "@/features/view-project/components/ExcelImportControl";

interface BudgetAndNotesSectionProps {
  formData: FormData;
  handleChange: (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
  ) => void;
  setFormData: React.Dispatch<React.SetStateAction<FormData>>;
  notes: Notes;
  setNotes: React.Dispatch<React.SetStateAction<Notes>>;
  projectId?: string;
}

export function BudgetAndNotesSection({
  formData,
  handleChange,
  setFormData,
  notes,
  setNotes,
  projectId,
}: BudgetAndNotesSectionProps) {
  const {
    formState: { errors },
  } = useFormContext<FormDataSchemaType>();

  const fieldError = (message: string | undefined) =>
    message ? <p className="mt-1 text-xs text-red-500">{message}</p> : null;

  const toNum = (v: string | undefined) =>
    Number((v ?? "").replace(/,/g, "") || 0);

  const fmtTotal = (n: number) =>
    n.toLocaleString("en-US", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });

  const calculateBudgetSourceTotal = () =>
    fmtTotal(
      toNum(formData.budgetSourceExtGov) +
        toNum(formData.budgetSourceExtPrivate) +
        toNum(formData.budgetSourceExtForeign) +
        toNum(formData.budgetSourceInternal),
    );

  const calculateIncomeTotal = () => {
    const supportTotal = formData.incomeSupportItems.reduce(
      (sum: number, item: IncomeItem) => sum + toNum(item.amount),
      0,
    );
    const registrationTotal = formData.incomeRegistrationItems.reduce(
      (sum: number, item: IncomeItem) => sum + toNum(item.amount),
      0,
    );
    const customTotal = (formData.customIncomeCategories || []).reduce(
      (sum: number, cat) =>
        sum + cat.items.reduce((s, item) => s + toNum(item.amount), 0),
      0,
    );
    return fmtTotal(supportTotal + registrationTotal + customTotal);
  };

  const calculateExpenseTotal = () =>
    fmtTotal(
      toNum(formData.expenseRemuneration) +
        toNum(formData.expenseSupplies) +
        toNum(formData.expenseMaterials) +
        toNum(formData.expenseUtilities) +
        toNum(formData.expenseSubsidy) +
        toNum(formData.expenseReserve),
    );

  // Income Support items handlers
  const addIncomeSupportItem = () => {
    setFormData((prev) => ({
      ...prev,
      incomeSupportItems: [
        ...prev.incomeSupportItems,
        { id: Date.now(), name: "", amount: "" },
      ],
    }));
  };

  const removeIncomeSupportItem = (id: number) => {
    if (formData.incomeSupportItems.length > 1) {
      setFormData((prev) => ({
        ...prev,
        incomeSupportItems: prev.incomeSupportItems.filter(
          (item) => item.id !== id,
        ),
      }));
    }
  };

  const updateIncomeSupportItem = (
    id: number,
    field: keyof IncomeItem,
    value: string,
  ) => {
    setFormData((prev) => ({
      ...prev,
      incomeSupportItems: prev.incomeSupportItems.map((item) =>
        item.id === id ? { ...item, [field]: value } : item,
      ),
    }));
  };

  // Income Registration items handlers
  const addIncomeRegistrationItem = () => {
    setFormData((prev) => ({
      ...prev,
      incomeRegistrationItems: [
        ...prev.incomeRegistrationItems,
        { id: Date.now(), name: "", amount: "" },
      ],
    }));
  };

  const removeIncomeRegistrationItem = (id: number) => {
    if (formData.incomeRegistrationItems.length > 1) {
      setFormData((prev) => ({
        ...prev,
        incomeRegistrationItems: prev.incomeRegistrationItems.filter(
          (item) => item.id !== id,
        ),
      }));
    }
  };

  const updateIncomeRegistrationItem = (
    id: number,
    field: keyof IncomeItem,
    value: string,
  ) => {
    setFormData((prev) => ({
      ...prev,
      incomeRegistrationItems: prev.incomeRegistrationItems.map((item) =>
        item.id === id ? { ...item, [field]: value } : item,
      ),
    }));
  };

  // Custom Income Categories handlers
  const addCustomIncomeCategory = () => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: [
        ...(prev.customIncomeCategories || []),
        {
          id: Date.now(),
          categoryName: "",
          items: [{ id: Date.now() + 1, name: "", amount: "" }],
        },
      ],
    }));
  };

  const removeCustomIncomeCategory = (categoryId: number) => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: (prev.customIncomeCategories || []).filter(
        (cat) => cat.id !== categoryId,
      ),
    }));
  };

  const updateCustomIncomeCategoryName = (
    categoryId: number,
    value: string,
  ) => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: (prev.customIncomeCategories || []).map((cat) =>
        cat.id === categoryId ? { ...cat, categoryName: value } : cat,
      ),
    }));
  };

  const addCustomIncomeItem = (categoryId: number) => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: (prev.customIncomeCategories || []).map((cat) =>
        cat.id === categoryId
          ? {
              ...cat,
              items: [...cat.items, { id: Date.now(), name: "", amount: "" }],
            }
          : cat,
      ),
    }));
  };

  const removeCustomIncomeItem = (categoryId: number, itemId: number) => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: (prev.customIncomeCategories || []).map((cat) =>
        cat.id === categoryId
          ? { ...cat, items: cat.items.filter((item) => item.id !== itemId) }
          : cat,
      ),
    }));
  };

  const updateCustomIncomeItem = (
    categoryId: number,
    itemId: number,
    field: keyof IncomeItem,
    value: string,
  ) => {
    setFormData((prev) => ({
      ...prev,
      customIncomeCategories: (prev.customIncomeCategories || []).map((cat) =>
        cat.id === categoryId
          ? {
              ...cat,
              items: cat.items.map((item) =>
                item.id === itemId ? { ...item, [field]: value } : item,
              ),
            }
          : cat,
      ),
    }));
  };

  return (
    <Card>
      <CardContent className="space-y-6">
        {/* Budget Sources Section */}
        <div>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="font-medium">งบประมาณ</h3>
            {projectId && <ExcelImportControl projectId={projectId} />}
          </div>
          <div>
            <table className="w-full">
              <thead className="bg-muted rounded-t-lg">
                <tr>
                  <th className="text-left p-3">รายละเอียด</th>
                  <th className="text-left p-3 w-48">จำนวนเงิน (บาท)</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-3">ภายนอกภาครัฐ</td>
                  <td className="p-3">
                    <MoneyInput
                      id="budgetSourceExtGov"
                      name="budgetSourceExtGov"
                      value={formData.budgetSourceExtGov}
                      onChange={handleChange}
                    />
                  </td>
                </tr>
                <tr>
                  <td className="p-3">ภายนอกภาคเอกชน</td>
                  <td className="p-3">
                    <MoneyInput
                      id="budgetSourceExtPrivate"
                      name="budgetSourceExtPrivate"
                      value={formData.budgetSourceExtPrivate}
                      onChange={handleChange}
                    />
                  </td>
                </tr>
                <tr>
                  <td className="p-3">ภายนอกต่างประเทศ</td>
                  <td className="p-3">
                    <MoneyInput
                      id="budgetSourceExtForeign"
                      name="budgetSourceExtForeign"
                      value={formData.budgetSourceExtForeign}
                      onChange={handleChange}
                    />
                  </td>
                </tr>
                <tr>
                  <td className="p-3">รายได้มหาวิทยาลัย</td>
                  <td className="p-3">
                    <MoneyInput
                      id="budgetSourceInternal"
                      name="budgetSourceInternal"
                      value={formData.budgetSourceInternal}
                      onChange={handleChange}
                    />
                  </td>
                </tr>
                <tr className="bg-muted font-medium rounded-b-lg">
                  <td className="p-3">รวมงบประมาณ</td>
                  <td className="p-3">
                    <Input
                      readOnly
                      value={calculateBudgetSourceTotal()}
                      className="text-right"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Income Estimates Section */}
        <div>
          <h3 className="font-medium mb-3">
            ประมาณการรายรับ <span className="text-red-500">*</span>
          </h3>
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full">
              <thead className="bg-muted">
                <tr>
                  <th className="text-left p-3">รายละเอียด</th>
                  <th className="text-left p-3 w-48">
                    งบประมาณที่ตั้งไว้ (บาท)
                  </th>
                  <th className="p-3 w-16"></th>
                </tr>
              </thead>
              <tbody>
                {/* เงินสนับสนุน Section */}
                <tr className="bg-gray-50">
                  <td colSpan={3} className="p-3 font-medium text-gray-700">
                    <div className="flex justify-between items-center">
                      <span>เงินสนับสนุน</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addIncomeSupportItem}
                      >
                        <Plus className="w-4 h-4 mr-2" />
                        เพิ่มรายการ
                      </Button>
                    </div>
                  </td>
                </tr>
                {formData.incomeSupportItems.map((item, index) => (
                  <tr key={item.id}>
                    <td className="p-3 pl-6">
                      <div className="flex items-center gap-3">
                        <span className="text-muted-foreground w-6">
                          {index + 1}.
                        </span>
                        <Input
                          placeholder="ระบุรายละเอียด"
                          value={item.name}
                          onChange={(e) =>
                            updateIncomeSupportItem(
                              item.id,
                              "name",
                              e.target.value,
                            )
                          }
                          className="flex-1"
                        />
                      </div>
                    </td>
                    <td className="p-3">
                      <MoneyInput
                        placeholder="0"
                        value={item.amount}
                        onChange={(e) =>
                          updateIncomeSupportItem(
                            item.id,
                            "amount",
                            e.target.value,
                          )
                        }
                      />
                      {fieldError(
                        errors.incomeSupportItems?.[index]?.amount?.message,
                      )}
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => removeIncomeSupportItem(item.id)}
                        disabled={formData.incomeSupportItems.length <= 1}
                        className="text-red-500 hover:text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </td>
                  </tr>
                ))}

                {/* ค่าลงทะเบียน Section */}
                <tr className="bg-gray-50">
                  <td colSpan={3} className="p-3 font-medium text-gray-700">
                    <div className="flex justify-between items-center">
                      <span>ค่าลงทะเบียน</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={addIncomeRegistrationItem}
                      >
                        <Plus className="w-4 h-4 mr-2" />
                        เพิ่มรายการ
                      </Button>
                    </div>
                  </td>
                </tr>
                {formData.incomeRegistrationItems.map((item, index) => (
                  <tr key={item.id}>
                    <td className="p-3 pl-6">
                      <div className="flex items-center gap-3">
                        <span className="text-muted-foreground w-6">
                          {index + 1}.
                        </span>
                        <Input
                          placeholder="ระบุรายละเอียด"
                          value={item.name}
                          onChange={(e) =>
                            updateIncomeRegistrationItem(
                              item.id,
                              "name",
                              e.target.value,
                            )
                          }
                          className="flex-1"
                        />
                      </div>
                    </td>
                    <td className="p-3">
                      <MoneyInput
                        placeholder="0"
                        value={item.amount}
                        onChange={(e) =>
                          updateIncomeRegistrationItem(
                            item.id,
                            "amount",
                            e.target.value,
                          )
                        }
                      />
                      {fieldError(
                        errors.incomeRegistrationItems?.[index]?.amount
                          ?.message,
                      )}
                    </td>
                    <td className="p-3">
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        onClick={() => removeIncomeRegistrationItem(item.id)}
                        disabled={formData.incomeRegistrationItems.length <= 1}
                        className="text-red-500 hover:text-red-700 hover:bg-red-50"
                      >
                        <Trash2 className="w-4 h-4" />
                      </Button>
                    </td>
                  </tr>
                ))}

                {/* Custom Income Categories */}
                {formData.customIncomeCategories?.map(
                  (category, categoryIndex) => (
                    <React.Fragment key={category.id}>
                      <tr className="bg-gray-50 border-t">
                        <td
                          colSpan={3}
                          className="p-3 font-medium text-gray-700"
                        >
                          <div className="flex justify-between items-center gap-4">
                            <Input
                              placeholder="ระบุชื่อหัวข้อย่อย"
                              value={category.categoryName}
                              onChange={(e) =>
                                updateCustomIncomeCategoryName(
                                  category.id,
                                  e.target.value,
                                )
                              }
                              className="max-w-md bg-white border-blue-200 focus-visible:ring-blue-500"
                            />
                            <div className="flex gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => addCustomIncomeItem(category.id)}
                              >
                                <Plus className="w-4 h-4 mr-2" />
                                เพิ่มรายการ
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                onClick={() =>
                                  removeCustomIncomeCategory(category.id)
                                }
                                className="text-red-500 hover:text-red-700 hover:bg-red-50"
                              >
                                <Trash2 className="w-4 h-4" />
                              </Button>
                            </div>
                          </div>
                        </td>
                      </tr>
                      {category.items.map((item, index) => (
                        <tr key={item.id}>
                          <td className="p-3 pl-6">
                            <div className="flex items-center gap-3">
                              <span className="text-muted-foreground w-6">
                                {index + 1}.
                              </span>
                              <Input
                                placeholder="ระบุรายละเอียด"
                                value={item.name}
                                onChange={(e) =>
                                  updateCustomIncomeItem(
                                    category.id,
                                    item.id,
                                    "name",
                                    e.target.value,
                                  )
                                }
                                className="flex-1"
                              />
                            </div>
                          </td>
                          <td className="p-3">
                            <MoneyInput
                              placeholder="0"
                              value={item.amount}
                              onChange={(e) =>
                                updateCustomIncomeItem(
                                  category.id,
                                  item.id,
                                  "amount",
                                  e.target.value,
                                )
                              }
                            />
                            {fieldError(
                              errors.customIncomeCategories?.[categoryIndex]
                                ?.items?.[index]?.amount?.message,
                            )}
                          </td>
                          <td className="p-3">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              onClick={() =>
                                removeCustomIncomeItem(category.id, item.id)
                              }
                              disabled={category.items.length <= 1}
                              className="text-red-500 hover:text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="w-4 h-4" />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ),
                )}

                {/* Button to add custom category */}
                <tr>
                  <td colSpan={3} className="p-3 text-center border-t">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={addCustomIncomeCategory}
                      className="w-full border-dashed text-slate-600 hover:bg-slate-50"
                    >
                      <Plus className="w-4 h-4 mr-2" />
                      สร้างหัวข้อย่อยรายรับใหม่
                    </Button>
                  </td>
                </tr>

                <tr className="bg-muted font-medium rounded-b-lg">
                  <td className="p-3">รวมประมาณการรายรับ</td>
                  <td className="p-3">
                    <Input
                      readOnly
                      value={calculateIncomeTotal()}
                      className="text-right"
                    />
                  </td>
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Expense Estimates Section */}
        <div>
          <h3 className="font-medium mb-3">
            ประมาณการรายจ่าย <span className="text-red-500">*</span>
          </h3>
          <div className="border rounded-lg overflow-hidden">
            <table className="w-full">
              <thead className="bg-muted">
                <tr>
                  <th className="text-left p-3">รายละเอียด</th>
                  <th className="text-left p-3 w-48">
                    งบประมาณที่ตั้งไว้ (บาท)
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="p-3">หมวดค่าตอบแทน</td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseRemuneration"
                      name="expenseRemuneration"
                      value={formData.expenseRemuneration}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseRemuneration?.message)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3">หมวดค่าใช้สอย</td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseSupplies"
                      name="expenseSupplies"
                      value={formData.expenseSupplies}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseSupplies?.message)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3">หมวดค่าวัสดุ</td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseMaterials"
                      name="expenseMaterials"
                      value={formData.expenseMaterials}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseMaterials?.message)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3">
                    <span className="flex items-center gap-1">
                      หมวดสาธารณูปโภค
                      <InfoModal
                        title="หมวดสาธารณูปโภค"
                        content={
                          "เงินอุดหนุนค่าสาธารณูปโภคที่จัดสรรให้มหาวิทยาลัย เช่น ค่าไฟฟ้า ค่าไปรษณีย์ กรณีมีการใช้ห้องส่วนกลางของคณะวิทยาศาสตร์\n\nโดยทั่วไปตั้งไว้อย่างน้อยร้อยละ 5 ของรายรับจากแหล่งทุนภายนอก คำนวณค่าไฟฟ้าได้ตามประกาศจุฬาลงกรณ์มหาวิทยาลัย เรื่อง เกณฑ์การใช้และอัตราค่าใช้สถานที่ของคณะวิทยาศาสตร์ พ.ศ. 2565 (หากใช้จ่ายจริงเกิน 5% ต้องชำระตามจำนวนที่ใช้จริง กรณีไม่มีการใช้ไฟฟ้า ต้องตั้งอย่างน้อย 5%)"
                        }
                      />
                    </span>
                  </td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseUtilities"
                      name="expenseUtilities"
                      value={formData.expenseUtilities}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseUtilities?.message)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3">
                    <span className="flex items-center gap-1">
                      หมวดเงินอุดหนุน
                      <InfoModal
                        title="หมวดเงินอุดหนุน"
                        content={
                          "เงินอุดหนุนพัฒนาวิชาการ คณะวิทยาศาสตร์ ที่โครงการจัดสรรให้จากรายรับของโครงการ\n\nโดยทั่วไปตั้งไว้อย่างน้อยร้อยละ 10 ของงบประมาณรวมของโครงการ"
                        }
                      />
                    </span>
                  </td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseSubsidy"
                      name="expenseSubsidy"
                      value={formData.expenseSubsidy}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseSubsidy?.message)}
                  </td>
                </tr>
                <tr>
                  <td className="p-3">
                    <span className="flex items-center gap-1">
                      หมวดเงินสำรอง
                      <InfoModal
                        title="หมวดเงินสำรอง"
                        content={
                          "เงินสำรองทั่วไปของโครงการ สำหรับรายรับที่เหนือรายจ่าย\n\nโดยทั่วไปตั้งไว้อย่างน้อยร้อยละ 5 ของงบประมาณรวมของโครงการ\nหมายเหตุ: กรณีมีรายรับเหนือรายจ่าย ขอให้ใส่ในหมวดเงินสำรอง"
                        }
                      />
                    </span>
                  </td>
                  <td className="p-3">
                    <MoneyInput
                      id="expenseReserve"
                      name="expenseReserve"
                      value={formData.expenseReserve}
                      onChange={handleChange}
                    />
                    {fieldError(errors.expenseReserve?.message)}
                  </td>
                </tr>
                <tr className="bg-muted font-medium rounded-b-lg">
                  <td className="p-3">รวมประมาณการรายจ่าย</td>
                  <td className="p-3">
                    <Input
                      readOnly
                      value={calculateExpenseTotal()}
                      className="text-right"
                    />
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        {/* Notes Section */}
        <div className="space-y-4">
          <h3 className="font-medium">หมายเหตุ</h3>
          <div className="flex items-start space-x-3">
            <label htmlFor="note1" className="text-sm leading-relaxed">
              1.ขออนุมัติงบประมาณโครงการที่ไม่เป็นไปตามอัตราการเบิกจ่ายตามข้อบังคับจุฬาลงกรณ์ฯ
              ว่า ด้วยการให้บริการทางวิชาการ พ.ศ. 2564,
              ระเบียบจุฬาลงกรณ์มหาวิทยาลัย ว่าด้วย
              การดำเนินโครงการการให้บริการวิชาการ พ.ศ. 2564
              ประกาศจุฬาลงกรณ์มหาวิทยาลัย เรื่องเกณฑ์และอัตราการเบิกจ่าย
              ในการให้บริการทางวิชาการ พ.ศ. 2564
            </label>
          </div>
          <div className="flex items-start space-x-3">
            <label htmlFor="note4" className="text-sm leading-relaxed">
              2. ขออนุมัติถัวเฉลี่ยทุกรายการ
            </label>
          </div>
          <div className="flex items-start space-x-3">
            <Checkbox
              id="note2"
              checked={notes.note2}
              onCheckedChange={(checked) =>
                setNotes((prev) => ({
                  ...prev,
                  note2: checked as boolean,
                }))
              }
            />
            <label htmlFor="note2" className="text-sm leading-relaxed">
              3. ขออนุมัติงบประมาณรายจ่ายต่อคณะกรรมการบริหารคณะฯ ดังนี้ (ถ้ามี)
            </label>
          </div>

          <div className="flex items-start space-x-3">
            <Checkbox
              id="note3"
              checked={notes.note3}
              onCheckedChange={(checked) =>
                setNotes((prev) => ({
                  ...prev,
                  note3: checked as boolean,
                }))
              }
            />
            <label htmlFor="note3" className="text-sm leading-relaxed">
              4. ขออนุมัติงบประมาณรายจ่ายต่อคณะกรรมการการเงิน ดังนี้ (ถ้ามี)
            </label>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
