# T17c — Review of commit cab3fe1 (egress IP-host classification) and the same bug pattern elsewhere

Scope: `git show cab3fe1`, current `scripts/review.sh`, `scripts/review-dbg.sh`,
`mcp/server.ts`, `scripts/gen-provider-config.py`, `docker/egress/squid.conf`,
`docker/egress/allow-{domains,nets}.txt`. No docker commands were run; squid
behaviour is reasoned from its ACL model plus the observed 403 recorded in the
commit message, and every claim that needs a live squid is marked as such.

## Verdict on the fix

**The diagnosis and the direction are correct.**

`python3 -c "import ipaddress,sys; ipaddress.ip_address(sys.argv[1])"` evaluates
an expression statement and prints nothing on success, so
`[ -n "$(...)" ]` was always false and every provider — including IP literals —
fell into the `else` branch and was written into `allow-domains.txt`.
`scripts/review.sh:43` now tests the exit status, which is the right signal.

The squid model matches the fix:

- `dstdomain` matches the **destination host name string** of the request
  (Host header, or the CONNECT target host). Squid does not reverse-resolve for
  it, so an IP-literal target is not granted by an entry in that file — which is
  exactly the `403 … HTTP Tunneling` the commit message reports.
- `dst` matches the **destination IP address**, taken from the literal target or
  from squid's own resolution, and it is evaluated for CONNECT as well.

So for IPv4 the two branches now write the right file: IP provider →
`allow-nets.txt` gets `HOST/32` and `allow-domains.txt` gets only the sentinel
plus any build registries (`review.sh:44-45`); domain provider →
`allow-domains.txt` gets the host and `allow-nets.txt` gets only `0.0.0.0/32`
(`review.sh:47-48`). The same logic in `mcp/server.ts:85-91` is structurally
correct for IPv4.

The commit also does two useful things beyond the fix: the failed-run branch
(`review.sh:86-90`) surfaces container stderr instead of failing silently, and
the EXIT trap still resets the allowlist on that path.

The problems are that the same classification is implemented **twice with
different rules**, the netmask assumes IPv4, the sentinel/blank-line semantics
were never verified, and the reset path fails open — visibly so on this host
right now.

## Findings

### E-01 (High) — The same misclassification still exists on the MCP path, for IPv6

`mcp/server.ts:73` extracts the host with `new URL(baseUrl).hostname`, which
**keeps the brackets** for an IPv6 literal (`[::1]`). `isIP("[::1]")` returns 0,
so `ipLike` is false at `server.ts:85`, the bracketed literal is written into
`allow-domains.txt` (`server.ts:86`), and squid denies it — the precise failure
`cab3fe1` fixed on the CLI path, still present on the MCP path.

The two extractors disagree about the same provider:

- `scripts/gen-provider-config.py:56` uses `urlparse(...).hostname`, which
  **strips** brackets and lowercases → the CLI classifies an IPv6 provider as an
  IP.
- `mcp/server.ts:73` keeps brackets → the MCP server classifies it as a domain.

One provider, two classifications, depending on which entry point runs. Fix:
normalize once (strip brackets, lowercase) in a shared helper, and classify with
one rule.

### E-02 (High) — `/32` is wrong for IPv6 in both paths: the fix over-permits

`review.sh:44` writes `printf '0.0.0.0/32\n%s/32\n' "$HOST"` and
`server.ts:90` writes `` `0.0.0.0/32\n${host}/32\n` ``. `ipaddress.ip_address`
and `isIP` both accept IPv6, so an IPv6 provider takes the IP branch and is
granted as a **/32 prefix** — not a host route. In squid's `dst` ACL that is an
entire IPv6 /32 (2^96 addresses) rather than one host.

This is the same bug pattern with the opposite consequence: the original bug
denied legitimate traffic, this one grants far more than intended. Fix: emit
`/128` for IPv6 (or derive the prefix from the parsed address), and keep the
`0.0.0.0/32` sentinel separate from an IPv6 sentinel.

### E-03 (High) — A blank line is written into the `dstdomain` file, and the sentinel semantics are unverified

`review.sh:45` and `:47` always run `printf '%s\n' "$EXTRA_DOMAINS"`, which emits
a bare newline when `EXTRA_DOMAINS` is empty (every static-stage run). This is
not hypothetical: the current on-disk `docker/egress/allow-domains.txt` is
`invalid.` followed by an empty line.

Two things must be proven with `squid -k parse` plus a probe through the proxy
(I did not run squid):

- An **empty entry** in a `dstdomain` file must match nothing. If squid treats it
  as a wildcard or as a match for hosts without a domain, the whole
  sentinel-plus-`deny all` scheme collapses into "allow everything".
- The sentinel `invalid.` (trailing dot, not leading) must match nothing. Squid
  documents leading dots as the subdomain form; a trailing dot is unusual. Even
  if it suffix-matches `.invalid`, RFC 2606 reserves that TLD so nothing
  resolves — but confirm squid does not read it as a wildcard.

Fix: filter empty entries before writing, and add a deny-by-default probe test
(a request to an unrelated host must get 403 while the proxy is configured for a
run).

### E-04 (High) — The reset path fails open, and this host is currently in the failed state

Reset paths:

- `mcp/server.ts:262-269`: if `applyEgressAllowlist` throws — for example
  `squid -k reconfigure` failing *after* both files were written — the handler
  returns an error and **no reset runs**, because the reset lives in the `finally`
  of the later `docker run` block (`server.ts:328-336`). The widened
  `allow-domains.txt`, including `REVIEW_BUILD_REGISTRIES` in build stage, stays
  on disk and live.
- `mcp/server.ts:329-335`: both writes and the reconfigure are wrapped in
  `.catch(() => {})`. A failed reconfigure leaves squid serving the previous,
  widened ACLs with no signal to the caller.
- `scripts/review.sh:57-63`: reset happens only from the EXIT trap, and the
  reconfigure failure is swallowed with `|| true`. A SIGKILLed script leaves the
  allowlist widened.

Observed state on this host right now:

- `docker/egress/allow-nets.txt` contains `192.168.84.62/32` (committed content
  at HEAD is only `0.0.0.0/32`).
- `docker/egress/allow-domains.txt` contains `invalid.` plus a blank line.
- Both files are **tracked in git** and currently show as modified.

So a run left the proxy open to that LAN address for anything on the internal
network, and committing the working tree would publish an internal IP — the same
class of leak as 715f223. Reset both files now, and either gitignore them or
generate them into a runtime directory outside the worktree.

Related: `withEgressLock` (`server.ts:40-44`) is an in-process promise chain. It
serializes runs inside one MCP server process only; `scripts/review.sh` writes
the same two files without taking that lock, so a CLI run and an MCP run still
clobber each other's allowlist and reset.

### E-05 (Medium) — The debug copy committed in this change still contains the inverted check

`scripts/review-dbg.sh` is tracked, executable, and was **added by cab3fe1** — the
same commit that fixed the bug. Its line 43 is still
`if [ -n "$(python3 -c "import ipaddress,sys; ipaddress.ip_address(sys.argv[1])" "$HOST" 2>/dev/null)" ]`.
It also carries `echo KEEP1 $WORK && exit 0` (line 20) and
`echo KEEP2 $WORK && exit 0` (line 64) scaffolding.

Anyone who runs it reproduces the 403, and its allowlist block is a plausible
thing to copy back into `review.sh`. Delete the file.

### E-06 (Medium) — Classifier failure modes are indistinguishable, and nothing tests this branch

`review.sh:43` redirects python's stderr to `/dev/null` and branches on exit
status, so "python3 missing" (127), "host malformed" (1) and "host is a domain"
(1) all take the domain branch silently. A malformed host therefore surfaces as a
403 at review time instead of an error at setup time. `review.sh:38` also `cat`s
`$WORK/host` without checking that it is non-empty.

There is no test for any of this: `mcp/test-e2e.mjs` is the only test file, and
the allowlist generation is untested. Add a table test over
`host → (allow-domains.txt, allow-nets.txt)` for an IPv4 literal, an IPv6
literal, and a hostname, asserting that an IP never lands in the dstdomain file,
that the netmask matches the family, and that no empty line is ever written. It
needs no docker.

### E-07 (Low) — The new failure output prints untrusted container text unframed

`review.sh:87-88` runs `tail -c 2000 "$WORK/out/stderr.log"` on a failed run.
`/out` is a writable bind mount (`review.sh:81`), so in build stage repo code can
write `stderr.log` and choose exactly what the operator's terminal shows. The
same applies to `head -c 65536 "$WORK/out/report.md"` at `review.sh:98`. Print a
fixed header and label the content as untrusted data; the MCP path already frames
it with `frameReport`.

### E-08 (Low, carried forward) — squid has no port or method restriction, and the IP branch is now the live one

`docker/egress/squid.conf:8-14` defines only `dstdomain` and `dst` ACLs, with no
`Safe_ports` / `SSL_ports` and no method ACL. For an IP provider, `dst` is
port-unrestricted, so every port on that host is reachable through the proxy.
Since cab3fe1 makes the IP branch the one that actually works for LAN providers,
this is now the live path rather than a theoretical one (t17b B-05).

## Residual risk

The fix itself is right for IPv4 and the branch is now readable. What remains is
one bug class repeated: host classification exists in two places with two rule
sets, the netmask assumes IPv4, the sentinel and blank-line semantics are
assumed rather than verified, and every reset path is allowed to fail silently —
with evidence on disk that one already has. Until the classifier is a single
tested function and the reset path fails closed (and is verified to have
reloaded), the egress seal should be treated as best-effort rather than as a
boundary.
