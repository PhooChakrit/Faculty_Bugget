# คู่มือการติดตั้งระบบโครงการบริการวิชาการ

เครื่องที่ใช้งานจริง: `acadservice.sc.chula.ac.th` — Ubuntu 26.04, IP `161.200.118.38`, SSH port `212`

โครงสร้าง: `Caddy (HTTPS :443)` → `web (Next.js, 127.0.0.1:3000)` → `db (PostgreSQL ใน Docker network)`

ผู้ใช้เข้าระบบผ่านหน้ากลางของคณะเท่านั้น (ดูข้อ 6 และ [sso-callback.md](sso-callback.md))

## ความต้องการของเครื่องแม่ข่าย

| รายการ | ความต้องการ |
| --- | --- |
| ระบบปฏิบัติการ | Ubuntu Server ที่ติดตั้ง Docker Engine และ Docker Compose v2 ได้ (ใช้งานจริงบน 26.04) |
| CPU | 2 cores ขึ้นไป (ค่าแนะนำ) |
| RAM | 4 GB ขึ้นไป (ค่าแนะนำ — ช่วง build ใช้มากกว่าช่วงใช้งานปกติ) |
| พื้นที่ดิสก์ | ว่าง 40 GB ขึ้นไป (ค่าแนะนำ — ไฟล์แนบทั้งหมดเก็บในฐานข้อมูล จึงโตตามการใช้งาน) |
| สิทธิ์ | บัญชีที่ใช้ `sudo` ได้ |
| โดเมน | DNS ของ `acadservice.sc.chula.ac.th` และ `www.` ชี้มาที่เครื่องนี้ |

ค่าแนะนำเป็นค่าประมาณสำหรับเริ่มต้น ไม่ได้มาจากการทดสอบโหลด

ซอฟต์แวร์ที่ติดตั้งบนเครื่อง: git, Docker, Docker Compose v2, Caddy, cron, curl
ส่วน Node.js 22 และ PostgreSQL 16 อยู่ใน Docker image ไม่ต้องติดตั้งเอง

| ทิศทาง | Port | ใช้ทำอะไร |
| --- | --- | --- |
| เข้า | 212/tcp | SSH |
| เข้า | 80, 443/tcp | เว็บ (80 ใช้ออกใบรับรองและพาไป HTTPS) |
| ออก | 443/tcp | GitHub, Docker Hub, npm, Let's Encrypt, เว็บคณะ (`www.activities.sc.chula.ac.th`) |
| ออก | 587/tcp | ส่งอีเมล (SMTP) |

## 0. ติดตั้งครั้งแรก
```bash
sudo apt update
sudo apt install -y git curl docker.io docker-compose-v2 caddy cron
sudo systemctl enable --now docker cron
sudo ufw allow 212/tcp     # SSH อยู่ที่ 212 ไม่ใช่ 22
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

## 1. ดึงโค้ด
```bash
sudo mkdir -p /srv/faculty-budget && sudo chown $USER: /srv/faculty-budget
git clone https://github.com/PhooChakrit/Faculty_Bugget.git /srv/faculty-budget
cd /srv/faculty-budget
```
ถ้า repo เป็น private ให้ใช้ Deploy key (read-only) โดยให้เจ้าของ repo เป็นคนเพิ่ม key

## 2. ตั้งค่า environment
```bash
cp env.production.example .env.production
chmod 600 .env.production
openssl rand -hex 24        # เอาไปใส่ POSTGRES_PASSWORD และใน DATABASE_URL
nano .env.production
```

| ตัวแปร | ค่า |
| --- | --- |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | บัญชีและชื่อฐานข้อมูล (มีผลเฉพาะตอนสร้างฐานข้อมูลครั้งแรก) |
| `DATABASE_URL` | ต้องใช้บัญชี รหัสผ่าน และชื่อฐานข้อมูลชุดเดียวกับข้างบน |
| `APP_BASE_URL` | ที่อยู่เว็บ ใช้ทำลิงก์ในอีเมล |
| `SMTP_*`, `APPROVAL_EMAIL_FROM` | บัญชีส่งอีเมล ถ้าใช้ Gmail ให้ใส่ App Password แบบติดกัน 16 ตัว — ไม่ตั้ง = ไม่ส่งอีเมล |
| `RESEARCH_SECOND_REVIEWER_EMAIL` | (ไม่บังคับ) อีเมลผู้ตรวจสอบคนที่ 2 ของงานวิจัย เว้นว่าง = ส่งให้งานวิจัยทุกคนยกเว้นคนที่กด เปลี่ยนตัวผู้ตรวจต้องแก้ค่านี้ |
| `SESSION_SECRET` | `openssl rand -hex 32` (ต้องยาวอย่างน้อย 32 ตัวอักษร) |
| `FACULTY_*` | การ sync รายชื่อบุคลากร (ข้อ 9) |
| `SSO_*` | การ login ผ่านหน้ากลาง ([sso-callback.md](sso-callback.md)) |
| `AUTH_REQUIRED` | เริ่มด้วย `false` แล้วเปิดเป็น `true` ในข้อ 6 |

- ค่าที่มีช่องว่างต้องครอบด้วย `"..."` เพราะ cron อ่านไฟล์นี้แบบ shell
- แก้ไฟล์นี้ทีหลัง ต้องรัน `sudo docker compose -f compose.prod.yml up -d web` ค่าใหม่จึงมีผล
- ห้ามตั้ง `DEV_LOGIN_ENABLED` บนเครื่องนี้

## 3. Build + สร้างตาราง
```bash
sudo docker compose -f compose.prod.yml build
sudo docker compose -f compose.prod.yml up -d db
sudo docker compose -f compose.prod.yml run --rm --build migrate
# ครั้งแรกเท่านั้น ถ้าต้องการข้อมูลตั้งต้น (ห้ามรัน seed-mock-data / seed-demo-projects บน production)
sudo docker compose -f compose.prod.yml run --rm migrate npm run seed
```

## 4. รันเว็บ
```bash
sudo docker compose -f compose.prod.yml up -d web
sudo docker compose -f compose.prod.yml ps
curl -I http://127.0.0.1:3000
```

## 5. Caddy (HTTPS อัตโนมัติ)
`/etc/caddy/Caddyfile`
```
acadservice.sc.chula.ac.th, www.acadservice.sc.chula.ac.th {
    encode zstd gzip
    reverse_proxy 127.0.0.1:3000
}
```
```bash
sudo caddy validate --config /etc/caddy/Caddyfile
sudo systemctl reload caddy
sudo journalctl -u caddy -n 50 --no-pager
```

## 6. เปิดบังคับ login

ระหว่างที่ `AUTH_REQUIRED=false` ใครเปิดเว็บก็เลือกบทบาทและทำรายการแทนทุกฝ่ายได้ จึงต้องทำข้อนี้ก่อนเปิดให้ใช้งานจริง

1. sync รายชื่อบุคลากรครั้งแรก (ข้อ 9)
2. ลองเข้าจากการ์ด "โครงการบริการวิชาการ" ในหน้ากลางของคณะ
3. กำหนดงานวิจัยคนแรก
   ```bash
   sudo docker compose -f compose.prod.yml run --rm migrate npx tsx scripts/assign-role.ts <อีเมล> งานวิจัย
   ```
4. ให้งานวิจัยกำหนดบทบาทของฝ่ายอื่นที่หน้า `/settings/roles`
5. แก้ `.env.production` เป็น `AUTH_REQUIRED=true` แล้วรัน
   ```bash
   sudo docker compose -f compose.prod.yml up -d web
   ```
6. ตรวจผล: ต้องได้ `401`
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' https://www.acadservice.sc.chula.ac.th/api/projects
   ```

ห้ามเปิด `basic_auth` ใน Caddy พร้อมกัน ผู้ใช้จะถูกถามรหัสผ่านซ้ำก่อนเข้า

## 7. อัปเดตเวอร์ชันใหม่ (อัตโนมัติ)

`scripts/auto-deploy.sh` เช็ค GitHub ทุก 5 นาที ถ้า `main` มี commit ใหม่จะ pull → build → migrate → restart web ให้เอง
(server เป็นฝ่ายดึง จึงไม่ต้องเปิดให้ GitHub เข้ามาที่ server)

ตั้งครั้งเดียว (เครื่องนี้เป็น Ubuntu minimized ต้องลง cron ก่อน):
```bash
sudo apt install -y cron && sudo systemctl enable --now cron
sudo crontab -e
```
เพิ่มบรรทัด:
```
*/5 * * * * /srv/faculty-budget/scripts/auto-deploy.sh >> /var/log/acadservice-deploy.log 2>&1
```

- **ทุกอย่างที่ merge เข้า `main` จะขึ้น production ภายใน ~5 นาที** — merge เฉพาะของที่พร้อมแล้ว
- build / migrate / เว็บไม่ตอบหลัง restart → หยุด, web ตัวเดิมยังทำงาน, ไม่ลอง commit เดิมซ้ำ (push แก้แล้วจะลองใหม่เอง)
- ดูผล: `tail -f /var/log/acadservice-deploy.log` (เงียบ = ไม่มีของใหม่)
- deploy ทันที / deploy ซ้ำ: `sudo /srv/faculty-budget/scripts/auto-deploy.sh --force`
- ปิดชั่วคราว: `sudo crontab -e` แล้วใส่ `#` หน้าบรรทัด
- ไม่แตะ `.env.production` — แก้ env แล้วต้อง `sudo docker compose -f compose.prod.yml up -d web` เอง

ทำเองแบบเดิม:
```bash
cd /srv/faculty-budget
git pull --ff-only
sudo docker compose -f compose.prod.yml build
sudo docker compose -f compose.prod.yml run --rm --build migrate
sudo docker compose -f compose.prod.yml up -d web
sudo docker image prune -f
```
> `migrate` อยู่ใน profile `tools` — `docker compose build` เฉยๆ ไม่ build ตัวนี้ จึงต้องใส่ `--build` ตอน run

## 8. สำรองและกู้คืนข้อมูล

ไฟล์แนบทั้งหมด (excel, cost center, report ฯลฯ) เก็บในฐานข้อมูล การสำรองฐานข้อมูลจึงครอบคลุมไฟล์แนบด้วย

ระบบ**ยังไม่ได้ตั้งสำรองข้อมูลอัตโนมัติ** ต้องรันเอง

### 8.1 สำรอง
```bash
sudo bash -c 'set -o pipefail; umask 077; mkdir -p /srv/backups; docker compose -f /srv/faculty-budget/compose.prod.yml exec -T db sh -c "pg_dump -U \"\$POSTGRES_USER\" \"\$POSTGRES_DB\"" | gzip > /srv/backups/db-$(date +%F-%H%M).sql.gz' && echo "สำรองสำเร็จ"
```
ตรวจว่าไฟล์สมบูรณ์ (ต้องเห็น `PostgreSQL database dump complete`)
```bash
sudo ls -lh /srv/backups
sudo gunzip -c /srv/backups/<ชื่อไฟล์> | tail -n 5
```

- คัดลอกไฟล์ไปเก็บนอกเครื่องนี้ด้วย ถ้าดิสก์เสียจะหายไปพร้อมกัน
- เก็บสำเนา `.env.production` แยกไว้ในที่ปลอดภัย เพราะไม่ได้อยู่ใน Git และไม่อยู่ในไฟล์สำรอง
- ไฟล์สำรองมีข้อมูลส่วนบุคคล ห้ามส่งทางแชทหรือวางในที่สาธารณะ

### 8.2 กู้คืน
⚠️ ข้อมูลปัจจุบันจะถูกแทนที่ด้วยข้อมูลในไฟล์สำรองทั้งหมด และเว็บจะใช้งานไม่ได้ระหว่างกู้คืน

1. สำรองข้อมูลปัจจุบันก่อนตามข้อ 8.1 เผื่อต้องย้อนกลับ
2. ปิด auto-deploy ชั่วคราว: `sudo crontab -e` แล้วใส่ `#` หน้าบรรทัด `auto-deploy.sh`
3. เลือกไฟล์และตรวจว่าไม่เสีย (ต้องขึ้น `ไฟล์ปกติ` จึงทำต่อ)
   ```bash
   cd /srv/faculty-budget
   FILE=/srv/backups/<ชื่อไฟล์>
   sudo gunzip -t "$FILE" && echo "ไฟล์ปกติ"
   ```
4. หยุดเว็บ แล้วสร้างฐานข้อมูลเปล่าแทนของเดิม
   ```bash
   sudo docker compose -f compose.prod.yml stop web
   sudo docker compose -f compose.prod.yml exec -T db sh -c 'dropdb -U "$POSTGRES_USER" --maintenance-db=postgres --force "$POSTGRES_DB" && createdb -U "$POSTGRES_USER" --maintenance-db=postgres "$POSTGRES_DB"'
   ```
5. นำข้อมูลเข้า (ถ้าผิดพลาดกลางทางจะยกเลิกทั้งหมด ให้แก้แล้วทำข้อ 4–5 ใหม่)
   ```bash
   sudo gunzip -c "$FILE" | sudo docker compose -f compose.prod.yml exec -T db sh -c 'psql -q -v ON_ERROR_STOP=1 --single-transaction -U "$POSTGRES_USER" -d "$POSTGRES_DB"' >/dev/null && echo "กู้คืนสำเร็จ"
   ```
6. ปรับตารางให้ตรงกับโค้ดปัจจุบัน แล้วเปิดเว็บ
   ```bash
   sudo docker compose -f compose.prod.yml run --rm --build migrate
   sudo docker compose -f compose.prod.yml up -d web
   ```
7. เข้าเว็บตรวจรายการโครงการและลองเปิดไฟล์แนบ แล้วเอา `#` ที่ใส่ไว้ในข้อ 2 ออก

### 8.3 ย้ายไปเครื่องใหม่
ทำข้อ 0–2 บนเครื่องใหม่ โดยใช้ `.env.production` ที่เก็บไว้ แล้วรัน
```bash
sudo docker compose -f compose.prod.yml build
sudo docker compose -f compose.prod.yml up -d db
```
คัดลอกไฟล์สำรองมาวางที่ `/srv/backups` ทำข้อ 8.2 ตั้งแต่ขั้น 3 ถึง 6 แล้วตั้ง Caddy (ข้อ 5) และ cron (ข้อ 7 และ 9)

## 9. Sync ตาราง STAFF จากคณะทุกเดือน
ตั้งค่า `FACULTY_EXPORT_URL`, `FACULTY_EXPORT_API_KEY`, `FACULTY_SYNC_SECRET` ใน `.env.production` ก่อน (รายละเอียดใน [faculty-sync.md](faculty-sync.md))

sync ครั้งแรก หรือสั่ง sync เอง (ต้องได้ `"success":true`)
```bash
. ./.env.production && curl -sS -m 600 -X POST -H "Authorization: Bearer $FACULTY_SYNC_SECRET" "http://127.0.0.1:3000/api/integrations/faculty-sync?trigger=manual"; echo
```
แต่ละรอบจะ**แทนที่ทั้งตาราง** รายชื่อที่เพิ่มเองใน `faculty_staff` จะหาย แต่บัญชีที่เคย login และบทบาทไม่หาย

`sudo crontab -e` แล้วเพิ่ม (รันวันที่ 1 ของทุกเดือน ตี 2) — ยิงตรงเข้า 127.0.0.1:3000 ไม่ผ่าน Caddy
```
0 2 1 * * . /srv/faculty-budget/.env.production && curl -fsS -m 600 -X POST -H "Authorization: Bearer $FACULTY_SYNC_SECRET" "http://127.0.0.1:3000/api/integrations/faculty-sync?trigger=cron" >> /var/log/faculty-sync.log 2>&1
```

## Troubleshooting
```bash
sudo docker compose -f compose.prod.yml logs -f web
sudo docker compose -f compose.prod.yml logs db
nc -zv smtp.gmail.com 587    # เช็กว่ามหาลัยบล็อก SMTP ขาออกไหม (ส่งเมลไม่ออก)
```
