import { z } from "zod";
import prisma from "@/lib/prisma";

/**
 * ดึงบุคลากรทุกคนในตาราง STAFF (เฉพาะ รหัส ชื่อ นามสกุล อีเมล ประเภท ภาควิชา)
 * จาก acadservice_export.php บนเซิร์ฟเวอร์คณะ มาไว้ที่ตาราง faculty_staff (ล้างของเดิมแล้วใส่ใหม่ทั้งหมด)
 *
 * env:
 *   FACULTY_EXPORT_URL      ลิงก์ของ acadservice_export.php ที่คณะให้มา
 *   FACULTY_EXPORT_API_KEY  key เดียวกับที่ตั้งไว้ในไฟล์ PHP
 */

const FETCH_TIMEOUT_MS = 60_000;

// คอลัมน์ใน STAFF เป็น NOT NULL ทั้งหมด — ถ้าได้ null มาให้เป็นค่าว่าง/0
const str = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined ? "" : String(v)));
const int = z.coerce.number().int().catch(0);
const optStr = z
  .union([z.string(), z.number()])
  .nullish()
  .transform((v) => (v === null || v === undefined ? null : String(v)));

const staffSchema = z.object({
  STAFF_id: z
    .union([z.string(), z.number()])
    .transform((v) => String(v).trim())
    .pipe(z.string().min(1)),
  STAFF_fName: str,
  STAFF_lName: str,
  STAFF_email: str,
  UserType: int,
  AFF_name: optStr,
});

const exportSchema = z.object({
  success: z.literal(true),
  generatedAt: z.string().optional(),
  staff: z.array(staffSchema),
});

type StaffRow = z.infer<typeof staffSchema>;

export type FacultySyncResult = {
  logId: string;
  received: number;
  saved: number;
};

function toRecord(s: StaffRow, syncedAt: Date) {
  return {
    staffId: s.STAFF_id,
    firstName: s.STAFF_fName,
    lastName: s.STAFF_lName,
    email: s.STAFF_email,
    userType: s.UserType,
    department: s.AFF_name,
    syncedAt,
  };
}

async function fetchExport() {
  const url = process.env.FACULTY_EXPORT_URL;
  const apiKey = process.env.FACULTY_EXPORT_API_KEY;
  if (!url || !apiKey) {
    throw new Error(
      "FACULTY_EXPORT_URL และ FACULTY_EXPORT_API_KEY ต้องตั้งค่าใน environment",
    );
  }

  const res = await fetch(url, {
    method: "GET",
    headers: { "X-API-Key": apiKey, Accept: "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(
      `เซิร์ฟเวอร์คณะตอบ HTTP ${res.status}: ${text.slice(0, 200)}`,
    );
  }

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`ข้อมูลที่ได้ไม่ใช่ JSON: ${text.slice(0, 200)}`);
  }

  return exportSchema.parse(json);
}

export async function runFacultySync(
  trigger: string,
): Promise<FacultySyncResult> {
  const log = await prisma.facultySyncLog.create({ data: { trigger } });

  try {
    const data = await fetchExport();

    // ล้างแล้วใส่ใหม่ — ถ้าปลายทางพังแล้วส่งรายการว่างมา ตารางเราจะว่างตาม จึงต้องกันไว้
    if (data.staff.length === 0) {
      throw new Error(
        "ได้ข้อมูล STAFF 0 แถว — ยกเลิก sync เพื่อไม่ให้ข้อมูลเดิมหาย",
      );
    }

    const syncedAt = new Date();
    const byId = new Map<string, StaffRow>();
    for (const s of data.staff) {
      if (!byId.has(s.STAFF_id)) byId.set(s.STAFF_id, s);
    }
    const records = [...byId.values()].map((s) => toRecord(s, syncedAt));

    // อยู่ใน transaction เดียว — ถ้าพังกลางทาง ข้อมูลเดิมยังอยู่ครบ
    const saved = await prisma.$transaction(
      async (tx) => {
        await tx.facultyStaff.deleteMany();
        const { count } = await tx.facultyStaff.createMany({ data: records });
        return count;
      },
      { timeout: 5 * 60_000, maxWait: 30_000 },
    );

    await prisma.facultySyncLog.update({
      where: { id: log.id },
      data: {
        status: "SUCCESS",
        received: data.staff.length,
        saved,
        finishedAt: new Date(),
      },
    });

    return { logId: log.id, received: data.staff.length, saved };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.facultySyncLog.update({
      where: { id: log.id },
      data: {
        status: "FAILED",
        error: message.slice(0, 2000),
        finishedAt: new Date(),
      },
    });
    throw error;
  }
}
