import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PREPARE = join(dirname(fileURLToPath(import.meta.url)), "..", "prepare.mjs");

function git(cwd, args) {
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], { cwd, stdio: "pipe" });
}

function makeRepo(root) {
  const src = join(root, "src");
  mkdirSync(src);
  writeFileSync(join(src, "readme.txt"), "hello\n");
  symlinkSync("readme.txt", join(src, "link.txt"));
  git(src, ["init"]);
  git(src, ["add", "-A"]);
  git(src, ["commit", "-m", "fixture"]);
  return src;
}

function runCli(args) {
  return spawnSync("node", [PREPARE, ...args], { encoding: "utf8" });
}

function withRoot(fn) {
  const root = mkdtempSync(join(tmpdir(), "prepare-cli-"));
  try {
    return fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test("success prints the result JSON on stdout and exits 0", () => {
  withRoot((root) => {
    const src = makeRepo(root);
    const dest = join(root, "dest");
    const res = runCli([src, dest]);
    assert.equal(res.status, 0);
    assert.equal(res.stderr, "");
    const result = JSON.parse(res.stdout);
    assert.match(result.commit, /^[0-9a-f]{40}$/);
    assert.equal(result.files, 1);
    assert.equal(result.bytes, 6);
    assert.deepEqual(result.skipped, [{ path: "link.txt", reason: "symlink", target: "readme.txt" }]);
    assert.equal(readFileSync(join(dest, "readme.txt"), "utf8"), "hello\n");
  });
});

test("max-bytes overrun exits 3 with the budget message on stderr", () => {
  withRoot((root) => {
    const src = makeRepo(root);
    const res = runCli([src, join(root, "dest"), "--max-bytes", "1"]);
    assert.equal(res.status, 3);
    assert.equal(res.stdout, "");
    assert.match(res.stderr, /maxBytes exceeded \(1\)/);
  });
});

test("max-files overrun exits 3", () => {
  withRoot((root) => {
    const src = makeRepo(root);
    const res = runCli([src, join(root, "dest"), "--max-files", "0"]);
    assert.equal(res.status, 3);
    assert.match(res.stderr, /maxFiles exceeded \(0\)/);
  });
});

test("an unusable source exits 1 with a message on stderr", () => {
  withRoot((root) => {
    const res = runCli([join(root, "missing"), join(root, "dest")]);
    assert.equal(res.status, 1);
    assert.equal(res.stdout, "");
    assert.notEqual(res.stderr.trim(), "");
  });
});

test("missing arguments print usage on stderr and exit 1", () => {
  const res = runCli([]);
  assert.equal(res.status, 1);
  assert.match(res.stderr, /usage: node scripts\/lib\/prepare\.mjs <source> <destDir>/);
});

test("an unknown option exits 1", () => {
  withRoot((root) => {
    const src = makeRepo(root);
    const res = runCli([src, join(root, "dest"), "--nope"]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /unknown option --nope/);
  });
});
