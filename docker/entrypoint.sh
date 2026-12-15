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

cd /repo

set -- --print "$(cat /question.txt)" \
       --tools read,grep,find,ls \
       --no-mcp --offline --no-context-files
if [ -n "${REVIEW_MODEL:-}" ]; then
  set -- "$@" --model "$REVIEW_MODEL"
fi

# exec so pi is PID 1 and receives SIGTERM from `docker stop`/timeouts.
exec pi "$@" > /out/report.md 2>/out/stderr.log
