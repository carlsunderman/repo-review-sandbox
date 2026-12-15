# Resume Point

## Last Completed
- 2026-12-14: Phase 1 scaffold — Dockerfile, entrypoint, MCP server
  (`mcp/server.ts`), build + smoke scripts, README, planning docs. Committed.

## Next
1. Register in `~/.pi/agent/mcp.json` (additive edit to live config — confirm
   with user) and run one review through the MCP path.
2. Phase 2: egress-proxy network (see [[master-plan]] M2).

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
