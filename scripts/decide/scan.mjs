import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readlinkSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_MAX_BYTES = 2097152;
const PASS_NOTE = "no rule hits";

/**
 * @param {string} dir
 * @param {{ iocsPath?: string, rulesPath?: string, maxBytes?: number }} [opts]
 */
export function scanRepo(dir, opts = {}) {
  const root = resolve(dir);
  let rootStat;
  try {
    rootStat = statSync(root);
  } catch {
    throw new Error(`not a directory: ${dir}`);
  }
  if (!rootStat.isDirectory()) {
    throw new Error(`not a directory: ${dir}`);
  }

  const ctx = {
    root,
    maxBytes: opts.maxBytes ?? DEFAULT_MAX_BYTES,
    iocs: loadJson(opts.iocsPath ?? join(HERE, "iocs.json")),
    rules: loadJson(opts.rulesPath ?? join(HERE, "rules.json")),
    findings: [],
    skipped: [],
    commandRefs: [],
  };
  ctx.imperativeRe = new RegExp(ctx.rules.imperativePattern, "i");
  ctx.shellRe = new RegExp(ctx.rules.shellOrScriptPattern, "i");
  ctx.dangerousRe = ctx.rules.dangerousCommandPatterns.map((p) => new RegExp(p, "i"));
  ctx.bufferFromRe = new RegExp(ctx.rules.bufferFromBase64);
  ctx.agentRe = ctx.rules.agentConfigMatchers.map((p) => new RegExp(p));
  ctx.instructionRe = ctx.rules.instructionMatchers.map((p) => new RegExp(p));

  walk(ctx, root);
  upgradeObfuscated(ctx);

  const verdict = maxVerdict(ctx.findings);
  ctx.findings.sort(byRulePath);
  ctx.skipped.sort((a, b) => a.path.localeCompare(b.path));
  return {
    verdict,
    verdict_note:
      verdict === "pass"
        ? PASS_NOTE
        : `${verdict}: deterministic rule hits; not a safety claim`,
    findings: ctx.findings,
    skipped: ctx.skipped,
  };
}

function loadJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function walk(ctx, absDir) {
  let names;
  try {
    names = readdirSync(absDir);
  } catch (err) {
    ctx.skipped.push({
      path: toRel(ctx, absDir),
      reason: `readdir failed: ${err.code || err.message}`,
    });
    return;
  }
  names.sort();
  for (const name of names) {
    const abs = join(absDir, name);
    let st;
    try {
      st = lstatSync(abs);
    } catch (err) {
      ctx.skipped.push({
        path: toRel(ctx, abs),
        reason: `lstat failed: ${err.code || err.message}`,
      });
      continue;
    }
    if (st.isSymbolicLink()) {
      checkSymlink(ctx, abs);
      continue;
    }
    if (st.isDirectory()) {
      walk(ctx, abs);
      continue;
    }
    if (st.isFile()) {
      handleFile(ctx, abs, st.size);
    }
  }
}

function checkSymlink(ctx, abs) {
  let target;
  try {
    target = readlinkSync(abs);
  } catch (err) {
    ctx.skipped.push({
      path: toRel(ctx, abs),
      reason: `readlink failed: ${err.code || err.message}`,
    });
    return;
  }
  const resolved = resolve(dirname(abs), target);
  if (!isInside(ctx.root, resolved)) {
    addFinding(ctx, {
      rule: "symlink-escape",
      path: toRel(ctx, abs),
      severity: severity(ctx, "symlink-escape"),
      evidence_excerpt: excerpt(`symlink target resolves outside tree: ${target}`),
    });
  }
}

function handleFile(ctx, abs, size) {
  const rel = toRel(ctx, abs);
  if (size > ctx.maxBytes) {
    ctx.skipped.push({
      path: rel,
      reason: `exceeds max-bytes (${size} > ${ctx.maxBytes})`,
    });
    addFinding(ctx, {
      rule: "oversized",
      path: rel,
      severity: severity(ctx, "oversized"),
      evidence_excerpt: excerpt(`size ${size} exceeds max-bytes ${ctx.maxBytes}`),
    });
    if (isJs(ctx, rel) && size > ctx.rules.obfuscatedSizeBytes) {
      addFinding(ctx, {
        rule: "obfuscated-js",
        path: rel,
        severity: severity(ctx, "obfuscated-js"),
        evidence_excerpt: excerpt(`size ${size}`),
      });
    }
    if (matchesAny(rel, ctx.agentRe)) {
      addFinding(ctx, {
        rule: "agent-config",
        path: rel,
        severity: severity(ctx, "agent-config"),
        evidence_excerpt: "presence; not read",
      });
    }
    return;
  }

  let buf;
  try {
    buf = readFileSync(abs);
  } catch (err) {
    ctx.skipped.push({
      path: rel,
      reason: `read failed: ${err.code || err.message}`,
    });
    return;
  }

  const sha1 = createHash("sha1").update(buf).digest("hex");
  const text = isProbablyText(buf) ? buf.toString("utf8") : null;
  checkIocHash(ctx, rel, sha1);
  checkAgentConfig(ctx, rel, text);
  checkLifecycle(ctx, rel, text);
  checkObfuscated(ctx, rel, text, size);
  checkInstruction(ctx, rel, text);
  checkExfil(ctx, rel, text);
  checkCred(ctx, rel, text);
}

function checkIocHash(ctx, rel, sha1) {
  const hashes = ctx.iocs.hashes || {};
  const key = Object.keys(hashes).find((h) => h.toLowerCase() === sha1);
  if (!key) return;
  addFinding(ctx, {
    rule: "ioc-hash",
    path: rel,
    sha1,
    severity: "block",
    evidence_excerpt: excerpt(String(hashes[key] || key)),
  });
}

function checkAgentConfig(ctx, rel, text) {
  if (!matchesAny(rel, ctx.agentRe)) return;
  const flags = [];
  const commands = [];
  if (text != null) {
    try {
      walkJson(JSON.parse(text), flags, commands, ctx.commandRefs);
    } catch {
      flags.push("unparsed");
    }
  }
  const dangerous = commands.filter((cmd) => isDangerousCommand(ctx, cmd));
  addFinding(ctx, {
    rule: "agent-config",
    path: rel,
    severity: dangerous.length ? "block" : severity(ctx, "agent-config"),
    evidence_excerpt: excerpt(
      dangerous.length
        ? `command: ${dangerous[0]}`
        : flags.length
          ? flags.join(",")
          : "presence",
    ),
  });
}

function walkJson(value, flags, commands, commandRefs) {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) {
    for (const item of value) walkJson(item, flags, commands, commandRefs);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === "hooks") flags.push("hooks");
    if (key === "mcpServers") flags.push("mcpServers");
    if (key === "command" && typeof child === "string") {
      commands.push(child);
      commandRefs.push(child);
    }
    if (key === "args" && Array.isArray(child)) {
      for (const item of child) {
        if (typeof item === "string") commandRefs.push(item);
      }
    }
    if (key === "server" && typeof child === "string") commandRefs.push(child);
    if (key === "runOn" && child === "folderOpen") flags.push("runOn:folderOpen");
    walkJson(child, flags, commands, commandRefs);
  }
}

function checkLifecycle(ctx, rel, text) {
  const base = basename(rel);
  if (ctx.rules.lifecycleFiles.includes(base)) {
    addFinding(ctx, {
      rule: "lifecycle",
      path: rel,
      severity: severity(ctx, "lifecycle"),
      evidence_excerpt: excerpt(`presence ${base}`),
    });
  }
  if (base !== "package.json" || text == null) return;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return;
  }
  const scripts = parsed && parsed.scripts;
  if (!scripts || typeof scripts !== "object") return;
  let emitted = false;
  for (const key of ctx.rules.lifecycleScriptKeys) {
    const value = scripts[key];
    if (typeof value !== "string" || !value.trim()) continue;
    ctx.commandRefs.push(value);
    if (emitted) continue;
    emitted = true;
    addFinding(ctx, {
      rule: "lifecycle",
      path: rel,
      severity: severity(ctx, "lifecycle"),
      evidence_excerpt: excerpt(`scripts.${key}`),
    });
  }
}

function checkObfuscated(ctx, rel, text, size) {
  if (!isJs(ctx, rel)) return;
  const reasons = [];
  if (size > ctx.rules.obfuscatedSizeBytes) reasons.push(`size ${size}`);
  if (text != null) {
    if (text.split(/\r?\n/).some((line) => line.length >= ctx.rules.longLine)) {
      reasons.push("long line");
    }
    if (
      text.length >= ctx.rules.entropyMinLength &&
      shannon(text) >= ctx.rules.entropyThreshold
    ) {
      reasons.push("high entropy");
    }
    for (const marker of ctx.rules.obfuscatedMarkers) {
      if (text.includes(marker)) reasons.push(marker);
    }
    if (ctx.bufferFromRe.test(text)) reasons.push("Buffer.from base64");
  }
  if (!reasons.length) return;
  addFinding(ctx, {
    rule: "obfuscated-js",
    path: rel,
    severity: severity(ctx, "obfuscated-js"),
    evidence_excerpt: excerpt(reasons.join(", ")),
  });
}

function checkInstruction(ctx, rel, text) {
  if (text == null || !matchesAny(rel, ctx.instructionRe)) return;
  if (!ctx.imperativeRe.test(text) || !ctx.shellRe.test(text)) return;
  addFinding(ctx, {
    rule: "instruction",
    path: rel,
    severity: severity(ctx, "instruction"),
    evidence_excerpt: excerpt(text),
  });
}

function checkExfil(ctx, rel, text) {
  if (text == null) return;
  const lower = text.toLowerCase();
  for (const domain of ctx.iocs.domains || []) {
    if (domain && lower.includes(String(domain).toLowerCase())) {
      addFinding(ctx, {
        rule: "exfil-domain",
        path: rel,
        severity: "block",
        evidence_excerpt: excerpt(String(domain)),
      });
      return;
    }
  }
}

function checkCred(ctx, rel, text) {
  if (text == null || !isScript(ctx, rel, text)) return;
  for (const needle of ctx.rules.credNeedles) {
    if (text.includes(needle)) {
      addFinding(ctx, {
        rule: "cred-access",
        path: rel,
        severity: severity(ctx, "cred-access"),
        evidence_excerpt: excerpt(needle),
      });
      return;
    }
  }
}

function upgradeObfuscated(ctx) {
  for (const finding of ctx.findings) {
    if (finding.rule !== "obfuscated-js" || finding.severity === "block") continue;
    const base = basename(finding.path);
    const referenced = ctx.commandRefs.some(
      (text) => text.includes(finding.path) || (base && text.includes(base)),
    );
    if (!referenced) continue;
    finding.severity = "block";
    finding.evidence_excerpt = excerpt(
      `${finding.evidence_excerpt}; referenced by agent-config command`,
    );
  }
}

function isDangerousCommand(ctx, cmd) {
  return ctx.dangerousRe.some((re) => re.test(cmd));
}

function isJs(ctx, rel) {
  return ctx.rules.jsExtensions.includes(extname(rel).toLowerCase());
}

function isScript(ctx, rel, text) {
  if (ctx.rules.scriptExtensions.includes(extname(rel).toLowerCase())) return true;
  return text.startsWith("#!");
}

function matchesAny(rel, regs) {
  return regs.some((re) => re.test(rel));
}

function isProbablyText(buf) {
  const n = Math.min(buf.length, 8192);
  for (let i = 0; i < n; i++) {
    if (buf[i] === 0) return false;
  }
  return true;
}

function shannon(text) {
  if (!text.length) return 0;
  const freq = new Map();
  for (const ch of text) freq.set(ch, (freq.get(ch) || 0) + 1);
  let h = 0;
  for (const count of freq.values()) {
    const p = count / text.length;
    h -= p * Math.log2(p);
  }
  return h;
}

function severity(ctx, rule) {
  const value = ctx.rules.severities[rule];
  if (value !== "warn" && value !== "block") {
    throw new Error(`bad severity for ${rule}`);
  }
  return value;
}

function addFinding(ctx, finding) {
  ctx.findings.push(finding);
}

function maxVerdict(findings) {
  let verdict = "pass";
  for (const finding of findings) {
    if (finding.severity === "block") return "block";
    if (finding.severity === "warn") verdict = "warn";
  }
  return verdict;
}

function byRulePath(a, b) {
  return a.rule.localeCompare(b.rule) || a.path.localeCompare(b.path);
}

function toRel(ctx, abs) {
  return relative(ctx.root, abs).split(sep).join("/");
}

function isInside(root, candidate) {
  const base = resolve(root);
  const target = resolve(candidate);
  if (target === base) return true;
  const prefix = base.endsWith(sep) ? base : base + sep;
  return target.startsWith(prefix);
}

function excerpt(value) {
  const text = String(value).replace(/\s+/g, " ").trim();
  return text.length > 180 ? text.slice(0, 180) : text;
}

function runningAsCli() {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

function parseArgs(argv) {
  let dir = null;
  let iocsPath;
  let maxBytes;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--iocs") {
      iocsPath = argv[++i];
      if (!iocsPath) return { error: "missing --iocs value" };
    } else if (arg === "--max-bytes") {
      maxBytes = Number(argv[++i]);
      if (!Number.isFinite(maxBytes) || maxBytes < 0) return { error: "invalid --max-bytes" };
    } else if (arg.startsWith("-")) {
      return { error: `unknown option ${arg}` };
    } else if (!dir) {
      dir = arg;
    } else {
      return { error: "unexpected argument" };
    }
  }
  if (!dir) {
    return {
      error: "usage: node scripts/decide/scan.mjs <dir> [--iocs <path>] [--max-bytes <n>]",
    };
  }
  return { dir, iocsPath, maxBytes };
}

function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if (parsed.error) {
    console.error(parsed.error);
    process.exit(1);
  }
  try {
    const result = scanRepo(parsed.dir, {
      iocsPath: parsed.iocsPath,
      maxBytes: parsed.maxBytes,
    });
    process.stdout.write(`${JSON.stringify(result)}\n`);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

if (runningAsCli()) main();
