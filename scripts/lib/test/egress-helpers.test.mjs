// Tests for the egress helper scripts (scripts/egress/apply.sh, reset.sh).
// Pure/local only: a fake `docker` on PATH records invocations; no Docker or
// squid is started and REVIEW_EGRESS_DIR always points at a temp directory.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(TEST_DIR, "../../..");
const APPLY = join(REPO, "scripts/egress/apply.sh");
const RESET = join(REPO, "scripts/egress/reset.sh");
const SENTINEL_DIR = join(REPO, "docker/egress");
const sentinelDomains = readFileSync(join(SENTINEL_DIR, "allow-domains.txt"), "utf8");
const sentinelNets = readFileSync(join(SENTINEL_DIR, "allow-nets.txt"), "utf8");

function makeSandbox() {
  const root = mkdtempSync(join(tmpdir(), "egress-test-"));
  const bin = join(root, "bin");
  const runtime = join(root, "runtime");
  const log = join(root, "docker.log");
  mkdirSync(bin);
  mkdirSync(runtime);
  const fakeDocker = join(bin, "docker");
  writeFileSync(
    fakeDocker,
    [
      "#!/bin/sh",
      'printf \'%s\\n\' "$*" >> "$DOCKER_LOG"',
      'case "$1" in',
      "  inspect)",
      '    case "$*" in',
      '      *State.Running*) printf \'%s\\n\' "${DOCKER_RUNNING:-true}"; exit 0 ;;',
      "    esac",
      '    if [ -n "${DOCKER_INSPECT_EXIT:-}" ]; then exit "$DOCKER_INSPECT_EXIT"; fi',
      '    if [ -n "${DOCKER_MOUNTS:-}" ]; then',
      '      printf \'%s\\n\' "$DOCKER_MOUNTS"',
      "    else",
      '      printf \'%s\\n\' "${REVIEW_EGRESS_DIR}/allow-domains.txt"',
      "    fi",
      "    exit 0",
      "    ;;",
      "esac",
      'exit "${DOCKER_EXIT:-0}"',
    ].join("\n") + "\n",
  );
  chmodSync(fakeDocker, 0o755);
  return { root, bin, runtime, log };
}

function runScript(script, args, sb, extraEnv = {}) {
  return spawnSync(script, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      PATH: `${sb.bin}:${process.env.PATH}`,
      REVIEW_EGRESS_DIR: sb.runtime,
      DOCKER_LOG: sb.log,
      ...extraEnv,
    },
  });
}

test("sentinel files hold the deny-all defaults", () => {
  assert.deepEqual([sentinelDomains, sentinelNets], ["invalid.\n", "0.0.0.0/32\n"]);
});

for (const { bad, rawBad } of [
  { bad: "*", rawBad: "*" },
  { bad: "a/b", rawBad: "a/b" },
  { bad: "has space", rawBad: "has space" },
  { bad: "ok.com,", rawBad: "" },
  { bad: "bad?", rawBad: "bad?" },
]) {
  test(`apply rejects bad registry entry ${JSON.stringify(bad)}`, () => {
    const sb = makeSandbox();
    const r = runScript(APPLY, ["--provider", "10.0.0.5", "--registries", bad], sb);
    assert.notEqual(r.status, 0);
    assert.ok(r.stderr.includes("invalid registry entry:"));
    if (rawBad !== "") assert.ok(r.stderr.includes(rawBad));
    assert.equal(existsSync(sb.log), false);
    assert.equal(existsSync(join(sb.runtime, "allow-domains.txt")), false);
  });
}

test("apply rejects an invalid provider host with exit 2 and no docker call", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "not an ip"], sb);
  assert.equal(r.status, 2);
  assert.ok(r.stderr.includes("not an ip"));
  assert.equal(existsSync(sb.log), false);
});

test("apply writes hostname provider and normalized registries, then reloads", () => {
  const sb = makeSandbox();
  const r = runScript(
    APPLY,
    ["--provider", "api.OpenAI.com", "--registries", "Registry.npmjs.org"],
    sb,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"),
    `${sentinelDomains}api.openai.com\nregistry.npmjs.org\n`,
  );
  assert.equal(readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"), sentinelNets);
  const calls = readFileSync(sb.log, "utf8");
  assert.ok(calls.includes("squid -k parse"));
  assert.ok(calls.includes("squid -k reconfigure"));
});

test("apply writes an IPv4 provider only to allow-nets.txt", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"), sentinelDomains);
  assert.equal(
    readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"),
    `${sentinelNets}10.0.0.5/32\n`,
  );
});

test("apply canonicalizes an uppercase IPv6 provider to /128", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "FD00::1"], sb);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"),
    `${sentinelNets}fd00::1/128\n`,
  );
});

test("apply rolls back to sentinels when the squid reload fails", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb, { DOCKER_EXIT: "1" });
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"), sentinelDomains);
  assert.equal(readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"), sentinelNets);
});

test("reset restores sentinels and exits non-zero when the reload fails", () => {
  const sb = makeSandbox();
  writeFileSync(
    join(sb.runtime, "allow-domains.txt"),
    `${sentinelDomains}api.openai.com\n`,
  );
  writeFileSync(join(sb.runtime, "allow-nets.txt"), `${sentinelNets}10.0.0.5/32\n`);
  const r = runScript(RESET, [], sb, { DOCKER_EXIT: "1" });
  assert.notEqual(r.status, 0);
  assert.equal(readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"), sentinelDomains);
  assert.equal(readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"), sentinelNets);
});

test("apply fails fast when squid mounts an old allowlist dir", () => {
  const sb = makeSandbox();
  writeFileSync(
    join(sb.runtime, "allow-domains.txt"),
    `${sentinelDomains}old.example\n`,
  );
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb, {
    DOCKER_MOUNTS: "/elsewhere/docker/egress/allow-domains.txt",
  });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("scripts/egress/down.sh && scripts/egress/up.sh"));
  assert.ok(!readFileSync(sb.log, "utf8").includes("squid -k"));
  assert.equal(
    readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"),
    `${sentinelDomains}old.example\n`,
  );
});

test("apply fails fast when the squid container is missing", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb, { DOCKER_INSPECT_EXIT: "1" });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("scripts/egress/up.sh"));
  assert.ok(!r.stderr.includes("down.sh && scripts/egress/up.sh"));
  assert.equal(existsSync(join(sb.runtime, "allow-domains.txt")), false);
  assert.ok(!readFileSync(sb.log, "utf8").includes("squid -k"));
});

test("apply fails fast when the squid container is not running", () => {
  const sb = makeSandbox();
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb, { DOCKER_RUNNING: "false" });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("scripts/egress/up.sh"));
  assert.equal(existsSync(join(sb.runtime, "allow-domains.txt")), false);
  assert.ok(!readFileSync(sb.log, "utf8").includes("squid -k"));
});

test("reset restores sentinels with a stale squid mount and skips the reload", () => {
  const sb = makeSandbox();
  writeFileSync(
    join(sb.runtime, "allow-domains.txt"),
    `${sentinelDomains}old.example\n`,
  );
  writeFileSync(join(sb.runtime, "allow-nets.txt"), `${sentinelNets}10.0.0.5/32\n`);
  const r = runScript(RESET, [], sb, {
    DOCKER_MOUNTS: "/elsewhere/docker/egress/allow-domains.txt",
  });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("scripts/egress/down.sh && scripts/egress/up.sh"));
  assert.equal(readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"), sentinelDomains);
  assert.equal(readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"), sentinelNets);
  assert.ok(!readFileSync(sb.log, "utf8").includes("squid -k"));
});

test("reset restores sentinels when the squid container is missing", () => {
  const sb = makeSandbox();
  writeFileSync(
    join(sb.runtime, "allow-domains.txt"),
    `${sentinelDomains}old.example\n`,
  );
  writeFileSync(join(sb.runtime, "allow-nets.txt"), `${sentinelNets}10.0.0.5/32\n`);
  const r = runScript(RESET, [], sb, { DOCKER_INSPECT_EXIT: "1" });
  assert.notEqual(r.status, 0);
  assert.ok(r.stderr.includes("scripts/egress/up.sh"));
  assert.equal(readFileSync(join(sb.runtime, "allow-domains.txt"), "utf8"), sentinelDomains);
  assert.equal(readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"), sentinelNets);
  assert.ok(!readFileSync(sb.log, "utf8").includes("squid -k"));
});

test("mount check resolves a symlinked REVIEW_EGRESS_DIR path", () => {
  const sb = makeSandbox();
  const alias = join(sb.root, "runtime-alias");
  symlinkSync(sb.runtime, alias);
  const r = runScript(APPLY, ["--provider", "10.0.0.5"], sb, {
    REVIEW_EGRESS_DIR: alias,
    DOCKER_MOUNTS: `${sb.runtime}/allow-domains.txt`,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(
    readFileSync(join(sb.runtime, "allow-nets.txt"), "utf8"),
    `${sentinelNets}10.0.0.5/32\n`,
  );
});

test("L-01 sanitizer strips ESC/control chars but keeps tab and newline", () => {
  const pipeline =
    "sed -e 's/\\x1b\\[[0-9;?]*[A-Za-z]//g' | LC_ALL=C tr -d '\\000-\\010\\013\\014\\016-\\037'";
  const r = spawnSync("bash", ["-c", pipeline], {
    input: "a\tb\nc\u001b[31md\u0007",
    encoding: "utf8",
  });
  assert.equal(r.stdout, "a\tb\ncd");
});
