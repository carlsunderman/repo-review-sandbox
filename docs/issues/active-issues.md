# Active Issues & Circuit Breakers

*(none open)*

---

# Resolution History (Archive)
- **[I-00] Repository Init:** git init + scaffold committed.
- **[I-01] Shared squid allowlist across overlapping sealed reviews**
  (2026-12-18): Operator chose option (b) — reject overlapping sealed
  reviews. A review-lifetime non-blocking exclusive flock on
  `$REVIEW_EGRESS_DIR/.review.lock` (deliberately NOT `.lock`, which
  apply/reset flock internally) is held from just before `apply.sh` until
  after `reset.sh` in both entry points: MCP server via
  `scripts/egress/hold-lock.sh` child holder (ACQUIRED-line handshake,
  stdin-pipe lifetime, release after reset in `finally`), CLI via inline
  `exec 8>` + `flock -n` (fd closes after the EXIT-trap reset). Contention
  returns a retryable error naming the active run (`.review.holder`;
  CLI exits 75). `REVIEW_MAX_CONCURRENCY` remains the in-process bound.
  Reset is gated on lock ownership (server: `egressRelease !== undefined`;
  CLI: `EGRESS_LOCK_HELD=1`): a rejected contender never runs `reset.sh`,
  which would otherwise restore the sentinels under the active holder's
  review — an interaction bug found while reviewing the lock plumbing.
  Blocking mode deferred until batch sealed reviews are a real workflow;
  per-run squid (option c) deferred until parallel sealed reviews are
  required. Tests: `scripts/lib/test/egress-lock.test.mjs` (2/2);
  combined with reset-on-throw (server) and sentinel-restore-first
  (reset.sh), a crash or stale squid cannot leave widened runtime files.
  Residual (accepted, unit tests cannot run squid): if the squid container is
  stale/missing at reset time, reset.sh restores the sentinel files and exits
  non-zero, but no live container is reloaded — a stale container still
  running on old mounts keeps its in-memory ACL until down.sh/up.sh.
- **[I-02..I-06] T20 review findings (2026-12-18):** reset-on-throw in
  server.ts, fail-open reset.sh guard, repo-URL credentials, untrusted text
  in structuredContent, plus three Minors (trap ordering, spawnSync blocking,
  prepare.mjs budget ordering) — fixed in the T21 round (.coord/plan.md,
  evidence-A/B/C.md); 128/128 unit tests (24 docker / 25 decide / 79 lib)
  cover reset.sh/prepare.mjs/review.sh/hold-lock.sh helpers; mcp/server.ts
  changes verified by strict tsc only (no server unit tests yet — deferred
  Notes item from the review). Known divergence: the MCP path rejects any URL
  userinfo via `new URL` (so `ssh://git@host/...` is rejected too), while the
  CLI deliberately allows non-secret `ssh://git@` / `git@host:` forms and
  rejects only `user:password` and http(s) userinfo.
- **[I-07] MCP provider-config JSONC parse failure (2026-12-22) — RESOLVED:**
  - Retry Count: 3/3
  - Failed Attempts:
    1. Strict `JSON.parse()` rejected `~/.pi/agent/models.json` at line 305 (`} //,`) and 22 full-line comments before clone/container execution.
    2. The first JSONC error formatter relied on native error text; Node 24 emitted a content snippet without line/column, so the malformed-input regression failed. Replaced it with computed position formatting.
    3. A leading-comma regression showed that `{,}` was accepted as `{}`; restricted trailing-comma removal to commas following a value.
  - New Hypothesis: none; root cause confirmed by the exact fixture reproduction and redacted config inspection.
  - Resolution: added string-aware `mcp/jsonc.ts`, wired only `mcp/server.ts` provider-config parsing, and added nine regression tests. No new dependency.
  - Verification: strict `npm run build` passed; `node --test mcp/test/jsonc.test.mjs` passed 9/9. `node mcp/test-e2e.mjs` passed JSON parsing but stopped on the unrelated hardcoded `Qwen3_8-Flash-Next-Q4` provider, which is absent from the current config.
- **[I-08] JSONC CLI parity and stale e2e model (2026-12-22) — RESOLVED:**
  - Retry Count: 1/3
  - Failed Attempts:
    1. The initial synthetic CLI test expected the generator to copy `apiKey` and `model`; the existing `slim_entry` contract intentionally rewrites `apiKey` to `$REVIEW_API_KEY` and allowlists only selected fields. The test expectation was corrected; no product defect remained.
  - New Hypothesis: a shared dependency-free Node JSONC module plus explicit e2e model selection removes the CLI parse failure and the hardcoded-provider dependency.
  - Resolution: added `scripts/lib/jsonc.mjs`, subprocess integration in `scripts/gen-provider-config.py`, `--model`/`REVIEW_MODEL` handling in `mcp/test-e2e.mjs`, conformance and CLI tests, and README documentation.
  - Verification: strict `npm run build` passed; 18 focused Node tests passed; the full `scripts/lib/test` suite passed 88/88; the no-model e2e check exited 1 with the expected actionable message. Full fixture e2e remains pending a currently configured provider.
