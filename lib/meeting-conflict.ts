/** มติที่หน้าเว็บเห็นตอนเปิดฟอร์ม ใช้เทียบว่ามีคนแก้ไปก่อนหรือไม่ */
export type MeetingBase = {
  meetings: { id: string; type: "BOARD" | "DEAN"; updatedAt: string }[];
  docLink: string;
};

export function meetingBase(
  meetings:
    | { id: string; type: "BOARD" | "DEAN"; updatedAt?: string }[]
    | undefined,
  docLink: string | null | undefined,
): MeetingBase {
  return {
    meetings: (meetings ?? []).map(({ id, type, updatedAt }) => ({
      id,
      type,
      updatedAt: updatedAt ?? "",
    })),
    docLink: docLink ?? "",
  };
}

/**
 * บันทึกมติ ถ้ามีคนแก้ไปก่อนจะถามผู้ใช้ว่าจะทับหรือไม่
 * คืน "saved" หรือ "discarded" (เลือกใช้ข้อมูลล่าสุด) · โยน Error ถ้าบันทึกไม่สำเร็จ
 */
export async function saveMeetings<
  M extends { id?: string; type: "BOARD" | "DEAN" },
>(
  projectId: string,
  body: { meetings: M[] } & Record<string, unknown>,
  base: MeetingBase,
): Promise<"saved" | "discarded"> {
  let meetings = body.meetings;
  for (;;) {
    const response = await fetch(`/api/overviews/${projectId}/meetings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, meetings, base }),
    });
    if (response.ok) return "saved";

    const data = await response.json().catch(() => null);
    if (!data?.conflict) {
      throw new Error(data?.error ?? "บันทึกมติไม่สำเร็จ");
    }
    if (
      !window.confirm(
        `${data.error}\n\nตกลง = บันทึกของคุณทับ\nยกเลิก = ใช้ข้อมูลล่าสุด (สิ่งที่กรอกไว้จะหายไป)`,
      )
    ) {
      return "discarded";
    }

    // มติใหม่ของเราชนกับมติประเภทเดียวกันที่คนอื่นเพิ่งเพิ่ม → แก้รายการนั้นแทนการเพิ่มซ้ำ
    const current = data.current as MeetingBase;
    const seen = new Set(base.meetings.map((m) => m.id));
    meetings = meetings.map((m) => {
      if (m.id && !m.id.startsWith("new-")) return m;
      const added = current.meetings.find(
        (c) => c.type === m.type && !seen.has(c.id),
      );
      return added ? { ...m, id: added.id } : m;
    });
    base = current;
  }
}
