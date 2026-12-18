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
- **Superseded in part by D-06 (2026-12-16):** the entrypoint no longer relies
  on pi env interpolation — it substitutes the key into models.json itself
  (JSON-safe deep replace) and `exec env -u REVIEW_API_KEY pi`, so
  build-stage bash children never inherit the key. The key remains readable
  in the container's models.json (accepted residual, see D-06).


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

## [D-07] Guard confinement: pi-equivalent normalization + realpath + path rewrite
- **Date:** 2026-12-16
- **Context:** Round-4 review finding H-01: the `repo-guard.ts` extension
  checked a raw string prefix against `/repo`, so `..` segments, symlinks,
  `file://` URLs, `~` expansion, `@`-prefixed paths and Unicode space
  variants could bypass it and read paths outside `/repo` (including
  `/pi-config/models.json`).
- **Decision:** `docker/repo-guard.ts` normalizes every tool `path` exactly
  the way pi resolves it (trim, Unicode space folding, one leading `@`
  dropped, `~`/`~/` expanded against HOME, `file://` URLs converted through
  the WHATWG `URL` global, `.`/`..` collapsed against the tool cwd), then
  resolves symlinks with `realpathSync` walking up to the nearest existing
  ancestor (`ENOENT` walks up; `EACCES`/`ELOOP`/`ENOTDIR` are fail-closed).
  Roots are `/repo` and `/tmp/work` (empty in static stage). On allow, the
  handler rewrites `event.input.path` to the resolved path so the tool opens
  exactly what was checked. `/findings.json` is allowed by exact match only
  (no subpaths or prefix lookalikes).
- **Alternatives Considered:**
  1. Container-level bind-mount containment only (no extension) — rejected:
     the reviewer can still read anything under the container mount namespace
     (e.g. `/pi-config`), which is what leaked the provider config.
  2. Denylist of sensitive paths — rejected: infinite bypass surface; the
     allowlist-of-roots + realpath approach is closed by construction.
- **Consequences:** Guard tests in `docker/test/guard.test.mjs` (24 tests)
  cover the bypass table, symlinked files/dirs and `/findings.json` tricks.
  The guard is a static-stage boundary: build-stage code runs as the same uid
  and can rewrite its own HOME copy, which is accepted (see D-06).

## [D-08] Deterministic decision layer: rules are authoritative, LLM can only raise
- **Date:** 2026-12-16
- **Context:** Round-4 review finding H-02: the verdict was whatever the LLM
  wrote, so a prompt-injected or confused reviewer could talk a malicious repo
  down to "pass" and the result was not machine-checkable.
- **Decision:** `scripts/decide/scan.mjs` (rules in `rules.json`, IOC hashes in
  `iocs.json`) runs on the host against the extracted tree and produces
  `{verdict, verdict_note, findings, skipped}` with verdict
  `pass`/`warn`/`block` — `pass` = "no rule hits". On the MCP path the server
  computes `combineVerdict(rules, llm)` as the maximum severity (`pass` <
  `warn` < `block`); the LLM's last-line `SEVERITY:` can only raise the
  verdict, never lower it. Scanner crash/timeout is `unavailable`, counted as
  `pass` for combining but preserved in `verdict_sources.rules`. The verdict
  is printed on the host before the untrusted report body, and the scan JSON
  is written to `findings.json` and mounted read-only at `/findings.json`.
- **Alternatives Considered:**
  1. LLM-judged verdict with a structured output schema — rejected: same
     prompt-injection surface that the sandbox exists to contain.
  2. Fail the review on scanner error — rejected: the scanner is a host tool
     and its failure should not make a benign repo un-reviewable; the
     `unavailable` state is surfaced instead.
- **Consequences:** Verdict semantics are independent of the model. CLI
  (`scripts/review.sh`) currently prints the scanner verdict only
  (`VERDICT: <verdict> (<n> findings)`) and does not combine the LLM severity.
  The Layer-1 scanner is intentionally conservative (rule hits, not a safety
  claim); rule quality is the place to tune false positives.

## [D-09] Smudge-free host extraction with budgets
- **Date:** 2026-12-16
- **Context:** Round-4 review findings M-01 and M-03: a plain `git clone`
  checks out the working tree on the host, running host git smudge/filter
  drivers (e.g. git-lfs) configured in the host git config — `core.hooksPath`
  does not stop filter drivers — and `--depth 1` is ignored for local-path
  clones (no `file://`), so full history and unbounded repo size landed on
  disk.
- **Decision:** `scripts/lib/prepare.mjs` extracts via
  `git clone --no-checkout --depth 1 --single-branch` (local paths converted
  to `file://` so depth applies) followed by plumbing reads
  (`git ls-tree -r -z HEAD` + `git cat-file blob <sha>` streamed into the
  destination). Every git call runs with
  `-c core.hooksPath=/dev/null -c core.fsmonitor=false`,
  `GIT_CONFIG_NOSYSTEM=1` and `GIT_LFS_SKIP_SMUDGE=1`. Paths are validated
  (no absolute, no `..` segment), budgets `REVIEW_MAX_BYTES` (500 MiB) and
  `REVIEW_MAX_FILES` (50,000) are enforced during streaming (`BudgetError`,
  CLI exit 3), and the temporary clone is removed. Symlinks (including
  escaping targets) are created as-is and recorded in `skipped`; gitlinks are
  skipped and recorded. Both `mcp/server.ts` and `scripts/review.sh` run the
  module's CLI mode with the same budgets.
- **Alternatives Considered:**
  1. `git archive` piped to tar — rejected: still runs export-subst/attributes
     filters and needs tar extraction; plumbing reads give per-entry control
     and byte accounting.
  2. Zip download from the host API / GitHub tarball — rejected: only works
     for GitHub URLs and adds a network auth surface.
- **Consequences:** The extracted tree is not a git checkout; the commit is
  reported by `prepare.mjs` (`repo_commit`). Escaping symlinks stay in the
  tree by design — the container guard blocks reads through them and the
  Layer-1 scanner flags them. The host still fetches with host `git` (no
  checkout/hooks/smudge) and may use host git credentials for the fetch;
  credentials never enter the container.

## [D-10] Egress allowlist runtime dir, flock, loud reload/reset failures, pinned squid
- **Date:** 2026-12-16
- **Context:** Round-4 review findings M-05 and M-06: allowlist files were
  rewritten inside the git worktree, a reload failure or missing reset left
  egress silently open, `squid.conf` allowed any destination port and any
  method (npm publish PUT was a write channel), and the squid image tag was
  unpinned. The D-06 in-process lock only serialized one process (CLI vs
  server still raced).
- **Decision:** Allowlist state lives in `REVIEW_EGRESS_DIR` (default
  `/tmp/repo-review-egress`), outside the worktree, as `allow-domains.txt` /
  `allow-nets.txt` plus `.lock`. `scripts/egress/apply.sh --provider <host>
  [--registries csv]` and `scripts/egress/reset.sh` own all writes under
  `exec 9>"$RUNTIME/.lock"; flock 9` (this supersedes the D-06 in-process
  lock). Provider classification and registry validation reuse
  `scripts/lib/classify-host.mjs`; each allowlist is rebuilt from the in-repo
  sentinel files under `docker/egress/`. Reload is
  `docker exec <squid> squid -k parse && docker exec <squid> squid -k reconfigure`;
  either failure exits non-zero (apply restores the sentinels as safety,
  reset still restores the files and reports the reload failure). On the MCP
  path a failed reset is a loud warning appended outside the untrusted
  markers and does not replace the review result; `scripts/review.sh` prints a
  WARNING to stderr and keeps its exit code. `up.sh` seeds the runtime dir and
  mounts the two files at the existing container paths; `down.sh` removes the
  runtime dir only when it is the default path. `squid.conf` seals ports
  (`Safe_ports` 80/443, `SSL_ports` 443, deny `!Safe_ports`, deny CONNECT
  `!SSL_ports`) and methods (GET/HEAD globally, POST only toward allowlisted
  destinations, PUT/DELETE denied everywhere), with deny rules before allows
  (first-match `http_access`). The squid image is pinned by digest
  (`REVIEW_SQUID_IMAGE`, L-08, `ubuntu/squid@sha256:6a097f68…e3bbe029`).
- **Alternatives Considered:**
  1. Keep files in `docker/egress/` with a directory lock — rejected: dirties
     the worktree on every run and races across processes.
  2. Best-effort reload (`|| true`) — rejected: a failed reload/reset must be
     visible and non-zero; tests fake `docker` on PATH to assert the failure
     paths.
  3. Dedicated provider-only allowlist file to make POST truly provider-only —
     deferred: currently the provider hostname shares `allow-domains.txt` with
     build registries, so POST to a registry hostname is still possible in
     build stage; publish/PUT stays denied globally.
- **Consequences:** `docker/egress/allow-{domains,nets}.txt` are sentinel
  sources only and must not be rewritten at review time. Runtime files are
  updated in place (tmp + copy, not rename) so the container's file bind
  mounts keep the same inode. A provider on a non-standard port needs its
  port added to `Safe_ports` in `squid.conf` (commented example).


## [D-11] Activate the operator provider port in the squid port seal
- **Date:** 2026-12-16
- **Context:** First production use of the sealed egress (round-4 fixes) 403'd
  every request: REVIEW_MODEL points at `http://192.168.84.62:8081` (LAN
  llama.cpp), while the M-06 seal allowed only Safe_ports 80/443 and CONNECT
  to SSL_ports 443. pi tunnels through the proxy with CONNECT even for plain
  HTTP, so the port must appear on both ACLs.
- **Decision:** Enabled `acl SSL_ports port 8081` and `acl Safe_ports port
  8081` in `docker/egress/squid.conf` with an explanatory comment. The port
  allowance is inert unless the destination IP is also in the per-run
  allow-nets, so the seal semantics are unchanged for everything else.
- **Alternatives Considered:**
  1. Template the conf per-run from an env var — rejected: squid.conf is a
     read-only bind mount and templating adds a second config path for one
     operator-specific value.
  2. Move the provider to 443 behind a reverse proxy — rejected: extra host
     infrastructure for no security gain at this stage.
- **Consequences:** Operator-specific value lives in a tracked file; changing
  providers with non-standard ports now requires editing squid.conf +
  `squid -k reconfigure` (documented in the file header).

## [D-12] Stale squid container guard in the egress helpers
- **Date:** 2026-12-16
- **Context:** A squid container started before D-10 kept mounting the old
  worktree allow files. apply.sh wrote the runtime dir and reloaded squid with
  exit 0, but squid reloaded the stale mounts — every request 403'd while the
  tooling believed the seal was updated (silent staleness).
- **Decision:** apply.sh and reset.sh now verify via `docker inspect` that the
  running squid container mounts `$REVIEW_EGRESS_DIR` before writing anything,
  and fail with a message naming `down.sh && up.sh` as the fix.
- **Alternatives Considered:**
  1. Have apply.sh recreate the container automatically — rejected: entry
     points should not silently restart long-lived infrastructure.
  2. Accept and document — rejected: the failure mode is silent, which is the
     exact anti-pattern D-10 removed for reload failures.
- **Consequences:** One extra `docker inspect` per apply/reset. Recreating
  squid after up.sh changes remains a manual operator step, but it now fails
  loudly instead of silently.
