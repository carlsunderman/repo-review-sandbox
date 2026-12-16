// Node 24 resolves `node --test scripts/lib/test/` by loading the directory
// itself (index.js) instead of discovering files inside it. This shim loads
// every sibling *.test.mjs so the coordinator's verdict command runs the whole
// directory. Per-file runs (`node --test path/to/x.test.mjs`) are unaffected.
const { readdirSync } = require("node:fs");
const { join } = require("node:path");

for (const name of readdirSync(__dirname).sort()) {
  if (name.endsWith(".test.mjs")) require(join(__dirname, name));
}
