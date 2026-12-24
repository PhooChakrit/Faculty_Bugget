"use client";

import { useCallback, useEffect, useRef } from "react";

const POLL_MS = 5000;

type Options = {
  /** โหลดข้อมูลของหน้า · silent = โหลดเบื้องหลัง ห้ามขึ้นหน้าโหลดหรือ alert · คืน false ถ้าโหลดไม่สำเร็จ */
  load: (silent: boolean) => Promise<boolean>;
  /** ดูเฉพาะโครงการนี้ (ไม่ใส่ = ทุกโครงการ) */
  projectId?: string;
  /** หยุดชั่วคราวระหว่างที่ผู้ใช้กำลังพิมพ์หรือบันทึก */
  paused?: boolean;
  /** false = หน้าโหลดข้อมูลครั้งแรกเอง */
  loadOnMount?: boolean;
};

/**
 * ให้หน้าเว็บตามการเปลี่ยนแปลงของคนอื่นเอง โดยไม่ต้องกดรีเฟรช
 * ถาม /api/changes ทุก 5 วินาที (เบามาก) และเรียก load เฉพาะเมื่อมีอะไรเปลี่ยน
 * หยุดถามเมื่อซ่อนแท็บ และถามทันทีเมื่อกลับมา
 */
export function useLiveRefresh({
  load,
  projectId,
  paused = false,
  loadOnMount = true,
}: Options) {
  const loadRef = useRef(load);
  const tokenRef = useRef<string | null>(null);
  const startedRef = useRef(!loadOnMount);
  const runningRef = useRef(false);
  const signedOutRef = useRef(false);

  useEffect(() => {
    loadRef.current = load;
  });

  const check = useCallback(
    async (force = false) => {
      if (runningRef.current) return;
      runningRef.current = true;
      try {
        // อ่าน token ก่อนโหลดข้อมูลเสมอ — ถ้ามีคนแก้ระหว่างโหลด รอบหน้าจะเห็นว่าเปลี่ยน
        let token: string | null = null;
        if (!signedOutRef.current) {
          try {
            const query = projectId
              ? `?projectId=${encodeURIComponent(projectId)}`
              : "";
            const response = await fetch(`/api/changes${query}`, {
              cache: "no-store",
            });
            if (response.status === 401) signedOutRef.current = true;
            if (response.ok) token = (await response.json()).token;
          } catch {
            // เน็ตหลุดชั่วคราว — รอบหน้าลองใหม่
          }
        }

        if (!startedRef.current) {
          startedRef.current = true;
          if (await loadRef.current(false)) tokenRef.current = token;
          return;
        }
        if (token === null && !force) return;
        if (!force && !loadOnMount && tokenRef.current === null) {
          tokenRef.current = token;
          return;
        }
        if (!force && token === tokenRef.current) return;
        if (await loadRef.current(true)) tokenRef.current = token;
      } finally {
        runningRef.current = false;
      }
    },
    [projectId, loadOnMount],
  );

  useEffect(() => {
    if (paused) return;
    const checkIfVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    // ครั้งแรกโหลดเสมอ แม้เปิดเป็นแท็บเบื้องหลัง
    if (startedRef.current) checkIfVisible();
    else check();

    const timer = window.setInterval(checkIfVisible, POLL_MS);
    document.addEventListener("visibilitychange", checkIfVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", checkIfVisible);
    };
  }, [check, paused]);

  /** โหลดใหม่ทันที เช่น หลังบันทึกของตัวเอง */
  return useCallback(() => check(true), [check]);
}
