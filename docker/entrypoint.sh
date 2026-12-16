#!/bin/sh
# Runs inside the disposable container. Inputs (all read-only mounts):
#   /repo          cloned repository under review
#   /question.txt  reviewer prompt (preamble + user question)
#   /pi-config/models.json  provider definitions (LLM proxy base URLs only)
# Output:
#   /out/report.md
set -eu

export HOME=/tmp/reviewer-home
mkdir -p "$HOME/.pi/agent"
cp /pi-config/models.json "$HOME/.pi/agent/models.json"
printf '{ "quietStartup": true }\n' > "$HOME/.pi/agent/settings.json"

mkdir -p "$HOME/.pi/agent/extensions"
cp /pi-config/repo-guard.ts "$HOME/.pi/agent/extensions/repo-guard.ts"

# static: read-only review of /repo. build: writable copy at /tmp/work with
# bash enabled (detonation-lite: repo scripts actually run here).
STAGE="${REVIEW_STAGE:-static}"
TOOLS="read,grep,find,ls"
if [ "$STAGE" = "build" ]; then
  cp -a /repo /tmp/work
  cd /tmp/work
  TOOLS="$TOOLS,bash"
else
  cd /repo
fi

set -- --print "$(cat /question.txt)" \
       --tools "$TOOLS" \
       --no-mcp --offline --no-context-files
if [ -n "${REVIEW_MODEL:-}" ]; then
  set -- "$@" --model "$REVIEW_MODEL"
fi

# Move the provider key out of the process environment: substitute the literal
# into models.json, then drop the variable. pi's bash tool copies process.env
# to child shells, and in build stage those children run attacker code (B-01).
if [ -n "${REVIEW_API_KEY:-}" ]; then
  node -e 'const fs=require("fs");fs.writeFileSync(process.argv[1],fs.readFileSync(process.argv[1],"utf8").replaceAll("$REVIEW_API_KEY",process.env.REVIEW_API_KEY))' "$HOME/.pi/agent/models.json"
fi

# exec so pi is PID 1 and receives SIGTERM from `docker stop`/timeouts.
exec env -u REVIEW_API_KEY pi "$@" > /out/report.md 2>/out/stderr.log
