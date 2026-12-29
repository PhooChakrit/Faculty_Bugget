/** กติกาของมติที่ประชุม — ใช้ร่วมกันทั้ง API และหน้าเว็บ */

export type MeetingType = "BOARD" | "DEAN";

// สถานะที่บันทึก/แก้ไขมติแต่ละประเภทได้ (ก่อนถึงขั้น และหลังปิดโครงการ บันทึกไม่ได้)
const RECORDABLE_STATUSES: Record<MeetingType, readonly string[]> = {
  BOARD: ["STATUS_3", "STATUS_4", "STATUS_5", "STATUS_6", "STATUS_7"],
  DEAN: ["STATUS_4", "STATUS_5", "STATUS_6", "STATUS_7"],
};

export function canRecordMeeting(
  type: MeetingType,
  statusCode: string | null | undefined,
): boolean {
  return !!statusCode && RECORDABLE_STATUSES[type].includes(statusCode);
}

/**
 * มติที่ใช้แสดง/แก้ไขของแต่ละประเภท: มติที่ใช้เปลี่ยนสถานะก่อน
 * ถ้าไม่มีใช้รายการล่าสุด (รายการต้องเรียงตามวันที่จากเก่าไปใหม่)
 */
export function pickMeeting<
  M extends { type: MeetingType; decisionStatusCode?: string | null },
>(meetings: readonly M[], type: MeetingType): M | undefined {
  const ofType = meetings.filter((meeting) => meeting.type === type);
  return (
    ofType.findLast((meeting) => meeting.decisionStatusCode) ?? ofType.at(-1)
  );
}
