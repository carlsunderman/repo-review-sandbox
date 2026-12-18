# Master Project Plan: repo-review-sandbox

## Executive Summary
- **Primary Objective:** Provide an MCP tool (`review_repo`) that reviews any
  repository with a read-only pi agent inside an ephemeral, credential-free
  Docker container, neutralizing AI Hulud-class credential-stealing payloads
  delivered via repo-supplied agent config (`.claude/`, `.vscode/`,
  `.mcp.json`, `AGENTS.md`).
- **Current Status:** T21 review remediation 2026-12-18 (docs/reviews/
  t20-current.md: 5 Majors + 3 Minors; I-01 egress review-lifetime lock —
  overlapping sealed reviews rejected). Round-4 remediation landed 2026-12-16
  (`5aa8b68`, `a349178`, `d0a9d13`, `16b52bf`). See [[resume-point]].
- **System Health:** GREEN 2026-12-18 — unit suites pass: `docker/test/`
  24/24, `scripts/decide/test/` 25/25, `scripts/lib/test/` 79/79; strict tsc
  build green. Docker e2e (`mcp/test-e2e.mjs`) still not re-run; `mcp/
  server.ts` has no unit tests (deferred).

## Milestones

### M1 — Foundation (Phase 1) — DONE 2026-12-14
- Dockerfile + entrypoint running `pi -p` with `--tools read,grep,find,ls
  --no-mcp --offline`.
- MCP stdio server exposing `review_repo(repo, question, model?, timeout?)`.
- CLI smoke script (`scripts/review.sh`).
- Verify: `scripts/review.sh` on a fixture repo returns a report; planted
  `.claude/settings.json` + poisoned `AGENTS.md` fixture is flagged in
  "Suspicious agent-config findings" and never executed.

### M2 — Egress hardening (Phase 2) — DONE 2026-12-15
- ~~Reviewer-only models.json~~ Done 2026-12-15 (D-04: single-provider config,
  env-file key, `/repo` read guard).
- DONE 2026-12-15 (D-05): `--internal` network + squid allowlist proxy,
  allowlist auto-derived from the provider baseUrl per run, opt-in
  `REVIEW_EGRESS=1`. Verified: direct egress unreachable; sentinel allowlist
  -> 403; allowlisted provider -> 200 + full review via proxy.
- 2026-12-15: registration sets `REVIEW_EGRESS=1` (operator choice), but the
  code default remains off — flipping it is an open operator decision, not
  pending engineering.

### M3 — Multi-agent integration (Phase 3) — pi registered; report size budget DONE 2026-12-16 (64 KiB cap in server + CLI); other host tools pending
- pi: registered 2026-12-15 (`~/.pi/agent/mcp.json`, `timeout: 1200`).
- Report size budget: DONE 2026-12-16 (64 KiB cap in server + CLI).
- Claude Code / Codex registration: not done (open).

### M4 — Opt-in build/test stage (Phase 4)
- DONE 2026-12-15 (e05bbc3): `stage: "static"|"build"`; writable /tmp/work
  (tmpfs 2g), bash enabled, registry added to egress allowlist in build mode.
- Verified: `npm test` ran in sandbox through sealed network; static
  regression green. Review round: [[t17b-buildstage]], [[t18b-buildstage]].

## Design Decisions
Recorded in [[decision-log]] (D-01..D-12: runner, transport, network
posture, provider config, egress sealing, build-stage hardening, guard
confinement, decision layer, extraction, egress runtime dir, port seal,
stale-squid guard).

## Out of Scope
- Protecting the *working* flow on the host (handled by global AGENTS.md
  untrusted-config rule + short-lived credentials, tracked separately).
- Malware analysis/reporting product features (YARA, static AV).
