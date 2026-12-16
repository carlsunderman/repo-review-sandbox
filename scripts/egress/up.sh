#!/usr/bin/env bash
# Start the egress allowlist proxy: an --internal Docker network (no direct
# external route) with squid as the only exit, bridged out for real egress.
set -euo pipefail
DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NET="${REVIEW_EGRESS_NETWORK:-repo-review-egress}"
SQUID="${REVIEW_SQUID_IMAGE:-ubuntu/squid@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029}"
NAME="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"
REVIEW_EGRESS_DIR="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"

# Egress state lives in a runtime dir outside the git worktree (M-05); seed it
# from the in-repo sentinels on first use.
mkdir -p "$REVIEW_EGRESS_DIR"
exec 9>"$REVIEW_EGRESS_DIR/.lock"
flock 9
[ -f "$REVIEW_EGRESS_DIR/allow-domains.txt" ] || cp "$DIR/docker/egress/allow-domains.txt" "$REVIEW_EGRESS_DIR/allow-domains.txt"
[ -f "$REVIEW_EGRESS_DIR/allow-nets.txt" ] || cp "$DIR/docker/egress/allow-nets.txt" "$REVIEW_EGRESS_DIR/allow-nets.txt"
exec 9>&-

docker network inspect "$NET" >/dev/null 2>&1 || docker network create --internal "$NET" >/dev/null
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --network "$NET" \
  --memory 256m \
  -v "$DIR/docker/egress/squid.conf":/etc/squid/squid.conf:ro \
  -v "$REVIEW_EGRESS_DIR/allow-domains.txt:/etc/squid/allow-domains.txt:ro" \
  -v "$REVIEW_EGRESS_DIR/allow-nets.txt:/etc/squid/allow-nets.txt:ro" \
  "$SQUID" >/dev/null
docker network connect bridge "$NAME"
echo "egress proxy up: http://$NAME:3128 on internal network $NET"
