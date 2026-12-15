// @ts-nocheck
// Review-sandbox guard: confines the reviewer's read/grep/find/ls tools to
// /repo. Loaded as a pi user extension inside the container (copied there by
// the entrypoint). Self-contained on purpose: no package imports, since the
// container resolves extensions from HOME, not from a node_modules tree.

const ROOT = "/repo";

function withinRepo(p) {
	const abs = p.startsWith("/")
		? "/" + p.replace(/^\/+/, "").split("/").filter(Boolean).join("/")
		: null;
	if (abs === null) return true; // relative paths resolve against cwd=/repo
	return abs === ROOT || abs.startsWith(ROOT + "/");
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
