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

## [D-04] F-02: single-provider config + env-file key + path-guard extension
- **Date:** 2026-12-15
- **Context:** t17 F-02: mounting the full `~/.pi/agent/models.json` exposes
  every provider's key to the reviewer (readable, quotable into reports and
  into cloud-provider request logs via prompt injection).
- **Decision:** Generate a single-provider models.json from the requested
  `provider/model` spec with `apiKey: "$REVIEW_API_KEY"` (pi env
  interpolation); pass the real key via `docker --env-file` (temp file, mode
  600) so it never appears in host `ps`. Confine reads with
  `docker/repo-guard.ts`, a self-contained pi extension copied into the
  container HOME that blocks `tool_call` paths outside `/repo`.
- **Alternatives Consider:**
  1. SDK runner wrapping the read tool — more control, but breaks D-01's
     thin-CLI design for no added benefit (tool_call hook does the job).
  2. chmod the mounted file — wrong: the reviewer runs as the same uid that
     can read a 600 file it owns via the mount.
- **Consequences:** `REVIEW_MODEL` (or the `model` argument) is now REQUIRED
  with `provider/model` format on both paths — no more implicit default
  provider. The guard is a pi-extension runtime asset (@ts-nocheck, no
  imports) so it resolves without a node_modules tree in the container.


## [D-06] Build-stage hardening round (t17b/t18b findings)
- **Date:** 2026-12-16
- **Context:** Round-2 herdr reviews of Phase 4 (docs/reviews/t17b-buildstage.md,
  t18b-buildstage.md). Key findings: repo code could read the provider key
  from the environment (B-01); the requesting agent could self-escalate into
  build stage (B-02); guard prefix check bypassable via `..` (B-03); CLI
  printed reports through symlinks and always used the static preamble
  (B-04); image lacked bash; tmpfs size == memory limit.
- **Decision:**
  - entrypoint substitutes the literal key into models.json then
    `exec env -u REVIEW_API_KEY pi` — pi's bash children no longer inherit
    the key (verified with a fake-pi env dump: count 0). The key remains
    readable via the container's models.json file; acceptable because build
    stage is controlled detonation and sealed egress limits where it can go.
  - `REVIEW_ALLOW_BUILD=1` operator gate on the server process; the tool
    description now states build-stage properties honestly.
  - repo-guard normalizes `.`/`..` against the tool cwd before the prefix
    test.
  - review.sh: per-stage preamble, refuse symlinked report.md, 64 KiB report
    cap (server too), memory 4g for build (tmpfs 2g charged to cgroup).
  - egress allowlist apply/reset serialized with an in-process lock.
- **Accepted residual risk (documented, not fixed):**
  - Registry allowlist admits any published package + lifecycle scripts
    (B-05) — inherent to "run the tests".
  - Shared allowlist file: concurrent runs from separate processes (CLI +
    server) can still interleave; in-process lock covers the common case
    (B-06).
  - Build-stage code can rewrite guard/models.json in its own HOME — same
    uid; guard is a static-stage boundary, not a build-stage one (B-07).
  - `cp -a` keeps absolute symlinks pointing outside /tmp/work (t18).

## [D-05] Egress sealing via internal Docker network + squid allowlist proxy
- **Date:** 2026-12-15
- **Context:** t17 F-04: default bridge gave the review container LAN +
  internet egress; inference traffic is the only legitimate exit.
- **Decision:** `scripts/egress/up.sh` creates an `--internal` Docker network
  (no external route) plus a squid container bridged out; squid's allowlist
  files are rewritten per run from the chosen provider's `baseUrl` host
  (dstdomain for names, dst CIDR for IPs) and hot-reloaded with
  `squid -k reconfigure`. The review container joins only the internal
  network and gets `HTTP(S)_PROXY` + `NODE_USE_ENV_PROXY=1` + `NO_PROXY=`.
  Opt-in via `REVIEW_EGRESS=1`; allowlist resets to sentinel after each run.
- **Alternatives Consider:**
  1. iptables owner rules — root-required, fragile under WSL/Docker updates.
  2. MITM proxy — unnecessary; allowlisting by CONNECT/absolute-URI host
     needs no cert injection.
- **Consequences:** Requires Node >= 22.16/24 in the image for fetch proxy
  support (verified: node 22.24). curl bypasses proxies for IP targets even
  with empty NO_PROXY (curl quirk; undici does not — verified e2e against
  the IP-based LAN provider). Squid config needs quoted file paths for `dst`
  ACLs. Cloud providers work unchanged: their hostname lands in
  allow-domains.txt automatically.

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
