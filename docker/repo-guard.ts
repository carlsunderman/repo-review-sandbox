// @ts-nocheck
// Review-sandbox guard: confines the reviewer's read/grep/find/ls tools to
// /repo. Loaded as a pi user extension inside the container (copied there by
// the entrypoint). Self-contained on purpose: no package imports, since the
// container resolves extensions from HOME, not from a node_modules tree.

// /tmp/work is the build-stage workspace; empty during static reviews, so
// allowing it unconditionally costs nothing.
const ROOTS = ["/repo", "/tmp/work"];

function withinRepo(p) {
	if (!p.startsWith("/")) return true; // relative paths resolve against cwd
	const abs = "/" + p.replace(/^\/+/, "").split("/").filter(Boolean).join("/");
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
