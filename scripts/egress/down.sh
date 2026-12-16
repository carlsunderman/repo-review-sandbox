#!/usr/bin/env bash
# Stop the egress proxy and remove the internal network.
set -euo pipefail
NET="${REVIEW_EGRESS_NETWORK:-repo-review-egress}"
NAME="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"
EGRESS_DIR="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true
if [ "$EGRESS_DIR" = "/tmp/repo-review-egress" ]; then
  rm -rf "$EGRESS_DIR"
fi
echo "egress proxy down"
