#!/usr/bin/env bash
# Start the egress allowlist proxy: an --internal Docker network (no direct
# external route) with squid as the only exit, bridged out for real egress.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NET="${REVIEW_EGRESS_NETWORK:-repo-review-egress}"
SQUID="${REVIEW_SQUID_IMAGE:-ubuntu/squid:latest}"
NAME="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"

docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "$NET" >/dev/null
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --network "$NET" \
  --memory 256m \
  -v "$DIR/docker/egress/squid.conf":/etc/squid/squid.conf:ro \
  -v "$DIR/docker/egress/allow-domains.txt":/etc/squid/allow-domains.txt:ro \
  -v "$DIR/docker/egress/allow-nets.txt":/etc/squid/allow-nets.txt:ro \
  "$SQUID" >/dev/null
docker network connect bridge "$NAME"
echo "egress proxy up: http://$NAME:3128 on internal network $NET"
