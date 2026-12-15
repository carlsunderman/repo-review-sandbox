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
  - Container mounts no host credentials; `/repo` is `:ro`; container is `--rm`.
  - Reviewer tools stay `read,grep,find,ls` — no bash, no write, no MCP.
  - Clone always uses `-c core.hooksPath=/dev/null`.
  - Reports returned to host agents stay wrapped in untrusted-data markers.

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
- mcp/server.ts – MCP stdio server (`review_repo` tool)
- docker/entrypoint.sh – sandbox runner inside the container
- scripts/review.sh – one-shot CLI review without MCP
- scripts/build-image.sh – image build

### Directory Roles
- /mcp – MCP server (build: `npm run build` → dist/)
- /docker – container entrypoint
- /scripts – operator scripts
- /docs – planning docs

### Configuration
- All knobs are env vars, documented in README §Configuration
  (REVIEW_IMAGE, REVIEW_MODEL, REVIEW_NETWORK, REVIEW_PI_MODELS_FILE).

### Testing
- Phase 1 verification is the poisoned-fixture smoke test
  (docs/tasks/phase-1-todo.md T3). Load `~/.pi/agent/prompts/testing.md`
  when real unit tests are added for server.ts.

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
