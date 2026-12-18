# Project Review: repo-review-sandbox (T20)

## What it is
An MCP tool (`review_repo`) that spins up a **read-only, credential-free review agent in an ephemeral Docker container** (`--rm`) before any host agent (pi, Claude Code, etc.) opens an untrusted repo. Motivated by the "AI Hulud" campaign: attacker commits plant `.claude/` hooks, `.mcp.json` servers, or `AGENTS.md` "run this setup" instructions that execute a credential stealer when a developer opens the repo.

**Pipeline:** `prepare.mjs` (git clone `--no-checkout` + plumbing, hooks off, LFS smudge skipped, byte/file budgets) → container runs `pi -p` with tools limited to `read,grep,find,ls` → deterministic Layer-1 verdict from `scan.mjs` on the host → report returned between UNTRUSTED markers. The `build` stage (repo code actually executes) adds bash and is gated by operator `REVIEW_ALLOW_BUILD=1` **and** sealed egress `REVIEW_EGRESS=1`.

## Trust boundary (verified in code)
- `/repo` mounted `:ro`; nothing else credential-bearing; HOME is an empty tmpfs.
- `docker/repo-guard.ts` confines read/grep/find/ls to `/repo`, `/tmp/work` (build only), and exact `/findings.json`; handles symlink realpath, `..` collapse, and crafted `file://` URLs.
- API key is substituted into `models.json` (JSON-safe deep replace), then dropped via `exec env -u REVIEW_API_KEY` — so build-stage children running attacker code can't read it from the environment.
- Verdict asymmetry: the LLM can only **raise** the deterministic scan verdict, never lower it; `VERDICT` is host-computed and printed outside the untrusted markers, with marker literals neutralized in the body.
- Egress: `REVIEW_EGRESS=1` puts the container on an `--internal` network where squid is the only exit (allowlist hosts, ports 80/443, PUT/DELETE denied), with flock-guarded runtime state and a digest-pinned squid image.

## Health (measured this session)
- Unit suites: **121/121 pass** (`docker/test`, `scripts/decide/test`, `scripts/lib/test`), ~2.4s.
- No open issues in `docs/issues/active-issues.md`; working tree clean except untracked `docs/reviews/t20-current.md`.
- Git history shows 4 rounds of review-driven remediation (guard rewrite, scanner, egress hardening, verdict plumbing), plus a 2026-12-16 egress incident fixed same day.
- **Not verified here:** the Docker e2e smoke (`mcp/test-e2e.mjs`) and image rebuild — runtime behavior untested in this session.

## Residual risks (documented in the resume marker, not re-verified)
1. **Egress sealing is still opt-in** (default `bridge`); flipping the default to `1` is pending an operator decision.
2. **One shared squid instance** — a concurrent `apply`/`reset` from another process can narrow the allowlist mid-review; run one review at a time until per-run squid lands.
3. **Reviewer-provider throughput**: the 2026-12-17 "review not working" incident was MiniMax's rolling 5-hour rate window (429), not a sandbox defect. LAN Qwen provider is the verified no-quota fallback; registration is intentionally left on minimax.
4. The guard mirrors pi's path-normalization behavior — a coupling to keep in sync if pi changes (mitigated by tests).

**Overall:** unusually well-documented and defensively layered for a tool of its size (~1.8K lines of core logic). The design correctly treats the repo under review as hostile at every layer — extraction, mount, tool surface, network, and report return. Main gaps are operational (egress default, shared proxy) rather than architectural.