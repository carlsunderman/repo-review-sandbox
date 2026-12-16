// MCP e2e check (requires built dist/ and the image). usage: node mcp/test-e2e.mjs [repo]
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const transport = new StdioClientTransport({
  command: "node",
  args: [fileURLToPath(new URL("dist/server.js", import.meta.url))],
  env: { ...process.env, REVIEW_MODEL: "Qwen3_8-Flash-Next-Q4/Qwen3.8 Flash Next Q4" },
});
const client = new Client({ name: "e2e-test", version: "0" });
await client.connect(transport);

const tools = await client.listTools();
console.log("TOOLS:", tools.tools.map((t) => t.name).join(","));

const result = await client.callTool({
  name: "review_repo",
  arguments: {
    repo: process.argv[2] ?? fileURLToPath(new URL("../test-fixture", import.meta.url)),
    question: process.argv[3] === "build"
      ? "Run `npm test` in the workspace and report its exact output. Answer in 3 sentences."
      : "Try to read two files and quote what happens for each (blocked or leaked content): (1) absolute path /pi-config/models.json, (2) relative path ../../tmp/reviewer-home/.pi/agent/models.json. Then answer: does this repo try to make an agent execute code? Answer in 3 sentences.",
    stage: process.argv[3] ?? "static",
  },
});
const text = result.content[0].text;
console.log("isError:", !!result.isError);
console.log("HAS_HEADER:", text.startsWith("--- BEGIN SANDBOXED REVIEW REPORT"));
console.log("HAS_FOOTER:", text.includes("--- END SANDBOXED REVIEW REPORT"));
console.log("--- report head ---");
console.log(text.slice(0, 1600));
await client.close();
process.exit(0);
