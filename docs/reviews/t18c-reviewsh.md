# Review: scripts/review.sh after cab3fe1

Reviewed the current `scripts/review.sh` (99 lines) and commit `cab3fe167646db736db57dc6085768d2d8334b02`. Docker was not run. Bash 5.2 probes covered EXIT-trap `set -e`, `if ! timeout`, `MODEL` quoting, `PROXY_ARGS` expansion, and empty `EXTRA_DOMAINS`.

The commit's IP check is fixed for IPv4. `ipaddress.ip_address()` raises on a hostname (exit 1) and returns on an IPv4 address (exit 0). The old `-n "$(python ...)"` test was inverted because that call prints nothing on success. That was the silent squid 403 on the first egress CLI runs. Do not reopen it.

## Critical

- `scripts/review.sh:20` and `scripts/review.sh:64` — EXIT traps do not stack. The second trap replaces the first. The allowlist is written at `scripts/review.sh:44` through `scripts/review.sh:50`, `docker exec squid -k reconfigure` runs, and only then is the reset trap installed. `set -e` on a failed reconfigure, or SIGINT in that window, runs the first trap only: `$WORK` is removed and the widened allowlist stays loaded. Clone is after line 64, so a clone failure does reset. Those are not the same path.

## Major

- `scripts/review.sh:64` — bash 5.2 with `set -e` aborts an EXIT trap at the first failing command. Probed: `reset_egress; rm -rf` skipped `rm` when `reset_egress` returned 1, and the temp directory was still there. `reset_egress` (`scripts/review.sh:59`) hits that if either `printf` redirect fails: `set -e` leaves the function before the `|| true` on `docker exec`. `$WORK` leaks, and the allowlist can be half-reset.

- `scripts/review.sh:61` — the reset reconfigure is `>/dev/null 2>&1 || true`. The files go back to the sentinel, but a failed reload is silent, so squid can keep the widened ACL in memory.

- `scripts/review.sh:88` versus `scripts/review.sh:94` — `tail` follows symlinks. The report check rejects `-L` before `head`. The new failure path can print a host file the container planted at `stderr.log`. The `if ! timeout` wrapper itself is correct: `set -e` does not skip the `then` body (that is what made the old non-zero `docker run` silent). Inside that body `$?` is 0, including when `timeout` exits 124, so the real status is discarded. A missing log is swallowed by `2>/dev/null || true`, which leaves only the header line.

- `scripts/review.sh:41` — `${REVIEW_BUILD_REGISTRIES:-registry.npmjs.org}` is still unquoted. Probed earlier: `*.npmjs.org` expanded to cwd filenames, and those names would be written into the allowlist. Empty `EXTRA_DOMAINS` is a separate bug: `printf '%s\n' ""` writes a blank line after `invalid.` (probed bytes `invalid.\n\n`) on every static egress run, both branches (`scripts/review.sh:45` and `scripts/review.sh:47`). This review does not claim squid treats that blank line as allow-all.

- `scripts/review-dbg.sh:21` — cab3fe1 added this file. `echo KEEP1 $WORK && exit 0` runs with no trap, so every invocation leaks a temp dir and exits 0. The old `-n "$(python3 ... ip_address ...)"` check is still below that line. It is not the fixed script.

## Minor

- `scripts/review.sh:43` — `ipaddress.ip_address` accepts IPv6 (probed `::1`, exit 0) and the IP branch always writes `$HOST/32`. That is not an IPv6 prefix, so an IPv6 provider still fails the allowlist. IPv4 LAN hosts are the case the commit fixed.

## Notes (non-blocking)

- `scripts/review.sh:85` — `MODEL` with spaces, and a value containing `"`, stays one `-e` argument. Quote removal happens before expansion; the value is not re-parsed. Not a bug.

- `scripts/review.sh:83` — `${PROXY_ARGS[@]+"${PROXY_ARGS[@]}"}` kept a value with spaces as one word and did not glob. Not a bug.

- `scripts/review.sh:94` — `-L` is tested first, so `head` is not reached for a symlink. The check is fine once the container is dead. Do not call it broken.
