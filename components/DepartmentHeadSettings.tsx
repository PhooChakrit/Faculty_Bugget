"use client";

import { useEffect, useState } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { departmentOptions } from "@/lib/departments";

type Person = { id: string; email: string; name: string | null };
type HeadAssignment = {
  department: string;
  headUser: Person;
  assignedByUser: Person;
};

const API = "/api/departments/head-assignment";

/** กำหนดหัวหน้าภาคของแต่ละภาควิชา — ผู้อนุมัติขั้นแรกของโครงการในภาคนั้น (เฉพาะงานวิจัย) */
export function DepartmentHeadSettings({
  actorRole,
  actorUserId,
  users,
}: {
  actorRole: string;
  actorUserId: string;
  users: Person[];
}) {
  const [heads, setHeads] = useState<HeadAssignment[] | null>(null);
  const [department, setDepartment] = useState(departmentOptions[0].value);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    fetch(API, { cache: "no-store" })
      .then((res) => res.json())
      .catch(() => null)
      .then((json) => {
        if (cancelled) return;
        if (json?.success) setHeads(json.data);
        else setError(json?.error ?? "โหลดรายชื่อหัวหน้าภาคไม่สำเร็จ");
      });
    return () => {
      cancelled = true;
    };
  }, [version]);

  const send = async (method: "POST" | "DELETE", body: object) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(API, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, actorRole, actorUserId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error ?? "บันทึกไม่สำเร็จ");
        return false;
      }
      setVersion((v) => v + 1);
      return true;
    } catch {
      setError("บันทึกไม่สำเร็จ");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const headOf = (value: string) => heads?.find((h) => h.department === value);
  const current = headOf(department);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim()) return;
    if (await send("POST", { department, email: email.trim() })) setEmail("");
  };

  const handleRemove = async (value: string, label: string) => {
    if (
      !window.confirm(
        `ลบหัวหน้าของ${label}?\nโครงการของภาคนี้จะไม่มีผู้อนุมัติขั้นแรกจนกว่าจะกำหนดใหม่`,
      )
    ) {
      return;
    }
    await send("DELETE", { department: value });
  };

  return (
    <Card className="gap-4 overflow-hidden p-6">
      <div>
        <h2 className="text-lg font-semibold text-slate-900">หัวหน้าภาควิชา</h2>
        <p className="text-sm text-slate-500">
          ผู้อนุมัติขั้นแรกของโครงการในภาคนั้น ภาคละ 1 คน
        </p>
      </div>

      <form onSubmit={handleSave} className="flex flex-wrap items-end gap-3">
        <div>
          <label
            htmlFor="head-department"
            className="mb-1 block text-sm font-medium"
          >
            ภาควิชา
          </label>
          <select
            id="head-department"
            value={department}
            onChange={(e) => setDepartment(e.target.value)}
            className="h-9 min-w-48 rounded border border-slate-200 bg-white px-3 text-sm"
          >
            {departmentOptions.map((d) => (
              <option key={d.value} value={d.value}>
                {d.label}
              </option>
            ))}
          </select>
        </div>
        <div className="min-w-64 flex-1">
          <label
            htmlFor="head-email"
            className="mb-1 block text-sm font-medium"
          >
            อีเมลหัวหน้าภาค
          </label>
          <Input
            id="head-email"
            type="email"
            list="head-email-options"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="พิมพ์ชื่อหรืออีเมลเพื่อค้นหา"
            autoComplete="off"
            required
          />
          <datalist id="head-email-options">
            {users.map((u) => (
              <option key={u.id} value={u.email}>
                {u.name ?? u.email}
              </option>
            ))}
          </datalist>
        </div>
        <Button type="submit" disabled={busy || heads === null}>
          {current ? "เปลี่ยนหัวหน้าภาค" : "กำหนดหัวหน้าภาค"}
        </Button>
      </form>

      {error && (
        <div
          role="alert"
          className="rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700"
        >
          {error}
        </div>
      )}

      {heads && (
        <table className="w-full text-sm">
          <thead className="bg-slate-100 text-left text-slate-600">
            <tr>
              <th className="px-4 py-2">ภาควิชา</th>
              <th className="px-4 py-2">หัวหน้าภาค</th>
              <th className="px-4 py-2">กำหนดโดย</th>
              <th className="px-4 py-2" />
            </tr>
          </thead>
          <tbody>
            {departmentOptions.map((d) => {
              const item = headOf(d.value);
              return (
                <tr key={d.value} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-medium">{d.label}</td>
                  <td className="px-4 py-2">
                    {item ? (
                      <>
                        <div>{item.headUser.name || "-"}</div>
                        <div className="text-xs text-slate-500">
                          {item.headUser.email}
                        </div>
                      </>
                    ) : (
                      <span className="text-amber-700">ยังไม่กำหนด</span>
                    )}
                  </td>
                  <td className="px-4 py-2 text-slate-500">
                    {item
                      ? item.assignedByUser.name || item.assignedByUser.email
                      : "-"}
                  </td>
                  <td className="px-4 py-2 text-right">
                    {item && (
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={busy}
                        onClick={() => handleRemove(d.value, d.label)}
                      >
                        ลบ
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </Card>
  );
}
