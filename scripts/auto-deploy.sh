#!/usr/bin/env bash
# Auto deploy: ถ้า origin/main มี commit ใหม่ → pull, build, migrate, restart web
#
# ตั้งให้ cron ของ root เรียกทุก 5 นาที (ดู docs/deploy.md ข้อ 7)
#   */5 * * * * /srv/faculty-budget/scripts/auto-deploy.sh >> /var/log/acadservice-deploy.log 2>&1
#
# รันเองก็ได้:  sudo /srv/faculty-budget/scripts/auto-deploy.sh          (deploy ถ้ามีของใหม่)
#              sudo /srv/faculty-budget/scripts/auto-deploy.sh --force  (deploy ซ้ำแม้ไม่มีของใหม่)
#
# - build ไม่ผ่าน → web ตัวเดิมยังรันต่อ และจะไม่ลอง commit เดิมซ้ำ (push แก้แล้วจะลองใหม่เอง)
# - git รันในนามเจ้าของโฟลเดอร์ (ใช้ credential / deploy key ของคนนั้น) ส่วน docker รันเป็น root

# ทั้งไฟล์อยู่ใน main() เพื่อให้ bash อ่านจบก่อนเริ่มทำงาน — git pull แก้ไฟล์นี้ระหว่างรันได้ไม่พัง
main() {
  set -Eeuo pipefail
  export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

  local app_dir branch compose force
  app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  branch="${DEPLOY_BRANCH:-main}"
  compose=(docker compose -f "$app_dir/compose.prod.yml")
  force=false
  [[ "${1:-}" == "--force" ]] && force=true

  log() { echo "[$(date '+%F %T')] $*"; }

  if [[ $EUID -ne 0 ]]; then
    echo "ต้องรันด้วย sudo (docker ต้องใช้สิทธิ์ root)" >&2
    exit 1
  fi

  # กันรันซ้อน (build นานกว่า 5 นาทีได้)
  exec 9>/run/acadservice-deploy.lock
  if ! flock -n 9; then
    exit 0
  fi

  local owner
  owner="$(stat -c %U "$app_dir")"
  git_as_owner() {
    if [[ "$owner" == "root" ]]; then
      git -C "$app_dir" "$@"
    else
      runuser -u "$owner" -- git -C "$app_dir" "$@"
    fi
  }

  # เก็บสถานะไว้ใน .git ไม่ให้โผล่ใน git status
  local state_dir="$app_dir/.git/auto-deploy"
  mkdir -p "$state_dir"
  local deployed_file="$state_dir/deployed" failed_file="$state_dir/failed"

  git_as_owner fetch --quiet origin "$branch"
  local target deployed failed
  target="$(git_as_owner rev-parse "origin/$branch")"
  deployed="$(cat "$deployed_file" 2>/dev/null || git_as_owner rev-parse HEAD)"
  failed="$(cat "$failed_file" 2>/dev/null || true)"

  if [[ "$force" != true ]]; then
    [[ "$target" == "$deployed" ]] && exit 0
    [[ "$target" == "$failed" ]] && exit 0
  fi

  log "deploy ${deployed:0:7} → ${target:0:7}"

  on_error() {
    log "❌ deploy ${target:0:7} ไม่สำเร็จ — web ตัวเดิมยังทำงานอยู่ (แก้แล้ว push ใหม่ หรือรัน --force)"
    echo "$target" >"$failed_file"
  }
  trap on_error ERR

  git_as_owner merge --ff-only --quiet "origin/$branch"
  git_as_owner log -1 --format='  %h %s (%an)'

  log "build..."
  "${compose[@]}" build --quiet web
  log "migrate..."
  "${compose[@]}" run --rm --build migrate
  log "restart web..."
  "${compose[@]}" up -d web

  # รอเว็บตอบ (สูงสุด ~60 วิ)
  local code="000"
  for _ in $(seq 1 30); do
    code="$(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:3000/api/auth/me || true)"
    [[ "$code" == "200" ]] && break
    sleep 2
  done
  if [[ "$code" != "200" ]]; then
    log "⚠️ web ตอบ $code หลัง restart — ดู log: docker compose -f compose.prod.yml logs web --tail 50"
    false
  fi

  trap - ERR
  echo "$target" >"$deployed_file"
  rm -f "$failed_file"
  docker image prune -f >/dev/null || true
  log "✅ deploy ${target:0:7} สำเร็จ"
}

main "$@"
exit
