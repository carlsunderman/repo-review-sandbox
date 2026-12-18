import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BudgetError, prepareRepo, validateRepoPath } from "../prepare.mjs";

const prepareUrl = pathToFileURL(
  join(dirname(fileURLToPath(import.meta.url)), "..", "prepare.mjs"),
).href;

function git(cwd, args) {
  execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", ...args], {
    cwd,
    stdio: "pipe",
  });
}

function revParse(cwd) {
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd, encoding: "utf8" }).trim();
}

async function withRepo(fn) {
  const root = mkdtempSync(join(tmpdir(), "prepare-"));
  try {
    const src = join(root, "src");
    const dest = join(root, "dest");
    mkdirSync(src);
    await fn(src, dest, root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function initCommit(src, message) {
  git(src, ["add", "-A"]);
  git(src, ["commit", "-m", message]);
}

test("plain repo file count is 2", async () => {
  await withRepo(async (src, dest) => {
    writeFileSync(join(src, "readme.txt"), "hello\n");
    writeFileSync(join(src, "run.sh"), "#!/bin/sh\necho hi\n");
    chmodSync(join(src, "run.sh"), 0o755);
    git(src, ["init"]);
    git(src, ["add", "readme.txt", "run.sh"]);
    git(src, ["update-index", "--chmod=+x", "run.sh"]);
    git(src, ["commit", "-m", "init"]);
    const result = await prepareRepo(src, dest);
    assert.equal(result.files, 2);
  });
});

test("plain repo bytes match file contents", async () => {
  await withRepo(async (src, dest) => {
    const readme = "hello\n";
    const script = "#!/bin/sh\necho hi\n";
    writeFileSync(join(src, "readme.txt"), readme);
    writeFileSync(join(src, "run.sh"), script);
    chmodSync(join(src, "run.sh"), 0o755);
    git(src, ["init"]);
    git(src, ["add", "readme.txt", "run.sh"]);
    git(src, ["update-index", "--chmod=+x", "run.sh"]);
    git(src, ["commit", "-m", "init"]);
    const result = await prepareRepo(src, dest);
    assert.equal(result.bytes, Buffer.byteLength(readme) + Buffer.byteLength(script));
  });
});

test("plain repo commit matches source HEAD", async () => {
  await withRepo(async (src, dest) => {
    writeFileSync(join(src, "readme.txt"), "hello\n");
    writeFileSync(join(src, "run.sh"), "#!/bin/sh\necho hi\n");
    chmodSync(join(src, "run.sh"), 0o755);
    git(src, ["init"]);
    git(src, ["add", "readme.txt", "run.sh"]);
    git(src, ["update-index", "--chmod=+x", "run.sh"]);
    git(src, ["commit", "-m", "init"]);
    const result = await prepareRepo(src, dest);
    assert.equal(result.commit, revParse(src));
  });
});

test("plain repo preserves executable bit", async () => {
  await withRepo(async (src, dest) => {
    writeFileSync(join(src, "readme.txt"), "hello\n");
    writeFileSync(join(src, "run.sh"), "#!/bin/sh\necho hi\n");
    chmodSync(join(src, "run.sh"), 0o755);
    git(src, ["init"]);
    git(src, ["add", "readme.txt", "run.sh"]);
    git(src, ["update-index", "--chmod=+x", "run.sh"]);
    git(src, ["commit", "-m", "init"]);
    await prepareRepo(src, dest);
    assert.notEqual(statSync(join(dest, "run.sh")).mode & 0o111, 0);
  });
});

test("symlink is created with the raw target", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    symlinkSync("raw-target", join(src, "link"));
    git(src, ["add", "link"]);
    git(src, ["commit", "-m", "link"]);
    await prepareRepo(src, dest);
    assert.equal(readlinkSync(join(dest, "link")), "raw-target");
  });
});

test("symlink is recorded in skipped", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    symlinkSync("raw-target", join(src, "link"));
    git(src, ["add", "link"]);
    git(src, ["commit", "-m", "link"]);
    const result = await prepareRepo(src, dest);
    assert.deepEqual(result.skipped.find((item) => item.path === "link"), {
      path: "link",
      reason: "symlink",
      target: "raw-target",
    });
  });
});

test("symlink entries count toward maxFiles before extraction", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    symlinkSync("a", join(src, "link-a"));
    symlinkSync("b", join(src, "link-b"));
    git(src, ["add", "link-a", "link-b"]);
    git(src, ["commit", "-m", "links"]);
    await assert.rejects(prepareRepo(src, dest, { maxFiles: 1 }), BudgetError);
    assert.equal(existsSync(join(dest, "link-a")), false);
    assert.equal(existsSync(join(dest, "link-b")), false);
  });
});

test("prepareRepo redacts userinfo from git errors", async () => {
  await withRepo(async (_src, dest) => {
    const secret = "s3cret-token";
    await assert.rejects(
      prepareRepo(`file://user:${secret}@/no/such/repo.git`, dest),
      (err) => {
        assert.ok(err instanceof Error);
        assert.equal(String(err.message).includes(secret), false);
        assert.equal(String(err.message).includes(`user:${secret}`), false);
        return true;
      },
    );
  });
});

test("review.sh rejects a credential URL without echoing it", () => {
  const review = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "review.sh");
  const secret = "s3cret-token";
  const res = spawnSync(
    review,
    [`https://user:${secret}@example.com/r.git`, "q"],
    { encoding: "utf8" },
  );
  assert.notEqual(res.status, 0);
  assert.equal(`${res.stdout}${res.stderr}`.includes(secret), false);
  assert.match(res.stderr, /credentials in URL are not allowed/);
});

test("review.sh installs the EXIT trap before writing the API key", () => {
  const review = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "review.sh");
  const text = readFileSync(review, "utf8");
  const mktemp = text.indexOf("mktemp -d");
  const trap = text.indexOf("trap ");
  const envWrite = text.indexOf('> "$WORK/env"');
  assert.ok(mktemp !== -1 && trap > mktemp && envWrite > trap);
});

test("maxFiles throws BudgetError", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    writeFileSync(join(src, "a.txt"), "a\n");
    writeFileSync(join(src, "b.txt"), "b\n");
    writeFileSync(join(src, "c.txt"), "c\n");
    initCommit(src, "init");
    await assert.rejects(prepareRepo(src, dest, { maxFiles: 1 }), BudgetError);
  });
});

test("maxFiles BudgetError leaves destDir readable", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    writeFileSync(join(src, "a.txt"), "a\n");
    writeFileSync(join(src, "b.txt"), "b\n");
    writeFileSync(join(src, "c.txt"), "c\n");
    initCommit(src, "init");
    let readable = false;
    try {
      await prepareRepo(src, dest, { maxFiles: 1 });
    } catch (err) {
      if (err instanceof BudgetError) readable = Array.isArray(readdirSync(dest));
    }
    assert.equal(readable, true);
  });
});

test("maxBytes throws BudgetError", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    writeFileSync(join(src, "big.txt"), "0123456789abcdef");
    initCommit(src, "init");
    await assert.rejects(prepareRepo(src, dest, { maxBytes: 4 }), BudgetError);
  });
});

test("validateRepoPath rejects absolute", () => {
  assert.throws(
    () => validateRepoPath("/abs/x"),
    (err) => err instanceof Error && !(err instanceof BudgetError),
  );
});

test("validateRepoPath rejects dotdot", () => {
  assert.throws(
    () => validateRepoPath("a/../../b"),
    (err) => err instanceof Error && !(err instanceof BudgetError),
  );
});

test("validateRepoPath accepts relative", () => {
  assert.equal(validateRepoPath("ok/a.txt"), "ok/a.txt");
});

test("depth 1 extract matches HEAD late file", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    writeFileSync(join(src, "early.txt"), "early\n");
    initCommit(src, "early");
    writeFileSync(join(src, "late.txt"), "late\n");
    initCommit(src, "late");
    await prepareRepo(src, dest);
    assert.equal(readFileSync(join(dest, "late.txt"), "utf8"), "late\n");
  });
});

test("gitlink is skipped", async () => {
  await withRepo(async (src, dest) => {
    git(src, ["init"]);
    writeFileSync(join(src, "f.txt"), "f\n");
    initCommit(src, "init");
    const sha = revParse(src);
    git(src, ["update-index", "--add", "--cacheinfo", `160000,${sha},sub`]);
    git(src, ["commit", "-m", "gitlink"]);
    const result = await prepareRepo(src, dest);
    assert.deepEqual(result.skipped.find((item) => item.path === "sub"), {
      path: "sub",
      reason: "gitlink",
    });
  });
});

function smudgeResult(src, dest, marker, script, cfg) {
  writeFileSync(script, `#!/bin/sh\ntouch '${marker}'\ncat\n`);
  chmodSync(script, 0o755);
  writeFileSync(cfg, `[filter "x"]\n\tsmudge = ${script}\n`);
  const code = `
    import { readFileSync, existsSync } from "node:fs";
    import { prepareRepo } from ${JSON.stringify(prepareUrl)};
    await prepareRepo(process.env.SRC, process.env.DEST);
    process.stdout.write(JSON.stringify({
      content: readFileSync(process.env.DEST + "/hello.txt", "utf8"),
      ran: existsSync(process.env.MARKER),
    }));
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", code], {
    env: {
      ...process.env,
      GIT_CONFIG_GLOBAL: cfg,
      SRC: src,
      DEST: dest,
      MARKER: marker,
    },
    encoding: "utf8",
  });
  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `smudge child status ${result.status}`);
  }
  return JSON.parse(result.stdout);
}

test("smudge filter does not rewrite blob content", async () => {
  await withRepo(async (src, dest, root) => {
    git(src, ["init"]);
    writeFileSync(join(src, "hello.txt"), "clean\n");
    writeFileSync(join(src, ".gitattributes"), "hello.txt filter=x\n");
    initCommit(src, "init");
    const parsed = smudgeResult(
      src,
      dest,
      join(root, "marker"),
      join(root, "smudge.sh"),
      join(root, "gitconfig"),
    );
    assert.equal(parsed.content, "clean\n");
  });
});

test("smudge filter command is not run", async () => {
  await withRepo(async (src, dest, root) => {
    git(src, ["init"]);
    writeFileSync(join(src, "hello.txt"), "clean\n");
    writeFileSync(join(src, ".gitattributes"), "hello.txt filter=x\n");
    initCommit(src, "init");
    const parsed = smudgeResult(
      src,
      dest,
      join(root, "marker"),
      join(root, "smudge.sh"),
      join(root, "gitconfig"),
    );
    assert.equal(parsed.ran, false);
  });
});
