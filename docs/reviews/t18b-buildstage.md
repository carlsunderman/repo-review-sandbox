# Review: Phase 4 build stage (e05bbc3)

Reviewed commit `e05bbc379d321f9fd99dba1b4f1acc527d97942d` and the current `docker/entrypoint.sh`, `docker/repo-guard.ts`, `mcp/server.ts`, `scripts/review.sh`, plus `Dockerfile`, `mcp/test-e2e.mjs`, and `test-fixture/package.json`. Docker was not run. Host checks: GNU cp 9.1, bash globbing of the `review.sh` expansion, and pi 1.10.0 `getShellConfig` / `getShellEnv`.

## Critical

- `mcp/server.ts:280` and `docker/entrypoint.sh:25` — build stage runs repo scripts with `REVIEW_API_KEY` in the environment (`--env-file` at `mcp/server.ts:280`). pi 1.10.0 `getShellEnv` copies `process.env` into the shell. `docker/repo-guard.ts:18` only looks at `event.input.path`; the bash tool's field is `command`, so the guard does not run. Build egress allows the provider host plus `registry.npmjs.org` (`mcp/server.ts:236`). A test or postinstall script can send the key to those hosts. The stage text at `mcp/server.ts:174` saying there are no host credentials is false for this stage.

## Major

- `Dockerfile:6` and `docker/entrypoint.sh:25` — the image installs git, ripgrep, and ca-certificates, not bash. `node:22-bookworm-slim` has no `/bin/bash`. pi 1.10.0 falls back to `sh -c`, so POSIX commands and the fixture's `node -e` test can run; bashisms and `#!/bin/bash` scripts fail. `node`, `npm`, and `pi` are on the image PATH (`/usr/local/bin`). That is not a PATH bug.

- `mcp/server.ts:271` and `docker/entrypoint.sh:23` — the build tmpfs is `size=2g` inside `--memory 2g` (`mcp/server.ts:266`). tmpfs is charged to that cgroup, and `HOME` (`/tmp/reviewer-home`, `docker/entrypoint.sh:10`) shares the mount. `cp -a` duplicates the clone before any install. A large repo or `node_modules` OOMs the reviewer instead of failing at a separate workspace quota. Docker 27.5.1's CLI binary does not contain the default `noexec,nosuid` tmpfs string, and no container was started, so this review does not claim `noexec`.

- `docker/entrypoint.sh:23` — `cp -a` is `--no-dereference` (`-dR --preserve=all`). Git clone keeps absolute symlinks; the build-stage shell follows them outside `/tmp/work` (provider config, `/proc/self/environ`). GNU cp 9.1 does not fail this copy for lack of `CAP_CHOWN`: copying a root-owned file with `cp -a` exited 0. Ownership preservation is not the bug.

- `scripts/review.sh:14` and `scripts/review.sh:62` — `REVIEW_STAGE=build` changes the tmpfs size, extra egress domains, and `-e REVIEW_STAGE` (`scripts/review.sh:71`), but the question file is always the static preamble (read/grep/find/ls, do not run scripts). The MCP path switches preamble at `mcp/server.ts:218`. The entrypoint enables bash while the CLI prompt forbids running scripts.

- `mcp/server.ts:236` versus `mcp/server.ts:248` and `mcp/server.ts:304` — the allowlist is written, then clone runs, and the reset lives only in the docker `try/finally`. A clone failure, or the `applyEgressAllowlist` error return after the files are already written (`mcp/server.ts:239`), leaves the widened list loaded. `scripts/review.sh:36` writes and reconfigures squid before the reset trap is installed at `scripts/review.sh:58`. The trap registered at `scripts/review.sh:17` only deletes `$WORK`. Install the reset trap before mutating the allowlist. One shared squid allowlist is a pre-existing race; these paths fail even for a single run.

- `scripts/review.sh:38` — `${REVIEW_BUILD_REGISTRIES:-registry.npmjs.org}` is unquoted under pathname expansion. Verified in bash: `*.npmjs.org` expanded to cwd filenames `foo.npmjs.org` and `registry.npmjs.org`; the quoted form stayed literal. Those names are written into the squid allowlist. `mcp/server.ts:120` splits and trims in JavaScript and does not have this bug.

## Minor

- `mcp/test-e2e.mjs:22` and `mcp/test-e2e.mjs:36` — `argv[3]` is both the question switch and `stage`. The script prints `isError` and the framing markers, then always `process.exit(0)`. It does not assert `fixture tests pass`, does not set `REVIEW_EGRESS`, and `test-fixture/package.json` runs `node -e` with no registry fetch. It cannot fail the commit's claim that npm test ran through the sealed proxy.

- `docker/repo-guard.ts:11` — any relative path is allowed. From cwd `/tmp/work`, `../reviewer-home/...` is not checked. The relative-path allow was already there; this function was edited, and the comment at line 8 (allowing `/tmp/work` costs nothing in static reviews) is wrong once the shell tool exists and cwd can be `/tmp/work`.

## Notes (non-blocking)

- The MCP zod enum and `-e REVIEW_STAGE=${stage}` match the entrypoint check. Any value other than `build` stays static on both sides.

- `core.hooksPath=/dev/null` is unchanged on both clone paths. Hooks are not re-enabled by this stage.
