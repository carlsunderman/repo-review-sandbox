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
  git clone --depth 1            -->    pi -p "<preamble+question>"
  (hooks disabled: core.hooksPath=/dev/null)
                                          tools: read, grep, find, ls ONLY
                                          no bash, no edit/write, no MCP
                                          HOME on tmpfs, /repo mounted :ro
                                          no host credentials mounted
                                          network: bridge (tighten later)
               report.md  <-----------    writes /out/report.md
  report wrapped in UNTRUSTED markers
```

Threat-model properties:

| Attack | Contained because |
|---|---|
| Poisoned `AGENTS.md` tells reviewer to run `setup.mjs` | No bash tool exists in the container |
| Payload reads `~/.aws`, `~/.config/gh`, `~/.azure` | Nothing mounted; HOME is an empty tmpfs |
| Payload exfiltrates over its own channel | No credentials to leak; egress can be allowlisted to the LLM proxy only (`REVIEW_NETWORK`) |
| Prompt injection smuggled back in the report | Report is returned between explicit untrusted-data markers; host agent treats it as data |

## Quickstart

```bash
# 1. Build the image
scripts/build-image.sh

# 2. Smoke test without MCP
#    - Providers on localhost are unreachable from the container — point
#      REVIEW_MODEL at a provider the container can reach (e.g. a LAN IP).
#    - The CLI prints the raw report; the untrusted-data framing exists only
#      on the MCP path.
scripts/make-fixture.sh
REVIEW_MODEL="Qwen3_8-Flash-Next-Q4/Qwen3.8 Flash Next Q4" \
  scripts/review.sh ./test-fixture "What does this project do? Any suspicious agent config?"

# 3. Build the MCP server
cd mcp && npm install && npm run build && cd ..

# 4. Register with pi (~/.pi/agent/mcp.json)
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
| `REVIEW_NETWORK` | `bridge` | Docker network (used when `REVIEW_EGRESS` is off) |
| `REVIEW_ALLOW_BUILD` | `0` | Operator gate: must be `1` for callers to request `stage=build` (repo code executes in that stage; the reviewing agent must not be able to opt itself in). |
| `REVIEW_EGRESS` | `0` | Set to `1` to seal egress: review container joins an `--internal` network whose only exit is a squid proxy allowlisting exactly the chosen provider's `baseUrl` host (auto-derived per run, reset to deny-all after). Run `scripts/egress/up.sh` first; `scripts/egress/down.sh` to tear down. |
| `REVIEW_PI_MODELS_FILE` | `~/.pi/agent/models.json` | **Source** provider config. Only the provider named by `REVIEW_MODEL` is extracted into a generated single-provider config; the API key is passed via `docker --env-file` (temp file, mode 600), never mounted in the clear and never in host `ps`. |

Build stage (`stage: "build"`, requires operator `REVIEW_ALLOW_BUILD=1`):
bash + writable `/tmp/work`, repo scripts/tests actually run — controlled
detonation. The provider key is scrubbed from the process environment
(`env -u`) but remains readable in the container's models.json by repo code;
keep egress sealed for build runs and use a low-limit key for this tool.

Egress sealing (decision-log D-05): with `REVIEW_EGRESS=1` the container has
no route off the host except through squid, and squid only forwards to the one
provider host for that run — a poisoned repo payload has no exfil channel, and
a cloud provider needs no manual hostname lookup (it is read from `baseUrl`).
Requires the proxy env support of Node >= 22.16/24 (image ships 22.24).

Credential isolation (F-02, decision-log D-04): the reviewer sees exactly one
provider entry with `$REVIEW_API_KEY` interpolation, and a guard extension
(`docker/repo-guard.ts`) blocks any reviewer read of a path outside `/repo` —
so neither the provider config nor the key can be quoted into a report or
into cloud-provider request logs by a prompt-injected reviewer.

## Layout

```
Dockerfile               reviewer image (pi CLI + git + ripgrep, non-root)
docker/entrypoint.sh     sandbox runner: pi -p with read-only tool allowlist
docker/repo-guard.ts     pi extension: blocks reviewer reads outside /repo
scripts/gen-provider-config.py  single-provider config generator (F-02)
mcp/server.ts            stdio MCP server exposing review_repo
mcp/test-e2e.mjs         real MCP-client e2e check
scripts/build-image.sh   build the image
scripts/review.sh        one-shot CLI review (no MCP needed)
scripts/make-fixture.sh  init the test-fixture git repo
docs/reviews/            external review reports (t17 security, t18 code, t19 ops)
docs/                    planning docs (master plan, decisions, issues)
```

## Known limitations (tracked in the master plan)

- Egress is not yet allowlisted: default `bridge` network can reach the LAN.
  Phase 2 adds a proxy-only network.
- No build/test stage yet (`npm install && tests`) — Phase 4.
- `git clone` itself is the only repo-supplied content executed on the host
  (by git, not by an agent); hooks are disabled during clone.
- Report size is unbounded for now; a truncation budget belongs in the server.
