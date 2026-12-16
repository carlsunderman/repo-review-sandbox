#!/usr/bin/env bash
# Stop the egress proxy and remove the internal network.
set -euo pipefail
NET="${REVIEW_EGRESS_NETWORK:-repo-review-egress}"
NAME="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker network rm "$NET" >/dev/null 2>&1 || true
echo "egress proxy down"
