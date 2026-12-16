#!/usr/bin/env bash
# Restore the sentinel egress allowlist (deny all) and reload squid.
# Contract: scripts/egress/reset.sh  (no arguments)
# The sentinel bytes come from docker/egress/allow-{domains,nets}.txt in the
# worktree; those files are never rewritten here.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"
SENTINEL="$SCRIPT_DIR/../../docker/egress"
SQUID_CONTAINER="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"

mkdir -p "$RUNTIME"
exec 9>"$RUNTIME/.lock"
flock 9

# Restore first, in place (cp truncates the destination, keeping the inode the
# squid container bind-mounts), attempting both files even if one copy fails.
restore_failed=0
cp "$SENTINEL/allow-domains.txt" "$RUNTIME/allow-domains.txt" || restore_failed=1
cp "$SENTINEL/allow-nets.txt" "$RUNTIME/allow-nets.txt" || restore_failed=1

reload_failed=0
if ! docker exec "$SQUID_CONTAINER" squid -k parse >/dev/null; then
  echo "egress: squid -k parse failed" >&2
  reload_failed=1
elif ! docker exec "$SQUID_CONTAINER" squid -k reconfigure >/dev/null; then
  echo "egress: squid -k reconfigure failed" >&2
  reload_failed=1
fi

if [ "$restore_failed" -ne 0 ] || [ "$reload_failed" -ne 0 ]; then
  exit 1
fi
