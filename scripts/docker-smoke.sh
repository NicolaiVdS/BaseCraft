#!/usr/bin/env bash
# Builds both images, starts the compose stack with a throwaway PostgreSQL, publishes a test base into it and checks the stack through Caddy
# (login page, healthz, a database login, a PDF made by the Chromium sidecar, a CSV export). Linux and Git Bash; needs Docker, nothing else installed.
#   bash scripts/docker-smoke.sh     # leaves nothing behind: containers, networks, volumes and the test folder go; the images stay unless SMOKE_RM_IMAGES=1
set -euo pipefail
cd "$(dirname "$0")/.."
export MSYS_NO_PATHCONV=1   # Git Bash: do not rewrite /repo, /out ... in docker arguments
HERE="$(pwd -W 2>/dev/null || pwd)"
export BASECRAFT_VERSION="${BASECRAFT_VERSION:-smoke}" BASECRAFT_HOST=localhost BASECRAFT_HTTPS_PORT="${BASECRAFT_HTTPS_PORT:-18443}" BASECRAFT_HTTP_PORT="${BASECRAFT_HTTP_PORT:-18080}"
export BASECRAFT_DATA=./.smoke-data COMPOSE_PROJECT_NAME=bcsmoke
dc() { docker compose --profile demo "$@"; }
cleanup() {
  local rc=$?
  dc logs --no-color basecraft chromium > .smoke.log 2>&1 || true
  if [ $rc != 0 ]; then echo '--- containers'; dc ps -a || true; echo '--- chromium'; dc logs --no-color --tail 60 chromium || true; echo '--- basecraft'; dc logs --no-color --tail 40 basecraft || true; fi
  dc down -v --remove-orphans >/dev/null 2>&1 || true
  docker volume rm -f bcsmoke-npm >/dev/null 2>&1 || true
  rm -rf .smoke-data || true
  if [ "${SMOKE_RM_IMAGES:-0}" = 1 ]; then docker rmi -f "basecraft-web:$BASECRAFT_VERSION" "basecraft-chromium:$BASECRAFT_VERSION" >/dev/null 2>&1 || true; fi
}
mkdir -p .smoke-data && trap cleanup EXIT
printf '{ "base": "/data/smoke.basecraftr", "auth": "database", "publicHost": ["localhost:%s"], "trustProxy": true }\n' "$BASECRAFT_HTTPS_PORT" > .smoke-data/config.json

dc build
dc up -d --wait postgres
# the base is made inside a container on the stack's network, so its link names the database as `postgres` (no npm install on the host)
docker run --rm --network bcsmoke_web -v "$HERE:/repo:ro" -v "$HERE/.smoke-data:/out" -v bcsmoke-npm:/root/.npm \
  -e BASECRAFT_WEB_PG_URL='postgres://postgres:demo-only@postgres:5432/postgres' node:24-slim sh -ec '
    mkdir /work && cd /repo && cp -r package.json package-lock.json tsconfig*.json electron.vite.config.ts src scripts tests /work && cd /work
    npm ci --ignore-scripts --no-audit --no-fund >/dev/null
    node scripts/run-ts.mjs tests/e2e-web/make-g4-base.ts /tmp/made
    cp /tmp/made/g4.basecraftr /out/smoke.basecraftr && chown -R 1000:1000 /out'
dc up -d --wait --wait-timeout 120 basecraft chromium caddy
node scripts/docker-smoke.mjs "https://localhost:$BASECRAFT_HTTPS_PORT"
