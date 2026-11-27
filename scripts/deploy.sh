#!/usr/bin/env bash
# Redeploy CashPick on the production server: ./scripts/deploy.sh
# Pulls the images GitHub Actions built, applies DB migrations, restarts changed containers,
# checks the site, then refreshes the public-site cache. Never builds on the server.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f .env.production ]; then
  echo ".env.production이 없습니다. .env.production.example을 복사해 값을 채우세요." >&2
  exit 1
fi

COMPOSE="docker compose -f docker-compose.prod.yml --env-file .env.production"

git pull --ff-only
$COMPOSE pull
echo "DB 마이그레이션 적용 중..."
$COMPOSE run --rm --no-deps worker db-migrate
$COMPOSE up -d --remove-orphans
# Only CashPick images (label app=cashpick): never touch the other service on this server.
docker image prune -f --filter "label=app=cashpick" >/dev/null

echo "사이트가 뜨기를 기다리는 중..."
for _ in $(seq 1 30); do
  if $COMPOSE exec -T web node -e "fetch('http://localhost:3000/robots.txt').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" >/dev/null 2>&1; then
    # Rebuilt images ship pages prerendered from an empty build DB: refresh them from the real DB.
    $COMPOSE exec -T web node -e "fetch('http://localhost:3000/api/revalidate',{method:'POST',headers:{'x-revalidate-secret':process.env.REVALIDATE_SECRET}}).then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))" \
      && echo "공개 페이지 캐시 갱신 완료"
    echo "배포 완료"
    $COMPOSE ps
    exit 0
  fi
  sleep 2
done

echo "사이트가 정상 상태가 되지 않았습니다. 로그를 확인하세요: $COMPOSE logs --tail 100 web" >&2
exit 1
