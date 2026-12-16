// @ts-nocheck
// Review-sandbox guard: confines the reviewer's read/grep/find/ls tools to
// /repo. Loaded as a pi user extension inside the container (copied there by
// the entrypoint). Self-contained on purpose: no package imports, since the
// container resolves extensions from HOME, not from a node_modules tree.

import { realpathSync as nodeRealpathSync } from "node:fs";

// /tmp/work is the build-stage workspace; empty during static reviews, so
// allowing it unconditionally costs nothing.
const ROOTS = ["/repo", "/tmp/work"];
const CWD = process.env.REVIEW_STAGE === "build" ? "/tmp/work" : "/repo";

// Server-computed scan results, bind-mounted read-only by mcp/server.ts in both
// stages. Exact match only: no subpaths, no prefix lookalikes.
const FINDINGS_FILE = "/findings.json";

// Same set pi strips in utils/paths.js normalizePath (plus U+1680/U+200B).
const UNICODE_SPACES = /[\u00A0\u1680\u2000-\u200B\u202F\u205F\u3000]/g;

// Mirror of pi's resolveToCwd -> resolvePath(filePath, cwd, { trim off,
// normalizeUnicodeSpaces, stripAtPrefix }): trim is applied first, one leading
// "@" is dropped, "~"/"~/" expands against HOME, and a file:// URL becomes a
// path. Then . and .. collapse against the tool cwd.
function normalize(raw, cwd, home) {
	let p = raw.trim().replace(UNICODE_SPACES, " ");
	if (p.startsWith("@")) p = p.slice(1);
	if (p === "~") p = home;
	else if (p.startsWith("~/")) p = home + "/" + p.slice(2);
	else if (/^file:\/\//.test(p)) {
		// WHATWG URL instead of node:url: it also collapses dot segments and
		// rejects hosts, so a crafted file:// URL cannot smuggle a path.
		const u = new URL(p);
		if (u.protocol !== "file:" || (u.hostname && u.hostname !== "localhost")) {
			throw new Error("unsupported file URL");
		}
		p = decodeURIComponent(u.pathname);
	}
	const combined = p.startsWith("/") ? p : cwd + "/" + p;
	const out = [];
	for (const seg of combined.split("/")) {
		if (!seg || seg === ".") continue;
		if (seg === "..") out.pop();
		else out.push(seg);
	}
	return "/" + out.join("/");
}

// Resolve through symlinks. If the leaf does not exist yet, realpath the
// nearest existing ancestor and re-append the remaining segments, so a
// not-yet-created path is still confined by its real parent. Any error other
// than ENOENT (EACCES, ELOOP, ENOTDIR) is unresolvable -> null -> blocked.
function confine(abs, realpathSync) {
	const segs = abs.split("/").filter(Boolean);
	let i = segs.length;
	for (;;) {
		try {
			const real = realpathSync("/" + segs.slice(0, i).join("/"));
			const base = real.endsWith("/") ? real.slice(0, -1) : real;
			const rest = segs.slice(i).join("/");
			return (rest ? base + "/" + rest : base) || "/";
		} catch (err) {
			if (err.code !== "ENOENT" || i === 0) return null;
			i--;
		}
	}
}

function under(p, root) {
	return p === root || p.startsWith(root.endsWith("/") ? root : root + "/");
}

/**
 * Decide whether a tool path is confined to `roots`.
 * @returns {{ allowed: boolean, resolved: string | null }} `resolved` is the
 * symlink-free absolute path the tool must open (null when blocked).
 */
export function checkPath(raw, { roots, cwd, home, realpathSync }) {
	let abs;
	try {
		abs = normalize(raw, cwd, home);
	} catch {
		return { allowed: false, resolved: null };
	}
	if (abs === FINDINGS_FILE) return { allowed: true, resolved: abs };
	const resolved = confine(abs, realpathSync);
	if (resolved === null) return { allowed: false, resolved: null };
	// Compare against the roots as given and as realpaths, so a symlinked root
	// (/repo is a mount, but never assume) does not block its own contents.
	const allowed = roots.some((r) => {
		if (under(resolved, r)) return true;
		try {
			return under(resolved, realpathSync(r));
		} catch {
			return false;
		}
	});
	return { allowed, resolved };
}

export default function (pi) {
	pi.on("tool_call", async (event) => {
		const p = event.input && event.input.path;
		if (typeof p !== "string") return undefined;
		const { allowed, resolved } = checkPath(p, {
			roots: ROOTS,
			cwd: CWD,
			home: process.env.HOME || "/",
			realpathSync: nodeRealpathSync,
		});
		if (!allowed) {
			return {
				block: true,
				reason: `Path outside the review sandbox roots (${ROOTS.join(", ")}) is not allowed: ${p}`,
			};
		}
		// Open exactly what was checked: pi treats tool_call input as mutable.
		event.input.path = resolved;
		return undefined;
	});
}
