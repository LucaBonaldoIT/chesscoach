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

# shellcheck disable=SC1091
if [[ -f .env ]]; then set -a; source .env; set +a; fi

IMAGE_TAG="${CHESSCOACH_IMAGE:-chesscoach:latest}"
PLATFORM="${DEPLOY_PLATFORM:-linux/arm64}"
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
