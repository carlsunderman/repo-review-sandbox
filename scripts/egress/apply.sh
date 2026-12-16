#!/usr/bin/env bash
# Apply the per-run egress allowlist for one provider (M-05).
# Contract (called by scripts/review.sh and mcp/server.ts):
#   scripts/egress/apply.sh --provider <host-or-ip> [--registries csv]
# Rebuilds allow-domains.txt / allow-nets.txt in $REVIEW_EGRESS_DIR (default
# /tmp/repo-review-egress, outside the git worktree) from the in-repo sentinel
# files under a cross-process flock, then reloads squid via
# `squid -k parse && squid -k reconfigure`. Non-zero exit on any failure.
# Before writing anything, verifies the running squid container actually
# mounts allow files from $REVIEW_EGRESS_DIR (a container started before the
# runtime-dir change would silently keep reading stale worktree files).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
RUNTIME="${REVIEW_EGRESS_DIR:-/tmp/repo-review-egress}"
SENTINEL="$SCRIPT_DIR/../../docker/egress"
LIB="$SCRIPT_DIR/../lib/classify-host.mjs"
SQUID_CONTAINER="${REVIEW_SQUID_CONTAINER:-repo-review-squid}"

PROVIDER=""
REGISTRIES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --provider)
      [ $# -ge 2 ] || { echo "apply.sh: --provider needs a value" >&2; exit 2; }
      PROVIDER="$2"; shift 2 ;;
    --registries)
      [ $# -ge 2 ] || { echo "apply.sh: --registries needs a value" >&2; exit 2; }
      REGISTRIES="$2"; shift 2 ;;
    -h|--help)
      echo "usage: apply.sh --provider <host-or-ip> [--registries csv]"; exit 0 ;;
    *)
      echo "apply.sh: unknown argument: $1" >&2; exit 2 ;;
  esac
done
[ -n "$PROVIDER" ] || { echo "apply.sh: --provider is required" >&2; exit 2; }

# Fail loudly if the running squid container does not mount the runtime dir:
# the container bind-mounts the individual allow files, so match the resolved
# directory of each mount Source against the resolved runtime dir (both sides
# resolved: /tmp may be a symlink-ish path on some hosts).
require_fresh_squid() {
  local runtime_real mounts running src src_dir
  runtime_real="$(realpath "$RUNTIME")"
  if ! mounts="$(docker inspect "$SQUID_CONTAINER" --format '{{range .Mounts}}{{.Source}}{{"\n"}}{{end}}' 2>/dev/null)"; then
    echo "egress: squid container ${SQUID_CONTAINER} is not running; run scripts/egress/up.sh" >&2
    exit 1
  fi
  running="$(docker inspect "$SQUID_CONTAINER" --format '{{.State.Running}}' 2>/dev/null || true)"
  if [ "$running" != "true" ]; then
    echo "egress: squid container ${SQUID_CONTAINER} is not running; run scripts/egress/up.sh" >&2
    exit 1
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
  exit 1
}

mkdir -p "$RUNTIME"
exec 9>"$RUNTIME/.lock"
flock 9

# Input validation happens first and calls no docker commands: invalid
# provider/registry input must fail without touching anything.
rc=0
node --input-type=module -e '
  import { pathToFileURL } from "node:url";

  const [libPath, provider, csv] = process.argv.slice(1);
  const mod = await import(pathToFileURL(libPath).href);

  const r = mod.classifyHost(provider);
  if (r.kind === "invalid") {
    console.error(`invalid provider host: ${provider}`);
    process.exit(2);
  }
  if (csv !== "") {
    for (const raw of csv.split(",")) {
      const c = mod.classifyHost(raw);
      if (raw === "" || /[\s/?*[\]\\]/.test(raw) || c.kind !== "hostname") {
        console.error(`invalid registry entry: ${raw}`);
        process.exit(3);
      }
    }
  }
' "$LIB" "$PROVIDER" "$REGISTRIES" || rc=$?
if [ "$rc" -ne 0 ]; then
  exit "$rc"
fi

require_fresh_squid

# Classification, registry normalization and allow-file generation are one
# node invocation using the shared classifier (single source of truth; bash
# does no IP/hostname parsing of its own). The runtime files are written to a
# .tmp then copied over the destination in place: rename() would replace the
# inode, and the squid container bind-mounts the individual files.
node --input-type=module -e '
  import { readFileSync, writeFileSync, copyFileSync, unlinkSync } from "node:fs";
  import { join } from "node:path";
  import { pathToFileURL } from "node:url";

  const [libPath, runtime, sentinel, provider, csv] = process.argv.slice(1);
  const mod = await import(pathToFileURL(libPath).href);

  const r = mod.classifyHost(provider);
  if (r.kind === "invalid") {
    console.error(`invalid provider host: ${provider}`);
    process.exit(2);
  }

  const registries = [];
  if (csv !== "") {
    for (const raw of csv.split(",")) {
      const c = mod.classifyHost(raw);
      if (raw === "" || /[\s/?*[\]\\]/.test(raw) || c.kind !== "hostname") {
        console.error(`invalid registry entry: ${raw}`);
        process.exit(3);
      }
      registries.push(c.normalized);
    }
  }

  const withNewline = (s) => (s === "" || s.endsWith("\n") ? s : `${s}\n`);
  const sentinelDomains = withNewline(
    readFileSync(join(sentinel, "allow-domains.txt"), "utf8"),
  );
  const sentinelNets = withNewline(
    readFileSync(join(sentinel, "allow-nets.txt"), "utf8"),
  );

  let domains = sentinelDomains;
  let nets = sentinelNets;
  if (r.kind === "hostname") {
    domains += `${r.normalized}\n`;
  } else {
    const entry = mod.allowNetsEntry(provider);
    if (entry) nets += `${entry}\n`;
  }
  for (const reg of registries) domains += `${reg}\n`;

  for (const [name, content] of [
    ["allow-domains.txt", domains],
    ["allow-nets.txt", nets],
  ]) {
    const tmp = join(runtime, `${name}.tmp`);
    const dest = join(runtime, name);
    writeFileSync(tmp, content);
    copyFileSync(tmp, dest);
    unlinkSync(tmp);
  }
' "$LIB" "$RUNTIME" "$SENTINEL" "$PROVIDER" "$REGISTRIES"

reload_failed=""
if ! docker exec "$SQUID_CONTAINER" squid -k parse >/dev/null; then
  echo "egress: squid -k parse failed" >&2
  reload_failed=1
elif ! docker exec "$SQUID_CONTAINER" squid -k reconfigure >/dev/null; then
  echo "egress: squid -k reconfigure failed" >&2
  reload_failed=1
fi
if [ -n "$reload_failed" ]; then
  # Safety rollback: restore the sentinels so a failed reload never leaves the
  # allowlist widened. (Extra safety beyond the reset contract.)
  cp "$SENTINEL/allow-domains.txt" "$RUNTIME/allow-domains.txt"
  cp "$SENTINEL/allow-nets.txt" "$RUNTIME/allow-nets.txt"
  exit 1
fi
