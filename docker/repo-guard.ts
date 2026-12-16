// @ts-nocheck
// Review-sandbox guard: confines the reviewer's read/grep/find/ls tools to
// /repo. Loaded as a pi user extension inside the container (copied there by
// the entrypoint). Self-contained on purpose: no package imports, since the
// container resolves extensions from HOME, not from a node_modules tree.

// /tmp/work is the build-stage workspace; empty during static reviews, so
// allowing it unconditionally costs nothing.
const ROOTS = ["/repo", "/tmp/work"];
const CWD = process.env.REVIEW_STAGE === "build" ? "/tmp/work" : "/repo";

// Collapse . and .. segments against the tool cwd before the prefix test;
// pi resolves relative paths the same way (path-utils resolveToCwd).
function normalize(p) {
	const combined = p.startsWith("/") ? p : CWD + "/" + p;
	const out = [];
	for (const seg of combined.split("/")) {
		if (!seg || seg === ".") continue;
		if (seg === "..") out.pop();
		else out.push(seg);
	}
	return "/" + out.join("/");
}

function withinRepo(p) {
	const abs = normalize(p);
	return ROOTS.some((r) => abs === r || abs.startsWith(r + "/"));
}

export default function (pi) {
	pi.on("tool_call", async (event) => {
		const p = event.input && event.input.path;
		if (typeof p !== "string") return undefined;
		if (withinRepo(p)) return undefined;
		return {
			block: true,
			reason: `Path outside /repo is not allowed in the review sandbox: ${p}`,
		};
	});
}
