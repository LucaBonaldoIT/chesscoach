#!/usr/bin/env bash
# Ships the image and the compose file to the deployment host and restarts the
# service. Run scripts/build.sh first.
#
# Configurable through .env (or the environment):
#   DEPLOY_SSH_HOST    ssh target                (allen)
#   DEPLOY_REMOTE_DIR  directory on that host    (/home/barry/chesscoach)
#   DEPLOY_PLATFORM    which tarball to ship     (linux/arm64)
#   CHESSCOACH_HOST    host name Traefik routes  (chess.memer.my.id)
set -euo pipefail

PROJECT_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "${PROJECT_ROOT}"

# Reads one key out of .env without executing it. Sourcing the file would run
# anything in it, and values with spaces (the tagline, for one) break that
# immediately.
read_env() {
  local key="$1" default="${2-}" value
  value="$(grep -E "^[[:space:]]*${key}=" .env 2>/dev/null | tail -n 1 | cut -d= -f2- || true)"
  value="${value%\"}"; value="${value#\"}"
  value="${value%\'}"; value="${value#\'}"
  printf '%s' "${value:-${default}}"
}

SSH_HOST="${DEPLOY_SSH_HOST:-$(read_env DEPLOY_SSH_HOST allen)}"
REMOTE_DIR="${DEPLOY_REMOTE_DIR:-$(read_env DEPLOY_REMOTE_DIR /home/barry/chesscoach)}"
PLATFORM="${DEPLOY_PLATFORM:-$(read_env DEPLOY_PLATFORM linux/arm64)}"
IMAGE_FILE="${PROJECT_ROOT}/scripts/chesscoach-${PLATFORM//\//-}.tar"

if [[ ! -f .env ]]; then
  echo "error: .env is missing; copy .env.example and fill it in" >&2
  exit 1
fi

if [[ ! -f "${IMAGE_FILE}" ]]; then
  echo "error: ${IMAGE_FILE} is missing; run scripts/build.sh first" >&2
  exit 1
fi

echo "==> preparing ${SSH_HOST}:${REMOTE_DIR}"
ssh "${SSH_HOST}" "mkdir -p '${REMOTE_DIR}'"

echo "==> copying compose file and env"
scp -q docker-compose.yml "${SSH_HOST}:${REMOTE_DIR}/docker-compose.yml"
scp -q .env "${SSH_HOST}:${REMOTE_DIR}/.env"

echo "==> streaming the image into the remote docker daemon"
ssh "${SSH_HOST}" "docker load" < "${IMAGE_FILE}"

echo "==> starting the service"
ssh "${SSH_HOST}" "cd '${REMOTE_DIR}' && docker compose up -d --force-recreate"

echo "==> container state"
ssh "${SSH_HOST}" "docker ps --filter name=chesscoach --format '{{.Names}}  {{.Status}}'"

echo "==> health"
ssh "${SSH_HOST}" "docker exec chesscoach wget -qO- http://127.0.0.1:3000/api/health || echo 'not answering yet, give it a moment'"

echo
echo "==> http://$(read_env CHESSCOACH_HOST chess.memer.my.id)"
