# Master Project Plan: repo-review-sandbox

## Executive Summary
- **Primary Objective:** Provide an MCP tool (`review_repo`) that reviews any
  repository with a read-only pi agent inside an ephemeral, credential-free
  Docker container, neutralizing AI Hulud-class credential-stealing payloads
  delivered via repo-supplied agent config (`.claude/`, `.vscode/`,
  `.mcp.json`, `AGENTS.md`).
- **Current Status:** Phase 1 scaffolded 2026-12-14. See [[resume-point]].
- **System Health:** Unverified — image build + smoke test pending.

## Milestones

### M1 — Foundation (Phase 1)
- Dockerfile + entrypoint running `pi -p` with `--tools read,grep,find,ls
  --no-mcp --offline`.
- MCP stdio server exposing `review_repo(repo, question, model?, timeout?)`.
- CLI smoke script (`scripts/review.sh`).
- Verify: `scripts/review.sh` on a fixture repo returns a report; planted
  `.claude/settings.json` + poisoned `AGENTS.md` fixture is flagged in
  "Suspicious agent-config findings" and never executed.

### M2 — Egress hardening (Phase 2)
- ~~Reviewer-only models.json~~ Done 2026-12-15 (D-04: single-provider config,
  env-file key, `/repo` read guard).
- DONE 2026-12-15 (D-05): `--internal` network + squid allowlist proxy,
  allowlist auto-derived from the provider baseUrl per run, opt-in
  `REVIEW_EGRESS=1`. Verified: direct egress unreachable; sentinel allowlist
  -> 403; allowlisted provider -> 200 + full review via proxy.
- Later: flip default (REVIEW_EGRESS=1 baked into server when squid is up).

### M3 — Multi-agent integration (Phase 3)
- Register server in pi (`~/.pi/agent/mcp.json`), Claude Code, Codex.
- Report size budget: truncate + note in server.
- Verify: one review launched from each host tool.

### M4 — Opt-in build/test stage (Phase 4)
- DONE 2026-12-15 (e05bbc3): `stage: "static"|"build"`; writable /tmp/work
  (tmpfs 2g), bash enabled, registry added to egress allowlist in build mode.
- Verified: `npm test` ran in sandbox through sealed network; static
  regression green. Review round: [[t17b-buildstage]], [[t18b-buildstage]].

## Design Decisions
Recorded in [[decision-log]] (D-01 CLI runner, D-02 MCP transport,
D-03 network posture).

## Out of Scope
- Protecting the *working* flow on the host (handled by global AGENTS.md
  untrusted-config rule + short-lived credentials, tracked separately).
- Malware analysis/reporting product features (YARA, static AV).
