#!/bin/bash
# 운영 DB 백업(읽기만). DB 를 반영하기 전에 먼저 돌린다.
#
#   cd ~/atman && scripts/db-backup.sh && supabase db push --linked
#
# 백업 두 파일이 제대로 받아졌을 때만 0 으로 끝난다. 실패하면 0 이 아닌 값으로 끝나므로
# 위처럼 && 로 이으면 백업 없이 DB 반영으로 넘어가지 않는다.
#
# 왜 있나(2026-12-20): `supabase db dump` 는 Docker 안에서 pg_dump 를 돌린다. Docker 가 꺼져 있으면
# 빈 파일(0바이트)만 남기고 실패하는데, 그날은 그걸 확인하지 않고 DB 를 반영했다.
#
# 하는 일
#   1. Docker 가 꺼져 있으면 켜고 준비될 때까지 기다린다(이 맥은 평소 꺼 둔다 — 끝나면 켠 것만 다시 끈다).
#   2. 구조(schema)와 자료(data)를 ~/itdot-backup-<날짜>-<시각>-{schema,data}.sql 로 받는다.
#      받는 동안은 .part 로 쓰고, 종료 코드 0 + 크기 > 0 + 표가 1개 이상일 때만 최종 이름으로 옮긴다.
#   3. 파일 권한을 본인만 읽게(600) 한다. 자료 파일에는 개인정보가 들어 있다 — 레포에 넣지 않는다.
#
# 옵션: --keep-docker  끝나도 Docker 를 끄지 않는다.
set -u
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
unset SUPABASE_DB_PASSWORD   # 옛 값이 남아 있으면 접속이 막힌다

KEEP_DOCKER=0
[ "${1:-}" = "--keep-docker" ] && KEEP_DOCKER=1

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
STAMP="$(date '+%Y%m%d-%H%M')"
DIR="${ITDOT_BACKUP_DIR:-$HOME}"   # 받을 폴더(기본: 홈)
S="$DIR/itdot-backup-$STAMP-schema.sql"
D="$DIR/itdot-backup-$STAMP-data.sql"

ts() { date '+%H:%M:%S'; }
size() { stat -f%z "$1" 2>/dev/null || echo 0; }
fail() { echo "✗ 백업 실패: $1"; echo "  DB 반영을 하지 마세요."; stop_docker; exit 1; }

STARTED_DOCKER=0
# 끄기는 Docker 전용 명령으로 한다. AppleScript 로 앱만 닫으면 뒤쪽 프로세스가 남아
# 반쯤 꺼진 채(요청마다 500) 멈춘다 — 2026-12-20 에 겪음.
stop_docker() {
  if [ "$STARTED_DOCKER" -eq 1 ] && [ "$KEEP_DOCKER" -eq 0 ]; then
    echo "[$(ts)] Docker 끄는 중(이 스크립트가 켠 것)"
    docker desktop stop >/dev/null 2>&1 || echo "  Docker 를 끄지 못함 — Docker 창에서 직접 종료하세요"
  fi
}

[ -f "$ROOT/supabase/.temp/project-ref" ] || { echo "✗ $ROOT 가 Supabase 프로젝트에 연결돼 있지 않음(supabase link 먼저)"; exit 1; }
for f in "$S" "$D"; do
  [ -e "$f" ] && { echo "✗ $f 가 이미 있음 — 1분 뒤 다시 실행"; exit 1; }
done

if ! docker info >/dev/null 2>&1; then
  # 이미 떠 있는데 응답만 없는 상태(반쯤 꺼짐)면 켜도 소용없다 — 멈추고 알린다.
  if pgrep -f 'Docker.app/Contents/MacOS/com.docker.backend' >/dev/null 2>&1; then
    echo "✗ Docker 가 떠 있는데 응답이 없음 — 'docker desktop stop' 으로 끈 뒤 다시 실행하세요"
    echo "  DB 반영을 하지 마세요."
    exit 1
  fi
  echo "[$(ts)] Docker 켜는 중(최대 5분)"
  STARTED_DOCKER=1
  docker desktop start >/dev/null 2>&1 || open -a Docker || { echo "✗ Docker Desktop 을 열 수 없음"; exit 1; }
  for _ in $(seq 1 100); do
    docker info >/dev/null 2>&1 && break
    sleep 3
  done
  docker info >/dev/null 2>&1 || fail "Docker 가 5분 안에 준비되지 않음(Docker 창에 확인 버튼이 떠 있는지 보세요)"
fi

cd "$ROOT" || exit 1

echo "[$(ts)] 구조 받는 중"
supabase db dump --linked -f "$S.part" </dev/null || fail "구조(schema) 받기 종료 코드 $?"
[ -s "$S.part" ] || fail "구조 파일이 비어 있음"
TABLES=$(grep -c '^CREATE TABLE' "$S.part")
[ "$TABLES" -ge 1 ] || fail "구조 파일에 표가 없음"

echo "[$(ts)] 자료 받는 중"
supabase db dump --linked --data-only --use-copy -f "$D.part" </dev/null || fail "자료(data) 받기 종료 코드 $?"
[ -s "$D.part" ] || fail "자료 파일이 비어 있음"
COPIES=$(grep -c '^COPY ' "$D.part")
[ "$COPIES" -ge 1 ] || fail "자료 파일에 표 자료가 없음"

mv "$S.part" "$S" && mv "$D.part" "$D" && chmod 600 "$S" "$D"
stop_docker

echo "✓ 백업 끝"
echo "  $S  $(size "$S") 바이트 · 표 ${TABLES}개"
echo "  $D  $(size "$D") 바이트 · 표 자료 ${COPIES}묶음"
exit 0
