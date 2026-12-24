# Login ผ่านหน้ากลางของคณะ (`/callback`)

ผู้ใช้ login SSO จุฬาที่หน้ากลางของคณะ (WelcomeSci.php) แล้วกดการ์ดของระบบเรา
หน้ากลางจะ POST ฟอร์มมาที่ `https://www.acadservice.sc.chula.ac.th/callback`

```
หน้ากลาง ── POST STAFF_id, STAFF_fullname, STAFF_email (+ ts, sig) ──▶ /callback
                                                                       │ 1. ตรวจ IP (ถ้าตั้ง SSO_ALLOWED_IP_PREFIXES)
                                                                       │ 2. ตรวจลายเซ็น (ถ้าตั้ง SSO_CALLBACK_SECRET)
                                                                       │ 3. STAFF_id ต้องมีใน faculty_staff และอีเมลต้องตรง
                                                                       │ 4. สร้าง/อัปเดต User (จับคู่ด้วยอีเมล)
                                                                       │ 5. บันทึก SsoLoginLog
                                                                       ▼
                                                     cookie acad_session (8 ชม.) → redirect ไป /
```

| Route                      | ทำอะไร                                                                   |
| -------------------------- | ------------------------------------------------------------------------ |
| `POST /callback`           | รับผู้ใช้จากหน้ากลาง ออก session                                         |
| `GET /callback`            | เปิดตรงๆ → พาไปหน้า login กลาง                                           |
| `GET/POST /logout`         | ลบ session → พาไปหน้า login กลาง                                         |
| `GET /api/auth/me`         | ตอบ 200 เสมอ: `{ authRequired, devLoginEnabled, loginUrl, user, roles }` |
| `/dev/login`               | login เป็น mock actor (เฉพาะเครื่อง dev — ดูด้านล่าง)                    |
| `/settings/roles`          | งานวิจัยกำหนดบทบาทให้ผู้ใช้                                              |
| `/api/settings/user-roles` | API ของหน้าข้างบน (GET / POST / DELETE)                                  |

ในโค้ดฝั่ง server ใช้ `getSession()` จาก `lib/session.ts` และ `resolveActor()` จาก `lib/actor.ts`

## ตั้งค่า (`.env.production`)

```
SESSION_SECRET=<openssl rand -hex 32>          # บังคับ
SSO_LOGIN_URL=https://www.activities.sc.chula.ac.th/SciLogin.php
SSO_ALLOWED_IP_PREFIXES=                       # ไม่บังคับ — เว้นว่าง = ไม่จำกัด IP
SSO_CALLBACK_SECRET=                           # ตั้งเมื่อคณะเพิ่มลายเซ็นแล้ว
SSO_ALLOW_UNKNOWN_STAFF=false
AUTH_REQUIRED=false                            # true = บังคับ login ทั้งเว็บ
```

- `/callback` ต้องการข้อมูลใน `faculty_staff` (จาก [faculty-sync](faculty-sync.md)) — **ต้อง sync ครั้งแรกก่อน** ไม่อย่างนั้นทุกคนจะเข้าไม่ได้
  (หรือตั้ง `SSO_ALLOW_UNKNOWN_STAFF=true` ชั่วคราว)
- ถ้า Caddy เปิด `basic_auth` อยู่ ต้องเอาออก

## ความปลอดภัย

ฟอร์มจากหน้ากลางตอนนี้**ไม่มีลายเซ็น** และไม่ได้จำกัด IP — ใครก็ได้บนอินเทอร์เน็ตที่รู้ `STAFF_id` + อีเมลของคนอื่น ก็ปลอมตัวเป็นคนนั้นเข้ามาได้
สิ่งที่ช่วยลดความเสี่ยงตอนนี้: ต้องมีชื่อใน `faculty_staff` และอีเมลต้องตรง, log ทุกครั้งใน `SsoLoginLog`

**วิธีแก้จริง:** ขอให้คณะเพิ่มในหน้ากลาง แล้วตั้ง `SSO_CALLBACK_SECRET` ค่าเดียวกัน

```php
$secret = getenv('ACADSERVICE_SSO_SECRET');
$ts  = time();
$sig = hash_hmac('sha256', $user_id . '|' . $rows_result['STAFF_email'] . '|' . $ts, $secret);
```

```html
<input type="hidden" name="ts" value="<?php echo $ts; ?>" />
<input type="hidden" name="sig" value="<?php echo $sig; ?>" />
```

ลายเซ็นมีอายุ 120 วินาที (เวลาเซิร์ฟเวอร์สองฝั่งต้องตรงกัน)

## บังคับ login (`AUTH_REQUIRED`)

| ค่า                             | พฤติกรรม                                                                                                                                                          |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ไม่ตั้ง / `false` (ค่าเริ่มต้น) | เหมือนก่อนมี login — dropdown เลือก mock actor ได้ทุกบทบาท                                                                                                        |
| `true`                          | `proxy.ts` กันทุกหน้า (redirect ไปหน้า login กลาง) และทุก API (401) ยกเว้น `/callback`, `/logout`, `/api/auth/me`, `/api/integrations/faculty-sync`, `/dev/login` |

เมื่อ `AUTH_REQUIRED=true` ฝั่ง API ตรวจผ่าน `resolveActor()`:

- **session จริง** (เข้าจากหน้ากลาง) — ผู้ใช้คือคนที่ login เสมอ ไม่สน `actorUserId` จากหน้าเว็บ
  และ `actorRole` ต้องเป็นบทบาทที่คนนั้นได้รับ ไม่อย่างนั้น 403
  - การกระทำในบทบาท `USER` ต้องเป็นหัวหน้า/รองหัวหน้าโครงการนั้น
  - โครงการใหม่ → หัวหน้าโครงการ = คนที่ login
- **dev session** (`/dev/login`) — ต้อง login แต่ยังเลือก mock actor ได้ทุกบทบาท

dropdown บทบาทบนหน้าเว็บจะแสดงเฉพาะบทบาทของคนที่ login (มาจาก `/api/auth/me`)

## บทบาทของผู้ใช้

| บทบาท                                                       | ได้มาจาก                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------- |
| `USER`                                                      | ทุกคนที่ login                                                  |
| ภาควิชาวิทยาศาสตร์                                          | ถูกตั้งเป็นหัวหน้าภาคที่หน้าสรุปโครงการ                         |
| อื่นๆ (งานวิจัย, รองคณบดีฝ่ายวิจัย, งานแผน, งานคลัง, กายภาพ) | ตาราง `UserRoleAssignment` — งานวิจัยกำหนดที่ `/settings/roles` |

งานวิจัยคนแรกต้องกำหนดผ่าน script (ผู้ใช้ต้องมีใน `faculty_staff` หรือเคย login แล้ว):

```bash
# เครื่อง dev
npx tsx scripts/assign-role.ts someone@chula.ac.th งานวิจัย
# บน server
docker compose -f compose.prod.yml run --rm migrate npx tsx scripts/assign-role.ts someone@chula.ac.th งานวิจัย
```

### อีเมลแจ้งเตือน

ผู้รับอีเมลแต่ละฝ่าย = **ทุกคนที่ได้บทบาทนั้น** ใน `/settings/roles` (ไม่มีหน้าตั้งค่าอีเมลแยกแล้ว)
เจ้าของโครงการ → หัวหน้าโครงการ, หัวหน้าภาค → ตามที่กำหนดในหน้าสรุปโครงการ
ฝ่ายที่ยังไม่มีใครได้บทบาทจะไม่ได้รับอีเมล (โหมดเดิมที่ไม่บังคับ login ยังส่งไปอีเมล mock)

## พัฒนาบนเครื่องตัวเอง (`/dev/login`)

นักพัฒนาไม่มีบัญชีในหน้ากลาง ให้ใช้ dev login แทน ใน `.env`:

```
AUTH_REQUIRED=true
DEV_LOGIN_ENABLED=true
SESSION_SECRET=<ข้อความสุ่ม อย่างน้อย 32 ตัวอักษร>
```

เปิด `http://localhost:3000/dev/login` → เลือก mock actor → ระบบออก session แบบ dev
(หรือไม่ตั้ง `AUTH_REQUIRED` เลย ก็ใช้แบบเดิมได้โดยไม่ต้อง login)

`DEV_LOGIN_ENABLED` **ใช้ไม่ได้บนโดเมน production** (`acadservice.sc.chula.ac.th`) แม้จะตั้งไว้ — `/dev/login` จะตอบ 404

## ขั้นตอนเปิดใช้บน production

1. `prisma migrate deploy` (ตาราง faculty_staff, SsoLoginLog, UserRoleAssignment)
2. ตั้ง env: `SESSION_SECRET`, `FACULTY_*` (ดู [faculty-sync](faculty-sync.md))
3. sync รายชื่อครั้งแรก
4. ลองเข้าจากการ์ดในหน้ากลาง → ต้องเห็นชื่อตัวเองที่มุมขวาบน
5. กำหนดงานวิจัยคนแรกด้วย `scripts/assign-role.ts` แล้วให้เขากำหนดคนอื่นต่อที่ `/settings/roles`
6. ตั้ง `AUTH_REQUIRED=true` แล้ว restart
