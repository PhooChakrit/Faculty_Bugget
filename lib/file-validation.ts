import JSZip from "jszip";

/**
 * ตรวจไฟล์อัปโหลดจากเนื้อไฟล์จริง — ใช้กับทุกจุดอัปโหลด
 * นามสกุลและ MIME ที่เบราว์เซอร์ส่งมาปลอมได้ จึงเชื่อเฉพาะ byte ในไฟล์
 */

export const MAX_UPLOAD_SIZE = 10 * 1024 * 1024;

export type UploadExtension =
  | "pdf"
  | "doc"
  | "docx"
  | "xls"
  | "xlsx"
  | "csv"
  | "jpg"
  | "jpeg"
  | "png";

const CONTENT_TYPES: Record<UploadExtension, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

const startsWith = (buffer: Buffer, bytes: number[]) =>
  bytes.every((byte, i) => buffer[i] === byte);

// ไฟล์ Office รุ่นเก่า (.doc, .xls) เป็น OLE2 compound file
const OLE2 = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** ไฟล์ Office รุ่นใหม่คือ zip ที่ต้องมีไฟล์หลักของชนิดนั้นอยู่ข้างใน */
async function isOfficeZip(buffer: Buffer, mainPart: string) {
  try {
    const zip = await JSZip.loadAsync(buffer);
    return !!zip.file("[Content_Types].xml") && !!zip.file(mainPart);
  } catch {
    return false;
  }
}

/** CSV ไม่มี signature — รับเฉพาะข้อความ (UTF-8 หรือ TIS-620) ที่ไม่มี byte ของไฟล์ไบนารี */
function isText(buffer: Buffer) {
  // UTF-16 มี BOM นำหน้าและมี byte 0 เป็นปกติ
  if (startsWith(buffer, [0xff, 0xfe]) || startsWith(buffer, [0xfe, 0xff])) {
    return true;
  }
  return buffer.every(
    (byte) => byte >= 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d,
  );
}

async function matchesContent(buffer: Buffer, extension: UploadExtension) {
  switch (extension) {
    case "pdf":
      return startsWith(buffer, [0x25, 0x50, 0x44, 0x46, 0x2d]); // %PDF-
    case "doc":
    case "xls":
      return startsWith(buffer, OLE2);
    case "docx":
      return isOfficeZip(buffer, "word/document.xml");
    case "xlsx":
      return isOfficeZip(buffer, "xl/workbook.xml");
    case "csv":
      return isText(buffer);
    case "jpg":
    case "jpeg":
      return startsWith(buffer, [0xff, 0xd8, 0xff]);
    case "png":
      return startsWith(
        buffer,
        [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
      );
  }
}

export type UploadResult =
  | { ok: true; buffer: Buffer<ArrayBuffer>; contentType: string }
  | { ok: false; error: string };

export async function readUpload(
  file: File,
  allowed: readonly UploadExtension[],
): Promise<UploadResult> {
  const name = file.name.toLowerCase();
  const extension = allowed.find((ext) => name.endsWith(`.${ext}`));
  if (!extension) {
    return {
      ok: false,
      error: `รองรับเฉพาะไฟล์ ${allowed.map((ext) => `.${ext}`).join(", ")}`,
    };
  }
  if (file.size === 0) return { ok: false, error: "ไฟล์ว่างเปล่า" };
  if (file.size > MAX_UPLOAD_SIZE) {
    return { ok: false, error: "ไฟล์ต้องมีขนาดไม่เกิน 10 MB" };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  if (!(await matchesContent(buffer, extension))) {
    return {
      ok: false,
      error: `เนื้อไฟล์ไม่ใช่ .${extension} จริง หรือไฟล์เสียหาย`,
    };
  }

  // ชนิดไฟล์ที่เก็บ กำหนดจากนามสกุลที่ตรวจแล้ว ไม่ใช้ค่าจาก client
  return { ok: true, buffer, contentType: CONTENT_TYPES[extension] };
}
