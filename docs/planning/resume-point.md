# Resume Point

## Last Completed
- 2026-12-14: Phase 1 scaffold — Dockerfile, entrypoint, MCP server
  (`mcp/server.ts`), build + smoke scripts, README, planning docs. Committed.

## Next
1. Register in `~/.pi/agent/mcp.json` (additive edit to live config — confirm
   with user) WITH env `REVIEW_MODEL=Qwen3_8-Flash-Next-Q4/Qwen3.8 Flash Next Q4`
   (now required — single-provider config, D-04) and optionally
   `REVIEW_EGRESS=1` (squid must be up: `scripts/egress/up.sh`).
2. Phase 4: opt-in build/test stage.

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
