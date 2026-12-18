#!/usr/bin/env bash
# Holds ${REVIEW_EGRESS_DIR}/.review.lock until stdin closes. Not .lock (apply/reset flock that).
set -euo pipefail
run_id="${1:?usage: hold-lock.sh <run-id>}"
RUNTIME="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"
mkdir -p "$RUNTIME"
exec 9>"$RUNTIME/.review.lock"
if ! flock -n 9; then
  holder="$(cat "$RUNTIME/.review.holder" 2>/dev/null || true)"
  echo "egress review lock held by: ${holder:-held by an unknown run}" >&2
  exit 1
fi
printf 'run=%s pid=%s started=%s\n' "$run_id" "$$" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$RUNTIME/.review.holder"
# dd uses write(2); the pipeline exits (and flushes) before cat blocks.
printf '%s\n' ACQUIRED | dd bs=16 status=none
cat >/dev/null