// Tests for the review-lifetime egress lock (scripts/egress/hold-lock.sh).
// Local only: no docker, no squid; REVIEW_EGRESS_DIR always points at a
// fresh temp directory per test.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(TEST_DIR, "../../..");
const HOLD_LOCK = join(REPO, "scripts/egress/hold-lock.sh");

function spawnHolder(runId, dir) {
  const child = spawn("bash", [HOLD_LOCK, runId], {
    env: { ...process.env, REVIEW_EGRESS_DIR: dir },
    stdio: ["pipe", "pipe", "pipe"],
  });
  child.stdout.setEncoding("utf8");
  child.stderr.setEncoding("utf8");
  return child;
}

function waitForAcquired(child) {
  return new Promise((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error("ACQUIRED never arrived")), 5_000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (out.includes("ACQUIRED")) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`helper exited before ACQUIRED (code ${code})`));
    });
  });
}

// Close the holder's stdin (cat gets EOF and exits) and wait for its exit;
// kill as a fallback so a stuck helper can never hang the test.
function releaseHolder(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve();
    };
    child.once("exit", finish);
    child.stdin.end();
    const timer = setTimeout(() => {
      child.kill();
      finish();
    }, 5_000);
    timer.unref();
  });
}

test("hold-lock.sh acquires the lock and records the holder", async () => {
  const dir = mkdtempSync(join(tmpdir(), "egress-lock-"));
  const child = spawnHolder("run-alpha", dir);
  try {
    await waitForAcquired(child);
    const holder = readFileSync(join(dir, ".review.holder"), "utf8");
    assert.match(holder, /run=run-alpha/);
    assert.match(holder, new RegExp(`pid=${child.pid}`));
    assert.match(holder, /started=\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z/);
  } finally {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a second holder fails fast naming the first run, and the lock frees when the first closes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "egress-lock-"));
  const children = [];
  try {
    const first = spawnHolder("run-first", dir);
    children.push(first);
    await waitForAcquired(first);

    // Contention: exits 1 promptly (the timeout would kill it otherwise) and
    // names the active run on stderr; never prints ACQUIRED on stdout.
    const second = spawnSync("bash", [HOLD_LOCK, "run-second"], {
      env: { ...process.env, REVIEW_EGRESS_DIR: dir },
      encoding: "utf8",
      timeout: 5_000,
    });
    assert.equal(second.status, 1, `contender exit status: ${second.status} (${second.signal})`);
    assert.ok(second.stderr.includes("run-first"), `stderr names the first run: ${second.stderr}`);
    assert.ok(!String(second.stdout).includes("ACQUIRED"));

    await releaseHolder(first);

    const third = spawnHolder("run-third", dir);
    children.push(third);
    await waitForAcquired(third);
    const holder = readFileSync(join(dir, ".review.holder"), "utf8");
    assert.match(holder, /run=run-third/);
    await releaseHolder(third);
  } finally {
    for (const child of children) child.kill();
    rmSync(dir, { recursive: true, force: true });
  }
});