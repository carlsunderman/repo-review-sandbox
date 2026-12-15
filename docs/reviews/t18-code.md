# Review: repo-review-sandbox runner

Reviewed `mcp/server.ts`, `docker/entrypoint.sh`, `scripts/review.sh`, `scripts/build-image.sh`, and `Dockerfile` by reading those files, the compiled `mcp/dist/server.js`, the installed MCP SDK, host git 2.39.5, and pi 1.10.0 docs. Docker was not run. Node's `execFile` timeout was probed locally (a child that ignores `SIGTERM` was still running 1.5s after a 500ms timeout).

## Critical

- `mcp/server.ts:73` and `mcp/server.ts:90` — `outDir` is never created. `chmod(outDir, 0o777)` throws `ENOENT` before `docker run`. `mcp/dist/server.js` has no `mkdir`. `scripts/review.sh:21` does `mkdir -p`. The MCP `review_repo` path cannot succeed.

- `mcp/server.ts:108` and `docker/entrypoint.sh:24` — the advertised timeout does not stop the sandbox. `execFile` sends one `SIGTERM` and does not escalate to `SIGKILL` (probed). `docker run` sig-proxy defaults to true, so that signal is forwarded into the container and the CLI stays attached. The entrypoint is a shell as PID 1 and does not `exec pi`, so an unhandled `SIGTERM` is discarded by the kernel. `--label repo-review-sandbox=1` (`mcp/server.ts:105`) is never used to `docker rm -f`. `scripts/review.sh:24` has no timeout at all. This is from the signal mechanism, not a live container run.

## Major

- `mcp/server.ts:66` versus `mcp/server.ts:86` and `mcp/server.ts:108` — `timeout_seconds` is documented as the overall budget for clone plus review, but the full value is applied to `git clone` and again to `docker run`. Worst case is about 2×, and a hung docker call never returns, so the `finally` block never runs.

- `mcp/server.ts:119` — `finally` deletes `work`, including `/out/stderr.log`, before a thrown `execFile` error is turned into a tool result. `stderr.log` is read only when docker exits 0 and `report.md` is empty (`mcp/server.ts:111`). A non-zero `pi` exit (`docker/entrypoint.sh:8` and `docker/entrypoint.sh:24`) drops the only useful log. The installed SDK's `registerTool` catch converts the throw into an `isError` tool result; the stdio server does not crash.

- `mcp/server.ts:100` and `docker/entrypoint.sh:12` — the image runs as `USER node` (uid 1000, `Dockerfile:15`). The only permission fix is `chmod` of the output dir, and that dir is never created on the MCP path. `models.json` is typically mode 600, so a uid mismatch makes `cp` fail. Neither caller checks that the file exists. Docker creates a missing bind-mount source as a directory, which can replace `~/.pi/agent/models.json` with a directory. `question.txt` is created by `writeFile` / shell redirect and is usually 644, so that file is not the problem.

- `mcp/server.ts:85` and `scripts/review.sh:19` — the repo argument is not behind `--`. Git 2.39.5 parses a leading-dash value as a clone option (verified: `--upload-pack` consumed the argument, the work dir became the repository path, clone failed). `ext::` is rejected (`transport 'ext' not allowed`); this is not an RCE on this git. It is still a host-side bug: clone runs outside the sandbox, uses host SSH and credential helpers, can open `/dev/tty`, and `GIT_TERMINAL_PROMPT` is unset. `scripts/review.sh:19` also discards clone stderr. The tool text at `mcp/server.ts:46` claiming a credential-free sandbox is false for this step.

- `docker/entrypoint.sh:13` and `docker/entrypoint.sh:17` — `--tools read,grep,find,ls` plus `--no-mcp` does restrict built-in and MCP tools (plain names replace the defaults; `bash` is not left enabled). It does not contain the model. Pi loads `AGENTS.md` / `CLAUDE.md` without project trust unless `--no-context-files` is set, and it reads project `sessionDir` before trust. Neither flag nor `--session-dir` is passed. `--no-approve` is also absent: print mode skips project extensions only while `defaultProjectTrust` stays `"ask"`. `read` can open `$HOME/.pi/agent/models.json`, which the entrypoint copied at line 12. Default network is `bridge` (`mcp/server.ts:18`). A repo instruction can put provider keys into `report.md`, which is returned to the caller. `sessionDir` is unpinned; this review does not claim it overwrites `report.md`. `--offline` only disables catalog refresh, not inference; that is not a bug.

## Minor

- `scripts/review.sh:32` — `REVIEW_MODEL=$MODEL` sits inside double quotes, so a `"` in the env value breaks the docker argument list. `$(...)` inside the expanded value is not re-parsed. The MCP path passes `-e` as one `execFile` argument (`mcp/server.ts:104`) and is not affected. This is operator env, not repo input.

- `scripts/review.sh:17` — the `EXIT` trap `rm -rf`s the work dir and does not stop a still-running container first.

- `Dockerfile:9` — `@earendil-works/pi-coding-agent` is unpinned. The flag semantics above were checked against host pi 1.10.0 docs; the image build installs whatever is current and may not match.

- `mcp/server.ts:99` — Docker splits `-v` on `:`. A models path or temp path containing `:` mis-parses the mount. Not hit by `/tmp` or this workspace's paths.

## Notes (non-blocking)

- MCP usage is fine. `inputSchema` as a zod shape matches the installed SDK; `validateToolInput` returns parsed data, so `.default(900)` applies. The `isError` result shape matches `createToolError`. No TypeScript strictness defect: `mcp/tsconfig.json` has `strict: true`, and `server.ts` has no `any`.

- `scripts/build-image.sh` quoting is fine. `docker/entrypoint.sh` `"$(cat /question.txt)"` and `set --` are not shell injection; the substitution result is not re-parsed.

- `REVIEW_NETWORK=bridge` egress is a documented limitation. It matters here only as the network half of the `models.json` finding.

- `core.hooksPath=/dev/null` is set on both clone paths. Hooks are not left enabled.
