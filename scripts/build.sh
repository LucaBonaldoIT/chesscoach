#!/usr/bin/env bash
# Builds the container image for the deployment target and saves it as a
# tarball, so it can be shipped over SSH without a registry.
#
# Everything is configurable through .env (or the environment):
#   CHESSCOACH_IMAGE   image tag to build        (chesscoach:latest)
#   DEPLOY_PLATFORM    platform to build for     (linux/arm64)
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

IMAGE_TAG="${CHESSCOACH_IMAGE:-$(read_env CHESSCOACH_IMAGE chesscoach:latest)}"
PLATFORM="${DEPLOY_PLATFORM:-$(read_env DEPLOY_PLATFORM linux/arm64)}"
OUTPUT_FILE="${PROJECT_ROOT}/scripts/chesscoach-${PLATFORM//\//-}.tar"

echo "==> building ${IMAGE_TAG} for ${PLATFORM}"
docker buildx build \
  --platform "${PLATFORM}" \
  --tag "${IMAGE_TAG}" \
  --load \
  .

echo "==> saving image to ${OUTPUT_FILE}"
docker save "${IMAGE_TAG}" --output "${OUTPUT_FILE}"

echo "==> done: $(du -h "${OUTPUT_FILE}" | cut -f1)"
