import { spawn } from "node:child_process";
import { createWriteStream, statSync } from "node:fs";
import { chmod, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { pathToFileURL } from "node:url";

const BASE_ARGS = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];

export class BudgetError extends Error {
  constructor(message) {
    super(message);
    this.name = "BudgetError";
  }
}

/** Every ls-tree row (blob, symlink, gitlink) counts, checked before extraction. */
export const MAX_ENTRIES = 50000;

export function validateRepoPath(repoPath) {
  if (typeof repoPath !== "string" || repoPath.length === 0 || repoPath.includes("\0")) {
    throw new Error("invalid repo path");
  }
  if (posix.isAbsolute(repoPath) || win32.isAbsolute(repoPath)) {
    throw new Error(`absolute path rejected: ${repoPath}`);
  }
  if (repoPath.split("/").some((part) => part === "..")) {
    throw new Error(`path traversal rejected: ${repoPath}`);
  }
  return repoPath;
}

/**
 * @param {string} source
 * @param {string} destDir
 * @param {{ maxBytes?: number, maxFiles?: number }} [opts]
 */
export async function prepareRepo(source, destDir, opts = {}) {
  const maxBytes = opts.maxBytes ?? 500 * 1024 * 1024;
  const maxFiles = opts.maxFiles ?? 50000;
  const dest = resolve(destDir);
  const parent = dirname(dest);
  await mkdir(parent, { recursive: true });
  await mkdir(dest, { recursive: true });
  const scratch = await mkdtemp(join(parent, ".prepare-"));
  const tmpclone = join(scratch, "repo");
  try {
    await cloneShallow(toCloneUrl(source), tmpclone);
    const commit = (await gitText(["rev-parse", "HEAD"], tmpclone)).trim();
    const entries = parseLsTree(await gitBuffer(["ls-tree", "-r", "-z", "HEAD"], tmpclone));
    if (entries.length > MAX_ENTRIES) {
      throw new BudgetError(`maxEntries exceeded (${MAX_ENTRIES})`);
    }
    if (entries.length > maxFiles) {
      throw new BudgetError(`maxFiles exceeded (${maxFiles})`);
    }
    const skipped = [];
    let files = 0;
    let bytes = 0;
    for (const entry of entries) {
      validateRepoPath(entry.path);
      if (entry.mode === "160000" || entry.type === "commit") {
        skipped.push({ path: entry.path, reason: "gitlink" });
        continue;
      }
      if (entry.mode === "120000") {
        const target = (await gitBuffer(["cat-file", "blob", entry.sha], tmpclone)).toString("utf8");
        await mkdir(dirname(destPath(dest, entry.path)), { recursive: true });
        await symlink(target, destPath(dest, entry.path));
        skipped.push({ path: entry.path, reason: "symlink", target });
        continue;
      }
      if (entry.type !== "blob") continue;
      if (files + 1 > maxFiles) {
        throw new BudgetError(`maxFiles exceeded (${maxFiles})`);
      }
      files += 1;
      const outPath = destPath(dest, entry.path);
      await mkdir(dirname(outPath), { recursive: true });
      await streamBlob(tmpclone, entry.sha, outPath, (chunk) => {
        bytes += chunk.length;
        if (bytes > maxBytes) {
          throw new BudgetError(`maxBytes exceeded (${maxBytes})`);
        }
      });
      if (entry.mode === "100755") await chmod(outPath, 0o755);
    }
    return { commit, files, bytes, skipped };
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

function toCloneUrl(source) {
  if (isUrl(source) || isScpSyntax(source)) return source;
  const abs = resolve(source);
  try {
    statSync(abs);
  } catch {
    return source;
  }
  return pathToFileURL(abs).href;
}

function isUrl(source) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(source);
}

function isScpSyntax(source) {
  if (source.startsWith("/") || source.includes("://")) return false;
  return /^([^/]+@)?[^/: ]+:.+/.test(source);
}

async function cloneShallow(url, tmpclone) {
  const args = ["clone", "--no-checkout", "--depth", "1", "--single-branch", "--", url, tmpclone];
  try {
    await gitBuffer(args);
  } catch (err) {
    if (!isFileProtocolDenied(err)) throw err;
    await rm(tmpclone, { recursive: true, force: true });
    await gitBuffer(["-c", "protocol.file.allow=always", ...args]);
  }
}

function redactUserinfo(text) {
  return text
    .replace(/([a-zA-Z][a-zA-Z0-9+.-]*:\/\/)[^/?#\s@]+@/g, "$1***@")
    .replace(/[^\s/:@]+:[^\s/@]*@/g, "***@");
}

function isFileProtocolDenied(err) {
  return /protocol 'file'|transport 'file'|file' is not allowed/i.test(String(err && err.message));
}

function gitEnv() {
  return { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_LFS_SKIP_SMUDGE: "1" };
}

function gitBuffer(args, cwd) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", [...BASE_ARGS, ...args], {
      cwd,
      env: gitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = [];
    const err = [];
    child.stdout.on("data", (chunk) => out.push(chunk));
    child.stderr.on("data", (chunk) => err.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        const detail = Buffer.concat(err).toString("utf8").trim();
        reject(new Error(redactUserinfo(`git ${args.join(" ")} failed: ${detail}`)));
        return;
      }
      resolvePromise(Buffer.concat(out));
    });
  });
}

function gitText(args, cwd) {
  return gitBuffer(args, cwd).then((buf) => buf.toString("utf8"));
}

function parseLsTree(buf) {
  const entries = [];
  let start = 0;
  for (let i = 0; i <= buf.length; i++) {
    if (i !== buf.length && buf[i] !== 0) continue;
    if (i === start) {
      start = i + 1;
      continue;
    }
    const rec = buf.toString("utf8", start, i);
    start = i + 1;
    const tab = rec.indexOf("\t");
    if (tab < 0) throw new Error("bad ls-tree record");
    const [mode, type, sha] = rec.slice(0, tab).split(" ");
    entries.push({ mode, type, sha, path: rec.slice(tab + 1) });
  }
  return entries;
}

function destPath(dest, repoPath) {
  return join(dest, ...repoPath.split("/"));
}

function streamBlob(cwd, sha, destPathName, onChunk) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn("git", [...BASE_ARGS, "cat-file", "blob", sha], {
      cwd,
      env: gitEnv(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const out = createWriteStream(destPathName);
    let stderr = "";
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      child.kill();
      out.destroy();
      reject(err);
    };
    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      try {
        onChunk(chunk);
      } catch (err) {
        fail(err);
        return;
      }
      if (!out.write(chunk)) child.stdout.pause();
    });
    out.on("drain", () => child.stdout.resume());
    child.on("error", fail);
    out.on("error", (err) => fail(err));
    child.on("close", (code) => {
      if (settled) return;
      out.end(() => {
        if (settled) return;
        settled = true;
        if (code === 0) resolvePromise();
        else reject(new Error(`git cat-file blob ${sha} failed: ${stderr.trim()}`));
      });
    });
  });
}

function parseCliArgs(argv) {
  const positional = [];
  let maxBytes;
  let maxFiles;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--max-bytes" || arg === "--max-files") {
      const value = Number(argv[++i]);
      if (!Number.isFinite(value) || value < 0) return { error: `invalid ${arg} value` };
      if (arg === "--max-bytes") maxBytes = value;
      else maxFiles = value;
    } else if (arg.startsWith("-")) {
      return { error: `unknown option ${arg}` };
    } else {
      positional.push(arg);
    }
  }
  if (positional.length !== 2) {
    return {
      error: "usage: node scripts/lib/prepare.mjs <source> <destDir> [--max-bytes N] [--max-files N]",
    };
  }
  return { source: positional[0], destDir: positional[1], maxBytes, maxFiles };
}

function runningAsCli() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
}

// CLI contract: success JSON on stdout with exit 0, BudgetError on stderr with
// exit 3, any other error on stderr with exit 1. destDir must be fresh: a
// budget failure keeps its partial tree by design, so a retry needs a new dest.
async function main() {
  const parsed = parseCliArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(parsed.error);
    process.exit(1);
  }
  try {
    const result = await prepareRepo(parsed.source, parsed.destDir, {
      maxBytes: parsed.maxBytes,
      maxFiles: parsed.maxFiles,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(err instanceof BudgetError ? 3 : 1);
  }
}

if (runningAsCli()) main();
