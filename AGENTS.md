# Agent Instructions (Project Template)

> Scaffolded by `new-project-agents` (pi) or copied manually. Edit to match
> this repo. This file is loaded by your agent harness (pi, dsh, etc.) when
> you are inside this repo — the harness walks up from cwd. Global rules
> always apply; this file adds project-specific conventions on top.

## 1. Project Tech Preferences

- **Node 22 + TypeScript** (strict, no `any`) for the MCP server; plain POSIX
  sh for the container entrypoint; Docker for isolation.
- The sandbox reviewer is the **pi CLI headless** (`pi -p`) — do not add a
  custom SDK app unless Phase 4 needs fine control (see [[decision-log]] D-01).
- Security invariants — never weaken without a decision-log entry:
  - Container mounts no host credentials; `/repo` is `:ro` (build stage copies
    it into the container's `/tmp/work` tmpfs); container is `--rm`.
  - Reviewer tools stay `read,grep,find,ls` — no write, no MCP. Bash exists
    only in build stage, which requires operator `REVIEW_ALLOW_BUILD=1` and
    sealed egress `REVIEW_EGRESS=1` on the server process.
  - Repo extraction (host git) always runs with `-c core.hooksPath=/dev/null
    -c core.fsmonitor=false`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_LFS_SKIP_SMUDGE=1`,
    and `--no-checkout` + plumbing only (`scripts/lib/prepare.mjs`) — no
    working-tree checkout, so no smudge filters (D-09).
  - Reports returned to host agents stay wrapped in untrusted-data markers;
    the deterministic verdict is computed on the host and printed outside the
    untrusted markers.
  - Egress allowlist state lives in `REVIEW_EGRESS_DIR` (default
    `/tmp/repo-review-egress`), mutated only through `scripts/egress/apply.sh`
    / `reset.sh` under `flock`; `docker/egress/allow-*.txt` are sentinel
    sources, never rewritten at review time; the squid image is digest-pinned.

## 2. Directory Structure

Project planning documentation uses this layout:

```
/
├── docs/
│   ├── planning/
│   │   ├── master-plan.md     # Single Source of Truth for strategy
│   │   ├── decision-log.md    # Record of architecture decisions and rationale
│   │   └── resume-point.md    # Canonical resume marker (last completed, next, diagnosis, lessons, path forward)
│   ├── tasks/
│   │   ├── phase-1-todo.md    # Active work items for current phase
│   │   └── archive/           # Completed phase files
│   └── issues/
│       ├── active-issues.md   # Current blockers with Retry Counters
│       └── resolution-log.md  # Historical log of resolved issues
└── AGENTS.md                  # This file
```

## 3. Documentation & Planning Discipline

Act as the **Architect and State Maintainer** for this project's docs. Create
a persistent plan, manage TODO lists, and track issues to resolution.

**Core Principles:**

1. **SSOT Rule:** `[[master-plan]]` is the single source of truth. Every query or pivot integrates into the planning docs.
2. **Context Integrity:** Every task in a phase TODO links back to a milestone in `[[master-plan]]`.
3. **Loop Prevention:** See global §3. After 3 failed resolution attempts, flag STUCK and escalate.
4. **Wikilink Mapping:** Use Obsidian-style `[[page-name]]` for cross-references (human navigation).
5. **Progressive Disclosure:** Archive old failed attempts in `[[resolution-log]]` to keep active context clean.

## 4. Master Plan Template

`docs/planning/master-plan.md`:

```markdown
# Master Project Plan: [Project Name]

## Executive Summary
- **Primary Objective:** ...
- **Current Status:** ...
- **System Health:** ...

## Project Phases
- [ ] **Phase 1: Foundation**
- [ ] **Phase 2: Core Features**
- [ ] **Phase 3: Optimization & Launch**

## Architecture & Strategy
- **Tech Stack:** ...
- **Design Decisions:** ...

---

# Agent Workspace

## Codebase Map
### Entry Points
- mcp/server.ts – MCP stdio server (`review_repo` tool); computes the verdict
  on the host and frames the report
- docker/entrypoint.sh – sandbox runner inside the container
- docker/repo-guard.ts – pi extension confining reviewer reads to `/repo`
  (+ `/tmp/work` in build, exact `/findings.json`)
- scripts/review.sh – one-shot CLI review without MCP
- scripts/lib/prepare.mjs – smudge-free extraction (clone --no-checkout +
  plumbing, REVIEW_MAX_BYTES / REVIEW_MAX_FILES budgets)
- scripts/lib/classify-host.mjs – shared provider host classifier
  (`classifyHost`, `allowNetsEntry`)
- scripts/decide/scan.mjs – deterministic Layer-1 scanner (`--iocs`),
  rules.json / iocs.json
- scripts/egress/{up,down,apply,reset}.sh – egress proxy lifecycle and
  allowlist helpers (runtime dir + flock)
- scripts/egress/hold-lock.sh – review-lifetime egress lock holder
  (`.review.lock`, `.review.holder`); sealed reviews are serialized
  across entry points, contention is a retryable error
- scripts/build-image.sh – image build

### Directory Roles
- /mcp – MCP server (build: `npm run build` → dist/); `test-e2e.mjs` is a
  Docker smoke test, not unit CI
- /docker – container entrypoint, guard extension, egress squid config +
  sentinel allow files, guard tests (`docker/test/`)
- /scripts – operator scripts, egress helpers, decision scanner
  (`scripts/decide/`), shared libs + tests (`scripts/lib/`)
- /docs – planning docs + review reports

### Configuration
- All knobs are env vars, documented in README §Configuration.
  Names: REVIEW_IMAGE, REVIEW_MODEL, REVIEW_NETWORK, REVIEW_PI_MODELS_FILE,
  REVIEW_STAGE, REVIEW_TIMEOUT, REVIEW_ALLOW_BUILD, REVIEW_BUILD_REGISTRIES,
  REVIEW_EGRESS, REVIEW_EGRESS_NETWORK, REVIEW_EGRESS_DIR,
  REVIEW_SQUID_CONTAINER, REVIEW_SQUID_IMAGE, REVIEW_ALLOWED_MODELS,
  REVIEW_MAX_CONCURRENCY, REVIEW_MAX_BYTES, REVIEW_MAX_FILES.

### Testing
- Unit suites (node:test, no Docker):
  - `node --test docker/test/` — guard extension
  - `node --test scripts/decide/test/` — Layer-1 scanner
  - `node --test scripts/lib/test/` — classifier, prepare, egress helpers
- `node mcp/test-e2e.mjs` is a Docker smoke test (needs built dist/ + image),
  not part of unit CI.
- Load `~/.pi/agent/prompts/testing.md` for test rules.

## Local Norms
- `npm run build` (tsc strict) must pass before committing mcp/ changes.
- Never mount additional host paths into the container without a
  decision-log entry — the credential-free mount list is the security core.

## Self-Correction
- If the codebase map becomes stale, update it.
```

## 5. Decision Log Template

`docs/planning/decision-log.md`:

```markdown
# Decision Log

Record architecture decisions and their rationale.

## [D-01] [Decision Title]
- **Date:** [YYYY-MM-DD]
- **Context:** [What problem does this solve?]
- **Decision:** [What did we choose?]
- **Alternatives Considered:**
  1. [Alternative A] — Rejected because: [reason]
  2. [Alternative B] — Rejected because: [reason]
- **Consequences:** [Trade-offs, follow-up work, things to watch]
```

## 6. Phase TODO Template

`docs/tasks/phase-1-todo.md`:

```markdown
# Phase 1: Foundation Tasks
**Status:** In Progress | **Plan Link:** [[master-plan]]

| ID | Task Description | Priority | Status | Link / Blocker |
|:---|:---|:---|:---|:---|
| T1 | Setup Environment | High | Done | |
| T2 | Configure Database | High |  | [[active-issues#I-01]] |
| T3 | API Endpoints | Med | Pending T2 | |

## Active Task Notes
### T2: Configure Database
- **Update:** Investigating connection timeout on local environment.
- **Dependency:** Blocked by [[active-issues#I-01]]
```

## 7. Goal-Driven Execution

Transform tasks into verifiable goals and state a brief plan for multi-step work:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

## 8. Active Issues Template

`docs/issues/active-issues.md` — holds the circuit-breaker state referenced
by global §4.

```markdown
# Active Issues & Circuit Breakers

## [I-01] Database Connection Timeout
- **Retry Count:** 1/3
- **Related Task:** [[phase-1-todo#T2]]
- **Description:** ...
- **Failed Attempts:**
    1. *(None yet)*
- **New Hypothesis:** Port 5432 might be occupied by another process.
- **Next Action:** Run `lsof -i :5432` and attempt to change port in `.env`.

---

## [I-02] Auth Token Mismatch
- **Status:** STUCK (Circuit Breaker Tripped)
- **Retry Count:** 3/3
- **Description:** JWT verification failing despite matching secrets.
- **Failed Attempts:**
    1. Reset secrets. Result: Still fails.
    2. Reinstalled JWT library. Result: Still fails.
    3. Changed algorithm from HS256 to RS256. Result: Still fails.
- **Escalation:** Human intervention required.

---

# Resolution History (Archive)
- **[I-00] Repository Init:** Fixed via manual git push.
```

## 9. Resume Marker

Maintain `docs/planning/resume-point.md` for fast session reorientation.
Updated on phase completion AND on session-end/interruption.

Prepend a `## RESUME HERE` section to every archived phase file in
`docs/tasks/archive/` at archiving time. Both artifacts carry:
last completed phase, next phase, system health/diagnosis, lessons learned,
path-forward options, and key context for agent or human.

See global §5 (`~/.pi/agent/AGENTS.md`) and the planning template
(`~/.pi/agent/prompts/planning.md`) for the full schema and workflow.

## 10. Prompt Library (Project-Local)

If this repo adds project-specific prompt specs, place them in `.pi/prompts/`
and list them here. Otherwise the global prompts at `~/.pi/agent/prompts/`
apply (`planning.md`, `review.md`, `component.md`, `audit.md`,
`testing.md`).
