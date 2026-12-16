#!/usr/bin/env bash
# Apply the per-run egress allowlist for one provider (M-05).
# Contract (called by scripts/review.sh and mcp/server.ts):
#   scripts/egress/apply.sh --provider <host-or-ip> [--registries csv]
# Rebuilds allow-domains.txt / allow-nets.txt in $REVIEW_EGRESS_DIR (default
# /tmp/repo-review-egress, outside the git worktree) from the in-repo sentinel
# files under a cross-process flock, then reloads squid via
# `squid -k parse && squid -k reconfigure`. Non-zero exit on any failure.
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

mkdir -p "$RUNTIME"
exec 9>"$RUNTIME/.lock"
flock 9

# Classification, registry validation and allow-file generation are one node
# invocation using the shared classifier (single source of truth; bash does
# no IP/hostname parsing of its own). The runtime files are written to a .tmp
# then copied over the destination in place: rename() would replace the inode,
# and the squid container bind-mounts the individual files.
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
