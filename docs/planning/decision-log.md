# Decision Log

## [D-01] Runner is pi CLI headless, not a custom SDK app
- **Date:** 2026-12-14
- **Context:** Sandbox needs a headless reviewer with a restricted toolset.
- **Decision:** `pi --print --tools read,grep,find,ls --no-mcp --offline` in
  the container entrypoint.
- **Alternatives Consider:**
  1. TS SDK app (`createAgentSession({tools: [...], sessionManager:
     SessionManager.inMemory()})`) — more control, but adds a build step and
     maintenance surface for zero Phase-1 benefit.
  2. Skill/instructions only — no technical enforcement; bypassable by the
      very prompt-injection vector the project defends against.
- **Consequences:** Tool allowlist behavior follows pi CLI flags; if pi CLI
  flags change, entrypoint breaks loudly (acceptable). SDK app remains the
  escape hatch for Phase 4 fine control.

## [D-02] MCP stdio server instead of pi-only extension
- **Date:** 2026-12-14
- **Context:** User runs pi, Claude Code, and Codex; the guard must cover all.
- **Decision:** `@modelcontextprotocol/sdk` stdio server exposing `review_repo`.
- **Alternatives Consider:**
  1. pi extension — pi-only.
  2. Skill — instruction-level only (see D-01 alt 2).
- **Consequences:** One server, three hosts. Report returned as text with
  untrusted-data markers; each host's own gating applies downstream.

## [D-03] Bridge network now, proxy-allowlisted egress in Phase 2
- **Date:** 2026-12-14
- **Context:** Container must reach the LLM proxy (LAN IP) but should not reach
  arbitrary exfil endpoints. `--network none` breaks the model call.
- **Decision:** Ship with `bridge` (functional first), default configurable via
  `REVIEW_NETWORK`; Phase 2 introduces a proxy-only network.
- **Alternatives Consider:**
  1. `--network none` + unix-socket proxy — needs proxy socket plumbing now.
  2. iptables rules per run — fragile, root-required.
- **Consequences:** Phase 1 sandbox has LAN egress (no credentials inside
  anyway, so theft value is low until Phase 2 lands).
