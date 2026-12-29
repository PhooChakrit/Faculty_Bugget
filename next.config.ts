import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  experimental: {
    // proxy.ts ตัด body ที่ 10MB โดยปริยาย ทำให้ไฟล์ขนาดใกล้เพดานอัปโหลดพัง
    // เผื่อให้เกิน MAX_UPLOAD_SIZE เพื่อให้ route เป็นคนตรวจและตอบข้อความเอง
    proxyClientMaxBodySize: "12mb",
  },
};

export default nextConfig;
