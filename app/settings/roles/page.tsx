"use client";

import { useEffect, useState } from "react";
import { Sidebar } from "@/components/Sidebar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DepartmentHeadSettings } from "@/components/DepartmentHeadSettings";
import { SessionBadge } from "@/components/SessionBadge";
import { useCurrentActor } from "@/lib/use-current-actor";

type Assignment = {
  id: string;
  role: string;
  createdAt: string;
  user: { id: string; email: string; name: string | null };
  assignedByUser: { name: string | null; email: string } | null;
};

type LoggedInUser = { id: string; email: string; name: string | null };

const MANAGER_ROLE = "งานวิจัย";

export default function RoleSettingsPage() {
  const { role, setRole, currentActor, actors, me, loading, canSwitchRole } =
    useCurrentActor(MANAGER_ROLE);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [assignableRoles, setAssignableRoles] = useState<string[]>([]);
  const [users, setUsers] = useState<LoggedInUser[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [email, setEmail] = useState("");
  const [newRole, setNewRole] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isManager = role === MANAGER_ROLE;
  const actorUserId = currentActor.id;

  // เพิ่มค่านี้เพื่อโหลดรายการใหม่หลังเพิ่ม/ลบ
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (loading || !isManager) return;
    let cancelled = false;
    const params = new URLSearchParams({ actorRole: role, actorUserId });
    fetch(`/api/settings/user-roles?${params}`, { cache: "no-store" })
      .then(async (res) => ({ ok: res.ok, json: await res.json() }))
      .catch(() => ({ ok: false, json: null }))
      .then(({ ok, json }) => {
        if (cancelled) return;
        if (!ok || !json?.success) {
          setError(json?.error ?? "โหลดข้อมูลไม่สำเร็จ");
          return;
        }
        setError(null);
        setAssignments(json.data.assignments);
        setAssignableRoles(json.data.assignableRoles);
        setUsers(json.data.users ?? []);
        setNewRole((prev) => prev || json.data.assignableRoles[0] || "");
      });
    return () => {
      cancelled = true;
    };
  }, [loading, isManager, role, actorUserId, version]);

  const send = async (method: "POST" | "DELETE", body: object) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/settings/user-roles", {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...body, actorRole: role, actorUserId }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error ?? "บันทึกไม่สำเร็จ");
        return false;
      }
      setVersion((v) => v + 1);
      return true;
    } finally {
      setBusy(false);
    }
  };

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!email.trim() || !newRole) return;
    if (await send("POST", { email: email.trim(), role: newRole })) {
      setEmail("");
    }
  };

  const handleRemove = async (item: Assignment) => {
    const who = item.user.name || item.user.email;
    if (!window.confirm(`ลบบทบาท "${item.role}" ของ ${who}?`)) return;
    await send("DELETE", { id: item.id });
  };

  return (
    <div className="flex min-h-screen bg-slate-50 font-[family-name:var(--font-sarabun)]">
      <Sidebar />
      <main className="flex-1 overflow-auto p-6">
        <div className="mx-auto flex max-w-4xl flex-col gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">
                จัดการสิทธิ์ผู้ใช้
              </h1>
              <p className="text-sm text-slate-500">
                กำหนดบทบาท (งานวิจัย, งานคลัง ฯลฯ)
                ให้บุคลากรที่เข้าผ่านหน้ากลางของคณะ · และกำหนดหัวหน้าภาควิชา
              </p>
            </div>
            <div className="flex items-center gap-3">
              {canSwitchRole && (
                <select
                  value={role}
                  onChange={(e) => setRole(e.target.value as typeof role)}
                  className="h-9 rounded border border-slate-200 bg-white px-3 text-sm"
                  title="บทบาท"
                >
                  {actors.map((actor) => (
                    <option key={actor.id} value={actor.role}>
                      {actor.role}
                    </option>
                  ))}
                </select>
              )}
              <SessionBadge me={me} />
            </div>
          </div>

          {!loading && !isManager && (
            <Card className="p-6 text-sm text-slate-600">
              หน้านี้ใช้ได้เฉพาะบทบาท &quot;{MANAGER_ROLE}&quot;
            </Card>
          )}

          {isManager && (
            <>
              <Card className="p-6">
                <form
                  onSubmit={handleAdd}
                  className="flex flex-wrap items-end gap-3"
                >
                  <div className="min-w-64 flex-1">
                    <label className="mb-1 block text-sm font-medium">
                      อีเมลจุฬา
                    </label>
                    <Input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="เลือกจากรายชื่อด้านล่าง หรือพิมพ์อีเมล"
                      required
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-sm font-medium">
                      บทบาท
                    </label>
                    <select
                      value={newRole}
                      onChange={(e) => setNewRole(e.target.value)}
                      className="h-9 min-w-48 rounded border border-slate-200 bg-white px-3 text-sm"
                    >
                      {assignableRoles.map((r) => (
                        <option key={r} value={r}>
                          {r}
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button type="submit" disabled={busy}>
                    เพิ่มสิทธิ์
                  </Button>
                </form>
                {users.length > 0 && (
                  <div className="mt-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-sm font-medium">
                        ผู้ที่เคยเข้าระบบ ({users.length})
                      </span>
                      <Input
                        value={userQuery}
                        onChange={(e) => setUserQuery(e.target.value)}
                        placeholder="ค้นหาชื่อหรืออีเมล"
                        className="h-8 w-56 text-sm"
                      />
                    </div>
                    <div className="flex max-h-48 flex-wrap gap-2 overflow-auto">
                      {users
                        .filter((u) =>
                          `${u.name ?? ""} ${u.email}`
                            .toLowerCase()
                            .includes(userQuery.trim().toLowerCase()),
                        )
                        .map((u) => {
                          const selected =
                            email.trim().toLowerCase() ===
                            u.email.toLowerCase();
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => setEmail(u.email)}
                              title={u.email}
                              className={`rounded-full border px-3 py-1 text-left text-xs ${
                                selected
                                  ? "border-indigo-500 bg-indigo-50 text-indigo-700"
                                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                              }`}
                            >
                              <span className="font-medium">
                                {u.name || u.email}
                              </span>
                              {u.name && (
                                <span className="ml-1 text-slate-400">
                                  {u.email}
                                </span>
                              )}
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

                <p className="mt-2 text-xs text-slate-500">
                  ผู้ใช้ต้องมีชื่อในรายชื่อบุคลากรของคณะ (sync รายเดือน) หรือเคย
                  login แล้ว
                </p>
              </Card>

              {error && (
                <div className="rounded border border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700">
                  {error}
                </div>
              )}

              <Card className="overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-100 text-left text-slate-600">
                    <tr>
                      <th className="px-4 py-2">บทบาท</th>
                      <th className="px-4 py-2">ผู้ใช้</th>
                      <th className="px-4 py-2">กำหนดโดย</th>
                      <th className="px-4 py-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {assignments.length === 0 && (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-6 text-center text-slate-500"
                        >
                          ยังไม่มีการกำหนดบทบาท
                        </td>
                      </tr>
                    )}
                    {assignments.map((item) => (
                      <tr key={item.id} className="border-t border-slate-100">
                        <td className="px-4 py-2 font-medium">{item.role}</td>
                        <td className="px-4 py-2">
                          <div>{item.user.name || "-"}</div>
                          <div className="text-xs text-slate-500">
                            {item.user.email}
                          </div>
                        </td>
                        <td className="px-4 py-2 text-slate-500">
                          {item.assignedByUser?.name ||
                            item.assignedByUser?.email ||
                            "-"}
                        </td>
                        <td className="px-4 py-2 text-right">
                          <Button
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => handleRemove(item)}
                          >
                            ลบ
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>

              <DepartmentHeadSettings
                actorRole={role}
                actorUserId={actorUserId}
                users={users}
              />
            </>
          )}
        </div>
      </main>
    </div>
  );
}
