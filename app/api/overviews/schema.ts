import { z } from "zod";
import { actorRoles } from "@/lib/mock-actors";

// Query parameters for listing overviews
export const listOverviewsQuerySchema = z.object({
  page: z.coerce.number().min(1).default(1),
  limit: z.coerce.number().min(1).max(1000).default(100),
  department: z.string().optional(),
  search: z.string().optional(),
  status: z.string().optional(),
});

// Update field request schema
export const updateFieldSchema = z.object({
  field: z.enum([
    "_projectStatus",
    "vendorCode",
    "_costCenter",
    "_maintenanceFee",
    "_electricityFeeActual",
    "_internalReviewChecked",
  ]),
  value: z.string(),
  /** ค่าที่ผู้ใช้เห็นตอนเริ่มแก้ — ไม่ตรงกับค่าปัจจุบัน = มีคนแก้ไปก่อน (409) */
  expectedValue: z.string().optional(),
  actorRole: z.enum(actorRoles).optional(),
  actorUserId: z.string().optional(),
});

// Meeting record schema
export const meetingRecordSchema = z.object({
  id: z.string().optional(), // Optional for new meetings
  type: z.enum(["BOARD", "DEAN"]),
  no: z.string().min(1, "กรุณาระบุครั้งที่"),
  date: z.string().min(1, "กรุณาระบุวันที่"),
  purpose: z.string().optional(),
  decisionStatusCode: z.enum(["STATUS_4", "STATUS_5"]).nullable().optional(),
});

// Update meetings request schema
export const updateMeetingsSchema = z.object({
  meetings: z.array(meetingRecordSchema).min(0),
  deanApprovalLink: z.string().optional(),
  /** มติที่ผู้ใช้เห็นตอนเปิดฟอร์ม — ไม่ตรงกับปัจจุบัน = มีคนแก้ไปก่อน (409) */
  base: z
    .object({
      meetings: z.array(z.object({ id: z.string(), updatedAt: z.string() })),
      docLink: z.string(),
    })
    .optional(),
  actorRole: z.enum(actorRoles).optional(),
  actorUserId: z.string().optional(),
});

export const deleteMeetingSchema = z.object({
  meetingId: z.string().min(1),
  actorRole: z.enum(actorRoles).optional(),
  actorUserId: z.string().optional(),
});

export type ListOverviewsQuery = z.infer<typeof listOverviewsQuerySchema>;
export type UpdateFieldInput = z.infer<typeof updateFieldSchema>;
export type MeetingRecord = z.infer<typeof meetingRecordSchema>;
export type UpdateMeetingsInput = z.infer<typeof updateMeetingsSchema>;
