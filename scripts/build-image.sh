#!/usr/bin/env bash
# Build the sandbox reviewer image.
set -euo pipefail
cd "$(dirname "$0")/.."
docker build -t "${REVIEW_IMAGE:-repo-review-sandbox:latest}" .
