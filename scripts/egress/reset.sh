#!/usr/bin/env bash
# Restore the sentinel egress allowlist (deny all) and reload squid.
# Contract: scripts/egress/reset.sh  (no arguments)
# The sentinel bytes come from docker/egress/allow-{domains,nets}.txt in the
# worktree; those files are never rewritten here.
# Verifies the running squid container mounts allow files from
# $REVIEW_EGRESS_DIR. A stale or missing container is reported loudly, but it
# never prevents the sentinel restore: a widened runtime allowlist must not
# survive a reset just because the proxy is down. The squid reload is skipped
# in that case (nothing live to reconfigure) and the exit code stays non-zero.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"
SENTINEL="$SCRIPT_DIR/../../docker/egress"
SQUID_CONTAINER="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"

# Report loudly if the running squid container does not mount the runtime dir:
# the container bind-mounts the individual allow files, so match the resolved
# directory of each mount Source against the resolved runtime dir (both sides
# resolved: /tmp may be a symlink-ish path on some hosts). Returns non-zero
# instead of exiting so the caller can still restore the sentinels.
require_fresh_squid() {
  local runtime_real mounts running src src_dir
  runtime_real="$(realpath "$RUNTIME")"
  if ! mounts="$(docker inspect "$SQUID_CONTAINER" --format '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' 2>/dev/null)"; then
    echo "egress: squid container ${SQUID_CONTAINER} is not running; run scripts/egress/up.sh" >&2
    return 1
  fi
  running="$(docker inspect "$SQUID_CONTAINER" --format '{{.State.Running}}' 2>/dev/null || true)"
  if [ "$running" != "true" ]; then
    echo "egress: squid container ${SQUID_CONTAINER} is not running; run scripts/egress/up.sh" >&2
    return 1
  fi
  while IFS= read -r src; do
    [ -n "$src" ] || continue
    src_dir="$(dirname "$(realpath "$src" 2>/dev/null || printf '%s' "$src")")"
    if [ "$src_dir" = "$runtime_real" ]; then
      return 0
    fi
  done <<EOF
$mounts
EOF
  echo "egress: squid container ${SQUID_CONTAINER} does not mount ${RUNTIME}; run scripts/egress/down.sh && scripts/egress/up.sh" >&2
  return 1
}

mkdir -p "$RUNTIME"
exec 9>"$RUNTIME/.lock"
flock 9

guard_failed=0
if ! require_fresh_squid; then
  guard_failed=1
fi

# Restore first, in place (cp truncates the destination, keeping the inode the
# squid container bind-mounts), attempting both files even if one copy fails.
# This happens regardless of the guard outcome.
restore_failed=0
cp "$SENTINEL/allow-domains.txt" "$RUNTIME/allow-domains.txt" || restore_failed=1
cp "$SENTINEL/allow-nets.txt" "$RUNTIME/allow-nets.txt" || restore_failed=1

# Reload only a live, correctly-mounted squid; otherwise there is nothing to
# reconfigure and the restored sentinels are already the deny-all default.
reload_failed=0
if [ "$guard_failed" -eq 0 ]; then
  if ! docker exec "$SQUID_CONTAINER" squid -k parse >/dev/null; then
    echo "egress: squid -k parse failed" >&2
    reload_failed=1
  elif ! docker exec "$SQUID_CONTAINER" squid -k reconfigure >/dev/null; then
    echo "egress: squid -k reconfigure failed" >&2
    reload_failed=1
  fi
else
  echo "egress: squid reload skipped; allowlist restored to sentinels" >&2
fi

if [ "$guard_failed" -ne 0 ] || [ "$restore_failed" -ne 0 ] || [ "$reload_failed" -ne 0 ]; then
  exit 1
fi
