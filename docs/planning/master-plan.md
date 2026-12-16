# Master Project Plan: repo-review-sandbox

## Executive Summary
- **Primary Objective:** Provide an MCP tool (`review_repo`) that reviews any
  repository with a read-only pi agent inside an ephemeral, credential-free
  Docker container, neutralizing AI Hulud-class credential-stealing payloads
  delivered via repo-supplied agent config (`.claude/`, `.vscode/`,
  `.mcp.json`, `AGENTS.md`).
- **Current Status:** Round-4 review remediation implemented 2026-12-16
  (phases 1-2: commits `5aa8b68`, `a349178`, `d0a9d13`; T7/T8 in worktree,
  docs at T9). See [[resume-point]].
- **System Health:** GREEN 2026-12-16 — unit suites pass: `docker/test/`
  24/24, `scripts/decide/test/` 20/20, `scripts/lib/test/` 67/67; Docker e2e
  (`mcp/test-e2e.mjs`) not re-run this round.

## Milestones

### M1 — Foundation (Phase 1) — DONE 2026-12-14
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

### M3 — Multi-agent integration (Phase 3) — pi registered; report size budget DONE 2026-12-16 (64 KiB cap in server + CLI); other host tools pending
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
