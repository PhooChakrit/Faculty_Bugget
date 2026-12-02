# Sync ข้อมูลบุคลากร (STAFF) จากฐานข้อมูลคณะ

ระบบเรา **ไปดึง (pull)** ข้อมูลบุคลากรจากตาราง `STAFF` ของคณะเดือนละครั้ง มาเก็บไว้ที่ตาราง `faculty_staff`

```
[เซิร์ฟเวอร์คณะ]                                   [www.acadservice.sc.chula.ac.th]
 MySQL: STAFF (+ AFF_DEPT / AFFILIATION สำหรับชื่อสังกัด)
        │
 acadservice_export.php  ◀── GET + X-API-Key ──────  cron (วันที่ 1 ทุกเดือน)
        │                                          │  POST /api/integrations/faculty-sync
        └────────── JSON (staff) ─────────────▶ lib/faculty-sync.ts
                                                   │
                                            Postgres: faculty_staff / FacultySyncLog
```

## 1. ส่งให้ทีมคณะ

ส่งไฟล์ [`integrations/faculty-db/acadservice_export.php`](../integrations/faculty-db/acadservice_export.php) พร้อมแจ้งว่า

1. วางไว้ **โฟลเดอร์เดียวกับ `conndb.php`** (ไฟล์ใช้ `$conn` จาก conndb.php)
2. ตั้ง API key: env `ACADSERVICE_EXPORT_API_KEY` หรือแก้ `FALLBACK_API_KEY` ในไฟล์
   (สร้างด้วย `openssl rand -hex 32` แล้วส่งให้กันทางช่องทางที่ปลอดภัย ไม่ใช่แชทกลุ่ม)
3. ถ้าได้ ให้ใส่ IP เซิร์ฟเวอร์ของเราใน `ALLOWED_IPS`
4. ต้องเปิดผ่าน **HTTPS** เท่านั้น
5. ส่ง **ลิงก์ของไฟล์** กลับมา เช่น `https://www.activities.sc.chula.ac.th/acadservice_export.php`

ไฟล์นี้อ่านอย่างเดียว (SELECT) ไม่รับ parameter จากผู้เรียก

ข้อมูลที่ส่งออก: บุคลากร**ทุกคน**ในตาราง `STAFF` (ไม่กรองสถานะ) เฉพาะ 6 ฟิลด์

| ข้อมูล      | คอลัมน์ต้นทาง                                                       |
| ----------- | ------------------------------------------------------------------- |
| รหัสพนักงาน | `STAFF_id`                                                          |
| ชื่อ        | `STAFF_fName`                                                       |
| นามสกุล     | `STAFF_lName`                                                       |
| อีเมล       | `STAFF_email`                                                       |
| ประเภท      | `UserType` (0 = ไม่มีสถานะ, 1 = อาจารย์, 2 = เจ้าหน้าที่)           |
| ภาควิชา     | `AFFILIATION.AFF_name` (ผ่าน `AFF_DEPT` แบบเดียวกับ WelcomeSci.php) |

ทดสอบว่าวางถูกแล้ว:

```bash
curl -i -H "X-API-Key: <KEY>" https://<ลิงก์ที่ได้>
```

## 2. ตั้งค่าฝั่งเรา

`.env.production`

```
FACULTY_EXPORT_URL=<ลิงก์ที่คณะให้มา>
FACULTY_EXPORT_API_KEY=<key เดียวกับฝั่ง PHP>
FACULTY_SYNC_SECRET=<openssl rand -hex 32>
```

สร้างตาราง: `docker compose -f compose.prod.yml run --rm migrate`

ตั้ง cron ตาม [deploy.md ข้อ 9](deploy.md)

## 3. สั่ง sync เอง / ดูผล

```bash
# sync ทันที
curl -X POST -H "Authorization: Bearer $FACULTY_SYNC_SECRET" http://127.0.0.1:3000/api/integrations/faculty-sync

# ประวัติ 10 ครั้งล่าสุด + จำนวนแถวใน faculty_staff
curl -H "Authorization: Bearer $FACULTY_SYNC_SECRET" http://127.0.0.1:3000/api/integrations/faculty-sync
```

## พฤติกรรม

- **ล้างแล้วใส่ใหม่ทั้งตาราง** ทุกรอบ — `faculty_staff` จะตรงกับข้อมูลของคณะ ณ เวลาที่ sync
  ห้ามแก้ข้อมูลในตารางนี้เอง และห้ามให้ตารางอื่นอ้าง foreign key มาที่ตารางนี้
- ชื่อคอลัมน์ใน Postgres ตรงกับต้นทาง (`STAFF_id`, `STAFF_fName`, `UserType`, `AFF_name`) ส่วนใน Prisma ใช้ชื่อ camelCase
- ถ้าได้ 0 แถว หรือ JSON ผิดรูป จะยกเลิกทั้งรอบ ข้อมูลเดิมไม่เปลี่ยน และบันทึก `FAILED` ใน `FacultySyncLog`
- ทุกอย่างอยู่ใน transaction เดียว — สำเร็จทั้งหมดหรือไม่เปลี่ยนเลย
