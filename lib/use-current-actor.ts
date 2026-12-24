"use client";

import { useEffect, useMemo, useState } from "react";
import {
  canManageProject,
  isProjectOwner,
  type ProjectOwners,
} from "@/lib/project-permissions";
import {
  isNonSubmittingRole,
  mockActorByRole,
  mockActors,
  type ActorRole,
  type MockActor,
} from "@/lib/mock-actors";

/**
 * hook กลางของหน้าเว็บ: ตอนนี้ทำงานเป็นใคร ในบทบาทอะไร
 *
 *   AUTH_REQUIRED ไม่ได้ตั้ง / dev session → mock actor แบบเดิม (เลือกได้ทุกบทบาท)
 *   session จริง (เข้าผ่านหน้ากลาง)        → ผู้ใช้คือคนที่ login เลือกได้เฉพาะบทบาทของตัวเอง
 *
 * คืนค่ารูปแบบเดียวกับ mock actor เดิม เพื่อให้หน้าเว็บเปลี่ยนน้อยที่สุด
 *   currentActor.id   → ส่งเป็น actorUserId
 *   actors            → ใช้ทำ dropdown (มี .role และ .name)
 */

export type MeData = {
  authRequired: boolean;
  devLoginEnabled: boolean;
  loginUrl: string;
  user: {
    userId: string;
    staffId: string;
    email: string;
    name: string;
    dev: boolean;
    expiresAt: string;
  } | null;
  roles: ActorRole[];
};

/** ข้อมูลคนที่ login อยู่จาก /api/auth/me (null ระหว่างโหลด) */
export function useMe(): MeData | null {
  const [me, setMe] = useState<MeData | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/auth/me", { cache: "no-store" })
      .then((r) => r.json())
      .then((json) => {
        if (!cancelled && json?.success) setMe(json.data as MeData);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return me;
}

export function useCurrentActor(initialRole: ActorRole = "USER") {
  const me = useMe();
  // null = ยังไม่ได้เลือกเอง → ใช้ค่าเริ่มต้น (dev session: บทบาทของ mock actor ที่เลือกตอน /dev/login)
  const [chosenRole, setRole] = useState<ActorRole | null>(null);

  const isRealSession = !!me?.authRequired && !!me.user && !me.user.dev;

  const actors: MockActor[] = useMemo(() => {
    if (!isRealSession || !me?.user) return mockActors;
    const user = me.user;
    const roles = me.roles.length > 0 ? me.roles : (["USER"] as ActorRole[]);
    return roles.map((r) => ({
      role: r,
      // id ต้องไม่ซ้ำสำหรับ key ของ <option> — ตัวที่ส่งไป API ใช้ currentActor.id
      id: `${user.userId}:${r}`,
      email: user.email,
      name: user.name,
    }));
  }, [isRealSession, me]);

  const devActorRole =
    me?.user?.dev && initialRole === "USER"
      ? mockActors.find((a) => a.id === me.user?.userId)?.role
      : undefined;
  const role = chosenRole ?? devActorRole ?? initialRole;

  // บทบาทที่เลือกไว้ต้องอยู่ในรายการที่มีสิทธิ์
  const effectiveRole: ActorRole = actors.some((a) => a.role === role)
    ? role
    : (actors[0]?.role ?? "USER");

  const currentActor: MockActor =
    isRealSession && me?.user
      ? {
          role: effectiveRole,
          id: me.user.userId,
          email: me.user.email,
          name: me.user.name,
        }
      : mockActorByRole[effectiveRole];

  // ซ่อนปุ่มที่ server จะปฏิเสธ — โหมดเดิม/dev session ทำได้ทุกโครงการเหมือนเดิม
  const userId = me?.user?.userId;
  const ownsProject = (project: ProjectOwners) =>
    me !== null && (!isRealSession || isProjectOwner(project, userId));
  const canManage = (project: ProjectOwners) =>
    me !== null &&
    (!isRealSession || canManageProject(project, userId, me.roles));

  return {
    ownsProject,
    // รองคณบดี งานแผน งานคลัง กายภาพ ยื่นเสนอโครงการไม่ได้
    canSubmitProject:
      me !== null &&
      (isRealSession
        ? me.roles.includes("USER")
        : !isNonSubmittingRole(effectiveRole)),
    canManage,
    role: effectiveRole,
    setRole,
    currentActor,
    actors,
    me,
    isRealSession,
    // dropdown บทบาทแสดงเฉพาะเมื่อมีให้เลือกมากกว่า 1 (session จริงที่มีบทบาทเดียวจะไม่เห็น dropdown)
    canSwitchRole: actors.length > 1,
    loading: me === null,
  };
}
