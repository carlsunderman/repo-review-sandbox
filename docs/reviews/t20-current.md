# Current Project Review

Scope: current `HEAD` (`18fca61`) and the security/correctness paths in the MCP
server, CLI, extraction, scanner, guard, and egress helpers. No code changed.

## Critical

None found.

## Major

- `mcp/server.ts:406-415` — Egress reset is skipped when `runReview()` throws.
  The reset runs only after a normal return. Any unexpected rejection after
  `apply.sh` succeeds (for example, writing `findings.json`, `chmod`, or opening
  the report) jumps directly to the outer `finally`, which removes the container
  and workdir but does not restore the sentinel allowlist. This contradicts the
  "EVERY exit path" comment and can leave egress widened. Run reset from a
  `finally` surrounding the post-apply review body, while preserving the
  original result/error.

- `scripts/egress/reset.sh:49-55` — A stale, stopped, or missing squid container
  now prevents sentinel restoration. `require_fresh_squid` exits before the two
  `cp` commands, leaving an already-widened runtime allowlist in place. Because
  `up.sh` seeds runtime files only when they are missing, a later proxy start can
  mount those widened files. The stale-mount test explicitly codifies this
  fail-open state. Record the guard failure, restore both sentinels regardless,
  reload only when appropriate, and still exit non-zero.

- `mcp/server.ts:443-452`, `scripts/egress/apply.sh:67-69` — The shared squid
  allowlist is still unsafe across overlapping reviews. The helper's `flock`
  covers only file generation and reload, not the subsequent container run.
  Another CLI/server process—or the same server with
  `REVIEW_MAX_CONCURRENCY > 1`—can apply a different provider or reset to the
  sentinels while the first review is running. This breaks model connectivity
  and can temporarily give one build review another review's network allowlist.
  Hold an inter-process lock for the full apply/run/reset lifetime, reject
  overlapping sealed reviews, or use isolated per-run proxy configuration.

- `mcp/server.ts:423-426`, `scripts/review.sh:112` — Credentials embedded in a
  repository URL are mounted into the container. Both entry points interpolate
  `repo` verbatim into `question.txt`; the server mounts that file at
  `/question.txt`. A URL such as `https://user:token@host/repo.git` therefore
  exposes the token to the reviewer, provider logs, and build-stage repository
  code. Git errors can also echo the URL (`scripts/lib/prepare.mjs:137`). Reject
  URL userinfo or redact it from prompts and errors; keep credentials only in
  the host-side fetch path.

- `mcp/server.ts:496-502`, `scripts/decide/scan.mjs:303-311` — Repo-controlled
  text crosses the untrusted-data boundary through `structuredContent`.
  `findings[].evidence_excerpt` can contain the beginning of a malicious
  `AGENTS.md`, and `skipped[].target` contains repo-controlled symlink text.
  These values are returned outside the framed report with no explicit
  untrusted marking, although consumers may treat structured verdict metadata
  as host-trusted. Return only typed rule/severity/count data where possible,
  and explicitly mark every repo-derived field as untrusted in the output
  contract.

## Minor

- `scripts/lib/prepare.mjs:44-67` — Extraction budgets do not bound the most
  expensive inputs. The full shallow clone and complete `ls-tree` buffer are
  created before either budget is checked, and `maxFiles` counts regular blobs
  only, so a tree with many symlinks can exceed the intended entry/inode budget.
  Enforce an entry-count limit immediately after `ls-tree`, count symlinks, and
  document or bound clone download/scratch-disk usage separately.

- `mcp/server.ts:172-176` — Egress helpers run with unbounded `spawnSync` inside
  the async MCP handler. A stalled Docker daemon can block the whole server
  event loop indefinitely, outside the review deadline. Use async execution
  with an explicit timeout tied to the remaining deadline.

- `scripts/review.sh:19-23,53` — The EXIT trap is installed only after provider
  config and the key-bearing env file are created. An earlier failure or
  interruption leaves the temp directory behind, potentially including the API
  key file. Install cleanup immediately after `mktemp`, before generating any
  secret material.

## Notes (non-blocking)

- There are no direct unit tests for `mcp/server.ts`; the verdict combiner,
  provider filtering, and egress failure paths rely on the Docker e2e smoke.
  Focused tests would have caught the reset and structured-output issues.
- `mcp/test-e2e.mjs` still logs `HAS_HEADER` using `startsWith`, which is stale
  now that responses begin with `VERDICT:`; this is cosmetic, not an assertion
  failure.
- All verification passed: 24 guard tests, 25 scanner tests, 72 library/egress
  tests (121 total), shell `bash -n` checks, and `npm run build` under strict
  TypeScript.
