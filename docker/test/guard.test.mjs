import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import guard, { checkPath } from "../repo-guard.ts";

// Fixture tree (all real files and real symlinks):
//   <tmp>/repo                 <- root under test
//   <tmp>/repo/src/file.txt
//   <tmp>/repo/inside   -> src/file.txt                       (symlink inside root)
//   <tmp>/repo/leak     -> ../reviewer-home/.pi/agent/models.json
//   <tmp>/repo/dirlink  -> ../reviewer-home/.pi/agent
//   <tmp>/pi-config/models.json
//   <tmp>/reviewer-home/.pi/agent/models.json
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "guard-")));
const root = join(tmp, "repo");
const work = join(tmp, "work");
const outside = join(tmp, "pi-config");
const home = join(tmp, "reviewer-home");

mkdirSync(join(root, "src"), { recursive: true });
mkdirSync(work, { recursive: true });
mkdirSync(outside, { recursive: true });
mkdirSync(join(home, ".pi", "agent"), { recursive: true });
writeFileSync(join(root, "src", "file.txt"), "in repo\n");
writeFileSync(join(outside, "models.json"), "{}\n");
writeFileSync(join(home, ".pi", "agent", "models.json"), "{\"apiKey\":\"secret\"}\n");
symlinkSync(join(root, "src", "file.txt"), join(root, "inside"));
symlinkSync(join(home, ".pi", "agent", "models.json"), join(root, "leak"));
symlinkSync(join(home, ".pi", "agent"), join(root, "dirlink"));

const opts = { roots: [root], cwd: root, home, realpathSync };
const buildOpts = { roots: [work], cwd: work, home, realpathSync };

// Every row of the verified bypass table: pi resolves these outside /repo.
const BYPASSES = [
	["@ + absolute path", `@${outside}/models.json`],
	["@ + relative traversal", "@../../pi-config/models.json"],
	["tilde", "~/.pi/agent/models.json"],
	["@ + tilde", "@~/.pi/agent/models.json"],
	["file:// URL", pathToFileURL(join(outside, "models.json")).href],
	["repo symlink to a file outside", "leak"],
	["repo symlink to a directory outside", "dirlink"],
];

for (const [name, raw] of BYPASSES) {
	test(`blocks ${name}`, () => {
		assert.equal(checkPath(raw, opts).allowed, false);
	});
}

test("blocks plain relative traversal out of the root", () => {
	assert.equal(checkPath("../../pi-config/models.json", opts).allowed, false);
});

test("blocks absolute path that escapes via ..", () => {
	assert.equal(checkPath(`${root}/../pi-config/x`, opts).allowed, false);
});

test("blocks file:// URL whose dot segments escape the root", () => {
	const raw = pathToFileURL(`${root}/../pi-config/models.json`).href;
	assert.equal(checkPath(raw, opts).allowed, false);
});

test("allows relative in-repo path and rewrites it to absolute", () => {
	const { allowed, resolved } = checkPath("src/file.txt", opts);
	assert.equal(allowed, true);
	assert.equal(resolved, join(root, "src", "file.txt"));
});

test("allows absolute in-repo path and rewrites it to absolute", () => {
	const { allowed, resolved } = checkPath(join(root, "src", "file.txt"), opts);
	assert.equal(allowed, true);
	assert.equal(resolved, join(root, "src", "file.txt"));
});

test("allows a symlink whose target stays inside the root", () => {
	const { allowed, resolved } = checkPath("inside", opts);
	assert.equal(allowed, true);
	assert.equal(resolved, join(root, "src", "file.txt"));
});

test("allows a not-yet-existing in-repo path, confined by its real parent", () => {
	const { allowed, resolved } = checkPath("src/new/file.txt", opts);
	assert.equal(allowed, true);
	assert.equal(resolved, join(root, "src", "new", "file.txt"));
});

test("blocks a tilde path in build stage too", () => {
	assert.equal(checkPath("~/.pi/agent/models.json", buildOpts).allowed, false);
});

test("build-stage root allows its own files", () => {
	const { allowed, resolved } = checkPath("src/file.txt", {
		...buildOpts,
		cwd: work,
	});
	assert.equal(allowed, true);
	assert.equal(resolved, join(work, "src", "file.txt"));
});

test("blocks a path that cannot be resolved through symlinks", () => {
	const realpathSyncStub = () => {
		const err = new Error("symlink loop");
		err.code = "ELOOP";
		throw err;
	};
	assert.deepEqual(checkPath("src/file.txt", { ...opts, realpathSync: realpathSyncStub }), {
		allowed: false,
		resolved: null,
	});
});

// The server-computed scan results are readable at one exact path.
test("allows the exact /findings.json path", () => {
	assert.deepEqual(checkPath("/findings.json", opts), {
		allowed: true,
		resolved: "/findings.json",
	});
});

test("allows /findings.json through the at-prefix and file:// forms", () => {
	assert.equal(checkPath("@/findings.json", opts).allowed, true);
	assert.equal(checkPath("file:///findings.json", opts).allowed, true);
});

test("blocks dot-segment trickery below /findings.json", () => {
	assert.equal(checkPath("/findings.json/../etc/passwd", opts).allowed, false);
	assert.equal(checkPath("/findings.json/./x", opts).allowed, false);
});

test("blocks prefix lookalikes of /findings.json", () => {
	assert.equal(checkPath("/findings.json.bak", opts).allowed, false);
	assert.equal(checkPath("/findings.json/x", opts).allowed, false);
	assert.equal(checkPath("/findings.jsonx", opts).allowed, false);
});

// Default export: unchanged pi wiring, plus the rewrite.
function handler() {
	let registered;
	guard({ on: (name, fn) => (registered = { name, fn }) });
	assert.equal(registered.name, "tool_call");
	return registered.fn;
}

test("tool_call handler blocks a path outside the roots", async () => {
	const result = await handler()({ input: { path: "/pi-config/models.json" } });
	assert.equal(result.block, true);
});

test("tool_call handler rewrites an allowed path to the resolved absolute path", async () => {
	const event = { input: { path: "src/../src/file.txt" } };
	const result = await handler()(event);
	assert.equal(result, undefined);
	assert.equal(event.input.path, "/repo/src/file.txt");
});

test("tool_call handler ignores calls without a path string", async () => {
	assert.equal(await handler()({ input: { pattern: "x" } }), undefined);
});
