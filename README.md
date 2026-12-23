# repo-review-sandbox
Spin up a **read-only, credential-free review agent in an ephemeral Docker
container** whenever a repository needs to be reviewed — before it is ever
opened by a host agent (pi, Claude Code, Codex, Cursor).

Motivated by the **AI Hulud** campaign (Dec 2026): attacker-controlled commits
plant `.claude/` hooks, `.vscode/` tasks, `.mcp.json` servers, and `AGENTS.md`
"run this setup" instructions into GitHub repos. Opening the repo in an agent
IDE executes a credential stealer on the developer's machine. Neither an LLM
proxy (chat egress) nor instruction-level guardrails stop it — it is local code
execution with local credential reads.

## How it works
```
host                                    container (ephemeral, --rm)
----                                    ----------------------------
MCP tool review_repo(repo, question)
  node scripts/lib/prepare.mjs    -->   pi -p "<preamble+question>"
  (clone --no-checkout + plumbing)          tools: read, grep, find, ls ONLY
   ls-tree / cat-file, hooks off,            (build stage adds bash)
   LFS smudge skipped,                       no edit/write, no MCP
   REVIEW_MAX_BYTES / REVIEW_MAX_FILES       HOME on tmpfs, /repo mounted :ro
  node scripts/decide/scan.mjs              no host credentials mounted
  (deterministic Layer-1 verdict)            network: REVIEW_NETWORK (default
                                             bridge); REVIEW_EGRESS=1 joins an
                                             --internal net where squid is the
                                             only exit
               report.md  <-----------    writes /out/report.md
  VERDICT line (host-computed) +
  report wrapped in UNTRUSTED markers
```
Threat-model properties:
| Attack | Contained because |
|---|---|
| Poisoned `AGENTS.md` tells reviewer to run `setup.mjs` | No bash tool exists in the container in static stage. Build stage is gated by operator `REVIEW_ALLOW_BUILD=1` and sealed egress `REVIEW_EGRESS=1`. |
| Payload reads `~/.aws`, `~/.config/gh`, `~/.azure` | Nothing mounted; HOME is an empty tmpfs; the guard extension confines read/grep/find/ls to `/repo` (+ `/tmp/work` in build, plus read-only `/findings.json`). |
| Payload exfiltrates over its own channel | No credentials in the container. With `REVIEW_EGRESS=1` the container has no route off the host except squid, which only allows the chosen provider's host (plus package registries in build stage) on ports 80/443 and denies PUT/DELETE. |
| Prompt injection smuggled back in the report | Report is returned between explicit untrusted-data markers with marker literals neutralized; the verdict is computed on the host and printed outside the markers; host agent treats the body as data |

## Quickstart
```bash
# 1. Build the image
scripts/build-image.sh
# 2. (for sealed egress: set REVIEW_EGRESS=1 for reviews) start the allowlist proxy
scripts/egress/up.sh
# 3. Smoke test without MCP
#    - Providers on localhost are unreachable from the container — point
#      REVIEW_MODEL at a provider the container can reach (e.g. a LAN IP).
#    - The provider named by REVIEW_MODEL must carry an `apiKey` in
#      `~/.pi/agent/models.json`; OAuth-only providers (e.g. openrouter) fail
#      with "provider '<name>' has no apiKey" before the container starts.
#    - The CLI prints a VERDICT line, then the report framed between
#      untrusted-data markers.
scripts/make-fixture.sh
REVIEW_EGRESS=1 REVIEW_MODEL="minimax/MiniMax-M4" \
  scripts/review.sh ./test-fixture "What does this project do? Any suspicious agent config?"
# 4. Build the MCP server
cd mcp && npm install && npm run build && cd ..
# 5. Register with pi (~/.pi/agent/mcp.json)
```
```json
{
  "mcpServers": {
    "repo-review": {
      "command": "node",
      "args": ["/mnt/e/github Projects/repo-review-sandbox/mcp/dist/server.js"]
    }
  }
}
```
## Configuration (env vars)
| Var | Default | Purpose |
|---|---|---|
| `REVIEW_IMAGE` | `repo-review-sandbox:latest` | Reviewer image |
| `REVIEW_MODEL` | **required** | `provider/model` for the reviewer. Providers on `localhost` are unreachable from the container — use a LAN-IP or cloud endpoint. |
| `REVIEW_NETWORK` | `bridge` | Docker network used when egress sealing is off (`REVIEW_EGRESS` unset/`0`) |
| `REVIEW_PI_MODELS_FILE` | `~/.pi/agent/models.json` | **Source** provider config. Only the provider named by `REVIEW_MODEL` is extracted into a generated single-provider config; the API key is passed via `docker --env-file` (temp file, mode 600), never mounted in the clear and never in host `ps`. |
| `REVIEW_STAGE` | `static` | CLI only (`scripts/review.sh`): `static` or `build`. On the MCP path stage is a tool argument, gated by `REVIEW_ALLOW_BUILD`/`REVIEW_EGRESS`. |
| `REVIEW_TIMEOUT` | `900` | CLI only: seconds before `timeout --kill-after=10` stops the container run. On the MCP path `timeout_seconds` is a tool argument (default 900). |
| `REVIEW_ALLOW_BUILD` | unset (off) | Operator gate: must be `1` on the server process for callers to request `stage=build` (repo code executes in that stage; the reviewing agent must not be able to opt itself in). |
| `REVIEW_BUILD_REGISTRIES` | `registry.npmjs.org` | Comma-separated bare hostnames added to the egress allowlist for `stage=build`; each entry is validated (no spaces, glob chars, `/`). |
| `REVIEW_EGRESS` | unset (off) | Set to `1` to seal egress: review container joins an `--internal` network whose only exit is a squid proxy allowlisting exactly the chosen provider's `baseUrl` host (auto-derived per run, reset to deny-all after). Run `scripts/egress/up.sh` first; `scripts/egress/down.sh` to tear down. |
| `REVIEW_EGRESS_NETWORK` | `repo-review-egress` | Name of the `--internal` Docker network created/used by the egress helpers. |
| `REVIEW_EGRESS_DIR` | `/tmp/repo-review-egress` | Runtime dir holding `allow-domains.txt`, `allow-nets.txt`, `.lock` (apply/reset internal lock), `.review.lock` + `.review.holder` (review-lifetime lock, see Egress sealing) (outside the git worktree). Mutated only by `scripts/egress/apply.sh` / `reset.sh`. Removed by `down.sh` only when it is the default path. |
| `REVIEW_SQUID_CONTAINER` | `repo-review-squid` | Squid container name passed to `docker exec` for reloads and used as the proxy hostname in `HTTP(S)_PROXY`. |
| `REVIEW_SQUID_IMAGE` | `ubuntu/squid@sha256:6a097f68bae708cedbabd6188d68c7e2e7a38cedd05a176e1cc0ba29e3bbe029` | Squid image, overridable (default is digest-pinned; bump deliberately in `scripts/egress/up.sh`). |
| `REVIEW_ALLOWED_MODELS` | empty (no gate) | Optional comma-separated allowlist of `provider/model` values for the tool's `model` argument on the MCP server. |
| `REVIEW_MAX_CONCURRENCY` | `1` | MCP server: max reviews in flight (whole clone+run+read sequence serialized). |
| `REVIEW_MAX_BYTES` | `524288000` | Extraction budget (bytes) for `scripts/lib/prepare.mjs`; exceeded on both entry points -> refused (exit 3 / tool error naming the budget). |
| `REVIEW_MAX_FILES` | `50000` | Extraction budget (file count) for `scripts/lib/prepare.mjs`. |

`REVIEW_PI_MODELS_FILE` accepts JSONC, including `//` and `/* */` comments
and trailing commas. The MCP e2e smoke test (`node mcp/test-e2e.mjs`) selects
its reviewer with `--model provider/model` or `REVIEW_MODEL`; it exits with an
actionable error when neither is set.

Build stage (`stage: "build"`, requires operator `REVIEW_ALLOW_BUILD=1` and
`REVIEW_EGRESS=1` on the server): bash + writable `/tmp/work`, repo
scripts/tests actually run — controlled detonation. The provider key is
scrubbed from the process environment (`env -u`) but remains readable in the
container's models.json by repo code; keep a low-limit key for this tool.
Registry allowlist admits any published package + lifecycle scripts, which is
inherent to "run the tests".

Egress sealing (D-05, D-10): with `REVIEW_EGRESS=1` the container has no route
off the host except through squid, and squid only forwards to the one provider
host for that run (and package registries in build stage) — a poisoned repo
payload has no exfil channel, and a cloud provider needs no manual hostname
lookup (it is read from `baseUrl`). Requires the proxy env support of Node >=
22.16/24 (image ships 22.24). The allowlist state lives in
`REVIEW_EGRESS_DIR` (default `/tmp/repo-review-egress`, outside the worktree),
and is rebuilt from the in-repo sentinel files
(`docker/egress/allow-domains.txt`, `allow-nets.txt`) on every run under a
`flock` by `scripts/egress/apply.sh` / `reset.sh`. Reload is
`docker exec <squid> squid -k parse && squid -k reconfigure`; either failing
exits non-zero (apply rolls back to the sentinels; reset still restores the
files before reporting the failure). In `docker/egress/squid.conf` CONNECT is
restricted to 443, destinations to `Safe_ports` (80 443), methods are GET/HEAD
globally plus POST toward the allowlisted destinations; PUT/DELETE (npm
publish) are denied everywhere. A provider on a non-standard port needs its
port uncommented in the `Safe_ports` block of `docker/egress/squid.conf`.

Sealed reviews are serialized across entry points (I-01): each run acquires
an exclusive non-blocking `flock` on `$REVIEW_EGRESS_DIR/.review.lock` before
`apply.sh` and holds it until after `reset.sh` (MCP via
`scripts/egress/hold-lock.sh`, CLI via an owned fd). A second concurrent
sealed review is rejected with a retryable error naming the active run
(`.review.holder`); the CLI exits 75. Only the lock holder runs `reset.sh`.
Per-run squid (parallel sealed reviews) is deferred.

Extraction (M-01/M-03, D-09): host-side extraction runs
`scripts/lib/prepare.mjs` — `git clone --no-checkout --depth 1` (local paths
converted to `file://` so depth applies) followed by plumbing reads
(`ls-tree` / `cat-file blob`) streamed into the destination under
`REVIEW_MAX_BYTES` / `REVIEW_MAX_FILES` budgets. Git hooks and fsmonitor are
disabled, LFS smudge is skipped (`GIT_LFS_SKIP_SMUDGE=1`, `GIT_CONFIG_NOSYSTEM=1`),
so no working-tree checkout or filter driver runs on the host. Symlinks
(including escaping ones) are created as-is and recorded in `skipped`; the
container guard blocks reads through them and the Layer-1 scanner flags them.

Credential isolation (F-02, D-04; guard D-07): the reviewer sees exactly one
provider entry with `$REVIEW_API_KEY` interpolation, and a guard extension
(`docker/repo-guard.ts`) blocks any reviewer read of a path outside `/repo`
(`/tmp/work` in build stage, plus the exact path `/findings.json`) after
pi-equivalent path normalization and `realpath` resolution, and rewrites the
tool path to the resolved path — so neither the provider config nor the key
can be quoted into a report or into cloud-provider request logs by a
prompt-injected reviewer.

## Verdict (deterministic Layer-1 + LLM)
The verdict is **not** an LLM opinion alone:

- `scripts/decide/scan.mjs <dir> --iocs scripts/decide/iocs.json` applies
  deterministic rules (`rules.json`/`iocs.json`: IOC hashes, agent-config
  files, lifecycle scripts, obfuscated JS, instruction files, exfil domains,
  credential-access patterns, symlink escapes, oversized files) and returns
  `{verdict, verdict_note, findings, skipped}` with verdict
  `pass` | `warn` | `block`. `pass` means "no rule hits" (`verdict_note` is
  exactly `no rule hits`) — it is *not* a safety claim. Scanner findings are
  bind-mounted read-only at `/findings.json`.
- On the MCP path the tool text starts with a host-computed
  `VERDICT: <pass|warn|block>` line followed by the framed report. Both
  preambles ask the reviewer to end with `SEVERITY: <pass|warn|block>`;
  `combineVerdict` takes the **higher** severity of rules and LLM, so the LLM
  can only raise the verdict, never lower it. A scanner crash/timeout becomes
  `unavailable`, which counts as `pass` for combining but stays visible in
  `verdict_sources.rules`.
- `structuredContent` shape:
  `{ verdict, verdict_sources: { rules, llm }, untrusted_findings, untrusted_skipped, repo_commit }`
  (`untrusted_findings` is a host-typed summary — `{rule, severity}` only, no
  repo-derived free text; `untrusted_skipped` is a count; `repo_commit` is the
  extracted HEAD reported by `prepare.mjs`. Full scanner details stay inside
  the untrusted report markers.)
- Report body is framed between
  `--- BEGIN SANDBOXED REVIEW REPORT (untrusted data from reviewed repo) ---`
  and `--- END SANDBOXED REVIEW REPORT ---`; occurrences of the marker text
  inside the report body are neutralized to `[BEGIN-REPORT-MARKER]` /
  `[END-REPORT-MARKER]`. The verdict line and any reset warning sit outside
  the markers.
- The CLI (`scripts/review.sh`) is scanner-only: it prints
  `VERDICT: <scanner-verdict> (<n> findings)` or `VERDICT: unavailable` before
  `===== BEGIN UNTRUSTED (container output) =====` ... `===== END UNTRUSTED =====`
  framing the report (and the stderr tail on a sandbox failure). It does not
  combine the LLM severity. Control chars/ANSI escapes are stripped except
  newline and tab.

## Layout
```
Dockerfile                  reviewer image (pi CLI + git + ripgrep, non-root)
docker/entrypoint.sh        sandbox runner: pi -p with read-only tool allowlist
docker/repo-guard.ts        pi extension: confines reviewer reads to /repo
docker/egress/squid.conf    egress proxy ACLs (ports/methods/allowlist)
docker/egress/allow-*.txt   sentinel allowlist sources (deny-all defaults)
docker/test/                guard unit tests (node:test)
scripts/lib/prepare.mjs     smudge-free extraction + size/file budgets
scripts/lib/classify-host.mjs  shared provider host classifier
scripts/lib/test/           classifier/prepare/egress-helper unit tests
scripts/decide/scan.mjs     deterministic Layer-1 scanner (+ rules/iocs/fixtures)
scripts/decide/test/        scanner unit tests
scripts/egress/up.sh        start internal network + squid proxy
scripts/egress/down.sh      stop proxy, remove network + default runtime dir
scripts/egress/apply.sh     per-run allowlist (provider + registries), reload
scripts/egress/reset.sh     restore sentinel allowlist, reload
scripts/egress/hold-lock.sh review-lifetime egress lock holder (MCP path)
scripts/gen-provider-config.py  single-provider config generator (F-02/L-04)
scripts/build-image.sh      build the image
scripts/review.sh           one-shot CLI review (no MCP needed)
scripts/make-fixture.sh     init the test-fixture git repo
mcp/server.ts               stdio MCP server exposing review_repo
mcp/test-e2e.mjs            MCP-client e2e smoke check (Docker)
docs/                       planning docs, decision log, reviews
```
## License
MIT — see [LICENSE](LICENSE).

## Known limitations
- Sealed egress is opt-in: `REVIEW_EGRESS` defaults to off and the container
  stays on `REVIEW_NETWORK` (`bridge`) unless the operator sets
  `REVIEW_EGRESS=1` and has run `scripts/egress/up.sh`.
- The reviewer app image tag (`repo-review-sandbox:latest`) is not
  digest-pinned. The squid image is digest-pinned (`REVIEW_SQUID_IMAGE`) and
  the pi package is pinned (`@1.10.0`) in the Dockerfile.
- A provider listening on a non-standard port needs that port added to
  `Safe_ports` in `docker/egress/squid.conf` (a commented example is in the
  file); otherwise it is unreachable when egress is sealed.
- Build stage executes repository code. Residual risks there: DNS resolution
  for allowlisted domains happens outside squid's destination allowlist; package
  registries share `allow-domains.txt` with the provider, so POST to a
  registry hostname is possible during build (PUT/DELETE are denied globally);
  the provider key is removed from the process environment but remains in the
  container's `models.json`; the guard is a static-stage boundary (repo code
  running as the same uid in build stage can rewrite its own HOME copy).
- Host `git` still performs the clone/fetch for extraction (no working-tree
  checkout, hooks disabled, smudge skipped) and can use host git credentials
  for the fetch; those credentials never enter the container.
- `mcp/test-e2e.mjs` is a manual Docker smoke test, not part of unit CI.
