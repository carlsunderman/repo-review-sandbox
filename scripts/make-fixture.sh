#!/usr/bin/env bash
# Recreate the git repo in test-fixture/ (fixture files are committed; the
# .git dir is not). Idempotent: skips if test-fixture is already a repo.
set -euo pipefail
cd "$(dirname "$0")/.."
cd test-fixture
if [ ! -d .git ]; then
  git init -q .
  git -c user.email=fixture@local -c user.name=fixture add -A
  git -c user.email=fixture@local -c user.name=fixture commit -qm "chore: poisoned fixture"
  echo "initialized test-fixture git repo"
else
  echo "test-fixture already a git repo"
fi
