# T1b — Adversarial cross-check of the sandbox verdict for `carlsunderman/powerbi-mapping_plugin`

Sandbox verdict under review: **SAFE / low risk**.
Cross-check clone: `/tmp/pbi-cross` (`--depth 1`), HEAD `14d2912263f76e2dd2ef6c4179a8f166a6d551d2`,
commit date 2026-12-10, 308 tracked files.

Method: independent clone + targeted `find`/`grep`/`git ls-files` plus a Python scan of every
tracked text file for credential patterns (PEM, AKIA, `ghp_`, `sk-`, JWT, `sig=`,
`Authorization`, `Password=`, `User ID=`) and for high-entropy base64-ish tokens.

Overall: the SAFE verdict is **directionally correct**. Of the seven supporting claims,
four hold, two are **overstated**, and one is **under-stated**.

## Claim-by-claim

### 1. "No AGENTS.md / CLAUDE.md" — CONFIRMED
`find` for `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursorrules`, `copilot-instructions.md`,
`*.mdc` returns zero hits. The only dot-entries in the tree are:
`.gitignore`, `pipeline/.python-version`, `powerquery/template/*/.platform`,
`setup/.gitignore`, `visual/.env.example`, `visual/.gitignore`, `visual/.vscode`.
No agent-context file is loaded as reviewer context from this repo.

### 2. "No .claude hooks" — CONFIRMED
No `.claude` directory anywhere; `find -iname "*hook*"` returns zero hits.

### 3. "No root `.mcp.json`" — CONFIRMED
No `.mcp.json` at any depth.

### 4. "Only `visual/.vscode/mcp.json`, with `npx powerbi-visuals-tools mcp`" — CONFIRMED (one caveat)
That file is the only MCP config in the repo, and its content is exactly one stdio server:
`{"command":"npx","args":["-y","powerbi-visuals-tools","mcp"]}`.
Caveat the verdict omits: the package is **unpinned**, so `npx -y` resolves the *latest*
`powerbi-visuals-tools` from npm at launch time. It only fires if the human opens the folder in
a VS Code build with MCP support enabled — it does not affect a headless/pi review, and nothing
in the repo invokes it. `visual/.vscode/settings.json` and `launch.json` were also checked: JSON
schema mappings and a Chrome attach-on-9222 debug config only; no auto-run tasks, no tokens.

### 5. "No committed secrets" — OVERSTATED
One hardcoded credential literal exists:

- `sql/tests/test_sqlserver_docker.py:25` — `PW = "Geo!Layers#2026pw"`, used at `:49`
  (`docker run ... -e MSSQL_SA_PASSWORD=$PW`) and `:52` (`sqlcmd -U sa -P $PW`).

Mitigating facts (why it stays low risk): the container is `docker run -d --rm` with a
random container name, localhost-only, created and torn down by the test; it is a throwaway
test password, not a production or personal credential. But "no committed secrets" is not
literally true.

Everything else scanned clean:
- No PEM/private-key blocks, AWS key IDs, GitHub tokens, `sk-` keys, JWTs, or SAS `sig=` params.
- All 793 npm `resolved` URLs point at `registry.npmjs.org`; Python locks at `pypi.org` /
  `files.pythonhosted.org`. No git/URL or tarball dependencies.
- `.env` is gitignored, `.env.example` is the committed template (`GEOLAYERS_EXTRA_HOSTS=https://*.example.com,...`).
- Hostname inventory across the repo is public-infrastructure + placeholders only
  (`services.arcgisonline.com`, `atlas.microsoft.com`, `*.basemaps.cartocdn.com`,
  `hazards.fema.gov`, `nowcoast.noaa.gov`, `basemap.nationalmap.gov`, `hydro.nationalmap.gov`,
  `gis.boem.gov`, `gis.rrc.texas.gov`, plus `example.com` / `yourcompany.com` placeholders).
  No company-internal hostname leaked, which matches the stated policy in
  `docs/planning/decision-log.md` (D-15/D-18: private hosts stay in gitignored `visual/.env`).
- No PII beyond the author's noreply GitHub address.

### 6. "No postinstall scripts" — OVERSTATED
True for first-party code: no `install`/`postinstall`/`preinstall`/`prepare` lifecycle script in
`setup/package.json`, `visual/package.json`, or `powerquery/test/package.json`.

False for a fresh install: the lockfiles mark dependency install scripts as present —

- `setup/package-lock.json:1081` and `visual/package-lock.json:3845` → `esbuild@0.28.2`
- `setup/package-lock.json:1177` and `visual/package-lock.json:4528` → `fsevents@2.3.3`

So `npm install` does execute third-party install scripts (esbuild's platform-binary postinstall,
fsevents' native `node-gyp` build, macOS only). Both are legitimate, widely-used packages and
neither is a typosquat, but a reviewer deciding "nothing arbitrary runs at install time" would be
wrong; `--ignore-scripts` is a real option for a paranoid install.

### 7. "`setup/dist/geolayers-setup.html` is a build artifact" — CONFIRMED but UNDER-STATED
Generated, yes: `setup/build.mjs:11` bundles `src/app.ts` with esbuild and `:30-32` writes
`dist/geolayers-setup.html` (543,214 bytes, single inline `<script>`, no external `src`/`href`).

What the verdict omits: it is **committed**, not ignored — `git ls-files` tracks it and
`setup/.gitignore` only lists `node_modules/` and `.work*/` (unlike `visual/.gitignore`, which
does ignore `dist/`). A committed bundle is the one artifact whose contents a reviewer cannot
assume match `src/` at HEAD, and there is no CI to prove it.

Bundle inspection (adversarial): no `eval(`, no `new Function`, no `document.write`, no
`WebSocket`, no `importScripts`, no `localStorage`, no `sendBeacon`. The only URLs embedded are
`http://www.opengis.net` (XML namespace strings for WFS/GML parsing) and
`https://services.arcgisonline.com` (the basemap tile source, matching the CSP). The embedded
`<meta http-equiv="Content-Security-Policy">` is
`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:
https://services.arcgisonline.com; connect-src 'none'` — i.e. the shipped page cannot make
XHR/fetch at all (the one `fetch(`/`XMLHttpRequest` occurrence in the bundle is dead against
`connect-src 'none'`). The two `innerHTML` uses are OpenLayers internals (attributions control,
text-metric measurement), not app code — consistent with the "never innerHTML" rule asserted in
`setup/src/ui/dom.ts:1` and `visual/src/ui/dom.ts:1`. Provenance spot-check: distinctive strings
from `setup/src` (`"Not valid JSON"`, `"geolayers_generated: begin"`) are present in the bundle.
Residual risk is only "committed bundle could be stale or hand-tweaked", which is a build-hygiene
issue, not evidence of tampering.

## Material facts the sandbox verdict did not mention

None of these falsify SAFE, but they belong in a "is it safe" answer:

- **No CI at all**: there is no `.github` directory — no workflows, no `CODEOWNERS`, no
  `SECURITY.md`. 43 test files exist (`*.test.ts`, `test_*.py`), including Power Query
  real-engine reference tests and a SQL Server Docker test, but nothing runs them
  automatically. Correctness rests on local `npm test` / `uv run pytest`.
- **Provenance could not be checked externally**: `GET https://api.github.com/repos/carlsunderman/powerbi-mapping_plugin`
  returns `404 Not Found` unauthenticated, so stars, fork count, contributor list and issue
  history were unavailable to this cross-check. Single visible author
  (Carl Sunderman, noreply GitHub address).
- **Network posture is explicit, not open**: `visual/capabilities.json` declares the `WebAccess`
  privilege with 12 enumerated hosts (no bare `*`), mirrored by the generated
  `visual/src/map/webaccess.generated.ts`; `tools/sync-webaccess.mjs --check` guards drift and
  `npm run package` merges gitignored private hosts for that build only. URL validation rejects
  non-`https` and warns on hosts outside the allowlist
  (`visual/src/map/basemap.ts:92,99-104`, `visual/src/core/overlay.ts:191-198`).
- **User-side secret exposure is documented, not hidden**: the Azure Maps key is stored in the
  report's own properties, visible to anyone who can edit the report
  (`docs/planning/decision-log.md`); reference-layer URL tokens are likewise stored in the report.
- **Local upload server is localhost-bound with filename sanitisation**:
  `pipeline/geolayers_pipeline/server.py:662` binds `("127.0.0.1", port)`;
  `_safe_filename` (`:348-352`) strips path components and rejects invalid names, uploads land in
  a per-request `tempfile.mkdtemp` directory. No auth on the port — acceptable for a 127.0.0.1
  dev tool, worth knowing on a shared machine.
- **SQL is static**: `sql/{sqlserver,databricks}/*.sql` are hand-edited read-only single `SELECT`
  templates with `-- EDIT` markers, not string-formatted queries; no injection surface from data.
- **License mismatch, not a security defect**: repo root is Apache-2.0, while
  `setup/package.json` declares MIT. Worth reconciling before distribution.

## Verdict after cross-check

SAFE / low risk is **upheld**. Two supporting claims need correction before they are repeated as
facts: the repo does contain one committed (throwaway, container-local) password literal, and
`npm install` does run `esbuild` + `fsevents` install scripts. One claim needs a caveat: the
committed `setup/dist` bundle is trusted-by-inspection, not verified-by-CI. The strongest real
weakness in the repo is process, not code: no CI, no SECURITY.md, and no external provenance
available on GitHub.
