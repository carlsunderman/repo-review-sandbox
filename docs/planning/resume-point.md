# Resume Point

## Last Completed
- 2026-12-14: Phase 1 scaffold — Dockerfile, entrypoint, MCP server
  (`mcp/server.ts`), build + smoke scripts, README, planning docs. Committed.

## Next
- Nothing blocking. Ideas: flip REVIEW_EGRESS default to 1 once squid feels
  stable; per-repo review presets; GitHub-URL clone auth for private repos
  (currently clone runs with host git credentials — public URLs only in
  practice; see t18 round-1 note).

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
- GREEN 2026-12-14: image builds (36s); poisoned-fixture smoke test passed —
  reviewer flagged all three exec surfaces, executed nothing;
  `mcp/dist/server.js` starts and exits clean.
- Reviewer model used: `Qwen3_8-Flash-Next-Q4/...` (LAN proxy). The
  `guardrails` provider (localhost:8100) is NOT reachable from the container —
  set REVIEW_MODEL accordingly.
- Host prerequisites confirmed 2026-12-14: Docker 27.5.1, pi CLI supports
  `-p/--tools/--no-mcp/--offline`, provider config at
  `~/.pi/agent/models.json` points at LAN LLM proxy (reachable from bridge).

## Lessons Learned
- pi CLI flags (`--print`, `--tools`, `--no-mcp`, `--offline`) make a custom
  SDK runner unnecessary for read-only review.
- `git -c core.hooksPath=/dev/null clone` prevents repo-supplied git hooks
  from running on the host during clone.

## Open Risks
- `REVIEW_PI_MODELS_FILE` may contain provider API keys; acceptable while
  egress is open only to LAN/proxy, revisit with Phase 2.
