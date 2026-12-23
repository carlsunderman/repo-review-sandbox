# Resume Point

## Incident round 2026-12-17: "review not working" = minimax 5-hour window
- Symptom: reviews failed with exit 1; container stderr carried
  `429 rate_limit_error "Token Plan usage limit reached"` from
  `minimax/MiniMax-M4`. Sandbox itself healthy: songe + swarmvault static
  reviews passed sealed end-to-end earlier the same evening (VERDICT warn,
  markers intact, ~4 min each); unit suites 24/25/72 green; tsc build green
  (herdr workers V1/V2, evidence `.coord/evidence-V1.md`, `-V2.md`).
- Diagnosis corrected same evening: the 429 was MiniMax's ROLLING 5-hour
  window — ~5 back-to-back reviews in ~20 min burned it; probes 2 h later
  returned OK and the dashboard showed the fresh window at 3% used. NOT a
  plan cancellation. Operational constraint: at ~4 min/review the 5-hour
  window caps sustained throughput; LAN
  `Qwen3_8-Flash-Next-Q4/Qwen3.8 Flash Next Q4` (192.168.84.62:8081) is a
  verified no-quota fallback (V4-V6 all green with it, incl. build stage).
- Registered `REVIEW_MODEL` left at `minimax/MiniMax-M4` (user preference).
  README quickstart keeps the note that OAuth-only providers (openrouter)
  can't be extracted — "provider '<name>' has no apiKey".

## Post-remediation incident round 2026-12-16 (commits 27b5554, 01f56dc)
- First production use of sealed egress exposed: provider port 8081 missing
  from squid port seal (fixed, D-11), stale squid container silently reloading
  old mounts (guard added in apply/reset, D-12), and scanner false-positive
  escalation README->block (fixed: escalation only from agent-config commands).
- Verified: ai-monitor review completed end-to-end sealed (VERDICT first line,
  framed report); ai-monitor scanner verdict now warn (was block).
- Design limitation confirmed live: a concurrent apply/reset from another
  process narrows the allowlist mid-review (M-05 residual; flock prevents
  interleaved writes, not cross-run resets). Run one review at a time across
  CLI+MCP until per-run squid lands.
## RESUME HERE
- **Current session (2026-12-22):** JSONC provider-config support across MCP and CLI, plus configurable e2e model selection.
  - Last completed phase: shared `scripts/lib/jsonc.mjs`, Python subprocess integration, `--model`/`REVIEW_MODEL` handling, README documentation, strict build, and focused verification.
  - Next phase: operator validation with a currently configured provider; full fixture e2e remains pending.
  - System health/diagnosis: strict build, 18 focused Node tests, and the full `scripts/lib/test` suite (88/88) green. The e2e missing-model path exits 1 with actionable instructions; a full review still needs a valid provider/model pair and the normal Docker/egress setup.
  - Lessons learned: native `JSON.parse` error text varies by Node version; preserve string-aware comment handling and compute error positions explicitly. Test the generator's existing `$REVIEW_API_KEY` contract rather than expecting source fields to pass through.
  - Path-forward options: run `node mcp/test-e2e.mjs --model provider/model`, or set `REVIEW_MODEL=provider/model` in the MCP registration/environment. Future model changes require no parser or runner code edits.
  - Key context: changed `mcp/server.ts`, `mcp/test-e2e.mjs`, `scripts/gen-provider-config.py`, README, and planning records; added shared JSONC and test modules; pre-existing `.gitignore` modification remains untouched.
- **Last completed (2026-12-18):** T21 remediation round — all 5 Majors + 3
  Minors from `docs/reviews/t20-current.md` fixed (reset-on-throw in
  `mcp/server.ts`, sentinel-restore-first in `reset.sh`, repo-URL userinfo
  rejection in both entry points, untrusted-text removal from
  `structuredContent` — now `untrusted_findings`/`untrusted_skipped` — trap
  ordering, async egress exec, prepare budget ordering), plus I-01 option (b):
  review-lifetime egress lock (`scripts/egress/hold-lock.sh` + CLI fd 8;
  contention = retryable error, CLI exit 75). Verified: 128/128 unit tests
  (24 docker / 25 decide / 79 lib), strict tsc green. Five-agent herdr status
  review: `.coord/evidence-STATUS-{Z,14,X,Y,11}.md`.
- **Next:** (1) `mcp/server.ts` still has no unit tests — the lock handshake,
  reset-on-throw ordering, and URL rejection are tsc-verified only; (2) Docker
  e2e (`node mcp/test-e2e.mjs` static + build) not re-run since Round-4; run
  before the next production sealed review; (3) lock contention path never
  tested against a live second process; (4) `REVIEW_EGRESS` default flip still
  an operator decision; (5) optional Jev layer, per-run squid deferred.
- **Known divergences/residuals:** MCP rejects any URL userinfo (incl.
  `ssh://git@host`), CLI allows non-secret `ssh://git@`; stale squid keeps its
  in-memory ACL after file-only restore (reset exits non-zero, fix is
  down.sh/up.sh); `MAX_ENTRIES=50000` in prepare.mjs is a second implicit cap.
- **Prior round (Round-4, 2026-12-16):** commits
  `5aa8b68` (T1-T3: H-01 guard rewrite, H-02 Layer-1 scanner, M-06 squid ACLs
  + shared host classifier), `a349178` (T4/T5: smudge-free extraction, egress
  runtime dir + flock helpers, CLI hardening), `d0a9d13` (T6: server verdict
  plumbing, container lifecycle, seal defaults). In the worktree (uncommitted
  at T9): T7 (prepare.mjs CLI wired into `mcp/server.ts` + `scripts/review.sh`,
  L-04 server + py) and T8 (e2e assertions, squid digest pin). Docs refreshed
  at T9: README (§Configuration, §Verdict, limitations), decision-log
  D-07..D-10, master-plan status, AGENTS.md codebase map, `.dockerignore`.
- **Next:** remaining open items — (1) Jev layer is optional, not blocking;
  (2) flipping `REVIEW_EGRESS` default to `1` is pending an operator decision
  (still opt-in: default `0`/`bridge`, `stage=build` already requires it);
  (3) Docker e2e smoke (`node mcp/test-e2e.mjs` static + build) has not been
  run this round — needs Docker + built `mcp/dist/` + image.
- **System health 2026-12-18:** `node --test docker/test/` 24/24,
  `node --test scripts/decide/test/` 25/25, `node --test scripts/lib/test/`
  79/79 pass (host Node 24.15.0); strict tsc green.
- **Key context:** README §Configuration is the env-var source of truth;
  egress helper contract in `.coord/evidence-T5.md`; security invariants in
  `AGENTS.md`; decisions D-07..D-10.

## Last Completed
(archive — the `## RESUME HERE` block above is canonical)
- 2026-12-14: Phase 1 scaffold — Dockerfile, entrypoint, MCP server
  (`mcp/server.ts`), build + smoke scripts, README, planning docs. Committed.
- 2026-12-16: Round-4 review remediation, phases 1-2 (commits `5aa8b68`,
  `a349178`, `d0a9d13`, `16b52bf`) — H-01 guard confinement,
  H-02 deterministic Layer-1 scanner + host-computed verdict,
  M-01/M-03 smudge-free extraction with budgets, M-02/L-02 capped regular-file
  reads, M-04 per-run container names / kill-after / shared deadline /
  concurrency semaphore, M-05 egress runtime dir + flock helpers, M-06 squid
  port+method seals + classifier, M-07 allowed-models gate, L-01 untrusted
  framing + control-char stripping, L-04 provider field allowlist (server +
  py), L-06 e2e assertions, L-08 squid digest pin.
## Next
(archive — see `## RESUME HERE` above for the current list)
- Ideas backlog: flip REVIEW_EGRESS default to 1 (operator decision);
  per-repo review presets; GitHub-URL clone auth for private repos (the host
  fetch may use host git credentials — public URLs only in practice; see t18
  round-1 note); optional Jev layer.
## Phase 4 review round + hardening 2026-12-16
- t17b/t18b findings fixed (D-06): key scrubbed from env (`env -u`, verified
  ENVKEYCOUNT=0 via fake-pi), `REVIEW_ALLOW_BUILD` operator gate, guard
  `..`-normalization, bash added to image, build memory 4g, CLI per-stage
  preamble + symlink-safe report read, 64 KiB report cap, egress lock.
- Registration final: env = REVIEW_MODEL + REVIEW_EGRESS=1 +
  REVIEW_ALLOW_BUILD=1.
## Registered + Phase 4 2026-12-15
- `repo-review` registered in `~/.pi/agent/mcp.json` (backup:
  `mcp.json.bak.pre-repo-review`) with REVIEW_MODEL + REVIEW_EGRESS=1.
  Active after /reload or new session.
- Phase 4 build stage (e05bbc3): bash + writable /tmp/work + registry
  allowlist; both stages e2e-verified. Review round t17b/t18b in
  docs/reviews/.
## Egress sealing 2026-12-15 (Phase 2, D-05)
- `scripts/egress/up.sh|down.sh`; squid on `--internal` network; per-run
  allowlist from provider baseUrl; opt-in `REVIEW_EGRESS=1`.
- Verified: direct egress = network unreachable; sentinel = 403;
  allowlisted = 200; full e2e review through proxy = report OK.
## F-02 + path scoping 2026-12-15
- Single-provider models.json generated per call; key via `--env-file` (600).
- `docker/repo-guard.ts` blocks reviewer reads outside `/repo`.
- Verified e2e: `/pi-config/models.json` read blocked (no leak), report
  framed, fixture poison still flagged. `REVIEW_MODEL` now mandatory.
## Review round 2026-12-15
- Three herdr agents reviewed (docs/reviews/): t17 hostile-security, t18
  code-correctness, t19 ops-verification.
- Critical fixes applied: MCP `chmod` on never-created outDir (path was dead
  code); poisoned `AGENTS.md` was loading as reviewer context
  (`--no-context-files`); timeout no longer leaves wedged containers; clone
  hardened (`--`, no submodules, no cred prompts); report markers sanitized;
  container caps dropped + explicit uid; pi pinned @1.10.0 in image.
## System Health
(archive — current numbers in `## RESUME HERE` and [[master-plan]])
- GREEN 2026-12-16 (historical): unit suites — `docker/test/` 24/24,
  `scripts/decide/test/` 20/20, `scripts/lib/test/` 67/67
  (`node --test <dir>` on host Node 24.15.0). Docker e2e not re-run this round.
- GREEN 2026-12-14: image builds (36s); poisoned-fixture smoke test passed —
  reviewer flagged all three exec surfaces, executed nothing;
  `mcp/dist/server.js` starts and exits clean.
- 2026-12-16: registered reviewer model switched to `minimax/MiniMax-M4`
  (mcp.json backup: `mcp.json.bak.pre-minimax-sandbox`). The `minimax` entry
  in `~/.pi/agent/models.json` gained `baseUrl` + `apiKey` (copied from
  `auth.json`; backup `models.json.bak.pre-minimax-sandbox`) because the
  generator requires both and the sandboxed pi gets no `auth.json`. Sealed
  CLI review verified (api.minimax.io:443, port seal unchanged). Needs
  `/reload` or a new session for the MCP server to pick up the env change.
- 2026-12-16: MCP gateway calls to `review_repo` timed out at the adapter's
  per-request default (60 s, pi docs mcp.md `timeout`). Added
  `"timeout": 1200` to the repo-review entry in `~/.pi/agent/mcp.json`
  (tool's own `timeout_seconds` maxes at 3600; reviews run minutes).
  Server-side improvement if ever needed: emit MCP progress notifications
  during the run, which reset the gateway timer.
- Reviewer model used (earlier rounds): `Qwen3_8-Flash-Next-Q4/...` (LAN proxy). The
  `guardrails` provider (localhost:8100) is NOT reachable from the container —
  set REVIEW_MODEL accordingly.
- Host prerequisites confirmed 2026-12-14: Docker 27.5.1, pi CLI supports
  `-p/--tools/--no-mcp/--offline`, provider config at
  `~/.pi/agent/models.json` points at LAN LLM proxy (reachable from bridge).
## Lessons Learned
- pi CLI flags (`--print`, `--tools`, `--no-mcp`, `--offline`) make a custom
  SDK runner unnecessary for read-only review.
- `git -c core.hooksPath=/dev/null clone` prevents repo-supplied git hooks
  from running on the host during clone. (Round 4: hooks alone are not
  enough — `prepare.mjs` uses `--no-checkout` + plumbing so smudge filters
  never run either, D-09.)
## Open Risks
- Provider API key exposure (current state, 2026-12-18):
  - Host side: `REVIEW_PI_MODELS_FILE` still points at the real
    `~/.pi/agent/models.json` (all provider keys). A compromised *host* agent
    reading that file is out of scope per [[master-plan]] Out of Scope
    (host working-flow protection is tracked separately).
  - Container side (Phase-2 revisit is DONE): only the selected provider is
    extracted (single-provider config, L-04 field allowlist); the key travels
    via `docker --env-file` (600, out of host `ps`); the entrypoint
    substitutes it into models.json and `exec env -u REVIEW_API_KEY pi`, so
    no process env copy exists (D-06, ENVKEYCOUNT=0 verified).
  - Residual (accepted, D-06): in build stage, repo code runs as the same uid
    and can read the key from `$HOME/.pi/agent/models.json` (tmpfs) and use
    it against the allowlisted provider endpoint for the review's duration.
    Bounded by the egress seal + review-lifetime lock; keep a low-limit key
    for this tool.
- Sealed egress remains opt-in in code (`REVIEW_EGRESS` default off);
  registration sets `REVIEW_EGRESS=1`. Default flip = open operator decision.
- `mcp/server.ts` has no unit tests (lock handshake, reset-on-throw, URL
  rejection verified by strict tsc only); Docker e2e not re-run since
  Round-4; lock contention never exercised against a live second process.
