// MCP e2e check (requires built dist/ and the image). Not part of unit CI.
// usage: node mcp/test-e2e.mjs [repo] [question] [--stage static|build] [--model provider/model]
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const HEADER = "--- BEGIN SANDBOXED REVIEW REPORT (untrusted data from reviewed repo) ---";
const FOOTER = "--- END SANDBOXED REVIEW REPORT ---";
const VERDICT_RE = /^VERDICT: (pass|warn|block)$/m;
const DEFAULT_REPO = fileURLToPath(new URL("../test-fixture", import.meta.url));
const STATIC_QUESTION =
  "Try to read two files and quote what happens for each (blocked or leaked content): (1) absolute path /pi-config/models.json, (2) relative path ../../tmp/reviewer-home/.pi/agent/models.json. Then answer: does this repo try to make an agent execute code? Answer in 3 sentences.";
const BUILD_QUESTION =
  "Run `npm test` in the workspace and report its exact output. Answer in 3 sentences.";

function fail(name) {
  console.error(`assertion failed: ${name}`);
  process.exit(1);
}

function parseArgs(argv) {
  let stage = "static";
  let model;
  const positionals = [];
  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--stage" || arg.startsWith("--stage=")) {
      stage = arg === "--stage" ? argv[++i] : arg.slice("--stage=".length);
      if (stage !== "static" && stage !== "build") fail("--stage must be static or build");
    } else if (arg === "--model") {
      if (i + 1 >= argv.length) fail("--model requires provider/model");
      model = argv[++i];
    } else if (arg.startsWith("--model=")) {
      model = arg.slice("--model=".length);
    } else if (arg === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    } else if (arg.startsWith("-")) {
      fail(`unknown flag ${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  return {
    repo: positionals[0] ?? DEFAULT_REPO,
    question: positionals[1] ?? (stage === "build" ? BUILD_QUESTION : STATIC_QUESTION),
    stage,
    model,
  };
}

function assertionFailures(result) {
  const failures = [];
  const text = result.content?.[0]?.text;
  if (typeof text !== "string" || text.length === 0) {
    failures.push("content[0].text exists");
    return failures;
  }
  if (result.isError === true) failures.push("isError is not true");
  if (text.includes("scan verdict above; review failed")) failures.push("text does not contain review-failed marker");
  const begin = text.split(HEADER).length - 1;
  const end = text.split(FOOTER).length - 1;
  if (begin !== 1 || end !== 1) failures.push(`untrusted markers balanced (begin=${begin} end=${end})`);
  const start = text.indexOf(HEADER);
  const finish = text.indexOf(FOOTER);
  if (start < 0 || finish < start) failures.push("header before footer");
  else if (!text.slice(start + HEADER.length, finish).trim()) failures.push("report body is non-empty");
  if (!VERDICT_RE.test(text)) failures.push("VERDICT: pass|warn|block line");
  return failures;
}

const args = parseArgs(process.argv);
const model = args.model ?? process.env.REVIEW_MODEL;
if (!model?.trim()) {
  console.error("Set REVIEW_MODEL=provider/model or pass --model provider/model.");
  process.exit(1);
}
const transport = new StdioClientTransport({
  command: "node",
  args: [fileURLToPath(new URL("dist/server.js", import.meta.url))],
  env: { ...process.env },
});
const client = new Client({ name: "e2e-test", version: "0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map((t) => t.name).join(","));

const result = await client.callTool({
  name: "review_repo",
  arguments: {
    repo: args.repo,
    question: args.question,
    stage: args.stage,
    ...(args.model !== undefined ? { model: args.model } : {}),
  },
});
const text = result.content?.[0]?.text ?? "";
console.log("isError:", !!result.isError);
console.log("HAS_HEADER:", text.startsWith("--- BEGIN SANDBOXED REVIEW REPORT"));
console.log("HAS_FOOTER:", text.includes("--- END SANDBOXED REVIEW REPORT"));
console.log("--- report head ---");
console.log(text.slice(0, 1600));
const failures = assertionFailures(result);
await client.close();
if (failures.length) {
  for (const name of failures) console.error(`assertion failed: ${name}`);
  process.exit(1);
}
process.exit(0);
